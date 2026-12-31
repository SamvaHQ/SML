import type { SourceProposal, SourceRange, SourceReplacement } from "../source-edit";
import {
  attributeOf,
  besidePlaceholder,
  encodeAttribute,
  encodeText,
  lineIndent,
  newlineOf,
  partsOf,
  textRange,
} from "./edit";
import {
  elementsOf,
  htmlAttribute,
  htmlText,
  isInputPath,
  parseHtml,
  plainText,
  readParts,
  type HtmlAttribute,
  type HtmlElement,
  type ValuePart,
} from "./parse";

// The words of a message as one line a person edits, with each field written where it stands:
// `Hello {{ customer.firstName }}, thanks`. Reading keeps to what the source says, and writing
// touches the words that changed, so an entity or a line break elsewhere in the text stays.

/** One text or attribute of an element, as its author wrote it. */
export interface AuthoredField extends SourceRange {
  /** `text`, or the attribute a message shows: `href`, `src`, `alt`. */
  readonly id: string;
  /** The words, with a field as `{{ customer.firstName }}`. */
  readonly text: string;
  /** Why these words are edited in Source, when they are. */
  readonly refused?: string | undefined;
}

/** How a run of text is laid out: words in a line, lines that a message keeps, or every character. */
type Layout = "words" | "lines" | "exact";

interface Context {
  readonly layout: Layout;
  readonly decode: (raw: string) => string;
  readonly encode: (text: string) => string;
}

const FIELD_ATTRIBUTES = ["href", "src", "alt"] as const;

const placeholder = (path: string): string => `{{ ${path} }}`;

const reads = (parts: readonly ValuePart[]): string =>
  parts.map((part) => (part.kind === "text" ? part.text : placeholder(part.path))).join("");

const space = (raw: string, layout: Layout): string => {
  if (layout === "exact") return raw.replace(/\r\n?/g, "\n");
  return layout === "lines" && /[\r\n]/.test(raw)
    ? raw.replace(/\r\n?/g, "\n").replace(/[^\n]+/g, "")
    : " ";
};

/** A word, a placeholder or the space between them, and what it says once it is read. */
interface Token extends SourceRange {
  readonly raw: string;
  readonly says: string;
}

