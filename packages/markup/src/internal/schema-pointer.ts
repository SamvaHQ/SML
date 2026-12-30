import { isObject } from "./guards";

/** One name of a JSON Pointer written in a URI, or `undefined` when its `%` escapes are no text. */
export const unescapePointer = (part: string): string | undefined => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- The platform reports a malformed escape only by throwing.
  try {
    return decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~");
  } catch {
    return undefined;
  }
};

/** The value a local JSON Pointer reference (`#`, `#/$defs/x`) names, or `undefined`. */
export const resolvePointer = (root: unknown, reference: string): unknown => {
  if (reference === "#") return root;
  if (!reference.startsWith("#/")) return undefined;
  let value = root;
  for (const segment of reference.slice(2).split("/")) {
    const key = unescapePointer(segment);
    if (key === undefined) return undefined;
    value = Array.isArray(value)
      ? /^(0|[1-9][0-9]*)$/.test(key)
        ? value[Number(key)]
        : undefined
      : isObject(value) && Object.hasOwn(value, key)
        ? value[key]
        : undefined;
    if (value === undefined) return undefined;
  }
  return value;
};
