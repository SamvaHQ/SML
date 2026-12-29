import { explainInputs, literalLimits, type InputFact } from "@samva/markup/compiler";

import type { CompiledEntry } from "./compile";
import { digestOf, digestOfJson } from "./internal/edit-journal";
import { isObject } from "./internal/guards";

// Inputs a message was not written with, made from the examples it was. Each differs from one
// example by a named change, such as a field left out or a fourth row, so a failure says what caused
// it. They are made in memory for one check and never reach a file, the inferred schema, a revision
// or an export.

/** Part of every case's id. It moves when the same edits would make another input. */
export const CASES_VERSION = 1;

type Path = readonly (string | number)[];

/** One change of an example, named so that it can be made again without storing a value. */
export interface CaseEdit {
  /** `omit`, `null`, `blank`, `rows.4`, `is.0` and the others `EDITS` lists. */
  readonly do: string;
  /** The field in that example, with row indexes. */
  readonly at: Path;
}

export interface InputCase {
  /** Names the example, its content and the edits. `sml check --replay` takes it. */
  readonly id: string;
  /** The change in words: `Without meeting`. */
  readonly label: string;
  /** The example it was made from. */
  readonly example: string;
  readonly edits: readonly CaseEdit[];
  /** The input path the first edit is about, with `*` for any row. */
  readonly path: string;
}

/** Something no case could be made for, so nothing is claimed about it. */
export interface CaseGap {
  readonly path: string;
  readonly reason: string;
}

// ── Edits ───────────────────────────────────────────────────────────────────

const LONG =
  "A much longer piece of text than any example has, of the kind a person writes when nobody told them there was no room for it";
const TEXTS: Readonly<Record<string, string>> = {
  long: LONG,
  unicode: "Zoë 東京 مرحبا 👩‍👩‍👧",
  markup: `<b>"Fish" & 'chips'</b>`,
};
const FILLS: Readonly<Record<string, unknown>> = { string: "Example", number: 1, boolean: true };
const QUERY = "a=1&b=two%20words";

// Text an example shows to have a form of its own. Other text in its place would say nothing.
const ADDRESS = /^[a-z][a-z\d+.-]*:\S+$/i;
const DATE = /^\d{4}-\d{2}(?:-\d{2})?(?:[T ][\d:.]+(?:Z|[+-][\d:]+)?)?$/;

/** More rows than this are a load test, which a case id must not be able to ask for. */
const MOST_ROWS = 200;

const isIndex = (part: string | number): part is number => typeof part === "number";

const valueAt = (input: unknown, path: Path): unknown =>
  path.reduce<unknown>(
    (value, part) =>
      Array.isArray(value) && isIndex(part)
        ? value[part]
        : isObject(value) && Object.hasOwn(value, part)
          ? value[part]
          : undefined,
    input,
  );

