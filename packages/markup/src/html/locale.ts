import type { Channel } from "../compiled-template";
import { isObject } from "../internal/guards";
import type { StringRead } from "../prepare/lower";
import { didYouMean } from "../sml/suggest";
import { readHtmlEntry, type HtmlEntry } from "./entry";
import type { HtmlFindings } from "./findings";
import { jsonSource, parseJson, textOf, type JsonFile } from "./json";
import {
  readParts,
  type HtmlAttribute,
  type HtmlDocument,
  type HtmlFinding,
  type HtmlNode,
  type ValuePart,
} from "./parse";
import type { TraceSource } from "./trace";

// `locales/<locale>.json` holds what the messages of a project share in one language: their
// strings, the direction of the text, and how dates and plurals read. `email.hi.html` is the Hindi
// message; `email.html` is the message in the locale whose file says `"default": true`.
//
// `{{ strings.reset.title }}` is replaced when the message is compiled, so a reader of the compiled
// template sees one language and a WhatsApp template registers its own words. A string another
// language has to stand in for is a finding, and in a WhatsApp message always an error: Meta
// approves each language on its own.

/** The root name a message reads its locale's strings by. */
const STRINGS = "strings";

const LOCALE_FILE = /^locales\/([^/]+)\.json$/;
const PLURALS = ["zero", "one", "two", "few", "many", "other"] as const;
const DATE_STYLES = ["short", "medium", "long", "full"] as const;
type DateStyle = (typeof DATE_STYLES)[number];
const RIGHT_TO_LEFT: ReadonlySet<string> = new Set(
  "ar ckb dv fa he ks ku ps sd ug ur yi".split(" "),
);
const FIELDS: ReadonlySet<string> = new Set([
  "default",
  "direction",
  "timeZone",
  "dateStyle",
  "fallback",
  "strings",
]);

type Strings = Readonly<Record<string, unknown>>;

interface LocaleFile extends JsonFile {
  readonly locale: string;
  readonly isDefault: boolean;
  readonly direction: "ltr" | "rtl";
  readonly timeZone?: string | undefined;
  readonly dateStyle?: DateStyle | undefined;
  readonly fallback?: string | undefined;
  readonly strings: Strings;
}

/** How one entry is written: its language, and the strings it reads. */
export interface EntryLocale {
  readonly locale: string;
  readonly direction: "ltr" | "rtl";
  readonly timeZone?: string | undefined;
  readonly dateStyle?: DateStyle | undefined;
  /** The project files it was read from. */
  readonly files: readonly string[];
  /** Whether the project has strings; `strings` is otherwise a field of the input. */
  readonly hasStrings: boolean;
  /** Every string a preparation can read, those of a fallback included. */
  readonly strings: Strings;
  /** Replace the strings a document reads by their text. */
  readonly localize: (document: HtmlDocument) => HtmlDocument;
  /** The same for the parts of one text of a document. */
  readonly parts: (document: HtmlDocument, parts: readonly ValuePart[]) => readonly ValuePart[];
  /** Report the strings of a fallback among those a preparation reads. */
  readonly borrowed: (reads: readonly StringRead[]) => void;
}

const languageOf = (locale: string): string => locale.split("-")[0]!;

const directionOf = (locale: string): "ltr" | "rtl" =>
  RIGHT_TO_LEFT.has(languageOf(locale)) || /-(?:Arab|Hebr)\b/.test(locale) ? "rtl" : "ltr";

/** Whether a language written another way, `pt_BR` or `ar`, is the one a locale names. */
export const sameLanguage = (written: string, locale: string): boolean => {
  const [language, ...region] = written.replaceAll("_", "-").toLowerCase().split("-");
  const [own, ...ownRegion] = locale.toLowerCase().split("-");
  return (
    language === own &&
    (region.length === 0 || ownRegion.length === 0 || region.join("-") === ownRegion.join("-"))
  );
};