const PIECE = /\{\{[\s\S]*?\}\}|[ \t\n\f\r]+|[^\s{]+|\{|[^\S \t\n\f\r]/g;

const tokensOf = (
  text: string,
  { layout }: Pick<Context, "layout">,
  decode: (raw: string) => string,
): readonly Token[] =>
  [...text.matchAll(PIECE)].map(({ 0: raw, index }) => ({
    raw,
    says: raw.startsWith("{{")
      ? placeholder(raw.slice(2, -2).trim())
      : /^[ \t\n\f\r]/.test(raw)
        ? space(raw, layout)
        : decode(raw),
    start: index,
    end: index + raw.length,
  }));

const strayBrace = (text: string): boolean =>
  /\{\{|\}\}/.test(text.replace(/\{\{\s*[A-Za-z_][\w.-]*\s*\}\}/g, ""));

/** Why text cannot be written, in the words of the person typing it. */
const unreadable = (text: string): string | undefined => {
  if (strayBrace(text)) return "Double braces hold one field, as in {{ customer.firstName }}.";
  const wrong = [...text.matchAll(/\{\{([\s\S]*?)\}\}/g)].find(
    (match) => !isInputPath(match[1]!.trim()),
  );
  return wrong === undefined ? undefined : `${wrong[0]} does not name a field.`;
};

const written = (tokens: readonly Token[], { encode }: Context): string => {
  let result = "";
  let run = "";
  const flush = (): void => {
    result += besidePlaceholder(encode(run));
    run = "";
  };
  for (const token of tokens)
    if (token.raw.startsWith("{{")) {
      flush();
      result += token.says;
    } else run += token.raw;
  flush();
  return result;
};

/** Replace only the words that changed in a run of text. */
const changedWords = (
  source: string,
  range: SourceRange,
  next: string,
  context: Context,
): SourceReplacement => {
  const before = source.slice(range.start, range.end);
  const old = tokensOf(before, context, context.decode);
  const wanted = tokensOf(next, context, (raw) => raw);
  let lead = 0;
  while (lead < old.length && lead < wanted.length && old[lead]!.says === wanted[lead]!.says)
    lead += 1;
  let tail = 0;
  while (
    tail < old.length - lead &&
    tail < wanted.length - lead &&
    old.at(-1 - tail)!.says === wanted.at(-1 - tail)!.says
  )
    tail += 1;
  const start = old[lead]?.start ?? before.length;
  const end = tail === 0 ? before.length : old[old.length - tail]!.start;
  return {
    start: range.start + start,
    end: range.start + Math.max(start, end),
    before: before.slice(start, Math.max(start, end)),
    after: written(wanted.slice(lead, wanted.length - tail), context),
  };
};

const layoutOf = (element: HtmlElement): Layout =>
  element.tag === "pre" ? "exact" : element.tag === "wa-body" ? "lines" : "words";

const textContext = (source: string, element: HtmlElement, start: number): Context => {
  const layout = layoutOf(element);
  const line = `${newlineOf(source)}${layout === "lines" ? lineIndent(source, start) : ""}`;
  return {
    layout,
    decode: htmlText,
    encode: (text) => encodeText(text).replace(/\r\n?|\n/g, layout === "words" ? " " : line),
  };
};

const quoteOf = (source: string, attribute: HtmlAttribute): string => {
  const character = source[attribute.valueStart - 1];
  return character === '"' || character === "'" ? character : "";
};

const plain: Context = { layout: "exact", decode: plainText, encode: (text) => text };

/** The element whose tag starts exactly here. */
export const elementStarting = (
  source: string,
  file: string,
  { start }: Pick<SourceRange, "start">,
): HtmlElement | undefined => {
  const { children, damage } = parseHtml(file, source);
  return damage.length > 0
    ? undefined
    : elementsOf(children).find((element) => element.start === start);
};

/** Written again, braces a message shows as they are would read a field. */
const LITERAL_BRACES = "These words show double braces as they are.";

const literalBraces = (parts: ReadonlyArray<ReturnType<typeof partsOf>[number]>): boolean =>
  parts.some((part) => part.kind === "text" && /\{\{|\}\}/.test(part.text));

const textField = (source: string, element: HtmlElement): AuthoredField | undefined => {
  if (element.contentEnd === null) return undefined;
  const range = textRange(source, element);
  const parts = partsOf(element);
  const inside = element.children.find((node) => node.kind === "element");
  const text = tokensOf(
    source.slice(range.start, range.end),
    { layout: layoutOf(element) },
    htmlText,
  )
    .map(({ says }) => says)
    .join("");
  if (inside !== undefined)
    return parts.every((part) => part.kind === "text" && part.text.trim() === "")
      ? undefined
      : {
          id: "text",
          ...range,
          text: reads(parts).replace(/\s+/g, " ").trim(),
          refused: "Some of these words have a style or a link of their own.",
        };
  if (/<!--/.test(source.slice(range.start, range.end)))
    return { id: "text", ...range, text, refused: "A note in the source sits among these words." };
  if (literalBraces(parts)) return { id: "text", ...range, text, refused: LITERAL_BRACES };
  return { id: "text", ...range, text };
};

const attributeField = (element: HtmlElement, id: string): AuthoredField | undefined => {
  const bound = attributeOf(element, `data-bind-${id}`);
  if (bound !== undefined)
    return { id, start: bound.start, end: bound.end, text: placeholder(reads(bound.parts)) };
  const attribute = attributeOf(element, id);
  if (attribute === undefined) return undefined;
  const { start, end, parts } = attribute;
  const field = { id, start, end, text: reads(parts) };
  return literalBraces(parts) ? { ...field, refused: LITERAL_BRACES } : field;
};

/**
 * What the element that starts here says and points to, as its author wrote it: its text, its
 * address, its image and that image's description. A text file is one text.
 */
export const authoredFields = (
  source: string,
  file: string,
  element: Pick<SourceRange, "start">,
): readonly AuthoredField[] => {
  if (file.endsWith(".txt")) {
    const end = source.trimEnd().length;
    const parts = readParts(source, 0, end, plainText, () => {});
    return [{ id: "text", start: 0, end, text: reads(parts) }];
  }
  const found = file.endsWith(".html") ? elementStarting(source, file, element) : undefined;
  if (found === undefined) return [];
  return [
    textField(source, found),
    ...FIELD_ATTRIBUTES.map((id) => attributeField(found, id)),
  ].filter((field) => field !== undefined);
};

const refuse = (reason: string): SourceProposal => ({ ok: false, reason });

const without = (source: string, attribute: HtmlAttribute): SourceReplacement => {
  const [lead] = /\s*$/.exec(source.slice(0, attribute.start))!;
  const start = attribute.start - lead.length;
  return { start, end: attribute.end, before: source.slice(start, attribute.end), after: "" };
};

/**
 * Write an attribute whose value may read fields, or take it away with `null`. One that a
 * `data-bind-*` supplied becomes an ordinary attribute as soon as it says more than that field.
 */
export const attributeEdit = (
  source: string,
  file: string,
  element: Pick<SourceRange, "start">,
  name: string,
  value: string | null,
): SourceProposal => {
  const found = elementStarting(source, file, element);
  if (found === undefined) return refuse("Select this part again. Its source changed.");
  const bound = attributeOf(found, `data-bind-${name}`);
  const plainOne = attributeOf(found, name);
  const current = bound ?? plainOne;
  if (value === null) return { ok: true, edits: current ? [without(source, current)] : [] };
  const problem = unreadable(value);
  if (problem !== undefined) return refuse(problem);
  const path = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(value.trim())?.[1];
  if (bound !== undefined && path !== undefined)
    return {
      ok: true,
      edits: [
        {
          start: bound.valueStart,
          end: bound.valueEnd,
          before: source.slice(bound.valueStart, bound.valueEnd),
          after: path,
        },
      ],
    };
  const quote = plainOne === undefined ? '"' : quoteOf(source, plainOne) || '"';
  const encode = (text: string): string => encodeAttribute(text, quote);
  const context: Context = { layout: "exact", decode: htmlAttribute(quote), encode };
  if (bound === undefined && plainOne?.hasValue === true && quoteOf(source, plainOne) !== "")
    return {
      ok: true,
      edits: [
        changedWords(
          source,
          { start: plainOne.valueStart, end: plainOne.valueEnd },
          value,
          context,
        ),
      ],
    };
  const markup =
    path === undefined
      ? `${name}=${quote}${written(
          tokensOf(value, context, (raw) => raw),
          context,
        )}${quote}`
      : `data-bind-${name}="${path}"`;
  const at = found.start + 1 + found.tag.length;
  return {
    ok: true,
    edits: [
      current === undefined
        ? { start: at, end: at, before: "", after: ` ${markup}` }
        : {
            start: current.start,
            end: current.end,
            before: source.slice(current.start, current.end),
            after: markup,
          },
    ],
  };
};

/**
 * Write the whole text of an element or of a text file, fields included. The words that stay keep
 * the source they have. A text that holds elements of its own is refused rather than flattened.
 */
export const textEdit = (
  source: string,
  file: string,
  element: Pick<SourceRange, "start">,
  value: string,
): SourceProposal => {
  const field = authoredFields(source, file, element).find(({ id }) => id === "text");
  if (field === undefined) return refuse("This part has no words of its own.");
  if (field.refused !== undefined) return refuse(field.refused);
  const found = file.endsWith(".txt") ? undefined : elementStarting(source, file, element);
  const context = found === undefined ? plain : textContext(source, found, field.start);
  // A no-break space is a character of the text, so only layout is trimmed and collapsed.
  const laid =
    context.layout === "words"
      ? value.replace(/[ \t\n\f\r]+/g, " ")
      : value.replace(/\r\n?/g, "\n");
  const next = laid
    .replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, "")
    .replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, path: string) => placeholder(path));
  if (next === field.text) return { ok: true, edits: [] };
  const problem = unreadable(next);
  if (problem !== undefined) return refuse(problem);
  const says = (edit: SourceReplacement): boolean => {
    const result = source.slice(0, edit.start) + edit.after + source.slice(edit.end);
    return authoredFields(result, file, element).find(({ id }) => id === "text")?.text === next;
  };
  const small = changedWords(source, field, next, context);
  if (says(small)) return { ok: true, edits: [small] };
  const whole = {
    start: field.start,
    end: field.end,
    before: source.slice(field.start, field.end),
    after: written(
      tokensOf(next, context, (raw) => raw),
      context,
    ),
  };
  return says(whole)
    ? { ok: true, edits: [whole] }
    : refuse("This text cannot be written here as it is. Change it in Source.");
};

/** Show an element only when a field has a value, or always with `null`. */
export const conditionEdit = (
  source: string,
  file: string,
  element: Pick<SourceRange, "start">,
  path: string | null,
): SourceProposal => {
  const found = elementStarting(source, file, element);
  if (found === undefined) return refuse("Select this part again. Its source changed.");
  const current = attributeOf(found, "data-if");
  if (path === null) return { ok: true, edits: current ? [without(source, current)] : [] };
  if (!isInputPath(path)) return refuse(`${path} does not name a field.`);
  const at = found.start + 1 + found.tag.length;
  return {
    ok: true,
    edits: [
      current === undefined
        ? { start: at, end: at, before: "", after: ` data-if="${path}"` }
        : {
            start: current.start,
            end: current.end,
            before: source.slice(current.start, current.end),
            after: `data-if="${path}"`,
          },
    ],
  };
};
