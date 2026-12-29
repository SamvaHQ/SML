import { posix } from "node:path";

import type { TraceLoop } from "@samva/markup/compiler";
import { previewEmail, type EmailElementSelection } from "@samva/markup/edit";

import type { CompiledEntry } from "./compile";
import { isIndex, patternOf, replaced, valueAt, valuesAt } from "./input-paths";

// What tells the rows of an input list apart. An author says so with `data-key`, in any channel or
// language of a message, and a made input that repeated a row's key would be one no sender has.

/** A field of a row that names it. An empty path is the row itself. */
export type KeyPath = readonly string[];

interface RowKey {
  readonly path: KeyPath;
  /** One loop shows the rows of several input lists, so a key is unique among all of them. */
  readonly across: boolean;
}

interface ListKeys {
  readonly keys: readonly RowKey[];
  /** `prepare.js` works out a key of these rows, so no field of the input is one. */
  readonly prepared: boolean;
}

/** What names the rows of each input list that says, by the list's path: `order.items.*.parts`. */
export type RowKeys = ReadonlyMap<string, ListKeys>;

/** More examples than this say nothing new of where a prepared row came from. */
const MOST_EXAMPLES = 12;

type Key = string | number;

const isKey = (value: unknown): value is Key =>
  typeof value === "string" || (typeof value === "number" && Number.isFinite(value));

// ── Reading them ────────────────────────────────────────────────────────────

/** What an example's elements show, where only a render knows it. */
const selectionsOf = (entry: CompiledEntry, input: unknown): readonly EmailElementSelection[] => {
  const { compiled, trace, brandPlugin } = entry;
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- The renderer refuses an input by throwing, and the check of that example says why.
  try {
    return previewEmail(compiled, input, { trace, brandPlugin }).selections;
  } catch {
    return [];
  }
};

/** The rows of the input a loop shows, by their path, each with whether its key is a field of it. */
type ShownRows = ReadonlyMap<string, boolean>;

const keyPathOf = ({ key }: TraceLoop): KeyPath | undefined => key?.split(".").slice(1);

/** The key a preview names a row with, which is the last of those of the rows around it. */
const shownKey = (key: string | undefined): unknown => {
  const keys: unknown = key === undefined ? undefined : JSON.parse(key);
  return Array.isArray(keys) ? keys.at(-1) : undefined;
};

/**
 * The input rows each loop over a prepared list shows, by the loop's variable. A row a preparation
 * made from several, such as a group, is no row of the input and is not here.
 */
const preparedRows = (entry: CompiledEntry): ReadonlyMap<string, ShownRows> => {
  const nodes = entry.trace?.nodes ?? [];
  const found = new Map<string, Map<string, boolean>>();
  if (
    entry.compiled.email === undefined ||
    !nodes.some(({ loops = [] }) => loops.some(({ list }) => list.startsWith("$view."))) ||
    !nodes.some(({ loops = [] }) => loops.some(({ key }) => key !== undefined))
  )
    return found;
  for (const input of Object.values(entry.fixtures).slice(0, MOST_EXAMPLES))
    for (const { node, row } of selectionsOf(entry, input)) {
      const loop = node === undefined ? undefined : nodes[node]?.loops?.at(-1);
      if (loop === undefined || row?.input === undefined) continue;
      const at = row.input.split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : part));
      if (!isIndex(at.at(-1) ?? "")) continue;
      const held = valueAt(input, [...at, ...(keyPathOf(loop) ?? [])]);
      const shown = shownKey(row.key);
      const rows = found.get(loop.variable) ?? new Map<string, boolean>();
      const isField = isKey(held) && (shown === undefined || shown === held);
      rows.set(patternOf(at), isField && rows.get(patternOf(at)) !== false);
      found.set(loop.variable, rows);
    }
  return found;
};

interface Named {
  readonly list: string;
  /** Absent for a key that `prepare.js` works out. */
  readonly key: KeyPath | undefined;
  readonly across: boolean;
}

/** What each `data-key` of one entry says of a list of its input. */
const namedBy = (entry: CompiledEntry): readonly Named[] => {
  const prepared = preparedRows(entry);
  /** The input rows a variable stands for. A variable is one loop's alone in a whole template. */
  const variables = new Map<string, ShownRows>();
  return (entry.trace?.nodes ?? []).flatMap(({ loops = [] }) =>
    loops.flatMap((loop, depth) => {
      if (variables.has(loop.variable)) return [];
      const [first = "", ...rest] = loop.list.split(".");
      const owners = first.startsWith("$") ? [...(variables.get(first)?.keys() ?? [])] : [first];
      const rows =
        prepared.get(loop.variable) ??
        new Map(owners.map((owner) => [[owner, ...rest, "*"].join("."), true]));
      variables.set(loop.variable, rows);
      const key = keyPathOf(loop);
      if (key === undefined) return [];
      const around = loops
        .slice(0, depth)
        .flatMap(({ variable }) => [...(variables.get(variable)?.keys() ?? [])]);
      return [...rows].map(([row, isField]) => {
        const list = row.slice(0, -".*".length);
        const owner = list.slice(0, list.lastIndexOf("*") + 1);
        return {
          list,
          key: isField ? key : undefined,
          across: owner !== "" && !around.includes(owner),
        };
      });
    }),
  );
};

