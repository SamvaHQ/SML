import { isObject } from "../internal/guards";

/** The order that is the same in every language. */
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The same JSON with every object's keys in order. */
export const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .toSorted(byCodeUnit)
      .flatMap((key) => (value[key] === undefined ? [] : [[key, canonical(value[key])] as const])),
  );
};

export const stable = (value: unknown): string => JSON.stringify(canonical(value)) ?? "";

/** The values `const` and `enum` allow, or `undefined` when the schema names none. */
export const literalsOf = (schema: unknown): readonly unknown[] | undefined => {
  if (!isObject(schema)) return undefined;
  const listed = Object.hasOwn(schema, "enum") ? schema.enum : undefined;
  if (!Object.hasOwn(schema, "const")) return Array.isArray(listed) ? listed : undefined;
  if (!Array.isArray(listed)) return [schema.const];
  const only = stable(schema.const);
  return listed.some((item) => stable(item) === only) ? [schema.const] : [];
};
