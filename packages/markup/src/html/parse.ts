import { parseFragment, Tokenizer, TokenizerMode, type Token } from "parse5";

import type { DiagnosticCode } from "../diagnostic-codes";
import { buildLineMap, lineColumn } from "../diagnostic-model";
import type { TraceSource } from "./trace";

// Reads an authored HTML file into a tree whose every node, attribute and placeholder keeps its
// exact offsets. The tokenizer is the WHATWG one; the tree is stricter than a browser's: nothing
// is moved, implied or closed on the author's behalf, because an edit writes back to these offsets.

/** A run of literal characters, or a `{{ path }}` placeholder. */
export type ValuePart =
  | { readonly kind: "text"; readonly text: string; readonly start: number; readonly end: number }
  | { readonly kind: "path"; readonly path: string; readonly start: number; readonly end: number };

export interface HtmlAttribute {
  /** Lowercase, as HTML reads it. */
  readonly name: string;
  readonly parts: readonly ValuePart[];
  /** False for `<td nowrap>`. */
  readonly hasValue: boolean;
  /** The whole attribute, name included. */
  readonly start: number;
  readonly end: number;
  /** The characters between the quotes. */
  readonly valueStart: number;
  readonly valueEnd: number;
}

export interface HtmlElement {
  readonly kind: "element";
  readonly tag: string;
  readonly attributes: readonly HtmlAttribute[];
  readonly children: readonly HtmlNode[];
  readonly start: number;
  readonly end: number;
  /** The end of the opening tag. */
  readonly openEnd: number;
  /** Where the content sits; `null` for a void element. */
  readonly contentEnd: number | null;
}

export interface HtmlText {
  readonly kind: "text";
  readonly parts: readonly ValuePart[];
  readonly start: number;
  readonly end: number;
}

export type HtmlNode = HtmlElement | HtmlText;

export interface HtmlFinding {
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly fix: string;
  readonly start: number;
  readonly end: number;
}

export interface HtmlDocument {
  readonly file: string;
  readonly source: string;
  readonly children: readonly HtmlNode[];
  readonly findings: readonly HtmlFinding[];
  readonly at: (range: { readonly start: number; readonly end: number }) => TraceSource;
}

export const VOID_TAGS: ReadonlySet<string> = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

/** Elements whose content is not markup; read as raw text so their content is never lowered. */
const RAW_TAGS: ReadonlySet<string> = new Set(["script", "style", "iframe", "noembed", "noframes"]);

/** One dotted path of plain names. A placeholder holds this and nothing else. */
export const INPUT_PATH = /^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*$/;
const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

/** Whether a written path can name an input field. */
export const isInputPath = (path: string): boolean =>
  INPUT_PATH.test(path) && !path.split(".").some((segment) => FORBIDDEN_SEGMENTS.has(segment));

const PLACEHOLDER = /\{\{([\s\S]*?)\}\}/g;

/** What a range of literal source spells. */
export type Decode = (raw: string) => string;

const newlines = (raw: string): string => raw.replace(/\r\n?/g, "\n");

export const plainText: Decode = newlines;

const htmlText: Decode = (raw) => {
  if (!raw.includes("&")) return newlines(raw);
  // The range holds no markup, so escaping a stray `<` leaves character references to decode.
  const [node] = parseFragment(`<b>${raw.replaceAll("<", "&lt;")}</b>`).childNodes;
  const [text] = node !== undefined && "childNodes" in node ? node.childNodes : [];
  return text !== undefined && "value" in text ? text.value : "";
};

const htmlAttribute =
  (quote: string): Decode =>
  (raw) => {
    if (!raw.includes("&")) return newlines(raw);
    const [node] = parseFragment(`<b a=${quote}${raw}${quote}></b>`).childNodes;
    return node !== undefined && "attrs" in node ? (node.attrs[0]?.value ?? "") : "";
  };

