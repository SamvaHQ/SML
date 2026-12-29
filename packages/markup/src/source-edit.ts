import {
  attributeReplacement,
  encodeAttribute,
  encodeText,
  damageIn,
  inspectHtmlElement,
  isMarkupFile,
  unseenUse,
} from "./html/edit";
import { parseIssue } from "./markdown/index";
import { checkTemplate, introducedErrors } from "./sml/check-template";
import type { SourceLocation } from "./source-locations";

/** One exact source replacement; before text guards against concurrent changes. */
export interface SourceReplacement {
  readonly start: number;
  readonly end: number;
  readonly before: string;
  readonly after: string;
}
export type SourceEditResult =
  | { readonly ok: true; readonly source: string }
  | { readonly ok: false; readonly reason: string };
export interface SourceProperty {
  readonly name: string;
  readonly kind: "literal" | "binding" | "computed";
  readonly value: string;
  readonly literalType: "string" | "number" | "boolean";
  readonly start: number;
  readonly end: number;
  readonly syntax:
    | "markdown"
    | "markdown-attribute"
    | "markdown-boolean"
    /** Text between HTML tags. */
    | "html-text"
    /** The inside of an HTML attribute's quotes. */
    | "html-attribute"
    /** The input path a `data-bind-*` attribute holds. */
    | "html-binding";
}
export interface SourceElement {
  readonly start: number;
  readonly end: number;
  readonly contentStart: number | null;
  readonly contentEnd: number | null;
  readonly tag: string;
  readonly attributeInsertion: number;
  readonly properties: readonly SourceProperty[];
  readonly structural: boolean;
  /** The element directly before / after this one, when nothing but space separates them. */
  readonly previous: SourceRange | null;
  readonly next: SourceRange | null;
  readonly language: "html" | "markdown";
}
export interface SourceRange {
  readonly start: number;
  readonly end: number;
}
/** Resolve a renderer origin against the unchanged authored entry, never against HTML offsets. */
export const inspectSourceElement = (
  source: string,
  file: string,
  origin: SourceLocation,
): SourceElement | null => (isMarkupFile(file) ? inspectHtmlElement(source, file, origin) : null);

/**
 * Resolve a Markdown render origin to authored prose or component attributes. A tag distinguishes
 * nodes sharing an origin; without one, prefer an editable authored element over its wrapper.
 */
export const inspectMarkdownNode = (
  source: string,
  file: string,
  origin: SourceLocation,
  options: { readonly tag?: string | undefined } = {},
): SourceElement | null => {
  if (file !== origin.fileName) return null;
  const issue = parseIssue(source, file);
  if (issue.diagnostics.some((item) => item.severity === "error")) return null;
  const candidates = issue.sourceNodes.filter(
    (item) =>
      item.src[0] === origin.lineNumber &&
      item.src[1] === origin.columnNumber &&
      item.kind !== "text",
  );
  const found =
    options.tag === undefined
      ? (candidates.find((item) => item.properties.length > 0) ?? candidates[0])
      : candidates.find((item) => item.tag === options.tag);
  if (found === undefined) return null;
  return {
    start: found.start,
    end: found.end,
    contentStart: found.contentStart,
    contentEnd: found.contentEnd,
    tag: found.tag,
    attributeInsertion: found.contentStart ?? found.end,
    language: "markdown",
    structural: false,
    previous: null,
    next: null,
    properties: found.properties.map((field) => ({
      ...field,
      value: String(field.value),
      kind: "literal",
      syntax:
        field.syntax === "quoted"
          ? "markdown-attribute"
          : field.syntax === "boolean"
            ? "markdown-boolean"
            : "markdown",
    })),
  };
};

