import { parseFragment, Tokenizer, TokenizerMode, type Token } from "parse5";

import type { DiagnosticCode } from "../diagnostic-codes";
import { buildLineMap, lineColumn } from "../diagnostic-model";
import type { TraceSource } from "./trace";

// Reads an authored HTML file into a tree whose every node, attribute and placeholder keeps its
// exact offsets. The tokenizer is the WHATWG one; the tree is stricter than a browser's: nothing
// is moved, implied or closed on the author's behalf, because an edit writes back to these offsets.

/** A run of literal characters, or a `{{ path }}` placeholder. */
export type ValuePart =
  | {
      readonly kind: "text";
      readonly text: string;
      readonly start: number;
      readonly end: number;
      /** The string and the locale file that supplied it. */
      readonly translation?: { readonly name: string; readonly file: string } | undefined;
    }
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
  /** `error` when absent. */
  readonly severity?: "warning" | undefined;
  readonly start: number;
  readonly end: number;
}

/** A place where the markup is so malformed that reading it drops or misreads what was written. */
export interface HtmlDamage {
  /** The characters the tree does not account for. */
  readonly start: number;
  readonly end: number;
  readonly finding: HtmlFinding;
}

export interface HtmlDocument {
  readonly file: string;
  readonly source: string;
  /** The doctype before the content. Only a whole email document takes one. */
  readonly doctype?: { readonly start: number; readonly end: number } | undefined;
  readonly children: readonly HtmlNode[];
  readonly findings: readonly HtmlFinding[];
  /** Empty when the tree holds everything the file does. An edit refuses any other file. */
  readonly damage: readonly HtmlDamage[];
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

/** Elements the tokenizer reads as text up to their closing tag. */
const TEXT_TAGS: ReadonlySet<string> = new Set([...RAW_TAGS, "title", "textarea"]);

/** One dotted path of plain names. A placeholder holds this and nothing else. */
const INPUT_PATH = /^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*$/;
const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

/** Whether a written path can name an input field. */
export const isInputPath = (path: string): boolean =>
  INPUT_PATH.test(path) && !path.split(".").some((segment) => FORBIDDEN_SEGMENTS.has(segment));

const PLACEHOLDER = /\{\{([\s\S]*?)\}\}/g;

/** What a range of literal source spells. */
export type Decode = (raw: string) => string;

const newlines = (raw: string): string => raw.replace(/\r\n?/g, "\n");

export const plainText: Decode = newlines;

export const htmlText: Decode = (raw) => {
  if (!raw.includes("&")) return newlines(raw);
  // The range holds no markup, so escaping a stray `<` leaves character references to decode.
  const [node] = parseFragment(`<b>${raw.replaceAll("<", "&lt;")}</b>`).childNodes;
  const [text] = node !== undefined && "childNodes" in node ? node.childNodes : [];
  return text !== undefined && "value" in text ? text.value : "";
};

export const htmlAttribute =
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

/** Whether a node shows nothing: the whitespace that lays a file out. */
export const blankNode = (node: HtmlNode): boolean =>
  node.kind === "text" &&
  node.parts.every((part) => part.kind === "text" && part.text.trim() === "");

interface OpenElement {
  readonly tag: string;
  readonly attributes: readonly HtmlAttribute[];
  readonly children: HtmlNode[];
  readonly start: number;
  readonly openEnd: number;
}

/** Outlook reads the inside of one as markup; every other client, and this compiler, as a comment. */
const CONDITIONAL_COMMENT = /^<!--\[if\b[^\]]*\]>(?!<!-->)/i;
/** A comment HTML ends where it was written to end. */
const COMMENT = /^<!--(?!-?>)[\s\S]*-->$/;
/** An attribute value that ran past the end of its tag and into the next one. */
const SWALLOWED = />[\s\S]*</;

