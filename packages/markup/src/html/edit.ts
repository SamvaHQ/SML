import type {
  AttributeState,
  ChannelEditResult,
  ChannelSegment,
  SmsChannelForm,
  SmsEdit,
  WhatsAppButtonKind,
  WhatsAppButtonRow,
  WhatsAppChannelForm,
  WhatsAppEdit,
} from "../channel-edit";
import { WHATSAPP_CATEGORIES } from "../channel-specs";
import { buildLineMap } from "../diagnostic-model";
import type { SourceElement, SourceProperty, SourceRange, SourceReplacement } from "../source-edit";
import type { JsxSourceLocation } from "../source-locations";
import { METADATA_TAGS, SHELL_TAGS } from "./document";
import { STRUCTURAL } from "./lower";
import {
  blankNode,
  elementsOf,
  literalOf,
  parseHtml,
  plainText,
  readParts,
  type HtmlAttribute,
  type HtmlElement,
  type HtmlNode,
  type ValuePart,
} from "./parse";

// The exact edits of an HTML or text entry: read an element or a channel form out of the authored
// file, and write one change back over the characters it is about. Everything else in the file,
// its entities, quotes and line endings included, stays as the author typed it.

/** Whether an edit reads this file as HTML or plain text rather than as TSX. */
export const isMarkupFile = (file: string | undefined): file is string =>
  file !== undefined && /\.(?:html|txt)$/.test(file);

/** Why an HTML file cannot be edited in place: reading it drops part of what it holds. */
export const damageIn = (source: string, file: string): string | undefined => {
  const finding = file.endsWith(".html") ? parseHtml(file, source).damage[0]?.finding : undefined;
  return finding === undefined ? undefined : `${finding.message} ${finding.fix}`;
};