const isPlural = (value: unknown): value is Readonly<Record<string, string>> =>
  isObject(value) &&
  typeof value.other === "string" &&
  Object.entries(value).every(
    ([key, form]) => (PLURALS as readonly string[]).includes(key) && typeof form === "string",
  );

const isTimeZone = (zone: string): boolean => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- The platform reports an unknown time zone only by throwing.
  try {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
};

const isLanguage = (locale: string): boolean => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- The platform reports a malformed language tag only by throwing.
  try {
    return Intl.getCanonicalLocales(locale).length === 1;
  } catch {
    return false;
  }
};

const at = (strings: Strings, path: readonly string[]): unknown =>
  path.reduce<unknown>(
    (value, name) => (isObject(value) && Object.hasOwn(value, name) ? value[name] : undefined),
    strings,
  );

/** Every string of a table by its dotted name; a plural counts as one. */
const leaves = (value: unknown, path: readonly string[] = []): readonly (readonly string[])[] =>
  isObject(value) && !isPlural(value)
    ? Object.entries(value).flatMap(([name, inner]) => leaves(inner, [...path, name]))
    : [path];

const over = (base: unknown, own: unknown): unknown =>
  own === undefined
    ? base
    : isObject(base) && isObject(own) && !isPlural(own) && !isPlural(base)
      ? Object.fromEntries(
          [...new Set([...Object.keys(base), ...Object.keys(own)])].map((name) => [
            name,
            over(base[name], own[name]),
          ]),
        )
      : own;

/** The locale files of a project, by locale. */
const localeFiles = (paths: Iterable<string>): ReadonlyMap<string, string> =>
  new Map(
    [...paths].flatMap((path): (readonly [string, string])[] => {
      const locale = LOCALE_FILE.exec(path)?.[1];
      return locale === undefined ? [] : [[locale, path]];
    }),
  );

const readLocaleFile = (
  locale: string,
  file: JsonFile,
  findings: HtmlFindings,
): LocaleFile | undefined => {
  const refuse = (path: readonly string[], message: string, fix: string): undefined => {
    findings.add(jsonSource(file, path), "invalid-locale", message, fix);
  };
  if (!isLanguage(locale))
    return refuse(
      [],
      `${file.file} names no language: \`${locale}\` is not a language tag.`,
      isLanguage(locale.replaceAll("_", "-"))
        ? `Rename it locales/${locale.replaceAll("_", "-")}.json.`
        : "Rename it for its language, such as locales/hi.json or locales/pt-BR.json.",
    );
  const parsed = parseJson(file.source);
  if ("problem" in parsed || !isObject(parsed.value))
    return refuse(
      [],
      "problem" in parsed
        ? `${file.file} is not JSON: ${parsed.problem}`
        : `${file.file} holds something other than one JSON object.`,
      'Write { "strings": { "greeting": "…" } }.',
    );
  const { value } = parsed;
  for (const name of Object.keys(value))
    if (!FIELDS.has(name))
      refuse(
        [name],
        `A locale file has no \`${name}\`.`,
        didYouMean(name, [...FIELDS]) === undefined
          ? `Its fields are ${[...FIELDS].join(", ")}.`
          : `Did you mean \`${didYouMean(name, [...FIELDS])!}\`?`,
      );
  const field = <Value extends string>(
    name: string,
    fits: (text: string) => text is Value,
    fix: string,
  ): Value | undefined => {
    const written = value[name];
    if (written === undefined) return undefined;
    return typeof written === "string" && fits(written)
      ? written
      : refuse([name], `\`${name}\` cannot be ${JSON.stringify(written)}.`, fix);
  };
  const isText = (text: string): text is string => text !== "";
  const strings = isObject(value.strings) ? value.strings : {};
  if (value.strings !== undefined && !isObject(value.strings))
    refuse(["strings"], "`strings` is not an object.", 'Write { "greeting": "…" }.');
  const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  const check = (inner: unknown, path: readonly string[]): void => {
    const name = path.slice(1).join(".");
    if (typeof inner === "string") return;
    if (isPlural(inner)) {
      const missing = categories.filter((category) => !Object.hasOwn(inner, category));
      if (missing.length > 0)
        findings.add(
          jsonSource(file, path),
          "missing-translation",
          `\`${name}\` has no ${missing.map((item) => `\`${item}\``).join(" or ")} form, which ${locale} uses for some counts, so those read as \`other\`.`,
          `Write one form for each of ${categories.join(", ")}.`,
          { severity: "warning" },
        );
      return;
    }
    if (isObject(inner))
      for (const [key, item] of Object.entries(inner)) check(item, [...path, key]);
    else
      refuse(
        path,
        `\`${name}\` is neither text nor a group of strings.`,
        'Write the words in quotes, or { "one": "…", "other": "…" } for a count.',
      );
  };
  check(strings, ["strings"]);
  const direction = field(
    "direction",
    (text): text is "ltr" | "rtl" => text === "ltr" || text === "rtl",
    'Write "ltr" or "rtl", or leave it out.',
  );
  if (value.default !== undefined && typeof value.default !== "boolean")
    refuse(["default"], "`default` is not true or false.", 'Write "default": true in one file.');
  return {
    ...file,
    locale,
    isDefault: value.default === true,
    direction: direction ?? directionOf(locale),
    timeZone: field(
      "timeZone",
      (text): text is string => isTimeZone(text),
      'Write an IANA name, such as "Asia/Kolkata".',
    ),
    dateStyle: field(
      "dateStyle",
      (text): text is DateStyle => (DATE_STYLES as readonly string[]).includes(text),
      `Write one of ${DATE_STYLES.join(", ")}.`,
    ),
    fallback: field("fallback", isText, 'Name another locale of the project, such as "en".'),
    strings,
  };
};