/** The input with the value at a path replaced, or left out; `undefined` when its owner is absent. */
const replaced = (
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

/** `rows` made into `count` of them. Added ones repeat those there, each with an id of its own. */
const resized = (rows: readonly unknown[], count: number, key: string | undefined) =>
  Array.from({ length: count }, (_, index) => {
    if (index < rows.length) return rows[index];
    const row = rows[index % rows.length];
    if (key === undefined || !isObject(row)) return row;
    const id = row[key];
    return { ...row, [key]: typeof id === "number" ? id + 1000 * index : `${String(id)}-${index}` };
  });

const valueDigest = (value: unknown): string => digestOf(JSON.stringify(value) ?? "").slice(0, 6);

/** An input with one edit made, or `undefined` when the example has no such place any more. */
const edited = (
  input: unknown,
  { do: how, at }: CaseEdit,
  facts: readonly InputFact[],
): unknown => {
  const [name = "", first = "", ...rest] = how.split(".");
  const now = valueAt(input, at);
  const to = (value: unknown) => replaced(input, at, { to: value });
  switch (name) {
    case "omit":
      return replaced(input, at, "omit");
    case "null":
      return to(null);
    case "blank":
      return to("");
    case "flip":
      return typeof now === "boolean" ? to(!now) : undefined;
    case "fill":
      return Object.hasOwn(FILLS, first) ? to(FILLS[first]) : undefined;
    case "is": {
      const value = Number([first, ...rest].join("."));
      return Number.isFinite(value) ? to(value) : undefined;
    }
    case "enum": {
      const fact = facts.find(({ path }) => path === patternOf(at));
      const values = fact?.limits["enum"];
      const value = Array.isArray(values)
        ? values.find((item: unknown) => valueDigest(item) === first)
        : undefined;
      return value === undefined ? undefined : to(value);
    }
    case "query":
      return typeof now === "string"
        ? to(`${now}${now.includes("?") ? "&" : "?"}${QUERY}`)
        : undefined;
    case "rows": {
      const count = Number(first);
      return Array.isArray(now) &&
        (now.length > 0 || count === 0) &&
        Number.isInteger(count) &&
        count <= MOST_ROWS
        ? to(resized(now, count, rest.length === 0 ? undefined : rest.join(".")))
        : undefined;
    }
    case "twice":
      return Array.isArray(now) && now.length > 0 ? to([...now, now[0]]) : undefined;
    case "mixed":
      return Array.isArray(now) && now.length > 2
        ? to([...now.filter((_, index) => index % 2 === 0), ...now.filter((_, i) => i % 2 === 1)])
        : undefined;
    default:
      return Object.hasOwn(TEXTS, name) ? to(TEXTS[name]) : undefined;
  }
};

const patternOf = (path: Path): string =>
  path.map((part) => (isIndex(part) ? "*" : part)).join(".");

const nameOf = (path: Path): string => path.join(".");

const LABELS: Readonly<Record<string, (field: string) => string>> = {
  omit: (field) => `Without ${field}`,
  null: (field) => `${field} is null`,
  blank: (field) => `${field} is blank`,
  flip: (field) => `The other side of ${field}`,
  fill: (field) => `With ${field}`,
  enum: (field) => `Another value of ${field}`,
  query: (field) => `More in the address of ${field}`,
  twice: (field) => `The same row twice in ${field}`,
  mixed: (field) => `${field} in another order`,
  long: (field) => `Long text in ${field}`,
  unicode: (field) => `Other scripts in ${field}`,
  markup: (field) => `Markup in ${field}`,
};

const labelOf = ({ do: how, at }: CaseEdit): string => {
  const [name = "", first = ""] = how.split(".");
  const field = nameOf(at);
  if (name === "rows")
    return first === "0" ? `No ${field}` : `${first} row${first === "1" ? "" : "s"} in ${field}`;
  return name === "is" ? `${field} is ${how.slice(3)}` : (LABELS[name]?.(field) ?? how);
};

// ── Ids ─────────────────────────────────────────────────────────────────────

const written = (part: string): string =>
  encodeURIComponent(part).replaceAll(".", "%2E").replaceAll("'", "%27").replaceAll("*", "%2A");

const digests = new WeakMap<object, string>();

/** A short digest of an example, worked out once however many cases are made from it. */
const exampleDigest = (input: unknown): string => {
  const known = isObject(input) ? digests.get(input) : undefined;
  if (known !== undefined) return known;
  const digest = digestOfJson(input).slice(0, 10);
  if (isObject(input)) digests.set(input, digest);
  return digest;
};

const idOf = (example: string, input: unknown, edits: readonly CaseEdit[]): string =>
  [
    CASES_VERSION,
    example,
    exampleDigest(input),
    edits
      .map(
        ({ do: how, at }) =>
          `${how.split(".").map(written).join(".")}@${at.map((part) => (isIndex(part) ? part : written(/^\d+$/.test(part) ? `"${part}"` : part))).join(".")}`,
      )
      .join("+"),
  ].join(":");

const caseOf = (
  example: string,
  input: unknown,
  edits: readonly CaseEdit[],
): InputCase | undefined => {
  const [first] = edits;
  return first === undefined
    ? undefined
    : {
        id: idOf(example, input, edits),
        label: edits.map(labelOf).join(", "),
        example,
        edits,
        path: patternOf(first.at),
      };
};

const unescaped = (part: string): string | undefined => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- The platform reports a malformed escape only by throwing.
  try {
    return decodeURIComponent(part);
  } catch {
    return undefined;
  }
};

interface CaseName {
  readonly version: number;
  readonly example: string;
  readonly digest: string;
  readonly edits: readonly CaseEdit[];
}

