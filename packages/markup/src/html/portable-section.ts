import { generate, parse, walk, type CssNode, type Rule } from "css-tree";

import { isAssetPath } from "../email/assets";
import { projectDirectory, resolveFromDirectory } from "../email/theme-imports";
import { checkTemplate, introducedErrors } from "../sml/check-template";
import type { SourceRange, SourceReplacement } from "../source-edit";
import { THEME_COLORS, THEME_TOKENS } from "../theme-css";
import { encodeAttribute, encodeText, lineIndent } from "./edit";
import { STRUCTURAL } from "./lower";
import {
  elementsOf,
  isInputPath,
  literalOf,
  parseHtml,
  type HtmlAttribute,
  type HtmlElement,
  type ValuePart,
} from "./parse";
import { insertBeside, isBrandTag, isComponentTag, sectionElement } from "./section";
import { EACH } from "./text";
import type { TemplateTrace } from "./trace";

// A section taken out of one message and put into another. What travels is the source its author
// wrote with a list of everything it leans on: the fields it reads, its components, its styles and
// its images. The destination is read afresh, so a stored section is treated as text from anyone.

/** A field a section reads, which the message it goes into has to supply. */
export interface SectionInput {
  /** As the section writes it: `order.number`, or `item.name` inside a row. */
  readonly path: string;
  readonly uses: readonly ("text" | "attribute" | "condition" | "list")[];
  /**
   * Where the value came from when it is no plain field of the input: the row around the section,
   * its message's preparation, or a language's strings. It means nothing elsewhere until it is mapped.
   */
  readonly scope?: "row" | "computed" | "translation" | undefined;
  /** The type the message declared for it. */
  readonly type?: string | undefined;
  /** What each row of a list has to hold. */
  readonly fields?: readonly string[] | undefined;
}

export interface PortableSection {
  readonly version: 1;
  /** The authored source, with no indentation of its own and images named from the project root. */
  readonly markup: string;
  readonly inputs: readonly SectionInput[];
  /** Every component it uses, with the ones those use. */
  readonly components: readonly { readonly path: string; readonly source: string }[];
  /** The project's own rules for the classes it uses. */
  readonly css: string;
  /** Theme variables it reads beyond the ones every project has. */
  readonly theme: readonly string[];
  /** Images by path, each with the identity its host gave the bytes. */
  readonly assets: readonly { readonly path: string; readonly digest: string }[];
}

/** What a project holds, as far as a section can lean on it. */
export interface SectionProject {
  /** Its text files. */
  readonly files: Readonly<Record<string, string>>;
  /** Its images by path, each with an identity that is equal exactly when the bytes are. */
  readonly assets: Readonly<Record<string, string>>;
  readonly trace: TemplateTrace;
  /** The theme of the brand the project uses, when its host supplies one. */
  readonly brandCss?: string | undefined;
}

export type SectionExtraction =
  | { readonly ok: true; readonly section: PortableSection }
  | { readonly ok: false; readonly reason: string };

/** Another field of the destination, or words in place of the field. */
export type SectionValue = { readonly path: string } | { readonly text: string };

export type SectionPlan =
  | {
      readonly ok: true;
      readonly file: string;
      readonly replacements: readonly SourceReplacement[];
      /** Component files to add in the same edit. */
      readonly adds: readonly { readonly file: string; readonly content: string }[];
      /** Images to add in the same edit: the section's path, and the path to give it here. */
      readonly assets: readonly { readonly from: string; readonly to: string }[];
      /** Theme variables the section reads and this project does not set. */
      readonly missingTheme: readonly string[];
    }
  /** Fields that need a place to come from. Ask, and plan again with `inputs`. */
  | { readonly ok: false; readonly kind: "inputs"; readonly missing: readonly SectionInput[] }
  | { readonly ok: false; readonly kind: "refused"; readonly reason: string };

