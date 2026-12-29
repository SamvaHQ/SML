import type { CompiledValue } from "../compiled-template";

/** The characters a value has whatever the input holds: its literal text. */
export const staticLength = (value: CompiledValue): number => {
  if (typeof value === "string") return value.length;
  if (typeof value === "number") return String(value).length;
  // oxlint-disable-next-line samva/no-hand-rolled-object-guard -- A compiled value is this package's own typed data.
  if (typeof value === "object" && value !== null && "concat" in value)
    return value.concat.reduce((total: number, part) => total + staticLength(part), 0);
  return 0;
};
