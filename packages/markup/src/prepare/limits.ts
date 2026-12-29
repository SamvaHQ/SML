import type { CompiledTemplate } from "../compiled-template";
import { isObject } from "../internal/guards";
import { PREPARE_INPUT } from "./ir";

// The numbers a preparation is written with that decide something about the input: a list cut to
// three rows, a total compared with fifty. An off-by-one shows just beside such a number, so a
// check that varies an example tries those lengths and values.

export interface LiteralLimits {
  /** Lengths, by the input path of the list: `walks`. */
  readonly rows: ReadonlyMap<string, readonly number[]>;
  /** Values, by the input path of the number: `order.total`. */
  readonly values: ReadonlyMap<string, readonly number[]>;
}

type Path = readonly string[];
type Node = Readonly<Record<string, unknown>>;

/** Longer lists are for a person to try: a message with hundreds of rows is not an off-by-one. */
const MOST_ROWS = 50;

/** Methods and calls that leave each row the row it was. */
const SAME_ROWS: ReadonlySet<string> = new Set(["filter", "sort", "slice", "toReversed", "unique"]);

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : undefined);

/** The literal limits of a compiled preparation, for the parts of the input it can follow them to. */
export const literalLimits = ({ prepare }: Pick<CompiledTemplate, "prepare">): LiteralLimits => {
  const rows = new Map<string, Set<number>>();
  const values = new Map<string, Set<number>>();
  if (prepare === undefined) return { rows: new Map(), values: new Map() };
  const names = new Map<string, unknown>();
  /** The name each block reads one item of a collection by. */
  const items = new Map<string, unknown>();

  const every = (value: unknown, visit: (node: Node) => void): void => {
    if (Array.isArray(value)) for (const item of value) every(item, visit);
    else if (isObject(value)) {
      visit(value);
      for (const item of Object.values(value)) every(item, visit);
    }
  };

  /** The part of the input a value is, or is some of the rows of. */
  const source = (value: unknown, seen: ReadonlySet<string> = new Set()): Path | undefined => {
    if (!isObject(value)) return undefined;
    if (typeof value["get"] === "string") {
      const name = value["get"];
      if (name === PREPARE_INPUT) return [];
      if (seen.has(name)) return undefined;
      const inside = new Set([...seen, name]);
      if (names.has(name)) return source(names.get(name), inside);
      const list = items.has(name) ? source(items.get(name), inside) : undefined;
      return list === undefined ? undefined : [...list, "*"];
    }
    if (typeof value["field"] === "string") {
      const owner = source(value["of"], seen);
      return owner === undefined ? undefined : [...owner, value["field"]];
    }
    const kept = value["each"] ?? value["call"];
    if (typeof kept === "string" && SAME_ROWS.has(kept))
      return source(value["each"] === undefined ? first(value["args"]) : value["of"], seen);
    // What stands in for a missing list is no list of the input.
    return source(first(value["fallback"] ?? value["default"]), seen);
  };

  every(prepare.steps, (node) => {
    if (typeof node["let"] === "string") names.set(node["let"], node["value"]);
    if (typeof node["for"] === "string") items.set(node["for"], node["of"]);
    const block = node["as"];
    if (Array.isArray(block) && typeof block[0] === "string") items.set(block[0], node["of"]);
  });
  const note = (into: Map<string, Set<number>>, path: Path | undefined, limit: unknown): void => {
    if (path === undefined || path.length === 0 || typeof limit !== "number") return;
    if (into === rows && (!Number.isInteger(limit) || limit < 0 || limit > MOST_ROWS)) return;
    const name = path.join(".");
    into.set(name, (into.get(name) ?? new Set()).add(limit));
  };
  const compared = (value: unknown, limit: unknown): void => {
    if (isObject(value) && (value["call"] === "length" || value["call"] === "size"))
      note(rows, source(first(value["args"])), limit);
    else note(values, source(value), limit);
  };
  every(prepare.steps, (node) => {
    const { args } = node;
    if (!Array.isArray(args)) return;
    if (node["call"] === "slice")
      for (const limit of args.slice(1)) note(rows, source(args[0]), limit);
    if (node["cmp"] !== undefined) {
      compared(args[0], args[1]);
      compared(args[1], args[0]);
    }
  });
  const listed = (found: ReadonlyMap<string, ReadonlySet<number>>) =>
    new Map([...found].map(([path, limits]) => [path, [...limits].toSorted((a, b) => a - b)]));
  return { rows: listed(rows), values: listed(values) };
};