/** Keep prose readable while protecting inline syntax and the surrounding block's delimiters. */
const escapeMarkdownProse = (source: string, field: SourceProperty, value: string): string => {
  let escaped = value
    .replace(/[\\`*_[\]<{]/g, "\\$&")
    .replace(/&(?=(?:[a-z][a-z\d]{1,31}|#\d{1,7}|#x[\da-f]{1,6});)/gi, "\\&")
    // Literal line breaks and edge whitespace must not create blocks, indentation or hard breaks.
    .replace(/[\r\n\t]|^ +| +$/g, (whitespace) =>
      [...whitespace].map((character) => `&#${character.charCodeAt(0)};`).join(""),
    );
  // The parsed owner retains list-continuation indentation that a physical line cannot explain.
  const block = parseIssue(source, "source.md").sourceNodes.find(
    (authored) =>
      authored.kind === "block" &&
      authored.properties.some(
        (candidate) =>
          candidate.name === "children" &&
          candidate.start === field.start &&
          candidate.end === field.end,
      ),
  );
  const prefix = block === undefined ? undefined : source.slice(block.start, field.start);
  if (prefix !== undefined && /^ {0,3}$/.test(prefix)) {
    escaped = escaped
      .replace(/^(?:#{1,6}(?=[ \t]|$)|>|[-+](?=[ \t]|$)|(?:-+|=+)(?=[ \t]*$)|~{3,})/, "\\$&")
      .replace(/^(\d{1,9})([.)])(?=[ \t]|$)/, "$1\\$2");
  }
  const lineEnd = source.slice(field.end).search(/[\r\n]/);
  const suffix = source.slice(field.end, lineEnd < 0 ? source.length : field.end + lineEnd);
  if (prefix !== undefined && /^ {0,3}#{1,6}[ \t]+$/.test(prefix) && /^[ \t]*$/.test(suffix)) {
    // A trailing hash run otherwise becomes an ATX heading's closing marker and loses text.
    escaped = escaped.replace(/(^|[ \t])(#+)$/, "$1\\$2");
  }
  return escaped;
};

/** Literal controls cannot overwrite a binding or computed expression. */
export const literalReplacement = (
  source: string,
  field: SourceProperty,
  value: string,
): SourceReplacement | null => {
  if (field.kind !== "literal") return null;
  if (field.syntax === "html-attribute") return attributeReplacement(source, field, value);
  if (field.syntax === "html-text")
    return {
      start: field.start,
      end: field.end,
      before: source.slice(field.start, field.end),
      after: encodeText(value),
    };
  if (field.literalType === "number" && (value.trim() === "" || !Number.isFinite(Number(value))))
    return null;
  if (field.literalType === "boolean" && value !== "true" && value !== "false") return null;
  const encoded = value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll("{", "&#123;")
    .replaceAll("}", "&#125;")
    .replace(/[\r\n\t]/g, (character) => `&#${character.charCodeAt(0)};`);
  const markdown =
    field.name === "children"
      ? escapeMarkdownProse(source, field, value)
      : value
          .replace(/[!-/:-@[-`{-~]/g, "\\$&")
          .replace(
            field.name === "href" || field.name === "src" ? /\s/g : /[\r\n\t]|^ +| +$/g,
            (whitespace) =>
              [...whitespace].map((character) => `&#${character.charCodeAt(0)};`).join(""),
          );
  return {
    start: field.start,
    end: field.end,
    before: source.slice(field.start, field.end),
    after:
      field.syntax === "markdown"
        ? markdown
        : field.syntax === "markdown-boolean"
          ? `${field.name}="${encoded}"`
          : `"${encoded}"`,
  };
};

/** Another input path is a proposal: callers show before and after and require Apply. */
export const expressionReplacement = (
  source: string,
  field: SourceProperty,
  path: string,
): SourceReplacement => ({
  start: field.start,
  end: field.end,
  before: source.slice(field.start, field.end),
  after: field.syntax === "html-binding" ? path : `{{ ${path} }}`,
});

/**
 * Where an edited file sits in its template project. Every edit is checked as the compiler reads the
 * file: one that adds an error is refused, so a visual edit can never produce a message that no
 * longer compiles.
 */
export interface ProfileGuard {
  /** The entry the edited file is a part of. */
  readonly entry: string;
  /** The file the edit changes; the entry when omitted. A component names itself here. */
  readonly file?: string | undefined;
  /**
   * The project's other files, as many as the caller holds. An edit that depends on a
   * component missing here is refused, since only its file says what it accepts.
   */
  readonly files?: Readonly<Record<string, string>> | undefined;
}
export interface ApplyOptions {
  /** Validate edits as an issue, including its closed grammar and frontmatter. */
  readonly markdown?: { readonly file: string } | undefined;
  readonly profile?: ProfileGuard | undefined;
}

const profileRefusal = (source: string, result: string, guard: ProfileGuard): string | null => {
  const file = guard.file ?? guard.entry;
  // A file is checked as itself, with the components at hand; the project compile that follows a
  // save checks everything together.
  const project = (content: string) => ({ ...guard.files, [file]: content });
  const introduced = introducedErrors(
    checkTemplate(project(source), { entry: file }),
    checkTemplate(project(result), { entry: file }),
  );
  const first = introduced[0];
  if (first === undefined) return unseenUse(source, result, file, guard.files ?? {}) ?? null;
  const more = introduced.length > 1 ? ` (and ${introduced.length - 1} more)` : "";
  return `This change does not compile: ${first.message}${first.fix === undefined ? "" : ` ${first.fix}`}${more}`;
};

/** Apply exact, nonoverlapping edits and refuse syntax damage without changing the original. */
export const applySourceReplacements = (
  source: string,
  edits: readonly SourceReplacement[],
  options: ApplyOptions = {},
): SourceEditResult => {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let boundary = source.length;
  let result = source;
  for (const edit of sorted) {
    if (
      edit.start < 0 ||
      edit.end < edit.start ||
      edit.end > boundary ||
      source.slice(edit.start, edit.end) !== edit.before
    ) {
      return {
        ok: false,
        reason: "Source changed at this target. Select it again before applying the edit.",
      };
    }
    result = result.slice(0, edit.start) + edit.after + result.slice(edit.end);
    boundary = edit.start;
  }
  if (options.markdown !== undefined) {
    const finding = parseIssue(result, options.markdown.file).diagnostics.find(
      (item) => item.severity === "error",
    );
    return finding === undefined
      ? { ok: true, source: result }
      : { ok: false, reason: `This change is not valid SML Markdown: ${finding.message}` };
  }
  const file = options.profile?.file ?? options.profile?.entry;
  if (options.profile !== undefined && isMarkupFile(file) && result !== source) {
    const refusal = profileRefusal(source, result, options.profile);
    if (refusal !== null) return { ok: false, reason: refusal };
    const damage = damageIn(result, file);
    if (damage !== undefined)
      return { ok: false, reason: `This file is edited in Source until it is repaired: ${damage}` };
  }
  return { ok: true, source: result };
};

export type SourceProposal =
  | { readonly ok: true; readonly edits: readonly SourceReplacement[] }
  | { readonly ok: false; readonly reason: string };

const indentation = (source: string, offset: number): string | null => {
  const lineStart = Math.max(
    source.lastIndexOf("\n", offset - 1),
    source.lastIndexOf("\r", offset - 1),
  );
  const lead = source.slice(lineStart + 1, offset);
  return /^[ \t]*$/.test(lead) ? lead : null;
};

/** The whole lines an element alone occupies, so removing it leaves no blank line behind. */
const ownLines = (source: string, element: SourceRange): SourceRange => {
  if (indentation(source, element.start) === null) return element;
  const trailing = /^[ \t]*(\r\n|\n|\r)/.exec(source.slice(element.end));
  if (trailing === null) return element;
  return {
    start: element.start - (indentation(source, element.start) ?? "").length,
    end: element.end + trailing[0].length,
  };
};

/** Structural edits name a whole authored block; loop iterations are never source nodes. */
export const structuralReplacements = (
  source: string,
  element: SourceElement,
  operation:
    | { readonly kind: "delete" }
    | { readonly kind: "duplicate" }
    | { readonly kind: "reorder"; readonly direction: "before" | "after" }
    | { readonly kind: "insert"; readonly markup: string }
    | { readonly kind: "move"; readonly destination: SourceElement },
): readonly SourceReplacement[] | null => {
  if (operation.kind === "insert") {
    if (element.contentEnd === null) return null;
    return [
      { start: element.contentEnd, end: element.contentEnd, before: "", after: operation.markup },
    ];
  }
  if (!element.structural) return null;
  const text = source.slice(element.start, element.end);
  if (operation.kind === "duplicate") {
    const indent = indentation(source, element.start);
    const newline = source.includes("\r\n") ? "\r\n" : "\n";
    return [
      {
        start: element.end,
        end: element.end,
        before: "",
        after: indent === null ? text : `${newline}${indent}${text}`,
      },
    ];
  }
  if (operation.kind === "reorder") {
    const neighbour = operation.direction === "before" ? element.previous : element.next;
    if (neighbour === null) return null;
    return [
      {
        start: neighbour.start,
        end: neighbour.end,
        before: source.slice(neighbour.start, neighbour.end),
        after: text,
      },
      {
        start: element.start,
        end: element.end,
        before: text,
        after: source.slice(neighbour.start, neighbour.end),
      },
    ];
  }
  const removal = ownLines(source, element);
  const removed = {
    start: removal.start,
    end: removal.end,
    before: source.slice(removal.start, removal.end),
    after: "",
  };
  if (operation.kind === "delete") return [removed];
  const destination = operation.destination.contentEnd;
  if (destination === null || (destination >= element.start && destination <= element.end))
    return null;
  return [removed, { start: destination, end: destination, before: "", after: text }];
};

export type ClassNameOperation =
  | { readonly kind: "set"; readonly value: string }
  | { readonly kind: "add"; readonly tokens: string }
  | { readonly kind: "remove"; readonly tokens: string };

/** An HTML component's call. It takes only the props its own file reads, which is not at hand here. */
const isComponentCall = (element: SourceElement): boolean =>
  element.language === "html" && element.tag.includes("-");

const tokens = (value: string): readonly string[] =>
  value.split(/\s+/).filter((item) => item !== "");

/**
 * Edit an element's class list where it is written. A literal list is replaced, extended or trimmed
 * in place, and a missing one is added. A component's call is styled in the component's file, so a
 * list is not added there.
 */
export const classNameEdit = (
  source: string,
  element: SourceElement,
  operation: ClassNameOperation,
): SourceProposal => {
  const field = element.properties.find((item) => item.name === "className");
  const next = (current: readonly string[]): string => {
    if (operation.kind === "set") return tokens(operation.value).join(" ");
    const wanted = tokens(operation.tokens);
    return operation.kind === "add"
      ? [...current, ...wanted.filter((item) => !current.includes(item))].join(" ")
      : current.filter((item) => !wanted.includes(item)).join(" ");
  };
  if (field === undefined) {
    if (operation.kind === "remove") return { ok: true, edits: [] };
    const value = next([]);
    if (value === "") return { ok: true, edits: [] };
    if (isComponentCall(element))
      return {
        ok: false,
        reason: `<${element.tag}> is a component, so its styles are written in components/${element.tag}.html. Add classes there.`,
      };
    return {
      ok: true,
      edits: [
        {
          start: element.attributeInsertion,
          end: element.attributeInsertion,
          before: "",
          after:
            element.language === "html"
              ? ` class="${encodeAttribute(value, '"')}"`
              : ` className=${JSON.stringify(value)}`,
        },
      ],
    };
  }
  if (field.kind !== "literal" || field.literalType !== "string")
    return {
      ok: false,
      reason: `The class list reads \`${field.value}\`, so it is edited in Source.`,
    };
  const value = next(tokens(field.value));
  const edit = literalReplacement(source, field, value);
  return { ok: true, edits: edit === null ? [] : [edit] };
};