const readId = (id: string): CaseName | undefined => {
  const [version = "", example = "", digest = "", edits = "", ...more] = id.split(":");
  if (more.length > 0 || !/^\d+$/.test(version) || !/^[\da-f]{10}$/.test(digest)) return undefined;
  const read = edits.split("+").map((edit): CaseEdit | undefined => {
    const [how, at, ...others] = edit.split("@");
    if (!how || !at || others.length > 0) return undefined;
    const name = how.split(".").map(unescaped);
    const path = at.split(".").map((part) => {
      if (/^\d+$/.test(part)) return Number(part);
      const text = unescaped(part);
      return text === undefined ? undefined : /^"\d+"$/.test(text) ? text.slice(1, -1) : text;
    });
    return name.includes(undefined) || path.includes(undefined)
      ? undefined
      : { do: name.join("."), at: path.filter((part) => part !== undefined) };
  });
  return read.includes(undefined)
    ? undefined
    : {
        version: Number(version),
        example,
        digest,
        edits: read.filter((edit) => edit !== undefined),
      };
};

/** What a case makes of its example, or why the example it was made from is not there now. */
export type MadeCase =
  | { readonly ok: true; readonly case: InputCase; readonly input: unknown }
  /** `invalid` is no case id; `stale` is one of another example, or of another version of this package. */
  | {
      readonly ok: false;
      readonly kind: "invalid" | "stale";
      /** The example it names, which need not be there. */
      readonly example?: string | undefined;
      /** The example is there, and holds something else now. */
      readonly changed: boolean;
      readonly reason: string;
    };

const make = (input: unknown, edits: readonly CaseEdit[], facts: readonly InputFact[]): unknown =>
  edits.reduce<unknown>((value, edit) => edited(value, edit, facts), input);

/** Every fact of an entry, for an HTML one; other entries say nothing of where a field comes from. */
export const factsOf = ({ compiled, trace, fixtures }: CompiledEntry): readonly InputFact[] =>
  trace === undefined ? [] : explainInputs(compiled, trace, fixtures);

/** Make a case again from its id, for the example as it is now. */
export const caseFromId = (
  entry: CompiledEntry,
  id: string,
  facts: readonly InputFact[] = factsOf(entry),
): MadeCase => {
  const name = readId(id);
  if (name === undefined)
    return { ok: false, kind: "invalid", changed: false, reason: "That is not a case id." };
  const stale = (reason: string, changed = false): MadeCase => ({
    ok: false,
    kind: "stale",
    example: name.example,
    changed,
    reason,
  });
  if (name.version !== CASES_VERSION)
    return stale("The case was made by another version of @samva/vite.");
  if (!Object.hasOwn(entry.fixtures, name.example))
    return stale(`${entry.id} has no example ${name.example} now.`);
  const base = entry.fixtures[name.example];
  if (exampleDigest(base) !== name.digest)
    return stale(`Example ${name.example} changed since the case was made.`, true);
  const input = make(base, name.edits, facts);
  const found = caseOf(name.example, base, name.edits);
  return input === undefined || found === undefined
    ? stale(`Example ${name.example} no longer allows that change.`)
    : { ok: true, case: found, input };
};

/** A case of an example, made from edits; `undefined` when the example has no place for one. */
export const madeCase = (
  entry: CompiledEntry,
  example: string,
  edits: readonly CaseEdit[],
  facts: readonly InputFact[],
): { readonly case: InputCase; readonly input: unknown } | undefined => {
  const base = entry.fixtures[example];
  const input = make(base, edits, facts);
  const found = caseOf(example, base, edits);
  return input === undefined || found === undefined ? undefined : { case: found, input };
};

// ── Planning ────────────────────────────────────────────────────────────────

/** The first place in an input a path leads to, following the first row that has it. */
export const placeOf = (
  input: unknown,
  path: readonly string[],
  absent = false,
): Path | undefined => {
  const [part, ...rest] = path;
  if (part === undefined) return [];
  if (part === "*") {
    if (!Array.isArray(input)) return undefined;
    for (const [index, row] of input.entries()) {
      const inside = placeOf(row, rest, absent);
      if (inside !== undefined) return [index, ...inside];
    }
    return undefined;
  }
  if (!isObject(input)) return undefined;
  if (!Object.hasOwn(input, part)) return absent && rest.length === 0 ? [part] : undefined;
  const inside = placeOf(input[part], rest, absent);
  return inside === undefined ? undefined : [part, ...inside];
};

interface Candidate {
  readonly example: string;
  readonly edit: CaseEdit;
  /** The message says it refuses this, so there is nothing to combine it with. */
  readonly refused?: true;
}

/** One from each list in turn, so that a few cases cover each kind of change. */
const interleaved = <Item>(lists: readonly (readonly Item[])[]): readonly Item[] =>
  Array.from({ length: Math.max(0, ...lists.map((list) => list.length)) }, (_, index) =>
    lists.flatMap((list) => (index < list.length ? [list[index]!] : [])),
  ).flat();