/** The author's source for one file, as a tree. */
export const parseHtml = (file: string, source: string): HtmlDocument => {
  const lines = buildLineMap(source);
  const findings: HtmlFinding[] = [];
  const report = (finding: HtmlFinding): void => void findings.push(finding);
  const damage: HtmlDamage[] = [];
  /** Report damage where it starts; `lost` is everything it affects. */
  const damaged = (
    lost: { readonly start: number; readonly end: number },
    message: string,
    fix: string,
    from = lost.start,
  ): void => {
    const [shown] = /^[^>\r\n]*>?/.exec(source.slice(from, lost.end))!;
    const finding: HtmlFinding = {
      code: "html-structure",
      message,
      fix,
      start: from,
      end: from + shown.length,
    };
    report(finding);
    damage.push({ start: lost.start, end: lost.end, finding });
  };
  /** Where the last token ended: what follows it at the end of the file was never read. */
  let read = 0;
  const rangeOf = (token: Token.Token): { readonly start: number; readonly end: number } => {
    const start = token.location?.startOffset ?? read;
    read = Math.min(token.location?.endOffset ?? start, source.length);
    return { start, end: read };
  };
  /** Where the attributes of the tag being read stop making sense, and its repeated ones. */
  let brokenAt: number | undefined;
  let duplicates: HtmlFinding[] = [];
  let unfinished = false;
  let doctype: { readonly start: number; readonly end: number } | undefined;
  const root: HtmlNode[] = [];
  const open: OpenElement[] = [];
  const container = (): HtmlNode[] => open.at(-1)?.children ?? root;
  // Character tokens split at whitespace and references; a run is decoded once, from its source.
  let run: { start: number; end: number } | undefined;
  const flush = (): void => {
    if (run === undefined) return;
    const { start, end } = run;
    run = undefined;
    // CSS holds neither references nor placeholders, and `}}` closes two of its blocks.
    const parts: readonly ValuePart[] =
      open.at(-1)?.tag === "style"
        ? [{ kind: "text", text: newlines(source.slice(start, end)), start, end }]
        : readParts(source, start, end, htmlText, report);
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
  // Damage hides the tags around it, so what looks unclosed or unopened after it may not be.
  const unclosed = (element: OpenElement): void => {
    if (damage.length > 0) return;
    report({
      code: "html-structure",
      message: `<${element.tag}> is never closed.`,
      fix: `Add </${element.tag}> where it ends.`,
      start: element.start,
      end: element.openEnd,
    });
  };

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
    const { start, end } = rangeOf(token);
    run = run === undefined ? { start, end } : { ...run, end };
  };
  const brokenTag = (token: Token.TagToken, tag: { start: number; end: number }): void => {
    const at = brokenAt ?? tag.end;
    const written = Object.values(token.location?.attrs ?? {}).filter(
      ({ startOffset }) => startOffset < at,
    );
    const from =
      written.find((item) => SWALLOWED.test(source.slice(item.startOffset, item.endOffset))) ??
      written.find((item) => item.endOffset >= at);
    damaged(
      tag,
      "HTML cannot tell where the attributes of this tag end, so it reads the text after them as more attributes.",
      'Close each quote, put a space between attributes, and end the tag with `>`: <p class="note">.',
      from?.startOffset,
    );
  };
  const tokenizer = new Tokenizer(
    { sourceCodeLocationInfo: true },
    {
      onComment: (token) => {
        flush();
        const range = rangeOf(token);
        const raw = source.slice(range.start, range.end);
        if (!raw.startsWith("<!--"))
          damaged(
            range,
            "HTML reads this as a comment, so nothing in it is shown.",
            "Remove it, or write &lt; for a literal `<`. A note is written <!-- note -->.",
          );
        else if (!/--!?>$/.test(raw))
          damaged(
            range,
            "This comment is never closed, so everything after it disappears.",
            "End the comment with `-->`.",
          );
        else if (/<!--(?!>)/.test(raw.slice(4)))
          damaged(
            range,
            "This comment holds the start of another one, and both end at the first `-->`.",
            "End the first comment with `-->` before the second one starts.",
          );
        else if (!COMMENT.test(raw))
          damaged(
            range,
            "HTML ends this comment earlier than it seems to.",
            "Write the whole comment as <!-- note -->.",
          );
        else if (CONDITIONAL_COMMENT.test(raw))
          report({
            code: "conditional-comment",
            message:
              "Only Outlook reads this comment as markup, and the message does not carry it.",
            fix: "Remove it. The compiler writes the markup Outlook needs around columns and buttons.",
            severity: "warning",
            ...range,
          });
      },
      onDoctype: (token) => {
        flush();
        const range = rangeOf(token);
        if (!source.slice(range.start, range.end).endsWith(">"))
          damaged(range, "This doctype is never finished.", "Write <!doctype html>.");
        else if (doctype !== undefined || open.length > 0 || !root.every(blankNode))
          report({
            code: "html-structure",
            message: "A doctype comes once, before everything else in the document.",
            fix: "Remove it, or move it to the first line.",
            ...range,
          });
        else doctype = range;
      },
      onStartTag: (token) => {
        flush();
        const range = rangeOf(token);
        const { start, end: openEnd } = range;
        const tag = token.tagName;
        const broken = brokenAt !== undefined;
        if (broken) brokenTag(token, range);
        else duplicates.forEach(report);
        brokenAt = undefined;
        duplicates = [];
        const written = broken ? [] : attributes(token);
        if (VOID_TAGS.has(tag)) {
          container().push({
            kind: "element",
            tag,
            attributes: written,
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
        open.push({ tag, attributes: written, children: [], start, openEnd });
        if (token.selfClosing) {
          close(openEnd, openEnd);
          return;
        }
        if (TEXT_TAGS.has(tag)) {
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
        const range = rangeOf(token);
        const { start, end } = range;
        if (token.attrs.length > 0)
          damaged(
            range,
            `A closing tag holds only its name, so what is written inside this </${token.tagName}> disappears.`,
            `Write </${token.tagName}>, and move the rest after it.`,
          );
        brokenAt = undefined;
        duplicates = [];
        const index = open.findLastIndex((element) => element.tag === token.tagName);
        if (index < 0) {
          if (damage.length > 0) return;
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
        const end = source.length;
        const raw = open.at(-1);
        if (unfinished)
          damaged(
            { start: read, end },
            "This tag is never finished, so everything from here to the end of the file disappears.",
            "Close the tag's last quote and end the tag with `>`, or write &lt; for a literal `<`.",
          );
        else if (raw !== undefined && TEXT_TAGS.has(raw.tag))
          damaged(
            { start: raw.start, end },
            `<${raw.tag}> is never closed, so the rest of the file is read as its text.`,
            `Add </${raw.tag}> where it ends.`,
          );
        while (open.length > 0) {
          unclosed(open.at(-1)!);
          close(source.length, source.length);
        }
      },
      onCharacter: characters,
      onWhitespaceCharacter: characters,
      onNullCharacter: characters,
      onParseError: ({ code, startOffset: at }) => {
        switch (code) {
          case "duplicate-attribute": {
            // The tokenizer reports the place just after the second name.
            const name = /[^\s"'<>/=]+$/.exec(source.slice(0, at))?.[0] ?? "";
            duplicates.push({
              code: "duplicate-attribute",
              message: "This attribute is written twice, and HTML keeps only the first.",
              fix: "Keep one of them.",
              start: at - name.length,
              end: at,
            });
            return;
          }
          case "missing-whitespace-between-attributes":
          case "unexpected-character-in-attribute-name":
            brokenAt ??= at;
            return;
          case "unexpected-character-in-unquoted-attribute-value":
            // An unquoted address may hold `=`; a quote or a tag in a value is a lost quote.
            if (/["'<]/.test(source.charAt(at))) brokenAt ??= at;
            return;
          case "eof-in-tag":
            unfinished = true;
            return;
          case "eof-before-tag-name":
            damaged(
              { start: source.lastIndexOf("<"), end: source.length },
              "This tag is never finished.",
              "Finish the tag, or write &lt; for a literal `<`.",
            );
            return;
          case "missing-end-tag-name":
            damaged(
              { start: at - 2, end: at + 1 },
              "`</>` names no element, so it closes nothing.",
              "Write the name of the element it closes, as in </p>.",
            );
            return;
          default:
        }
      },
    },
  );
  tokenizer.write(source, true);

  return {
    file,
    source,
    ...(doctype === undefined ? {} : { doctype }),
    children: root,
    findings,
    damage,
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
