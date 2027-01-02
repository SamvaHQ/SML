import type { DesignOperation } from "./design";

/** JSON with every object's keys in one order, so equal designs are equal text. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  // oxlint-disable-next-line samva/no-hand-rolled-object-guard -- Canonical JSON of this package's own typed operations; nothing here validates external input.
  if (typeof value === "object" && value !== null)
    return `{${Object.entries(value)
      .filter(([, held]) => held !== undefined)
      .toSorted(([left], [right]) => (left < right ? -1 : 1))
      .map(([name, held]) => `${JSON.stringify(name)}:${canonical(held)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
};

/** One identity for a list of changes to one revision of a message: SHA-256, lowercase hex. */
export const designDigest = async (design: {
  readonly revision: string;
  readonly operations: readonly DesignOperation[];
}): Promise<string> => {
  const bytes = new TextEncoder().encode(canonical(design));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};
