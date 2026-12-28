// oxlint-disable samva/no-hand-rolled-object-guard -- A constant is JSON this compiler already parsed; the checks read its kind.
import type { TraceSource } from "../html/trace";

// What the compiler knows about a value of a `prepare.js` without running it: whether it is a field
// of the input, a value computed from some, or a collection of either. A message reads the prepared
// record through these, so `{{ item.name }}` inside a group is still known to be
// `order.items.*.name`, and a name the function never returns is a finding rather than a blank.

/**
 * What a collection or a record field holds. Where the source creates it is its identity, so every
 * holder of the collection sees what is added to it.
 */
export interface Cell {
  readonly id: string;
  shape: Shape;
}

export type ScalarType = "text" | "number" | "boolean" | "unknown";

export type Shape =
  /** Nothing: the item of a list nothing was ever added to. */
  | { readonly kind: "none" }
  /** `undefined` or `null`. */
  | { readonly kind: "absent" }
  /** A field of the input, with `*` for any row. */
  | {
      readonly kind: "input";
      readonly path: readonly string[];
      /** Joined paths a condition already proved present. */
      readonly proven: ReadonlySet<string>;
    }
  | {
      readonly kind: "scalar";
      readonly type: ScalarType;
      /** The input fields it was computed from. */
      readonly from: ReadonlySet<string>;
      /** Where it is computed. */
      readonly at: TraceSource;
    }
  /** A value fixed when the message is compiled. */
  | { readonly kind: "constant"; readonly value: unknown }
  /** `tuple` holds the items written at a fixed position, as in `[id, rows]`. */
  | { readonly kind: "list"; readonly cell: Cell; readonly tuple?: readonly Cell[] | undefined }
  | { readonly kind: "set"; readonly cell: Cell }
  | { readonly kind: "map"; readonly key: Cell; readonly value: Cell; readonly entry: Shape }
  | {
      readonly kind: "record";
      readonly id: string;
      readonly parts: readonly RecordPart[];
      /** Fields set after the record was written. */
      readonly added: ReadonlyMap<string, Cell>;
    }
  | { readonly kind: "either"; readonly of: readonly Shape[] };

export type RecordPart = { readonly name: string; readonly cell: Cell } | { readonly spread: Cell };

export const NONE: Shape = { kind: "none" };
export const ABSENT: Shape = { kind: "absent" };

export const membersOf = (shape: Shape): readonly Shape[] =>
  shape.kind === "either" ? shape.of : shape.kind === "none" ? [] : [shape];

/** What tells two shapes apart. Collections are told apart by where they were created. */
const identity = (shape: Shape): string => {
  switch (shape.kind) {
    case "input":
      return `input:${shape.path.join(".")}`;
    case "scalar":
      return `scalar:${shape.type}`;
    case "constant":
      return `constant:${JSON.stringify(shape.value)}`;
    case "list":
    case "set":
      return `${shape.kind}:${shape.cell.id}`;
    case "map":
      return `map:${shape.key.id}`;
    case "record":
      return `record:${shape.id}`;
    case "either":
      return shape.of.map(identity).toSorted().join("|");
    default:
      return shape.kind;
  }
};

/** An identity that also changes when a scalar learns another source or an input loses a proof. */
export const signature = (shape: Shape): string =>
  shape.kind === "either"
    ? shape.of.map(signature).toSorted().join("|")
    : shape.kind === "scalar"
      ? `${identity(shape)}<${[...shape.from].toSorted().join(",")}`
      : shape.kind === "input"
        ? `${identity(shape)}!${[...shape.proven].toSorted().join(",")}`
        : identity(shape);

const merged = (left: Shape, right: Shape): Shape => {
  if (left.kind === "scalar" && right.kind === "scalar")
    return { ...left, from: new Set([...left.from, ...right.from]) };
  if (left.kind === "input" && right.kind === "input")
    return { ...left, proven: new Set([...left.proven].filter((path) => right.proven.has(path))) };
  return left;
};

/** What a value is when it may be any of these. */
export const join = (...shapes: readonly Shape[]): Shape => {
  const found = new Map<string, Shape>();
  for (const shape of shapes.flatMap(membersOf)) {
    const key = identity(shape);
    const known = found.get(key);
    found.set(key, known === undefined ? shape : merged(known, shape));
  }
  const [first, ...rest] = found.values();
  return first === undefined
    ? NONE
    : rest.length === 0
      ? first
      : { kind: "either", of: [first, ...rest] };
};