/** The language an entry is written in, or `undefined` for a project that names none. */
export const readEntryLocale = (
  entry: HtmlEntry,
  text: (path: string) => string,
  paths: Iterable<string>,
  findings: HtmlFindings,
): EntryLocale | undefined => {
  const files = localeFiles(paths);
  const read = new Map<string, LocaleFile | undefined>();
  const load = (locale: string): LocaleFile | undefined => {
    const path = files.get(locale);
    if (path === undefined) return undefined;
    if (!read.has(locale))
      read.set(locale, readLocaleFile(locale, { file: path, source: text(path) }, findings));
    return read.get(locale);
  };
  let { locale } = entry;
  let uncertain: string | undefined;
  if (locale === undefined) {
    // Only the default file speaks for an entry that names no locale; the others are not its own.
    const defaults = [...files.keys()].filter((name) => {
      const parsed = parseJson(text(files.get(name)!));
      return "value" in parsed && isObject(parsed.value) && parsed.value.default === true;
    });
    if (defaults.length > 1)
      findings.add(
        jsonSource({ file: files.get(defaults[1]!)!, source: text(files.get(defaults[1]!)!) }, [
          "default",
        ]),
        "invalid-locale",
        `${defaults.map((name) => files.get(name)!).join(" and ")} both say they are the default.`,
        "Keep it in the file of the language entries without a locale are written in.",
      );
    [locale] = defaults;
    if (locale === undefined && files.size > 0)
      uncertain = `${entry.path} names no locale, and no file in locales/ is the default one.`;
  }
  if (locale === undefined && files.size === 0) return undefined;
  const own = locale === undefined ? undefined : load(locale);

  // The locales whose strings stand in, nearest first.
  const chain: LocaleFile[] = own === undefined ? [] : [own];
  for (let next = own?.fallback; next !== undefined;) {
    const from = chain.at(-1)!;
    const file = load(next);
    // A file that cannot be read has a finding of its own.
    if (file === undefined && files.has(next)) break;
    if (file === undefined || chain.includes(file)) {
      findings.add(
        jsonSource(from, ["fallback"]),
        "invalid-locale",
        file === undefined
          ? `The project has no locales/${next}.json.`
          : `The fallbacks of ${from.locale} lead back to it.`,
        `Name another locale of the project, or leave it out.`,
      );
      break;
    }
    chain.push(file);
    next = file.fallback;
  }

  const lookup = (name: string, where: TraceSource): { text: string; file: string } | undefined => {
    const path = name.split(".").slice(1);
    if (locale !== undefined && files.has(locale) && own === undefined) return undefined;
    const holder = chain.find((file) => at(file.strings, path) !== undefined);
    const value = holder === undefined ? undefined : at(holder.strings, path);
    if (holder === undefined) {
      const near = didYouMean(
        path.join("."),
        chain.flatMap((file) => leaves(file.strings).map((leaf) => leaf.join("."))),
      );
      findings.add(
        where,
        "missing-translation",
        uncertain ??
          (own === undefined
            ? `The project has no locales/${locale}.json, which would hold \`${path.join(".")}\`.`
            : `${own.file} has no \`${path.join(".")}\`.`),
        uncertain !== undefined
          ? 'Write "default": true in the file of its language.'
          : near === undefined
            ? "Add the string, or name a fallback locale in that file."
            : `Did you mean \`${STRINGS}.${near}\`?`,
      );
      return undefined;
    }
    if (typeof value !== "string") {
      findings.add(
        where,
        "invalid-binding-type",
        isPlural(value)
          ? `\`${name}\` has a form for each count, and this shows one.`
          : `\`${name}\` is a group of strings.`,
        isPlural(value)
          ? "Choose one in prepare.js with fmt.plural(count, strings.name), and read it from view."
          : `Read one of them, such as ${name}.${Object.keys(isObject(value) ? value : {})[0] ?? "title"}.`,
      );
      return undefined;
    }
    if (holder !== own) borrow(path, holder, where);
    return { text: value, file: holder.file };
  };
  const borrow = (path: readonly string[], holder: LocaleFile, where: TraceSource): void =>
    findings.add(
      where,
      "missing-translation",
      `locales/${own!.locale}.json has no \`${path.join(".")}\`${
        entry.channel === "whatsapp"
          ? ", and a WhatsApp template is approved in one language."
          : `, so this reads in ${holder.locale}.`
      }`,
      "Add the string to the locale file.",
      entry.channel === "whatsapp" ? {} : { severity: "warning" },
    );

  const hasStrings = files.size > 0;
  const isString = (path: string): boolean => hasStrings && path.split(".")[0] === STRINGS;
  const plain = (raw: string): string => raw;

  const partsOf = (document: HtmlDocument, list: readonly ValuePart[]): readonly ValuePart[] =>
    list.flatMap((part): readonly ValuePart[] => {
      if (part.kind !== "path" || !isString(part.path)) return [part];
      const { path: key, start, end } = part;
      const where = document.at(part);
      const found = lookup(key, where);
      if (found === undefined) return [];
      const report = (finding: HtmlFinding): void =>
        findings.add(where, finding.code, `In \`${key}\`: ${finding.message}`, finding.fix);
      const translation = { name: key, file: found.file };
      return readParts(found.text, 0, found.text.length, plain, report).flatMap(
        (inner): readonly ValuePart[] => {
          if (inner.kind === "text") return [{ ...inner, start, end, translation }];
          if (!isString(inner.path)) return [{ ...inner, start, end }];
          findings.add(
            where,
            "binding-syntax",
            `\`${key}\` reads \`${inner.path}\`, and a string reads only the input.`,
            "Write the words in this string.",
          );
          return [];
        },
      );
    });
  const localize = (document: HtmlDocument): HtmlDocument => {
    if (!hasStrings) return document;
    const parts = (list: readonly ValuePart[]): readonly ValuePart[] => partsOf(document, list);
    const attribute = (item: HtmlAttribute): readonly HtmlAttribute[] => {
      const [only] = item.parts;
      const literal =
        item.parts.length === 1 && only?.kind === "text" ? only.text.trim() : undefined;
      if (literal === undefined || !item.name.startsWith("data-") || !isString(literal))
        return [{ ...item, parts: parts(item.parts) }];
      const name = item.name.startsWith("data-bind-") ? item.name.slice("data-bind-".length) : "";
      if (name !== "")
        return [
          {
            ...item,
            name,
            parts: parts([{ kind: "path", path: literal, start: item.start, end: item.end }]),
          },
        ];
      findings.add(
        document.at(item),
        "invalid-binding-type",
        `\`${literal}\` is fixed when the message is compiled, and \`${item.name}\` reads the input.`,
        "Show the string, or choose with a field of the input.",
      );
      return [];
    };
    const visit = (nodes: readonly HtmlNode[]): readonly HtmlNode[] =>
      nodes.map((node) =>
        node.kind === "text"
          ? { ...node, parts: parts(node.parts) }
          : {
              ...node,
              attributes: node.attributes.flatMap(attribute),
              children: visit(node.children),
            },
      );
    return { ...document, children: visit(document.children) };
  };

  const strings = chain.reduceRight<Strings>((base, file) => {
    const merged = over(base, file.strings);
    return isObject(merged) ? merged : base;
  }, {});

  return {
    locale: locale ?? "",
    direction: own?.direction ?? directionOf(locale ?? ""),
    timeZone: own?.timeZone,
    dateStyle: own?.dateStyle,
    files: [...read.values()].flatMap((file) => (file === undefined ? [] : [file.file])),
    hasStrings,
    strings,
    localize,
    parts: partsOf,
    borrowed: (reads) => {
      for (const { path, where } of reads)
        for (const name of leaves(at(strings, path), path)) {
          const holder = chain.find((file) => at(file.strings, name) !== undefined);
          if (holder !== undefined && holder !== own) borrow(name, holder, where);
        }
    },
  };
};