const read = new WeakMap<CompiledEntry, readonly Named[]>();

/** What tells rows apart in any of `entries`, which are the channels and languages of one message. */
export const rowKeysOf = (entries: readonly CompiledEntry[]): RowKeys => {
  const named = entries.flatMap((entry) => {
    const found = read.get(entry) ?? namedBy(entry);
    read.set(entry, found);
    return found;
  });
  return new Map(
    [...Map.groupBy(named, ({ list }) => list)].map(([list, all]) => [
      list,
      {
        prepared: all.some(({ key }) => key === undefined),
        keys: [
          ...Map.groupBy(
            all.filter(({ key }) => key !== undefined),
            ({ key }) => key!.join("."),
          ),
        ]
          .toSorted(([left], [right]) => (left < right ? -1 : 1))
          .map(([, same]) => ({
            path: same[0]!.key!,
            across: same.some(({ across }) => across),
          })),
      },
    ]),
  );
};

/** The channels and languages of the message an entry is of, which share its examples. */
export const familyOf = (
  entry: CompiledEntry,
  entries: readonly CompiledEntry[],
): readonly CompiledEntry[] => {
  const folder = posix.dirname(entry.entryPath);
  return entries.filter(({ entryPath }) => posix.dirname(entryPath) === folder);
};

// ── Holding an input to them ────────────────────────────────────────────────

const under = (row: unknown, path: KeyPath): unknown => valueAt(row, path);

const repeats = (rows: readonly unknown[], path: KeyPath): number => {
  const keys = rows.map((row) => under(row, path)).filter(isKey);
  return keys.length - new Set(keys.map(String)).size;
};

/** The first key an input gives to more rows than the example it was made from does. */
export const repeatedKey = (
  keys: RowKeys,
  example: unknown,
  input: unknown,
): string | undefined => {
  for (const [list, { keys: fields }] of keys)
    for (const { path, across } of fields) {
      const count = (from: unknown): number => {
        const lists = valuesAt(from, list.split(".")).filter(Array.isArray);
        return (across ? [lists.flat()] : lists).reduce(
          (sum, rows) => sum + repeats(rows, path),
          0,
        );
      };
      if (count(input) > count(example)) return [list, "*", ...path].join(".");
    }
  return undefined;
};

// ── New rows ────────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const DATED = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/;

/** More tries than this mean that a key has no room for another value. */
const MOST_TRIES = 1_000;

/** The `count`th value after a key that is still one of its kind. */
const after = (key: Key, count: number): Key | undefined => {
  if (typeof key === "number") {
    const next = key + 1000 * count;
    return Number.isSafeInteger(Math.trunc(next)) ? next : undefined;
  }
  const [date] = DATED.exec(key) ?? [];
  if (date === undefined) return `${key}-${count}`;
  const moved = new Date(Date.parse(date) + count * DAY);
  return Number.isNaN(moved.getTime())
    ? undefined
    : `${moved.toISOString().slice(0, date.length)}${key.slice(date.length)}`;
};

/** A key no row in `taken` has, starting from the one of the row a new row repeats. */
const unused = (key: Key, from: number, taken: ReadonlySet<string>): Key | undefined => {
  for (let count = from; count < from + MOST_TRIES; count += 1) {
    const next = after(key, count);
    if (next === undefined) return undefined;
    if (!taken.has(String(next))) return next;
  }
  return undefined;
};

export interface Grown {
  readonly rows: readonly unknown[];
  /** Each new key is its row's own with the row's number, which is how the first cases were made. */
  readonly plain: boolean;
}

/**
 * `rows` made into `count` of them. Added ones repeat those there, each with keys no other row in
 * `all` has. `undefined` when there is no such key.
 */
export const grown = (
  rows: readonly unknown[],
  count: number,
  paths: readonly KeyPath[],
  all: readonly unknown[],
): Grown | undefined => {
  const whole = rows.filter((row) => paths.every((path) => isKey(under(row, path))));
  if (whole.length === 0) return undefined;
  const added: unknown[] = [];
  const taken = paths.map(
    (path) =>
      new Set(
        [...all, ...rows]
          .map((row) => under(row, path))
          .filter(isKey)
          .map(String),
      ),
  );
  let plain = whole.length === rows.length && paths.length === 1 && paths[0]!.length === 1;
  for (let index = rows.length; index < count; index += 1) {
    let row = whole[index % whole.length];
    for (const [which, path] of paths.entries()) {
      const key = under(row, path);
      const next = isKey(key) ? unused(key, index, taken[which]!) : undefined;
      if (next === undefined) return undefined;
      plain &&= next === (typeof key === "number" ? key + 1000 * index : `${key}-${index}`);
      taken[which]!.add(String(next));
      row = replaced(row, path, { to: next });
    }
    added.push(row);
  }
  return { rows: [...rows, ...added], plain };
};
