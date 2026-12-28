import { callFormatter, createFmt } from "../../src/fmt";
import type { InputKind } from "../../src/html/lower";
import { evaluatePreparation } from "../../src/prepare/evaluate";
import { lowerPreparation, type LoweredPreparation } from "../../src/prepare/lower";
import { fieldOf, itemOf } from "../../src/prepare/shape";

// Takes one value of a preparation the way a message does, and says what the value is.

type View = Readonly<Record<string, unknown>>;

export const kindOf =
  (input: unknown) =>
  (path: readonly string[]): InputKind | undefined => {
    let value: any = input; // oxlint-disable-line typescript/no-explicit-any -- Walks arbitrary example JSON.
    for (const segment of path) value = segment === "*" ? value?.[0] : value?.[segment];
    return Array.isArray(value) ? "array" : value == null ? undefined : (typeof value as InputKind);
  };

export const run = ({ compiled }: LoweredPreparation, input: unknown): View =>
  evaluatePreparation(JSON.parse(JSON.stringify(compiled)), input, {
    format: (name, args) => callFormatter(createFmt({}), name, args),
  });

/** Every value of a view a message could name: `groups`, `groups.*.id`. */
export const pathsOf = (value: unknown, path = "", depth = 0): readonly string[] => {
  const below = (name: string, item: unknown) =>
    pathsOf(item, path === "" ? name : `${path}.${name}`, depth + 1);
  const inner =
    depth > 4 || !(value instanceof Object)
      ? []
      : Array.isArray(value)
        ? value.slice(0, 3).flatMap((item: unknown) => below("*", item))
        : Object.entries(value).flatMap(([name, item]) => below(name, item));
  return [...new Set([...(path === "" ? [] : [path]), ...inner])];
};

/** What the values at some paths are, with only how many rows a list has where a path ends at one. */
export const valueAt = (value: unknown, path: string): unknown => {
  let found: unknown = value;
  const [head, ...rest] = path === "" ? [] : path.split(".");
  if (head === undefined)
    return Array.isArray(found) ? found.length : found instanceof Object ? "object" : found;
  if (head === "*")
    return Array.isArray(found)
      ? found.map((item: unknown) => valueAt(item, rest.join(".")))
      : `not a list: ${String(found)}`;
  found = found instanceof Object ? (found as View)[head] : undefined;
  return valueAt(found, rest.join("."));
};

/** The program for a message that reads these values, or `undefined` when no message can name one. */
export const projected = (
  source: string,
  input: unknown,
  paths: readonly string[],
): LoweredPreparation | undefined => {
  const whole = lowerPreparation({ file: "prepare.js", index: 1, source, kindOf: kindOf(input) });
  for (const path of paths) {
    let shape = whole.view;
    for (const segment of path.split(".")) {
      const owner = shape;
      const found = segment === "*" ? itemOf(owner) : fieldOf(owner, segment);
      if (found === undefined) return undefined;
      if (segment !== "*") whole.use(owner, segment);
      whole.use(found);
      shape = found;
    }
  }
  return whole.projected();
};
