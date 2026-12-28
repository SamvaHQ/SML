import type { CompiledValue } from "../compiled-template";

// Authored files are indented for reading. These say what a run of authored text delivers.

const trimEdges = (values: readonly CompiledValue[]): CompiledValue[] => {
  const kept = [...values];
  const first = kept[0];
  if (typeof first === "string") kept[0] = first.trimStart();
  const last = kept.at(-1);
  if (typeof last === "string") kept[kept.length - 1] = last.trimEnd();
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
