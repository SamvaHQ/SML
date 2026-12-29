import { isObject } from "./internal/guards";

// Where a value is in an input, and the input with another value there.

export type Path = readonly (string | number)[];

export const isIndex = (part: string | number): part is number => typeof part === "number";

export const valueAt = (input: unknown, path: Path): unknown =>
  path.reduce<unknown>(
    (value, part) =>
      Array.isArray(value) && isIndex(part)
        ? value[part]
        : isObject(value) && Object.hasOwn(value, part)
          ? value[part]
          : undefined,
    input,
  );

/** Every value a path with `*` for any row leads to. */
export const valuesAt = (input: unknown, path: readonly string[]): readonly unknown[] =>
  path.reduce<readonly unknown[]>(
    (values, part) =>
      values.flatMap((value) =>
        part === "*"
          ? Array.isArray(value)
            ? value
            : []
          : isObject(value) && Object.hasOwn(value, part)
            ? [value[part]]
            : [],
      ),
    [input],
  );

/** The input with the value at a path replaced, or left out; `undefined` when its owner is absent. */
export const replaced = (
  input: unknown,
  [part, ...rest]: Path,
  change: { readonly to: unknown } | "omit",
): unknown => {
  if (part === undefined) return change === "omit" ? undefined : change.to;
  if (Array.isArray(input) && isIndex(part)) {
    const row = replaced(input[part], rest, change);
    return part < input.length && row !== undefined ? input.with(part, row) : undefined;
  }
  if (!isObject(input) || isIndex(part)) return undefined;
  if (rest.length === 0 && change === "omit") {
    if (!Object.hasOwn(input, part)) return undefined;
    const { [part]: _, ...others } = input;
    return others;
  }
  const inner = replaced(input[part], rest, change);
  return inner === undefined ? undefined : { ...input, [part]: inner };
};

export const patternOf = (path: Path): string =>
  path.map((part) => (isIndex(part) ? "*" : part)).join(".");