/** Split a source range into literal text and placeholders. */
export const readParts = (
  source: string,
  start: number,
  end: number,
  decode: Decode,
  report: (finding: HtmlFinding) => void,
): readonly ValuePart[] => {
  const raw = source.slice(start, end);
  const parts: ValuePart[] = [];
  const literal = (from: number, to: number): void => {
    if (to <= from) return;
    const text = raw.slice(from, to);
    const stray = text.search(/\{\{|\}\}/);
    if (stray >= 0)
      report({
        code: "binding-syntax",
        message: `This \`${text.slice(stray, stray + 2)}\` has no matching \`${text.slice(stray, stray + 2) === "{{" ? "}}" : "{{"}\`.`,
        fix: "Write {{ order.number }}, or &#123; and &#125; for literal braces in HTML.",
        start: start + from + stray,
        end: start + from + stray + 2,
      });
    parts.push({ kind: "text", text: decode(text), start: start + from, end: start + to });
  };
  let cursor = 0;
  for (const match of raw.matchAll(PLACEHOLDER)) {
    literal(cursor, match.index);
    cursor = match.index + match[0].length;
    const path = match[1]!.trim();
    const range = { start: start + match.index, end: start + cursor };
    if (isInputPath(path)) parts.push({ kind: "path", path, ...range });
    else
      report({
        code: "binding-syntax",
        message:
          path === ""
            ? "This placeholder is empty."
            : `\`${path}\` is not an input path; a placeholder reads one field and computes nothing.`,
        fix: "Write one dotted path such as {{ order.number }}, and send a computed value in the input.",
        ...range,
      });
  }
  literal(cursor, raw.length);
  return parts;
};

interface OpenElement {
  readonly tag: string;
  readonly attributes: readonly HtmlAttribute[];
  readonly children: HtmlNode[];
  readonly start: number;
  readonly openEnd: number;
}