export interface EntryRequest {
  readonly family: string;
  readonly channel: Channel;
  readonly locale: string;
}

export interface EntrySelection {
  readonly entry: HtmlEntry;
  /** The language of the entry. */
  readonly locale: string;
  /** The entry is in a language the requested one names as its fallback. */
  readonly fallback: boolean;
}

/**
 * The entry that says a message in a language: the one written in it, or for an email or an SMS the
 * one its locale file names as a fallback. A WhatsApp template has no fallback, because Meta
 * approves each language on its own, and nothing is guessed: `hi-IN` does not find `hi`.
 */
export const selectHtmlEntry = (
  files: Readonly<Record<string, string | Uint8Array>>,
  { family, channel, locale }: EntryRequest,
  directory?: string,
): EntrySelection | undefined => {
  const settings = new Map(
    [...localeFiles(Object.keys(files))].map(([name, path]) => {
      const file = files[path]!;
      const parsed = parseJson(textOf(file));
      const value = "value" in parsed && isObject(parsed.value) ? parsed.value : {};
      return [name, value] as const;
    }),
  );
  const entries = Object.keys(files).flatMap((path) => {
    const entry = readHtmlEntry(path, directory);
    return entry?.family === family && entry.channel === channel ? [entry] : [];
  });
  const seen = new Set<string>();
  for (let wanted: unknown = locale; typeof wanted === "string" && !seen.has(wanted);) {
    const name = wanted;
    seen.add(name);
    const entry =
      entries.find((item) => item.locale === name) ??
      (settings.get(name)?.default === true
        ? entries.find((item) => item.locale === undefined)
        : undefined);
    if (entry !== undefined) return { entry, locale: name, fallback: name !== locale };
    if (channel === "whatsapp") return undefined;
    wanted = settings.get(name)?.fallback;
  }
  return undefined;
};