/** The shape once it is known to have a value. */
export const present = (shape: Shape): Shape => {
  if (shape.kind === "either")
    return join(...shape.of.filter((item) => item.kind !== "absent").map(present));
  if (shape.kind === "absent") return NONE;
  return shape.kind === "input"
    ? { ...shape, proven: new Set([...shape.proven, shape.path.join(".")]) }
    : shape;
};

export const mayBeAbsent = (shape: Shape): boolean =>
  shape.kind === "absent" ||
  (shape.kind === "constant" && (shape.value === null || shape.value === undefined)) ||
  (shape.kind === "either" && shape.of.some(mayBeAbsent));

/** The field names a shape is known to have, to suggest one for a misspelling. */
export const fieldNames = (shape: Shape): readonly string[] => {
  switch (shape.kind) {
    case "either":
      return [...new Set(shape.of.flatMap(fieldNames))];
    case "record":
      return [
        ...new Set([
          ...shape.parts.flatMap((part) =>
            "name" in part ? [part.name] : fieldNames(part.spread.shape),
          ),
          ...shape.added.keys(),
        ]),
      ];
    case "constant":
      return typeof shape.value === "object" && shape.value !== null
        ? Object.keys(shape.value)
        : [];
    default:
      return [];
  }
};

/** A field of a shape, or `undefined` when nothing it may be has one. */
export const fieldOf = (shape: Shape, name: string): Shape | undefined => {
  switch (shape.kind) {
    case "none":
      return NONE;
    case "input":
      return { ...shape, path: [...shape.path, name] };
    case "constant": {
      const { value } = shape;
      return typeof value === "object" && value !== null && Object.hasOwn(value, name)
        ? { kind: "constant", value: (value as Readonly<Record<string, unknown>>)[name] }
        : undefined;
    }
    case "record": {
      const written = writtenField(shape.parts, name);
      const added = shape.added.get(name);
      return added === undefined ? written : join(added.shape, written ?? ABSENT);
    }
    case "either": {
      const found = shape.of.map((item) =>
        item.kind === "absent" ? undefined : fieldOf(item, name),
      );
      const known = found.filter((item) => item !== undefined);
      return known.length === 0
        ? undefined
        : join(...known, ...(known.length < found.length ? [ABSENT] : []));
    }
    default:
      return undefined;
  }
};

/** Read from the end: a later part replaces an earlier one, and a copied input row may or may not. */
const writtenField = (parts: readonly RecordPart[], name: string): Shape | undefined => {
  const found: Shape[] = [];
  for (const part of parts.toReversed()) {
    if ("name" in part) {
      if (part.name === name) return join(part.cell.shape, ...found);
      continue;
    }
    const spread = fieldOf(part.spread.shape, name);
    if (spread === undefined) continue;
    found.push(spread);
    if (membersOf(part.spread.shape).every((item) => item.kind === "record")) break;
  }
  return found.length === 0 ? undefined : join(...found);
};

/** The items of a list a message can repeat, or `undefined` when the shape is not one. */
export const itemOf = (shape: Shape): Shape | undefined => {
  switch (shape.kind) {
    case "none":
      return NONE;
    case "input":
      return { ...shape, path: [...shape.path, "*"] };
    case "list":
      return join(shape.cell.shape, ...(shape.tuple ?? []).map((cell) => cell.shape));
    case "constant":
      return Array.isArray(shape.value)
        ? join(...shape.value.map((value: unknown): Shape => ({ kind: "constant", value })))
        : undefined;
    case "either": {
      const found = shape.of.filter((item) => item.kind !== "absent").map(itemOf);
      const known = found.filter((item) => item !== undefined);
      return known.length === 0 || known.length < found.length ? undefined : join(...known);
    }
    default:
      return undefined;
  }
};

/** Every input field a shape is, or was computed from. */
export const inputsOf = (shape: Shape): readonly string[] => {
  switch (shape.kind) {
    case "input":
      return shape.path.length === 0 ? [] : [shape.path.join(".")];
    case "scalar":
      return [...shape.from];
    case "either":
      return [...new Set(shape.of.flatMap(inputsOf))];
    default:
      return [];
  }
};