/** The author's source for one file, as a tree. */
export const parseHtml = (file: string, source: string): HtmlDocument => {
  const lines = buildLineMap(source);
  const findings: HtmlFinding[] = [];
  const report = (finding: HtmlFinding): void => void findings.push(finding);
  const root: HtmlNode[] = [];
  const open: OpenElement[] = [];
  const container = (): HtmlNode[] => open.at(-1)?.children ?? root;
  // Character tokens split at whitespace and references; a run is decoded once, from its source.
  let run: { start: number; end: number } | undefined;
  const flush = (): void => {
    if (run === undefined) return;
    const { start, end } = run;
    run = undefined;
    const parts = readParts(source, start, end, htmlText, report);
    if (parts.length > 0) container().push({ kind: "text", parts, start, end });
  };
  const close = (contentEnd: number, end: number): void => {
    const element = open.pop();
    if (element === undefined) return;
    container().push({
      kind: "element",
      tag: element.tag,
      attributes: element.attributes,
      children: element.children,
      start: element.start,
      end,
      openEnd: element.openEnd,
      contentEnd,
    });
  };
  const unclosed = (element: OpenElement): void =>
    report({
      code: "html-structure",
      message: `<${element.tag}> is never closed.`,
      fix: `Add </${element.tag}> where it ends.`,
      start: element.start,
      end: element.openEnd,
    });

  const attributes = (token: Token.TagToken): readonly HtmlAttribute[] =>
    token.attrs.map((attribute): HtmlAttribute => {
      const location = token.location?.attrs?.[attribute.name];
      const start = location?.startOffset ?? token.location?.startOffset ?? 0;
      const end = location?.endOffset ?? start;
      const raw = source.slice(start, end);
      const equals = raw.indexOf("=");
      if (equals < 0)
        return {
          name: attribute.name,
          parts: [],
          hasValue: false,
          start,
          end,
          valueStart: end,
          valueEnd: end,
        };
      const lead = /^\s*/.exec(raw.slice(equals + 1))![0].length;
      const quote = /^["']/.exec(raw.slice(equals + 1 + lead))?.[0] ?? "";
      const valueStart = start + equals + 1 + lead + quote.length;
      const valueEnd = end - quote.length;
      return {
        name: attribute.name,
        parts: readParts(source, valueStart, valueEnd, htmlAttribute(quote), report),
        hasValue: true,
        start,
        end,
        valueStart,
        valueEnd,
      };
    });

  const characters = (token: Token.CharacterToken): void => {
    const location = token.location;
    if (location === null) return;
    run =
      run === undefined
        ? { start: location.startOffset, end: location.endOffset }
        : { ...run, end: location.endOffset };
  };
  const tokenizer = new Tokenizer(
    { sourceCodeLocationInfo: true },
    {
      onComment: flush,
      onDoctype: (token) => {
        flush();
        report({
          code: "html-structure",
          message: "The compiler writes the doctype and the document around the message.",
          fix: "Remove the doctype.",
          start: token.location?.startOffset ?? 0,
          end: token.location?.endOffset ?? 0,
        });
      },
      onStartTag: (token) => {
        flush();
        const start = token.location?.startOffset ?? 0;
        const openEnd = token.location?.endOffset ?? start;
        const tag = token.tagName;
        const read = attributes(token);
        if (VOID_TAGS.has(tag)) {
          container().push({
            kind: "element",
            tag,
            attributes: read,
            children: [],
            start,
            end: openEnd,
            openEnd,
            contentEnd: null,
          });
          return;
        }
        if (token.selfClosing)
          report({
            code: "html-structure",
            message: `HTML ignores the slash in <${tag}/>, so everything after it would become its content.`,
            fix: `Write <${tag}></${tag}>.`,
            start,
            end: openEnd,
          });
        open.push({ tag, attributes: read, children: [], start, openEnd });
        if (token.selfClosing) {
          close(openEnd, openEnd);
          return;
        }
        if (tag === "title" || tag === "textarea" || RAW_TAGS.has(tag)) {
          tokenizer.lastStartTagName = tag;
          tokenizer.state =
            tag === "script"
              ? TokenizerMode.SCRIPT_DATA
              : RAW_TAGS.has(tag)
                ? TokenizerMode.RAWTEXT
                : TokenizerMode.RCDATA;
        }
      },
      onEndTag: (token) => {
        flush();
        const start = token.location?.startOffset ?? 0;
        const end = token.location?.endOffset ?? start;
        const index = open.findLastIndex((element) => element.tag === token.tagName);
        if (index < 0) {
          report({
            code: "html-structure",
            message: VOID_TAGS.has(token.tagName)
              ? `<${token.tagName}> has no closing tag.`
              : `</${token.tagName}> closes nothing that is open here.`,
            fix: `Remove </${token.tagName}>, or open the element it was meant to close.`,
            start,
            end,
          });
          return;
        }
        while (open.length - 1 > index) {
          unclosed(open.at(-1)!);
          close(start, start);
        }
        close(start, end);
      },
      onEof: () => {
        flush();
        while (open.length > 0) {
          unclosed(open.at(-1)!);
          close(source.length, source.length);
        }
      },
      onCharacter: characters,
      onWhitespaceCharacter: characters,
      onNullCharacter: characters,
      onParseError: (error) => {
        if (error.code !== "duplicate-attribute") return;
        // The tokenizer reports the place just after the second name.
        const end = error.startOffset;
        const name = /[^\s"'<>/=]+$/.exec(source.slice(0, end))?.[0] ?? "";
        report({
          code: "duplicate-attribute",
          message: "This attribute is written twice, and HTML keeps only the first.",
          fix: "Keep one of them.",
          start: end - name.length,
          end,
        });
      },
    },
  );
  tokenizer.write(source, true);

  return {
    file,
    source,
    children: root,
    findings,
    at: ({ start, end }) => ({ file, start, end, ...lineColumn(lines, start) }),
  };
};

/** Every element of a tree, in document order. */
export const elementsOf = (nodes: readonly HtmlNode[]): readonly HtmlElement[] =>
  nodes.flatMap((node) => (node.kind === "element" ? [node, ...elementsOf(node.children)] : []));

/** The path of an attribute that is one placeholder and nothing else: `href="{{ props.url }}"`. */
export const pathOf = (attribute: HtmlAttribute): string | undefined => {
  const [part, ...rest] = attribute.parts;
  return part?.kind === "path" && rest.length === 0 ? part.path : undefined;
};

/** The literal value of an attribute, or `undefined` when it reads the input. */
export const literalOf = (attribute: HtmlAttribute): string | undefined =>
  attribute.parts.every((part) => part.kind === "text")
    ? attribute.parts.map((part) => (part.kind === "text" ? part.text : "")).join("")
    : undefined;