/** Literal text as HTML source: nothing in it can open a tag, an entity or a placeholder. */
export const encodeText = (value: string): string =>
  value
    .replace(/&(?=[#a-z0-9])/gi, "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll("\u00A0", "&nbsp;")
    .replaceAll("{{", "&#123;&#123;")
    .replaceAll("}}", "&#125;&#125;");

/** Literal text as the inside of a quoted attribute. */
export const encodeAttribute = (value: string, quote: string): string =>
  encodeText(value).replaceAll(quote, quote === '"' ? "&quot;" : "&#39;");

/** Encoded text beside a placeholder, where a lone brace would read as part of its braces. */
export const besidePlaceholder = (encoded: string): string =>
  encoded.replace(/^\}/, "&#125;").replace(/\{$/, "&#123;");

/** Whether an element is part of what the message shows, and so can move, be copied or go. */
const isContent = (element: HtmlElement): boolean =>
  !METADATA_TAGS.has(element.tag) && !SHELL_TAGS.has(element.tag) && element.tag !== "style";

/** The characters around an attribute value, or `undefined` for an unquoted one. */
const quoteBefore = (source: string, start: number): string | undefined => {
  const character = source[start - 1];
  return character === '"' || character === "'" ? character : undefined;
};

/** Replace an attribute's value inside the quotes it already has. */
export const attributeReplacement = (
  source: string,
  range: SourceRange,
  value: string,
): SourceReplacement => {
  const quote = quoteBefore(source, range.start);
  return {
    start: range.start,
    end: range.end,
    before: source.slice(range.start, range.end),
    after: quote === undefined ? `"${encodeAttribute(value, '"')}"` : encodeAttribute(value, quote),
  };
};

/**
 * Replace the literal text of an attribute, which is the whole value or what stands beside its
 * placeholders. Undefined when the range is not inside an attribute's value.
 */
export const attributeTextReplacement = (
  source: string,
  file: string,
  range: SourceRange,
  value: string,
): SourceReplacement | undefined => {
  const attribute = elementsOf(parseHtml(file, source).children)
    .flatMap(({ attributes }) => attributes)
    .find(
      ({ hasValue, valueStart, valueEnd }) =>
        hasValue && valueStart <= range.start && range.end <= valueEnd,
    );
  if (attribute === undefined) return undefined;
  const { valueStart, valueEnd } = attribute;
  if (range.start === valueStart && range.end === valueEnd)
    return attributeReplacement(source, range, value);
  const quote = quoteBefore(source, valueStart);
  const text = besidePlaceholder(encodeAttribute(value, quote ?? '"'));
  if (quote !== undefined)
    return { ...range, before: source.slice(range.start, range.end), after: text };
  // A value without quotes ends at the first space, so quotes go around all of its parts.
  return {
    start: valueStart,
    end: valueEnd,
    before: source.slice(valueStart, valueEnd),
    after: `"${source.slice(valueStart, range.start)}${text}${source.slice(range.end, valueEnd)}"`,
  };
};

/** Text as a browser lays it out. A no-break space is part of the text, not of the layout. */
const collapse = (text: string): string => text.replace(/[ \t\n\f\r]+/g, " ").replace(/^ | $/g, "");

const attributeProperty = (attribute: HtmlAttribute): SourceProperty | undefined => {
  if (!attribute.hasValue) return undefined;
  const range = { start: attribute.valueStart, end: attribute.valueEnd };
  const literal = literalOf(attribute);
  if (attribute.name.startsWith("data-bind-") && literal !== undefined)
    return {
      name: attribute.name.slice("data-bind-".length),
      kind: "binding",
      value: literal,
      literalType: "string",
      ...range,
      syntax: "html-binding",
    };
  return {
    name: attribute.name === "class" ? "className" : attribute.name,
    kind: literal === undefined ? "computed" : "literal",
    value:
      literal ??
      attribute.parts
        .map((part) => (part.kind === "text" ? part.text : `{{ ${part.path} }}`))
        .join(""),
    literalType: "string",
    ...range,
    syntax: "html-attribute",
  };
};

/** The component calls in a file, each as its tag, the props it passes and whether it holds content. */
const callsIn = (
  nodes: readonly HtmlNode[],
): readonly { tag: string; props: string; filled: boolean }[] =>
  nodes.flatMap((node) => {
    if (node.kind !== "element") return [];
    const inside = callsIn(node.children);
    if (!node.tag.includes("-") || node.tag.startsWith("wa-")) return inside;
    const props = node.attributes
      .map(({ name }) => name.replace(/^data-bind-/, ""))
      .filter((name) => !STRUCTURAL.has(name))
      .toSorted()
      .join(" ");
    return [{ tag: node.tag, props, filled: !node.children.every(blankNode) }, ...inside];
  });

/**
 * Why an edit cannot be judged without a component's file: it passes a prop, or puts content, that
 * no call of the component in this file does yet. The file decides which props and whether content
 * a component takes, so an edit that only it could vouch for is refused.
 */
export const unseenUse = (
  before: string,
  after: string,
  file: string,
  files: Readonly<Record<string, string>>,
): string | undefined => {
  if (!file.endsWith(".html")) return undefined;
  const known = callsIn(parseHtml(file, before).children);
  const path = (tag: string) => `components/${tag}.html`;
  const found = callsIn(parseHtml(file, after).children).find(({ tag, props, filled }) => {
    if (Object.hasOwn(files, path(tag))) return false;
    const same = known.filter((call) => call.tag === tag);
    return (
      !same.some((call) => call.props === props) || (filled && !same.some((call) => call.filled))
    );
  });
  return found === undefined
    ? undefined
    : `What <${found.tag}> accepts is written in ${path(found.tag)}, which is not at hand here, so this change to it cannot be checked. Make it in Source.`;
};

/**
 * The text an element holds itself: `children` when that is all it holds, and otherwise one
 * `text.<n>` for each run between its placeholders, comments and elements.
 */
const textProperties = (source: string, element: HtmlElement): readonly SourceProperty[] => {
  const shown = element.children.flatMap((node) =>
    node.kind === "element"
      ? []
      : node.parts.filter((part) => part.kind === "path" || part.text.trim() !== ""),
  );
  const alone = shown.length === 1 && element.children.every((node) => node.kind === "text");
  return shown.flatMap((part, index): SourceProperty[] => {
    // A placeholder among text is shown where it stands and changed in Source.
    if (part.kind === "path" && !alone) return [];
    const raw = source.slice(part.start, part.end);
    const [lead] = /^[ \t\n\f\r]*/.exec(raw)!;
    const [tail] = /[ \t\n\f\r]*$/.exec(raw)!;
    return [
      {
        name: alone ? "children" : `text.${index}`,
        kind: part.kind === "path" ? "binding" : "literal",
        value: part.kind === "path" ? part.path : collapse(part.text),
        literalType: "string",
        start: part.start + lead.length,
        end: part.end - tail.length,
        syntax: "html-text",
      },
    ];
  });
};

/** Resolve a source location to the HTML element that starts there. */
export const inspectHtmlElement = (
  source: string,
  file: string,
  origin: JsxSourceLocation,
): SourceElement | null => {
  if (file !== origin.fileName) return null;
  const lineStart = buildLineMap(source)[origin.lineNumber - 1];
  if (lineStart === undefined) return null;
  const offset = lineStart + origin.columnNumber - 1;
  const find = (nodes: readonly HtmlNode[]): SourceElement | null => {
    for (const [index, node] of nodes.entries()) {
      if (node.kind !== "element" || offset < node.start || offset >= node.end) continue;
      if (node.start !== offset) return find(node.children);
      const sibling = (step: 1 | -1): SourceRange | null => {
        let at = index + step;
        while (nodes[at] !== undefined && blankNode(nodes[at]!)) at += step;
        const found = nodes[at];
        return found?.kind === "element" && isContent(found)
          ? { start: found.start, end: found.end }
          : null;
      };

      return {
        start: node.start,
        end: node.end,
        contentStart: node.contentEnd === null ? null : node.openEnd,
        contentEnd: node.contentEnd,
        tag: node.tag,
        attributeInsertion: node.start + 1 + node.tag.length,
        hasSpread: false,
        properties: [
          ...node.attributes.flatMap((attribute) => attributeProperty(attribute) ?? []),
          ...textProperties(source, node),
        ],
        structural: isContent(node),
        previous: sibling(-1),
        next: sibling(1),
        language: "html",
      };
    }
    return null;
  };
  const { children, damage } = parseHtml(file, source);
  return damage.length > 0 ? null : find(children);
};

// ── Channel forms ─────────────────────────────────────────────────────────────

const refuse = (reason: string): ChannelEditResult => ({ ok: false, reason });
const replace = (source: string, range: SourceRange, after: string): ChannelEditResult => ({
  ok: true,
  edits: [
    { start: range.start, end: range.end, before: source.slice(range.start, range.end), after },
  ],
});

/**
 * The segments of a run of parts: text on both sides of everything locked, empty where none is.
 * What the parts leave out of the range, such as a comment, is locked too, so writing a text
 * segment touches that text only.
 */
const segmentsOf = (
  source: string,
  parts: readonly ValuePart[],
  range: SourceRange,
  read: (text: string) => string,
): readonly ChannelSegment[] => {
  const segments: ChannelSegment[] = [];
  let start = range.start;
  let cursor = range.start;
  let text = "";
  const lock = (from: number, to: number): void => {
    segments.push({ kind: "text", text: read(text), start, end: from });
    segments.push({ kind: "locked", summary: source.slice(from, to), start: from, end: to });
    text = "";
    start = to;
    cursor = to;
  };
  for (const part of parts) {
    if (part.end <= range.start || part.start >= range.end) continue;
    if (part.start > cursor) lock(cursor, part.start);
    if (part.kind === "path") lock(part.start, part.end);
    else {
      text += part.text;
      cursor = Math.min(part.end, range.end);
    }
  }
  if (cursor < range.end) lock(cursor, range.end);
  segments.push({ kind: "text", text: read(text), start, end: range.end });
  return segments;
};

const pathsOf = (parts: readonly ValuePart[]): readonly string[] =>
  parts.flatMap((part) => (part.kind === "path" ? [part.path] : []));

const smsParts = (
  source: string,
): { readonly parts: readonly ValuePart[]; readonly end: number } => {
  const end = source.trimEnd().length;
  return { parts: readParts(source, 0, end, plainText, () => {}), end };
};

const newlineOf = (source: string): string => (source.includes("\r\n") ? "\r\n" : "\n");

/** The form model of an `sms.txt`. */
export const readTextSms = (source: string): SmsChannelForm => {
  const { parts, end } = smsParts(source);
  return {
    category: { kind: "absent" },
    segments: segmentsOf(source, parts, { start: 0, end }, (text) => text),
    variables: [...new Set(pathsOf(parts))].toSorted(),
  };
};

export const editTextSms = (source: string, edit: SmsEdit): ChannelEditResult => {
  if (edit.kind === "category")
    return refuse("An sms.txt holds the message only. The category is chosen when it is sent.");
  const segment = readTextSms(source).segments[edit.segment];
  if (segment?.kind !== "text") return refuse("That text no longer exists.");
  if (segment.text === edit.text) return { ok: true, edits: [] };
  if (/\{\{|\}\}/.test(edit.text))
    return refuse("Double braces read the input. Add a placeholder in Source.");
  const { segments } = readTextSms(source);
  if (
    (edit.text.endsWith("{") && edit.segment < segments.length - 1) ||
    (edit.text.startsWith("}") && edit.segment > 0)
  )
    return refuse("A brace beside a placeholder joins it. Put a space between them.");
  return replace(source, segment, edit.text.replace(/\r\n?|\n/g, newlineOf(source)));
};

const BUTTON_TAGS: Readonly<Record<WhatsAppButtonKind, string>> = {
  "quick-reply": "wa-reply",
  url: "wa-url",
  phone: "wa-phone",
  "copy-code": "wa-copy-code",
};
const BUTTON_DEFAULTS: Readonly<Record<WhatsAppButtonKind, string>> = {
  "quick-reply": "Reply",
  url: "Visit site",
  phone: "Call us",
  "copy-code": "CODE",
};
const PLACEHOLDER_URL = "https://example.com";
const PLACEHOLDER_PHONE = "+15555550100";

interface WhatsAppParts {
  readonly root: HtmlElement;
  readonly find: (tag: string) => HtmlElement | undefined;
  readonly buttons: readonly { readonly element: HtmlElement; readonly kind: WhatsAppButtonKind }[];
}

const whatsappParts = (source: string, file: string): WhatsAppParts | undefined => {
  const elements = (nodes: readonly HtmlNode[]) =>
    nodes.filter((node): node is HtmlElement => node.kind === "element");
  const { children, damage } = parseHtml(file, source);
  const root = elements(children).find((element) => element.tag === "wa-template");
  if (root === undefined || damage.length > 0) return undefined;
  const parts = elements(root.children);
  const kinds = Object.keys(BUTTON_TAGS) as readonly WhatsAppButtonKind[];
  return {
    root,
    find: (tag) => parts.find((element) => element.tag === tag),
    buttons: parts.flatMap((element) => {
      const kind = kinds.find((item) => BUTTON_TAGS[item] === element.tag);
      return kind === undefined ? [] : [{ element, kind }];
    }),
  };
};

const partsOf = (element: HtmlElement): readonly ValuePart[] =>
  element.children.flatMap((node) => (node.kind === "text" ? node.parts : []));

/** Where an element's text sits, inside the whitespace that lays the file out. */
const textRange = (source: string, element: HtmlElement): SourceRange => {
  const end = element.contentEnd ?? element.openEnd;
  const raw = source.slice(element.openEnd, end);
  if (raw.trim() === "") return { start: element.openEnd, end };
  return {
    start: element.openEnd + (raw.length - raw.trimStart().length),
    end: end - (raw.length - raw.trimEnd().length),
  };
};

const elementSegments = (
  source: string,
  element: HtmlElement,
  lines: boolean,
): readonly ChannelSegment[] => {
  const range = textRange(source, element);
  const segments = segmentsOf(source, partsOf(element), range, (text) =>
    lines ? text.replace(/[ \t]*\n[ \t]*/g, "\n") : text.replace(/\s+/g, " "),
  );
  return trimEdge(source, trimEdge(source, segments, "start"), "end");
};

/**
 * Leave the layout whitespace at one end of the text, which the message drops, out of the segment
 * there. A comment shows nothing, so the text behind it is at that end too.
 */
const trimEdge = (
  source: string,
  segments: readonly ChannelSegment[],
  edge: "start" | "end",
): readonly ChannelSegment[] => {
  const trimmed = [...segments];
  const step = edge === "start" ? 1 : -1;
  for (let at = edge === "start" ? 0 : segments.length - 1; ; at += 2 * step) {
    const segment = trimmed[at];
    if (segment?.kind !== "text") return trimmed;
    const raw = source.slice(segment.start, segment.end);
    const text = edge === "start" ? segment.text.trimStart() : segment.text.trimEnd();
    trimmed[at] =
      edge === "start"
        ? { ...segment, text, start: segment.end - raw.trimStart().length }
        : { ...segment, text, end: segment.start + raw.trimEnd().length };
    const next = trimmed[at + step];
    if (text !== "" || next?.kind !== "locked" || !next.summary.startsWith("<!--")) return trimmed;
  }
};

const attributeOf = (element: HtmlElement, name: string): HtmlAttribute | undefined =>
  element.attributes.find((attribute) => attribute.name === name);

const attributeState = (source: string, element: HtmlElement, name: string): AttributeState => {
  const attribute = attributeOf(element, name);
  if (attribute === undefined) return { kind: "absent" };
  const literal = literalOf(attribute);
  return literal === undefined
    ? { kind: "expression", source: source.slice(attribute.valueStart, attribute.valueEnd) }
    : { kind: "literal", value: literal };
};

const setAttribute = (
  source: string,
  element: HtmlElement,
  name: string,
  value: string,
): ChannelEditResult => {
  const attribute = attributeOf(element, name);
  if (attribute === undefined) {
    const at = element.start + 1 + element.tag.length;
    return replace(source, { start: at, end: at }, ` ${name}="${encodeAttribute(value, '"')}"`);
  }
  if (literalOf(attribute) === undefined)
    return refuse(`\`${name}\` reads the input. Change it in Source.`);
  return attribute.hasValue
    ? {
        ok: true,
        edits: [
          attributeReplacement(
            source,
            { start: attribute.valueStart, end: attribute.valueEnd },
            value,
          ),
        ],
      }
    : replace(source, attribute, `${name}="${encodeAttribute(value, '"')}"`);
};

const lineIndent = (source: string, offset: number): string =>
  /(?:^|[\r\n])([ \t]*)[^\r\n]*$/.exec(source.slice(0, offset))?.[1] ?? "";

const writeText = (
  source: string,
  element: HtmlElement,
  lines: boolean,
  index: number,
  text: string,
): ChannelEditResult => {
  const segment = elementSegments(source, element, lines)[index];
  if (segment?.kind !== "text") return refuse("That text no longer exists.");
  if (segment.text === text) return { ok: true, edits: [] };
  const indent = `${newlineOf(source)}${lineIndent(source, segment.start)}`;
  const encoded = besidePlaceholder(encodeText(text));
  return replace(source, segment, encoded.replace(/\r\n?|\n/g, lines ? indent : " "));
};

const buttonMarkup = (
  kind: WhatsAppButtonKind,
  /** The label as HTML source. */
  label: string,
  values: { readonly url?: string; readonly phone?: string } = {},
): string => {
  const attribute =
    kind === "url"
      ? ` href="${encodeAttribute(values.url ?? PLACEHOLDER_URL, '"')}"`
      : kind === "phone"
        ? ` number="${encodeAttribute(values.phone ?? PLACEHOLDER_PHONE, '"')}"`
        : "";
  return `<${BUTTON_TAGS[kind]}${attribute}>${label}</${BUTTON_TAGS[kind]}>`;
};

/** Add an element on its own line, indented like the one beside it. */
const insertBeside = (
  source: string,
  anchor: HtmlElement,
  side: "before" | "after",
  markup: string,
): ChannelEditResult => {
  const line = `${newlineOf(source)}${lineIndent(source, anchor.start)}`;
  const at = side === "before" ? anchor.start : anchor.end;
  return replace(
    source,
    { start: at, end: at },
    side === "before" ? `${markup}${line}` : `${line}${markup}`,
  );
};

/** Remove an element and the line it alone occupies. */
const removeElement = (source: string, element: HtmlElement): ChannelEditResult => {
  const lead = /(?:\r\n|\n|\r)[ \t]*$/.exec(source.slice(0, element.start))?.[0] ?? "";
  const alone = /^[ \t]*(?:\r|\n|$)/.test(source.slice(element.end));
  return replace(
    source,
    { start: element.start - (alone ? lead.length : 0), end: element.end },
    "",
  );
};

const buttonRow = (
  source: string,
  { element, kind }: WhatsAppParts["buttons"][number],
): WhatsAppButtonRow => {
  const segments = elementSegments(source, element, false);
  const [label] = segments;
  return segments.length === 1 && label?.kind === "text"
    ? {
        kind: "editable",
        type: kind,
        text: label.text,
        url: attributeState(source, element, "href"),
        phone: attributeState(source, element, "number"),
      }
    : { kind: "locked", summary: source.slice(element.start, element.end) };
};

const FORM_TAGS: ReadonlySet<string> = new Set([
  "wa-header",
  "wa-body",
  "wa-footer",
  ...Object.values(BUTTON_TAGS),
]);

/** Whether the form can show everything the template holds: text parts, and four kinds of button. */
const fitsForm = ({ root }: WhatsAppParts): boolean =>
  root.children.every(
    (node) =>
      node.kind !== "element" ||
      (FORM_TAGS.has(node.tag) &&
        (node.tag !== "wa-header" ||
          node.attributes.every(
            (attribute) => attribute.name !== "type" || literalOf(attribute) === "text",
          ))),
  );

/**
 * The form model of a `whatsapp.html`, or undefined when it has no template to edit, is too
 * malformed to read whole, or holds a part the form would leave out.
 */
export const readHtmlWhatsApp = (source: string, file: string): WhatsAppChannelForm | undefined => {
  const parts = whatsappParts(source, file);
  const body = parts?.find("wa-body");
  if (parts === undefined || body === undefined || !fitsForm(parts)) return undefined;
  const header = parts.find("wa-header");
  const footer = parts.find("wa-footer");
  const variables = [header, body, footer, ...parts.buttons.map(({ element }) => element)].flatMap(
    (element) =>
      element === undefined
        ? []
        : [
            ...pathsOf(partsOf(element)),
            ...element.attributes.flatMap((attribute) => pathsOf(attribute.parts)),
          ],
  );
  return {
    language: attributeState(source, parts.root, "language"),
    category: attributeState(source, parts.root, "category"),
    header: header === undefined ? undefined : elementSegments(source, header, false),
    headerType: { kind: "absent" },
    body: elementSegments(source, body, true),
    footer: footer === undefined ? undefined : elementSegments(source, footer, false),
    buttons: parts.buttons.map((button) => buttonRow(source, button)),
    variables: [...new Set(variables)].toSorted(),
  };
};

export const editHtmlWhatsApp = (
  source: string,
  edit: WhatsAppEdit,
  file: string,
): ChannelEditResult => {
  const parts = whatsappParts(source, file);
  const body = parts?.find("wa-body");
  if (parts === undefined || body === undefined || !fitsForm(parts))
    return refuse(damageIn(source, file) ?? "The WhatsApp template is not editable here.");
  switch (edit.kind) {
    case "attribute":
      if (
        edit.name === "category" &&
        !(WHATSAPP_CATEGORIES as readonly string[]).includes(edit.value)
      )
        return refuse("Choose a WhatsApp category.");
      return setAttribute(source, parts.root, edit.name, edit.value);
    case "headerType":
      return refuse("An HTML WhatsApp header is text.");
    case "text": {
      const element = edit.part === "body" ? body : parts.find(`wa-${edit.part}`);
      if (element === undefined) {
        if (edit.text === "" || edit.segment !== 0) return { ok: true, edits: [] };
        const markup = `<wa-${edit.part}>${encodeText(edit.text)}</wa-${edit.part}>`;
        return insertBeside(source, body, edit.part === "header" ? "before" : "after", markup);
      }
      const single = elementSegments(source, element, false).length === 1;
      if (edit.part !== "body" && edit.text === "" && single) return removeElement(source, element);
      return writeText(source, element, edit.part === "body", edit.segment, edit.text);
    }
    case "buttonAdd":
      return insertBeside(
        source,
        parts.buttons.at(-1)?.element ?? parts.find("wa-footer") ?? body,
        "after",
        buttonMarkup(edit.type, BUTTON_DEFAULTS[edit.type]),
      );
    default:
      break;
  }
  const target = parts.buttons[edit.button];
  if (target === undefined) return refuse("That button no longer exists.");
  if (edit.kind === "buttonRemove") return removeElement(source, target.element);
  const row = buttonRow(source, target);
  if (row.kind === "locked") return refuse("That button is locked. Edit it in Source.");
  switch (edit.kind) {
    case "buttonText":
      return writeText(source, target.element, false, 0, edit.text);
    case "buttonAttribute":
      return setAttribute(
        source,
        target.element,
        edit.name === "url" ? "href" : "number",
        edit.value,
      );
    case "buttonType": {
      const { openEnd, contentEnd, attributes } = target.element;
      const kept = attributes.find(({ name }) => name !== "href" && name !== "number");
      if (kept !== undefined)
        return refuse(`Another kind of button has no \`${kept.name}\`. Change it in Source.`);
      return replace(
        source,
        target.element,
        buttonMarkup(edit.type, source.slice(openEnd, contentEnd ?? openEnd), {
          ...(row.url.kind === "literal" ? { url: row.url.value } : {}),
          ...(row.phone.kind === "literal" ? { phone: row.phone.value } : {}),
        }),
      );
    }
  }
};