/** Every single change worth trying, those most likely to matter first. */
const candidatesOf = (
  entry: CompiledEntry,
  facts: readonly InputFact[],
): { readonly found: readonly Candidate[]; readonly gaps: readonly CaseGap[] } => {
  const { trace, fixtures, compiled } = entry;
  if (trace === undefined) return { found: [], gaps: [] };
  const examples = Object.entries(fixtures);
  const gaps: CaseGap[] = [];
  const optional: Candidate[] = [];
  const rows: Candidate[] = [];
  const empties: Candidate[] = [];
  const nulls: Candidate[] = [];
  const others: Candidate[] = [];
  const texts: Candidate[] = [];
  const numbers: Candidate[] = [];
  const refusedOmits: Candidate[] = [];
  const refusedNulls: Candidate[] = [];

  const conditions = new Set(
    trace.values.flatMap(({ field, input, computed }) =>
      field === "condition"
        ? [...(input === undefined ? [] : [input]), ...(computed?.from ?? [])]
        : [],
    ),
  );
  const addresses = new Set(
    trace.values.flatMap(({ attribute, input }) =>
      input !== undefined && (attribute === "href" || attribute === "url") ? [input] : [],
    ),
  );
  const keys = new Map(
    trace.nodes.flatMap(({ loops = [] }) =>
      loops.flatMap(({ list, key }) => (key === undefined ? [] : [[list, key.split(".").at(-1)!]])),
    ),
  );
  const limits = literalLimits(compiled);
  // What decides which part of a message shows is tried before what is only shown.
  const ordered = facts.toSorted(
    (left, right) => Number(conditions.has(right.path)) - Number(conditions.has(left.path)),
  );
  for (const fact of ordered) {
    const path = fact.path.split(".");
    const held = examples.flatMap(([example, input]) => {
      const at = placeOf(input, path);
      const value = at === undefined ? undefined : valueAt(input, at);
      return at === undefined || value === null || value === undefined
        ? []
        : [{ example, at, value }];
    });
    const [type] = fact.types;
    const [first] = held;
    if (first === undefined) {
      const owner = examples.flatMap(([example, input]) => {
        const at = placeOf(input, path, true);
        return at === undefined ? [] : [{ example, at }];
      })[0];
      if (owner !== undefined && type !== undefined && fact.typeFrom !== "assumed") {
        const values = fact.limits["enum"];
        const how = Array.isArray(values)
          ? `enum.${valueDigest(values[0])}`
          : type === "integer"
            ? "fill.number"
            : `fill.${type}`;
        if (Array.isArray(values) || Object.hasOwn(FILLS, how.slice(5))) {
          others.push({ example: owner.example, edit: { do: how, at: owner.at } });
          continue;
        }
      }
      gaps.push({
        path: fact.path,
        reason: fact.unproven ?? "No example has a value for it, so none was changed.",
      });
      continue;
    }
    if (fact.unproven !== undefined) gaps.push({ path: fact.path, reason: fact.unproven });
    const change = (how: string, from = first): Candidate => ({
      example: from.example,
      edit: { do: how, at: from.at },
    });
    const row = path.at(-1) === "*";
    if (!row) (fact.presence === "optional" ? optional : refusedOmits).push(change("omit"));
    if (!row) (fact.nullable ? nulls : refusedNulls).push(change("null"));
    const values = fact.limits["enum"];
    if (Array.isArray(values)) {
      const used = new Set(held.map(({ value }) => JSON.stringify(value)));
      for (const value of values)
        if (value !== null && !used.has(JSON.stringify(value)))
          others.push(change(`enum.${valueDigest(value)}`));
      continue;
    }
    if (type === "array") {
      const longest = held.toSorted(
        (left, right) => [right.value].flat().length - [left.value].flat().length,
      )[0]!;
      const length = [longest.value].flat().length;
      const counts = new Set([
        0,
        1,
        ...[...(limits.rows.get(fact.path) ?? [])].flatMap((limit) => [
          limit,
          limit + 1,
          limit - 1,
        ]),
        ...["minItems", "maxItems"].flatMap((word) => {
          const limit = fact.limits[word];
          return typeof limit === "number" ? [limit] : [];
        }),
        length + 1,
      ]);
      const tried = new Set(held.map(({ value }) => [value].flat().length));
      const key = keys.get(fact.path) ?? (isObject([longest.value].flat()[0]) ? "id" : undefined);
      const keyed =
        key !== undefined &&
        isObject([longest.value].flat()[0]) &&
        Object.hasOwn(Object([longest.value].flat()[0]), key)
          ? `.${key}`
          : "";
      for (const count of counts)
        if (count >= 0 && !tried.has(count) && (length > 0 || count === 0))
          rows.push(change(`rows.${count}${count > length ? keyed : ""}`, longest));
      if (length > 2) rows.push(change("mixed", longest));
      if (length > 0 && keyed === "") rows.push(change("twice", longest));
      continue;
    }
    if (type === "boolean") others.push(change("flip"));
    if (type === "number" || type === "integer") {
      const near = [...(limits.values.get(fact.path) ?? [])].flatMap((limit) => [
        limit,
        limit - 1,
        limit + 1,
      ]);
      const bounds = ["minimum", "maximum"].flatMap((word) => {
        const limit = fact.limits[word];
        return typeof limit === "number" ? [limit] : [];
      });
      for (const value of new Set([0, ...near, ...bounds]))
        if (!held.some((item) => item.value === value)) numbers.push(change(`is.${value}`));
    }
    if (type === "string") {
      if (!held.some(({ value }) => value === "")) empties.push(change("blank"));
      const address =
        addresses.has(fact.path) || held.every(({ value }) => ADDRESS.test(`${value}`));
      if (address) texts.push(change("query"));
      else if (!held.every(({ value }) => DATE.test(`${value}`)))
        texts.push(...Object.keys(TEXTS).map((name) => change(name)));
    }
  }
  // Three kinds of text in one field say as much as each in every field.
  const spread = texts.toSorted(
    (left, right) =>
      texts.filter(({ edit }) => edit.do === left.edit.do).indexOf(left) -
      texts.filter(({ edit }) => edit.do === right.edit.do).indexOf(right),
  );
  return {
    found: interleaved([
      optional,
      rows,
      empties,
      nulls,
      others,
      spread,
      numbers,
      // Each field left out says more than one field left out and null.
      [...refusedOmits, ...refusedNulls].map((item) => ({ ...item, refused: true as const })),
    ]),
    gaps,
  };
};