const COMPONENT_PATH = /^components\/([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\.html$/;
const componentPath = (tag: string): string => `components/${tag}.html`;

/** Query parameters that let whoever holds the address in, and an address that names a user. */
const PRIVATE_ADDRESS =
  /[?&](?:x-(?:amz|goog)-(?:signature|credential|security-token)|signature|sig|token|access_token|api_?key|auth|key-pair-id)=[^&\s]|^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i;

const FRAGMENT = "templates/section/email.html";

/** The class names an element writes. */
const classesIn = (elements: readonly HtmlElement[]): readonly string[] =>
  elements.flatMap((element) =>
    element.attributes
      .filter(({ name }) => name === "class")
      .flatMap((attribute) =>
        attribute.parts.flatMap((part) => (part.kind === "text" ? part.text.split(/\s+/) : [])),
      )
      .filter((name) => name !== ""),
  );

/** Why markup cannot travel, whoever wrote it. */
const unsafe = (source: string, file: string): string | undefined => {
  const { children, damage, findings } = parseHtml(file, source);
  const broken = damage[0]?.finding ?? findings.find(({ severity }) => severity !== "warning");
  if (broken !== undefined) return `${broken.message} ${broken.fix}`;
  for (const { tag, attributes } of elementsOf(children)) {
    if (["script", "iframe", "object", "embed", "base", "form"].includes(tag))
      return `A section cannot hold <${tag}>.`;
    for (const attribute of attributes) {
      if (/^on/i.test(attribute.name)) return `A section cannot run \`${attribute.name}\`.`;
      const written = attribute.parts
        .map((part) => (part.kind === "text" ? part.text : ""))
        .join("");
      if (/^\s*(?:javascript|vbscript|data):/i.test(written))
        return `\`${attribute.name}\` holds an address a message cannot carry.`;
      if (PRIVATE_ADDRESS.test(written))
        return `\`${attribute.name}\` holds a private or signed address. Use a public one, or an image of the project.`;
    }
  }
  return undefined;
};

/** One place a path is read: the characters that name it, and what surrounds them. */
interface Read extends SourceRange {
  readonly path: string;
  readonly use: SectionInput["uses"][number];
  readonly write: (value: SectionValue) => string;
}

const readsOf = (source: string, top: readonly HtmlElement[]): readonly Read[] => {
  const found: Read[] = [];
  const placeholders = (
    parts: readonly ValuePart[],
    use: Read["use"],
    encode: (text: string) => string,
  ): void => {
    for (const part of parts)
      if (part.kind === "path")
        found.push({
          start: part.start,
          end: part.end,
          path: part.path,
          use,
          write: (value) => ("path" in value ? `{{ ${value.path} }}` : encode(value.text)),
        });
  };
  const written = (attribute: HtmlAttribute): string =>
    source.slice(attribute.valueStart, attribute.valueEnd);
  const visit = (element: HtmlElement, bound: ReadonlySet<string>): void => {
    const each = element.attributes.find(({ name }) => name === "data-each");
    const loop = each === undefined ? null : EACH.exec(written(each).trim());
    const inside = loop === null ? bound : new Set([...bound, loop[1]!]);
    for (const attribute of element.attributes) {
      const range = { start: attribute.start, end: attribute.end };
      const add = (
        path: string,
        scope: ReadonlySet<string>,
        use: Read["use"],
        write: Read["write"],
      ) => {
        if (!scope.has(path.split(".")[0]!)) found.push({ ...range, path, use, write });
      };
      if (attribute === each) {
        if (loop !== null)
          add(loop[2]!, bound, "list", (value) =>
            "path" in value ? `data-each="${loop[1]} in ${value.path}"` : "",
          );
      } else if (attribute.name === "data-if")
        add(written(attribute).trim(), inside, "condition", (value) =>
          "path" in value ? `data-if="${value.path}"` : "",
        );
      else if (attribute.name.startsWith("data-bind-"))
        add(written(attribute).trim(), inside, "attribute", (value) =>
          "path" in value
            ? `${attribute.name}="${value.path}"`
            : `${attribute.name.slice("data-bind-".length)}="${encodeAttribute(value.text, '"')}"`,
        );
      else if (!STRUCTURAL.has(attribute.name)) {
        const quote = source[attribute.valueStart - 1] === "'" ? "'" : '"';
        const before = found.length;
        placeholders(attribute.parts, "attribute", (text) => encodeAttribute(text, quote));
        found.splice(
          before,
          Infinity,
          ...found.slice(before).filter(({ path }) => !inside.has(path.split(".")[0]!)),
        );
      }
    }
    for (const child of element.children)
      if (child.kind === "element") visit(child, inside);
      else {
        const before = found.length;
        placeholders(child.parts, "text", encodeText);
        found.splice(
          before,
          Infinity,
          ...found.slice(before).filter(({ path }) => !inside.has(path.split(".")[0]!)),
        );
      }
  };
  for (const element of top) visit(element, new Set());
  return found;
};

/** What each row of every list of a section reads, by the path of the list. */
const rowFields = (
  source: string,
  elements: readonly HtmlElement[],
): ReadonlyMap<string, readonly string[]> => {
  const lists = new Map<string, readonly string[]>();
  for (const element of elements) {
    const each = element.attributes.find(({ name }) => name === "data-each");
    const loop =
      each === undefined ? null : EACH.exec(source.slice(each.valueStart, each.valueEnd).trim());
    if (loop === null) continue;
    const inside = source.slice(element.start, element.end);
    const fields = [...inside.matchAll(new RegExp(`\\b${loop[1]}\\.([A-Za-z_][\\w.-]*)`, "g"))].map(
      ([, field]) => field!,
    );
    lists.set(loop[2]!, [...new Set([...(lists.get(loop[2]!) ?? []), ...fields])].toSorted());
  }
  return lists;
};

const rowVariables = (source: string, file: string, range: SourceRange): ReadonlySet<string> =>
  new Set(
    elementsOf(parseHtml(file, source).children)
      .filter(({ start, end }) => start < range.start && range.end <= end)
      .flatMap(({ attributes }) =>
        attributes
          .filter(({ name }) => name === "data-each")
          .flatMap(
            (each) => EACH.exec(source.slice(each.valueStart, each.valueEnd).trim())?.[1] ?? [],
          ),
      ),
  );

const scopeOf = (path: string, rows: ReadonlySet<string>): SectionInput["scope"] => {
  const root = path.split(".")[0]!;
  if (rows.has(root)) return "row";
  return root === "view" ? "computed" : root === "strings" ? "translation" : undefined;
};

// ── Styles ────────────────────────────────────────────────────────────────────

const styleSources = ({ files, trace }: SectionProject): readonly (readonly [string, string])[] => [
  ...Object.entries(files).filter(([path]) => path.endsWith(".css")),
  ...parseHtml(trace.entry, files[trace.entry] ?? "")
    .children.flatMap((node) => (node.kind === "element" ? elementsOf([node]) : []))
    .filter(({ tag }) => tag === "style")
    .map((element, index): readonly [string, string] => {
      const css = files[trace.entry]!.slice(element.openEnd, element.contentEnd ?? element.openEnd);
      const media = element.attributes.find(({ name }) => name === "media");
      const query = media === undefined ? "" : (literalOf(media) ?? "");
      return [`${trace.entry}?${index}`, query === "" ? css : `@media ${query} { ${css} }`];
    }),
];

const selectorClasses = (node: CssNode): readonly string[] => {
  const names: string[] = [];
  walk(node, (part) => {
    if (part.type === "ClassSelector") names.push(part.name);
  });
  return names;
};

/**
 * A selector as it reads inside the section. An ancestor outside it is left behind; the class it
 * ends in is repeated in its place, so the rule keeps its weight against the destination's.
 */
const localSelector = (selector: CssNode, used: ReadonlySet<string>): string | undefined => {
  if (selector.type !== "Selector") return undefined;
  const compounds: CssNode[][] = [[]];
  const joins: string[] = [];
  for (const part of selector.children)
    if (part.type === "Combinator") {
      joins.push(part.name.trim());
      compounds.push([]);
    } else compounds.at(-1)!.push(part);
  const known = compounds.map((compound) =>
    compound.flatMap(selectorClasses).every((name) => used.has(name)),
  );
  const subject = compounds.at(-1)!;
  const named = subject.flatMap(selectorClasses);
  if (
    !known.at(-1) ||
    !compounds
      .flat()
      .flatMap(selectorClasses)
      .some((name) => used.has(name))
  )
    return undefined;
  const from = known.lastIndexOf(false) + 1;
  // Without a class of its own, what the rule meant depends on what it was inside of.
  if (from > 0 && compounds.slice(from).flat().flatMap(selectorClasses).length === 0)
    return undefined;
  const text = compounds
    .slice(from)
    .map((compound, index) => {
      const join = index === 0 ? "" : joins[from + index - 1]!;
      return `${index === 0 ? "" : join === "" ? " " : ` ${join} `}${compound.map((part) => generate(part)).join("")}`;
    })
    .join("");
  return `${text}${from > 0 && named[0] !== undefined ? `.${named[0]}`.repeat(from) : ""}`;
};

interface CarriedRule {
  readonly classes: readonly string[];
  readonly css: string;
}

const rulesFor = (
  sources: readonly (readonly [string, string])[],
  used: ReadonlySet<string>,
): readonly CarriedRule[] => {
  const rules: CarriedRule[] = [];
  const read = (nodes: Iterable<CssNode>, wrap: (css: string) => string, path: string): void => {
    for (const node of nodes) {
      if (
        node.type === "Atrule" &&
        node.block !== null &&
        ["media", "supports"].includes(node.name)
      ) {
        const prelude = node.prelude === null ? "" : generate(node.prelude);
        read(node.block.children, (css) => wrap(`@${node.name} ${prelude} { ${css} }`), path);
      } else if (node.type === "Rule") rule(node, wrap, path);
    }
  };
  const rule = (node: Rule, wrap: (css: string) => string, path: string): void => {
    if (node.prelude.type !== "SelectorList") return;
    const selectors = [...node.prelude.children].flatMap(
      (selector) => localSelector(selector, used) ?? [],
    );
    if (selectors.length === 0) return;
    walk(node.block, (part) => {
      if (part.type !== "Url" || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(part.value)) return;
      const target = resolveFromDirectory(projectDirectory(path), part.value);
      if (target !== undefined) part.value = `/${target}`;
    });
    const body = [...node.block.children].map((part) => generate(part)).join("; ");
    rules.push({
      classes: [
        ...new Set(
          selectors.flatMap((text) => [...text.matchAll(/\.([\w-]+)/g)].map(([, name]) => name!)),
        ),
      ],
      css: wrap(`${selectors.join(", ")} { ${body}; }`),
    });
  };
  for (const [path, source] of sources) {
    const sheet = parse(source, { parseCustomProperty: false });
    if (sheet.type === "StyleSheet") read(sheet.children, (css) => css, path);
  }
  return rules;
};

const STANDARD_THEME: ReadonlySet<string> = new Set([
  ...THEME_COLORS.map((name) => `--color-${name}`),
  ...THEME_TOKENS,
]);

/** Every variable a project's `@theme` blocks set. */
const themeVariables = (project: SectionProject): ReadonlySet<string> => {
  const names = new Set<string>();
  const sheets = Object.entries(project.files)
    .filter(([path]) => path.endsWith(".css"))
    .map(([, css]) => css);
  for (const css of [...sheets, project.brandCss ?? ""])
    walk(parse(css, { parseCustomProperty: false }), {
      visit: "Atrule",
      enter: (node) => {
        if (node.name !== "theme" || node.block === null) return;
        for (const item of node.block.children)
          if (item.type === "Declaration") names.add(item.property);
      },
    });
  return names;
};

/** The project's own theme variables that a section's utilities and rules read. */
const themeReads = (
  project: SectionProject,
  classes: ReadonlySet<string>,
  css: string,
): readonly string[] =>
  [...themeVariables(project)]
    .filter((name) => {
      if (STANDARD_THEME.has(name)) return false;
      const token = /^--(?:color|font|text|radius|shadow|leading|tracking)-(.+)$/.exec(name)?.[1];
      return (
        css.includes(`var(${name})`) ||
        (token !== undefined &&
          [...classes].some((item) => item.replace(/\/\d+$/, "").endsWith(`-${token}`)))
      );
    })
    .toSorted();

// ── Images ────────────────────────────────────────────────────────────────────

/** Attributes whose whole value names an image of the project, with the path it names. */
const imagesIn = (
  elements: readonly HtmlElement[],
  directory: string,
): readonly { readonly attribute: HtmlAttribute; readonly path: string }[] =>
  elements.flatMap(({ attributes }) =>
    attributes.flatMap((attribute) => {
      const value = ["src", "background"].includes(attribute.name)
        ? literalOf(attribute)
        : undefined;
      if (value === undefined || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(value)) return [];
      const path = resolveFromDirectory(directory, value);
      return path === undefined || !isAssetPath(path) ? [] : [{ attribute, path }];
    }),
  );

const rewrite = (
  source: string,
  edits: readonly { readonly start: number; readonly end: number; readonly after: string }[],
): string =>
  edits
    .toSorted((left, right) => right.start - left.start)
    .reduce(
      (text, { start, end, after }) => text.slice(0, start) + after + text.slice(end),
      source,
    );

const relativePath = (from: string, to: string): string => {
  const [here, there] = [projectDirectory(from).split("/").filter(Boolean), to.split("/")];
  let shared = 0;
  while (shared < here.length && here[shared] === there[shared]) shared += 1;
  const up = "../".repeat(here.length - shared);
  return `${up === "" ? "./" : up}${there.slice(shared).join("/")}`;
};

const cssImages = (css: string): readonly string[] =>
  [...css.matchAll(/url\((["']?)\/([^"')]+)\1\)/g)].map(([, , path]) => path!);

// ── Taking a section out ──────────────────────────────────────────────────────

const readFragment = (
  source: string,
): { readonly elements: readonly HtmlElement[]; readonly top: readonly HtmlElement[] } => {
  const { children } = parseHtml(FRAGMENT, source);
  return {
    elements: elementsOf(children),
    top: children.filter((node): node is HtmlElement => node.kind === "element"),
  };
};

/** The components a fragment uses, with the ones those use, or the tag that has no file. */
const componentsOf = (
  elements: readonly HtmlElement[],
  files: Readonly<Record<string, string>>,
): { readonly paths: readonly string[] } | { readonly missing: string } => {
  const paths = new Set<string>();
  const queue = [...elements];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (!isComponentTag(next.tag)) continue;
    const path = componentPath(next.tag);
    if (paths.has(path)) continue;
    const source = files[path];
    if (source === undefined) {
      if (isBrandTag(next.tag)) continue;
      return { missing: next.tag };
    }
    paths.add(path);
    queue.push(...elementsOf(parseHtml(path, source).children));
  }
  return { paths: [...paths].toSorted() };
};

/** Take an authored section out of a message with everything it needs to stand in another. */
export const extractSection = (
  project: SectionProject & { readonly file: string; readonly range: SourceRange },
): SectionExtraction => {
  const refuse = (reason: string): SectionExtraction => ({ ok: false, reason });
  const { files, assets, trace, file, range } = project;
  const source = files[file];
  const element = source === undefined ? undefined : sectionElement(source, file, range);
  if (source === undefined || element === undefined)
    return refuse("Select this section again. Its source changed.");
  const indent = lineIndent(source, element.start);
  const raw = source
    .slice(element.start, element.end)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line, index) => (index > 0 && line.startsWith(indent) ? line.slice(indent.length) : line))
    .join("\n");
  const problem = unsafe(raw, FRAGMENT);
  if (problem !== undefined) return refuse(problem);
  const own = readFragment(raw);
  if (own.elements.some(({ tag }) => tag === "slot"))
    return refuse("This is the layout around a message's content. Save a section inside it.");
  const used = componentsOf(own.elements, files);
  if ("missing" in used) return refuse(`<${used.missing}> has no file in components.`);
  const components = used.paths.map((path) => ({ path, source: files[path]! }));
  for (const component of components) {
    const found = unsafe(component.source, component.path);
    if (found !== undefined) return refuse(`${component.path}: ${found}`);
  }
  const reads = readsOf(raw, own.top);
  if (reads.some(({ path }) => path.split(".")[0] === "props"))
    return refuse(`This part shows what ${file} is given. Save it from the message that uses it.`);
  const rows = rowVariables(source, file, element);
  const lists = rowFields(raw, own.elements);
  const inputs = [...new Set(reads.map(({ path }) => path))]
    .toSorted()
    .map((path): SectionInput => {
      const scope = scopeOf(path, rows);
      const type = trace.declared?.fields.find((field) => field.path === path)?.type;
      const fields = lists.get(path);
      return {
        path,
        uses: [...new Set(reads.filter((read) => read.path === path).map(({ use }) => use))],
        ...(scope === undefined ? {} : { scope }),
        ...(type === undefined ? {} : { type }),
        ...(fields === undefined ? {} : { fields }),
      };
    });
  const all = [
    ...own.elements,
    ...components.flatMap((item) => elementsOf(parseHtml(item.path, item.source).children)),
  ];
  const classes = new Set(classesIn(all));
  const css = rulesFor(styleSources(project), classes)
    .map((rule) => rule.css)
    .join("\n");
  const images = imagesIn(own.elements, projectDirectory(file));
  const named = [
    ...images.map(({ path }) => path),
    ...components.flatMap((item) =>
      imagesIn(elementsOf(parseHtml(item.path, item.source).children), "components").map(
        ({ path }) => path,
      ),
    ),
    ...cssImages(css),
  ];
  const lost = named.find((path) => !Object.hasOwn(assets, path));
  if (lost !== undefined) return refuse(`${lost} is not in the project.`);
  return {
    ok: true,
    section: {
      version: 1,
      markup: rewrite(
        raw,
        images.map(({ attribute, path }) => ({
          start: attribute.start,
          end: attribute.end,
          after: `${attribute.name}="/${encodeAttribute(path, '"')}"`,
        })),
      ),
      inputs,
      components,
      css,
      theme: themeReads(project, classes, css),
      assets: [...new Set(named)].toSorted().map((path) => ({ path, digest: assets[path]! })),
    },
  };
};

// ── Putting a section in ──────────────────────────────────────────────────────

/** The paths a message reads or declares, `*` for any row. */
const knownPaths = ({ values, declared }: TemplateTrace): ReadonlySet<string> => {
  const full = [
    ...values.flatMap(({ input, computed }) =>
      input === undefined || computed !== undefined ? [] : [input],
    ),
    ...(declared?.fields.map(({ path }) => path) ?? []),
  ];
  return new Set(
    full.flatMap((path) => [
      path,
      ...(path.includes(".*") ? [path.slice(0, path.indexOf(".*"))] : []),
    ]),
  );
};

const isSupplied = (input: SectionInput, known: ReadonlySet<string>): boolean =>
  input.scope === undefined &&
  known.has(input.path) &&
  (input.fields ?? []).every((field) => known.has(`${input.path}.*.${field}`));

/** A name of the same shape that nothing holds yet: `primary-button-2`. */
const freeName = (name: string, taken: (name: string) => boolean): string => {
  let index = 2;
  while (taken(`${name}-${index}`)) index += 1;
  return `${name}-${index}`;
};

const renameClasses = (source: string, file: string, names: ReadonlyMap<string, string>): string =>
  rewrite(
    source,
    elementsOf(parseHtml(file, source).children).flatMap(({ attributes }) =>
      attributes
        .filter(({ name }) => name === "class")
        .flatMap(({ valueStart, valueEnd }) =>
          [...source.slice(valueStart, valueEnd).matchAll(/[^\s{}]+/g)].flatMap(
            ({ 0: word, index }) => {
              const after = names.get(word);
              const start = valueStart + index;
              return after === undefined ? [] : [{ start, end: start + word.length, after }];
            },
          ),
        ),
    ),
  );

const renameTags = (source: string, file: string, names: ReadonlyMap<string, string>): string =>
  rewrite(
    source,
    elementsOf(parseHtml(file, source).children).flatMap((element) => {
      const after = names.get(element.tag);
      if (after === undefined) return [];
      const open = element.start + 1;
      const close = source.lastIndexOf("</", element.end) + 2;
      return [
        { start: open, end: open + element.tag.length, after },
        ...(close > element.openEnd
          ? [{ start: close, end: close + element.tag.length, after }]
          : []),
      ];
    }),
  );

const renameImages = (
  source: string,
  file: string,
  directory: string,
  name: (path: string) => string | undefined,
): string =>
  rewrite(
    source,
    imagesIn(elementsOf(parseHtml(file, source).children), directory).flatMap(
      ({ attribute, path }) => {
        const after = name(path);
        return after === undefined
          ? []
          : [
              {
                start: attribute.start,
                end: attribute.end,
                after: `${attribute.name}="${encodeAttribute(after, '"')}"`,
              },
            ];
      },
    ),
  );

/** Where a message keeps its own styles: after what describes it, or at the end of its last block. */
const styleEdit = (source: string, file: string, css: string): SourceReplacement => {
  const top = parseHtml(file, source).children.filter(
    (node): node is HtmlElement => node.kind === "element",
  );
  const html = top.find(({ tag }) => tag === "html");
  const inside =
    html?.children.filter((node): node is HtmlElement => node.kind === "element") ?? top;
  const head = inside.find(({ tag }) => tag === "head");
  const candidates =
    head?.children.filter((node): node is HtmlElement => node.kind === "element") ?? inside;
  const block = candidates.findLast(
    ({ tag, attributes }) => tag === "style" && attributes.length === 0,
  );
  if (block?.contentEnd != null) {
    const at = block.contentEnd;
    return { start: at, end: at, before: "", after: `${css}\n` };
  }
  const style = `<style>\n${css}\n</style>`;
  const last = candidates.findLast(({ tag }) => ["title", "meta", "link", "style"].includes(tag));
  const at = last?.end ?? head?.openEnd ?? 0;
  return { start: at, end: at, before: "", after: at === 0 ? `${style}\n` : `\n${style}` };
};

/** Why a section someone stored cannot be trusted to be one. */
const malformed = (section: PortableSection): string | undefined => {
  const component = section.components.find(({ path }) => !COMPONENT_PATH.test(path));
  if (component !== undefined) return `${component.path} is not a component.`;
  const asset = section.assets.find(
    ({ path }) =>
      !isAssetPath(path) || resolveFromDirectory("", path) !== path || /(?:^|\/)\./.test(path),
  );
  if (asset !== undefined) return `${asset.path} is not an image of a project.`;
  if (/<\/?style|@import|expression\s*\(/i.test(section.css))
    return "Its styles hold something a message cannot carry.";
  const known = new Set(section.assets.map(({ path }) => path));
  const outside = [...section.css.matchAll(/url\((["']?)([^"')]*)\1\)/g)].find(
    ([, , url]) => !known.has(url!.replace(/^\//, "")),
  );
  if (outside !== undefined) return "Its styles load something from outside the project.";
  return [{ path: FRAGMENT, source: section.markup }, ...section.components]
    .map(({ path, source }) => unsafe(source, path))
    .find((reason) => reason !== undefined);
};

/**
 * Plan the exact edit that puts a section beside an element of a message. The project keeps every
 * file it has: a component, style or image that is already there is used, and one of the same name
 * that differs is added under another.
 */
export const planSection = (
  section: PortableSection,
  at: SectionProject & {
    readonly file: string;
    readonly beside: SourceRange;
    readonly side: "before" | "after";
    /** Where each field of the section comes from here, by its path in the section. */
    readonly inputs?: Readonly<Record<string, SectionValue>> | undefined;
  },
): SectionPlan => {
  const refuse = (reason: string): SectionPlan => ({ ok: false, kind: "refused", reason });
  const { files, assets, trace, file, beside, side } = at;
  const source = files[file];
  if (source === undefined || sectionElement(source, file, beside) === undefined)
    return refuse("Select the place again. Its source changed.");
  const problem = malformed(section);
  if (problem !== undefined) return refuse(problem);

  // What the markup reads decides, not what a stored list claims.
  const own = readFragment(section.markup);
  if (own.top.length !== 1) return refuse("A section is one element.");
  const used = componentsOf(
    own.elements,
    Object.fromEntries(section.components.map((item) => [item.path, item.source])),
  );
  if ("missing" in used) return refuse(`The section came without its <${used.missing}>.`);
  const reads = readsOf(section.markup, own.top);
  const lists = rowFields(section.markup, own.elements);
  const known = knownPaths(trace);
  const needed = [...new Set(reads.map(({ path }) => path))].map((path): SectionInput => {
    const stated = section.inputs.find((input) => input.path === path);
    const scope = scopeOf(path, new Set()) ?? stated?.scope;
    const fields = lists.get(path);
    return {
      path,
      uses: [...new Set(reads.filter((read) => read.path === path).map(({ use }) => use))],
      ...(scope === undefined ? {} : { scope }),
      ...(stated?.type === undefined ? {} : { type: stated.type }),
      ...(fields === undefined ? {} : { fields }),
    };
  });
  const mapping = new Map(Object.entries(at.inputs ?? {}));
  const missing = needed.filter((input) => {
    const value = mapping.get(input.path);
    if (value === undefined) return !isSupplied(input, known);
    return "text" in value
      ? input.uses.some((use) => use === "condition" || use === "list")
      : !isInputPath(value.path);
  });
  if (missing.length > 0) return { ok: false, kind: "inputs", missing };
  let markup = rewrite(
    section.markup,
    reads.flatMap((read) => {
      const value = mapping.get(read.path);
      return value === undefined
        ? []
        : [{ start: read.start, end: read.end, after: read.write(value) }];
    }),
  );

  // Styles: a class that means the same here is used, and one that differs travels under a new name.
  const carried = new Set(
    classesIn([
      ...own.elements,
      ...section.components.flatMap((item) =>
        elementsOf(parseHtml(item.path, item.source).children),
      ),
    ]),
  );
  const incoming = rulesFor([["/", section.css]], carried);
  const present = rulesFor(styleSources(at), carried);
  const about = (rules: readonly CarriedRule[], name: string): string =>
    rules
      .filter(({ classes }) => classes.includes(name))
      .map(({ css }) => css)
      .toSorted()
      .join("\n");
  const everywhere = new Set(
    styleSources(at).flatMap(([, css]) =>
      [...css.matchAll(/\.([\w-]+)/g)].map(([, name]) => name!),
    ),
  );
  const classNames = new Map<string, string>();
  for (const name of new Set(incoming.flatMap(({ classes }) => classes)))
    if (everywhere.has(name) && about(incoming, name) !== about(present, name))
      classNames.set(
        name,
        freeName(name, (other) => everywhere.has(other) || carried.has(other)),
      );

  // Images: the same bytes at the same path are there already.
  const imageNames = new Map<string, string>();
  const copies: { readonly from: string; readonly to: string }[] = [];
  for (const { path, digest } of section.assets) {
    const same =
      assets[path] === digest
        ? path
        : Object.entries(assets).find(([, other]) => other === digest)?.[0];
    const dot = path.lastIndexOf(".");
    const to =
      same ??
      (Object.hasOwn(assets, path)
        ? `${freeName(path.slice(0, dot), (name) => Object.hasOwn(assets, name + path.slice(dot)))}${path.slice(dot)}`
        : path);
    if (to !== path) imageNames.set(path, to);
    if (same === undefined) copies.push({ from: path, to });
  }

  // Components: the same source is there already once its own classes and images are settled.
  const settled = section.components.map((item) => ({
    path: item.path,
    tag: COMPONENT_PATH.exec(item.path)![1]!,
    source: renameImages(
      renameClasses(item.source, item.path, classNames),
      item.path,
      "components",
      (path) => {
        const to = imageNames.get(path);
        return to === undefined ? undefined : relativePath(item.path, to);
      },
    ),
  }));
  const tagNames = new Map<string, string>();
  // A renamed component changes the ones that use it, until none is left to rename.
  for (let changed = true; changed;) {
    changed = false;
    for (const { path, tag, source: text } of settled) {
      const here = files[path];
      if (tagNames.has(tag) || here === undefined || here === renameTags(text, path, tagNames))
        continue;
      tagNames.set(
        tag,
        freeName(tag, (name) => Object.hasOwn(files, componentPath(name))),
      );
      changed = true;
    }
  }
  const adds = settled.flatMap(({ path, tag, source: text }) => {
    const to = componentPath(tagNames.get(tag) ?? tag);
    return Object.hasOwn(files, to)
      ? []
      : [{ file: to, content: renameTags(text, path, tagNames) }];
  });

  markup = renameTags(renameClasses(markup, FRAGMENT, classNames), FRAGMENT, tagNames);
  markup = renameImages(markup, FRAGMENT, projectDirectory(FRAGMENT), (path) =>
    relativePath(file, imageNames.get(path) ?? path),
  );

  const css = incoming
    .filter(({ classes }) => classes.some((name) => classNames.has(name) || !everywhere.has(name)))
    .map((rule) =>
      rule.css
        .replace(/\.([\w-]+)/g, (whole, name: string) =>
          classNames.has(name) ? `.${classNames.get(name)}` : whole,
        )
        .replace(
          /url\((["']?)\/([^"')]+)\1\)/g,
          (_, quote: string, path: string) =>
            `url(${quote}${relativePath(trace.entry, imageNames.get(path) ?? path)}${quote})`,
        ),
    )
    .join("\n");
  if (css !== "" && file !== trace.entry)
    return refuse(
      "This section brings its own styles, so it goes into a message, not a component.",
    );

  const replacements = [
    ...(css === "" ? [] : [styleEdit(source, file, css)]),
    ...insertBeside(source, beside, side, markup),
  ];
  const result = {
    ...files,
    ...Object.fromEntries(adds.map((item) => [item.file, item.content])),
    [file]: rewrite(source, replacements),
  };
  const [error] = [
    ...introducedErrors(
      checkTemplate(files, { entry: file }),
      checkTemplate(result, { entry: file }),
    ),
    ...adds.flatMap((item) =>
      checkTemplate(result, { entry: item.file }).filter(({ severity }) => severity === "error"),
    ),
  ];
  if (error !== undefined)
    return refuse(`${error.message}${error.fix === undefined ? "" : ` ${error.fix}`}`);
  const set = themeVariables(at);
  return {
    ok: true,
    file,
    replacements,
    adds,
    assets: copies,
    missingTheme: section.theme.filter((name) => !set.has(name)),
  };
};
