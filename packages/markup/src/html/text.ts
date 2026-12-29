import type { CompiledValue } from "../compiled-template";

/** `row in rows`, as `data-each` writes it. */
export const EACH = /^([A-Za-z_]\w*)\s+in\s+(\S+)$/;

// Authored files are indented for reading. These say what a run of authored text delivers.

/** Trim both ends. A comment splits the text around it, so an end can be several blank pieces. */
const trimEdges = (values: readonly CompiledValue[]): CompiledValue[] => {
  const kept = [...values];
  for (let first = kept[0]; typeof first === "string"; first = kept[0]) {
    kept[0] = first.trimStart();
    if (kept[0] !== "") break;
    kept.shift();
  }
  for (let last = kept.at(-1); typeof last === "string"; last = kept.at(-1)) {
    kept[kept.length - 1] = last.trimEnd();
    if (kept.at(-1) !== "") break;
    kept.pop();
  }
  return kept.filter((value) => value !== "");
};

/** A subject, a label or a header: one line, whatever the source wraps to. */
export const oneLine = (values: readonly CompiledValue[]): CompiledValue[] =>
  trimEdges(
    values.map((value) => (typeof value === "string" ? value.replace(/\s+/g, " ") : value)),
  );

/** A message body: its line breaks are kept, and the indentation of each line is not. */
export const manyLines = (values: readonly CompiledValue[]): CompiledValue[] =>
  trimEdges(
    values.map((value) =>
      typeof value === "string" ? value.replace(/[ \t]*\n[ \t]*/g, "\n") : value,
    ),
  );

/** Several pieces as the one value a field holds. */
export const joinPieces = (values: readonly CompiledValue[]): CompiledValue =>
  values.length === 0 ? "" : values.length === 1 ? values[0]! : { concat: values };
