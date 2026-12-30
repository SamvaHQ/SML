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
  /** `undefined`, or `null` where `null` is written. */
  | { readonly kind: "absent"; readonly null?: true }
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
      /** Known only when every path to this value returns literal text. */
      readonly literals?: readonly string[] | undefined;
      /** The input fields it was computed from. */
      readonly from: ReadonlySet<string>;
      /** Where it is computed. */
      readonly at: TraceSource;
    }
  /** A value fixed when the message is compiled, and where in the locale's settings it is. */
  | { readonly kind: "constant"; readonly value: unknown; readonly path: readonly string[] }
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
export const NULL: Shape = { kind: "absent", null: true };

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
    case "absent":
      return shape.null === true ? "null" : "undefined";
    default:
      return shape.kind;
  }
};

/** An identity that also changes when a scalar learns another source or an input loses a proof. */
export const signature = (shape: Shape): string =>
  shape.kind === "either"
    ? shape.of.map(signature).toSorted().join("|")
    : shape.kind === "scalar"
      ? `${identity(shape)}<${[...shape.from].toSorted().join(",")}:${JSON.stringify(shape.literals)}`
      : shape.kind === "input"
        ? `${identity(shape)}!${[...shape.proven].toSorted().join(",")}`
        : identity(shape);

const merged = (left: Shape, right: Shape): Shape => {
  if (left.kind === "scalar" && right.kind === "scalar")
    return {
      ...left,
      from: new Set([...left.from, ...right.from]),
      literals:
        left.literals && right.literals
          ? [...new Set([...left.literals, ...right.literals])]
          : undefined,
    };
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

/** What a shape is known to be instead of a value: `null`, `undefined`, or neither. */
const nothingOf = (shape: Shape): "null" | "undefined" | undefined => {
  if (shape.kind === "absent") return shape.null === true ? "null" : "undefined";
  if (shape.kind !== "constant") return undefined;
  return shape.value === null ? "null" : shape.value === undefined ? "undefined" : undefined;
};

/** The shape once it is known not to be `null`, or not to be `undefined`. */
export const without = (shape: Shape, nothing: "null" | "undefined"): Shape =>
  join(...membersOf(shape).filter((item) => nothingOf(item) !== nothing));

/** The shape once it is known to have a value. A field that has one has an owner with one. */
export const present = (shape: Shape): Shape =>
  join(
    ...membersOf(shape)
      .filter((item) => nothingOf(item) === undefined)
      .map((item) =>
        item.kind === "input"
          ? {
              ...item,
              proven: new Set([
                ...item.proven,
                ...item.path.map((_, index) => item.path.slice(0, index + 1).join(".")),
              ]),
            }
          : item,
      ),
  );

export const mayBeAbsent = (shape: Shape): boolean =>
  membersOf(shape).some((item) => nothingOf(item) !== undefined);

const unproven = (shape: Shape, includeRows: boolean): boolean =>
  shape.kind === "input" &&
  shape.path.length > 0 &&
  (includeRows || shape.path.at(-1) !== "*") &&
  !shape.proven.has(shape.path.join("."));

/** A field can be omitted. A row at a known position can only be null. */
export const isUnproven = (shape: Shape): boolean => unproven(shape, false);

/** Whether the value is certain to be there, whatever an input leaves out. */
export const isCertain = (shape: Shape, nullableRows = false): boolean =>
  !mayBeAbsent(shape) && !membersOf(shape).some((item) => unproven(item, nullableRows));

/** The field names a shape is known to have, to suggest one for a misspelling. */
export const fieldNames = (shape: Shape): readonly string[] => {
  const names = new Set<string>();
  const records = new Set<string>();
  const visit = (from: Shape): void => {
    for (const item of membersOf(from)) {
      if (item.kind === "constant" && typeof item.value === "object" && item.value !== null)
        for (const name of Object.keys(item.value)) names.add(name);
      // A record a loop spreads into its next turn holds itself.
      if (item.kind !== "record" || records.has(item.id)) continue;
      records.add(item.id);
      for (const part of item.parts)
        if ("name" in part) names.add(part.name);
        else visit(part.spread.shape);
      for (const name of item.added.keys()) names.add(name);
    }
  };
  visit(shape);
  return [...names];
};

/** What reading one name gives: what it holds, and what is left to find out. */
interface FoundField {
  /** What it may hold, or `undefined` when nothing has the name. */
  readonly shape: Shape | undefined;
  /** Some way of getting here has no such field, so the read gives `undefined`. */
  readonly lacks: boolean;
  /** Copied over another object, that object's field may still show. */
  readonly through: boolean;
}
const LACKS: FoundField = { shape: undefined, lacks: true, through: true };

/** A field of a shape, or `undefined` when nothing it may be has one. */
export const fieldOf = (shape: Shape, name: string): Shape | undefined => {
  // A record a loop spreads into its next turn holds itself, so what each record gives is read again
  // until nothing is added to it. Every record is read once each time.
  const known = new Map<string, FoundField>();
  let read = new Set<string>();
  let grew = false;
  const ofRecord = (record: Extract<Shape, { kind: "record" }>): FoundField => {
    const before = known.get(record.id) ?? { shape: undefined, lacks: false, through: false };
    if (read.has(record.id)) return before;
    read.add(record.id);
    let found: Shape | undefined;
    let lacks = true;
    let through = true;
    // From the end: a later part replaces an earlier one, and what a copy lacks shows through it.
    for (const part of record.parts.toReversed()) {
      if ("name" in part && part.name !== name) continue;
      const given: FoundField =
        "name" in part
          ? { shape: part.cell.shape, lacks: false, through: false }
          : ofShape(part.spread.shape);
      if (given.shape !== undefined) found = join(found ?? NONE, given.shape);
      lacks &&= given.lacks;
      if (given.through) continue;
      through = false;
      lacks = false;
      break;
    }
    const added = record.added.get(name);
    if (added !== undefined) found = join(found ?? NONE, added.shape);
    const after = { shape: found, lacks, through };
    if (
      after.lacks !== before.lacks ||
      after.through !== before.through ||
      (after.shape === undefined ? "" : signature(after.shape)) !==
        (before.shape === undefined ? "" : signature(before.shape))
    )
      grew = true;
    known.set(record.id, after);
    return after;
  };
  const ofMember = (item: Shape): FoundField => {
    if (item.kind === "record") return ofRecord(item);
    // What an input row leaves out is known by its path, so it is not said a second time.
    if (item.kind === "input")
      return { shape: { ...item, path: [...item.path, name] }, lacks: false, through: true };
    if (item.kind !== "constant") return LACKS;
    const { value, path } = item;
    return typeof value === "object" && value !== null && Object.hasOwn(value, name)
      ? {
          shape: {
            kind: "constant",
            value: (value as Readonly<Record<string, unknown>>)[name],
            path: [...path, name],
          },
          lacks: false,
          through: false,
        }
      : LACKS;
  };
  const ofShape = (from: Shape): FoundField => {
    // Nothing is known yet of a value no reading has reached.
    if (from.kind === "none") return { shape: NONE, lacks: false, through: false };
    const each = membersOf(from).map(ofMember);
    const shapes = each.flatMap((item) => (item.shape === undefined ? [] : [item.shape]));
    return {
      shape: shapes.length === 0 ? undefined : join(...shapes),
      lacks: each.some((item) => item.lacks),
      through: each.some((item) => item.through),
    };
  };
  for (;;) {
    grew = false;
    read = new Set();
    const { shape: found, lacks } = ofShape(shape);
    if (!grew) return found === undefined ? undefined : lacks ? join(found, ABSENT) : found;
  }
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
        ? join(
            ...shape.value.map((value: unknown, index): Shape => ({
              kind: "constant",
              value,
              path: [...shape.path, String(index)],
            })),
          )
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
