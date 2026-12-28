// oxlint-disable samva/no-hand-rolled-object-guard -- A compiled value is this package's own typed data, discriminated structurally.
import type { CompiledValue } from "../compiled-template";

// `<wa-url href="https://example.com/t/{{ id }}">` appends one value to a fixed address, and a send
// percent-encodes it. Meta takes what is appended as it stands, so a preview shows it encoded too.
// A version 2 button has one `url` value for both, as a TSX template writes it, where the author's
// template string is the address and nothing is encoded. What HTML appends is therefore set apart
// as a `concat` of its own, which reads the same to every reader and which TSX never compiles to.

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** The end of an address as a send carries it, or `undefined` for text that is not well formed. */
export const encodedSuffix = (text: string): string | undefined =>
  LONE_SURROGATE.test(text) ? undefined : encodeURIComponent(text);

/** The one `url` value of a fixed address and what a send appends to it. */
export const appendedUrl = (url: string, suffix: CompiledValue): CompiledValue => ({
  concat: [url, { concat: [suffix] }],
});

/** The two parts of such a value, or `undefined` for any other address. */
export const appendedParts = (
  value: CompiledValue,
): { readonly url: string; readonly suffix: CompiledValue } | undefined => {
  if (typeof value !== "object" || value === null || !("concat" in value)) return undefined;
  const { concat } = value;
  if (!Array.isArray(concat) || concat.length !== 2) return undefined;
  const [url, end] = concat as readonly CompiledValue[];
  return typeof url === "string" &&
    typeof end === "object" &&
    end !== null &&
    "concat" in end &&
    Array.isArray(end.concat) &&
    end.concat.length === 1
    ? { url, suffix: end.concat[0]! }
    : undefined;
};
