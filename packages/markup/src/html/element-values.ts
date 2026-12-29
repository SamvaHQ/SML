import { isObject } from "../internal/guards";
import type { EmailElementSelection } from "../preview";
import type { SourceReplacement } from "../source-edit";
import { attributeTextReplacement, besidePlaceholder, encodeText } from "./edit";
import { jsonValueRange, parseJson } from "./json";
import type { TemplateTrace, TraceField, TraceNode, TraceSource, TraceValue } from "./trace";

// What a rendered element shows, in the terms of the source that made it. A trace lists the values
// of a message and the nodes of its body apart; this module joins them for one element, and writes
// the exact replacement that changes one value where its author wrote it.

/** One value an element shows, or a condition or loop written on it. */
export interface ElementValue extends TraceValue {
  /**
   * The input path with this element's row in it: `order.items.0.name`. Absent when the value is
   * not one field of the input, or when nothing says which row this is.
   */
  readonly path?: string | undefined;
}

/** The attributes a reader meets. The others lay the message out. */
const SHOWN_ATTRIBUTES: ReadonlySet<string> = new Set(["href", "src", "alt", "title"]);

const same = (left: TraceSource, right: TraceSource): boolean =>
  left.file === right.file && left.start === right.start && left.end === right.end;

const sameChain = (left: readonly TraceSource[], right: readonly TraceSource[]): boolean =>
  left.length === right.length && left.every((source, index) => same(source, right[index]!));

const contains = (outer: TraceSource, inner: TraceSource): boolean =>
  outer.file === inner.file && outer.start <= inner.start && inner.end <= outer.end;

const SLOT = /<slot[\s>/]/i;

/** Text a caller passed as an attribute, which the component reads at the end of `through`. */
const passedText = (value: TraceValue): TraceSource | undefined =>
  value.text === undefined ? undefined : value.through?.[0];

/** Whether a value is read inside a node, in the same expansion of its component. */
const isWrittenIn = (node: TraceNode, value: TraceValue): boolean => {
  const read = passedText(value);
  return read === undefined
    ? contains(node.source, value.source) && sameChain(value.callers, node.callers)
    : contains(node.source, read) &&
        value.callers.length <= node.callers.length &&
        sameChain(value.callers, node.callers.slice(node.callers.length - value.callers.length));
};

/** The input path of a value in the row an element shows, when every `*` in it can be told. */
const pathInRow = (
  pattern: string | undefined,
  row: EmailElementSelection["row"],
): string | undefined => {
  if (pattern === undefined || !pattern.split(".").includes("*")) return pattern;
  const known = row?.input?.split(".") ?? [];
  const path = pattern.split(".").map((segment, index) => {
    const at = known[index];
    return segment === "*" && at !== undefined && /^\d+$/.test(at) ? at : segment;
  });
  // A row of another list says nothing about this one.
  return path.includes("*") || !known.every((segment, index) => path[index] === segment)
    ? undefined
    : path.join(".");
};

/** Whether a condition or loop is written on this very element rather than on one inside it. */
const isOwn = (trace: TemplateTrace, node: TraceNode, value: TraceValue): boolean =>
  !trace.nodes.some(
    (other) =>
      other.kind === "element" &&
      !same(other.source, node.source) &&
      contains(node.source, other.source) &&
      contains(other.source, value.source) &&
      sameChain(other.callers, node.callers),
  );

/**
 * What one rendered element shows: its text, its address or image, and the condition or loop
 * written on it, in source order. Text a caller wrote in a component's slot belongs to the
 * component's element around the slot, and a link's address and label come together wherever each
 * was written. `files` are the sources the trace names, which say where a slot is.
 */