type MadeInput = { readonly case: InputCase; readonly input: unknown };

/** The changes to try on an entry's examples, made one at a time as they are asked for. */
export interface CasePlan {
  readonly gaps: readonly CaseGap[];
  readonly cases: Iterable<MadeInput>;
}

function* once(made: Iterable<MadeInput | undefined>): Iterable<MadeInput> {
  const seen = new Set<string>();
  for (const item of made) {
    if (item === undefined || seen.has(item.case.id)) continue;
    seen.add(item.case.id);
    yield item;
  }
}

/** Every single change worth trying, in the order that covers the most with the first few. */
export const planCases = (entry: CompiledEntry, facts: readonly InputFact[]): CasePlan => {
  const { found, gaps } = candidatesOf(entry, facts);
  const made = function* () {
    for (const { example, edit } of found) yield madeCase(entry, example, [edit], facts);
  };
  return { gaps, cases: once(made()) };
};

/** Numbers in [0, 1) that depend on nothing but the seed (mulberry32). */
const randomFrom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
};

const overlaps = (left: Path, right: Path): boolean =>
  left.slice(0, Math.min(left.length, right.length)).every((part, index) => part === right[index]);

/** How many combinations are drawn before a project with few fields counts as used up. */
const MOST_DRAWS = 4_000;

/** Every single change, then two or three at once that the seed chooses. */
export const planStress = (
  entry: CompiledEntry,
  facts: readonly InputFact[],
  seed: number,
): CasePlan => {
  const { found, gaps } = candidatesOf(entry, facts);
  const made = function* () {
    for (const { example, edit } of found) yield madeCase(entry, example, [edit], facts);
    const random = randomFrom(seed);
    const taken = found.filter((item) => item.refused !== true);
    for (let draw = 0; draw < MOST_DRAWS && taken.length > 1; draw += 1) {
      const { example } = taken[Math.floor(random() * taken.length)]!;
      const same = taken.filter((item) => item.example === example);
      const count = random() < 0.5 ? 2 : 3;
      const edits: CaseEdit[] = [];
      for (let pick = 0; pick < count * 2 && edits.length < count; pick += 1) {
        const { edit } = same[Math.floor(random() * same.length)]!;
        if (!edits.some(({ at }) => overlaps(at, edit.at))) edits.push(edit);
      }
      yield edits.length < 2 ? undefined : madeCase(entry, example, edits, facts);
    }
  };
  return { gaps, cases: once(made()) };
};