export const elementValues = (
  trace: TemplateTrace,
  selection: EmailElementSelection,
  files: Readonly<Record<string, string>>,
): readonly ElementValue[] => {
  const node = selection.node === undefined ? undefined : trace.nodes[selection.node];
  if (node === undefined || node.kind === "document") return [];
  const caller = node.callers[0];
  const holdsSlot =
    caller !== undefined &&
    SLOT.test(files[node.source.file]?.slice(node.source.start, node.source.end) ?? "");
  const inBody = trace.values.filter(
    (value) => value.field === "body" || value.field === "condition",
  );
  const here = inBody.filter((value) => {
    const written = isWrittenIn(node, value);
    if (value.field === "condition" || value.attribute === "data-each")
      return written && isOwn(trace, node, value);
    if (value.attribute !== undefined && !SHOWN_ATTRIBUTES.has(value.attribute)) return false;
    return written || (holdsSlot && (value.slots?.some((slot) => same(slot, caller)) ?? false));
  });
  const actions = new Set(here.flatMap(({ action }) => (action === undefined ? [] : [action])));
  return inBody
    .filter(
      (value) =>
        here.includes(value) ||
        (actions.size === 1 && value.action !== undefined && actions.has(value.action)),
    )
    .map((value) => {
      const path = pathInRow(value.input, selection.row);
      return path === undefined ? value : { ...value, path };
    });
};

/** What the subject, the preheader or another part outside the body is made of. */
export const fieldValues = (trace: TemplateTrace, field: TraceField): readonly ElementValue[] =>
  trace.values
    .filter((value) => value.field === field)
    .map((value) => {
      const path = pathInRow(value.input, undefined);
      return path === undefined ? value : { ...value, path };
    });

/**
 * Write a literal value where it is written, exactly as given. Null for a value that is not a
 * literal of this file, such as one the input or a language's strings supply.
 */
export const valueReplacement = (
  source: string,
  value: TraceValue,
  next: string,
): SourceReplacement | null => {
  if (value.text === undefined || value.translation !== undefined) return null;
  const { file, start, end } = value.source;
  // An issue's title and preview text are whole YAML scalars, quotes included, and JSON is YAML.
  if (file.endsWith(".md"))
    return { start, end, before: source.slice(start, end), after: JSON.stringify(next) };
  const html = file.endsWith(".html");
  // The subject and the preview text can be written in an attribute too, which no value says.
  const attribute = html ? attributeTextReplacement(source, file, { start, end }, next) : undefined;
  if (attribute !== undefined) return attribute;
  if (value.attribute !== undefined || passedText(value) !== undefined) return null;
  return {
    start,
    end,
    before: source.slice(start, end),
    after: html
      ? besidePlaceholder(encodeText(next.replace(/[ \t]*[\r\n]+[ \t\r\n]*/g, " ")))
      : next,
  };
};

/** A single value of a JSON file, such as one field of an example. */
export interface JsonScalar {
  readonly type: "string" | "number" | "boolean";
  readonly text: string;
}

const valueAt = (source: string, path: string): unknown => {
  const parsed = parseJson(source);
  if (!("value" in parsed)) return undefined;
  let value: unknown = parsed.value;
  for (const segment of path.split(".")) {
    if (!(isObject(value) || Array.isArray(value)) || !Object.hasOwn(value, segment))
      return undefined;
    value = (value as Readonly<Record<string, unknown>>)[segment];
  }
  return value;
};

/** The text, number or true/false at a dotted path, or nothing for a list, an object or a gap. */
export const jsonScalar = (source: string, path: string): JsonScalar | undefined => {
  const value = valueAt(source, path);
  const type = typeof value;
  return type === "string" || type === "number" || type === "boolean"
    ? { type, text: String(value) }
    : undefined;
};

/**
 * Change one value of a JSON file and nothing around it. It stays the kind of value it is, so a
 * price that is a number refuses text. Null when the path names no single value.
 */
export const jsonReplacement = (
  source: string,
  path: string,
  next: string,
): SourceReplacement | null => {
  const now = jsonScalar(source, path);
  const range = jsonValueRange(source, path.split("."));
  if (now === undefined || range === undefined) return null;
  const number = next.trim() === "" ? Number.NaN : Number(next);
  if (now.type === "number" && !Number.isFinite(number)) return null;
  if (now.type === "boolean" && next !== "true" && next !== "false") return null;
  const after =
    now.type === "string" ? JSON.stringify(next) : now.type === "number" ? String(number) : next;
  const edit = { ...range, before: source.slice(range.start, range.end), after };
  // A key written twice reads as its last value, which is not the one the range found.
  const result = source.slice(0, range.start) + after + source.slice(range.end);
  return String(valueAt(result, path)) === (now.type === "number" ? String(number) : next)
    ? edit
    : null;
};
