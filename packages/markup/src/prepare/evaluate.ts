/* oxlint-disable samva/no-hand-rolled-object-guard, samva/no-unsafe-type-assertion -- The evaluator walks untrusted compiled JSON and input; the guards here are the validation, and the narrowing casts follow a key-presence check. */
/* oxlint-disable samva/no-try-catch-or-throw, samva/no-error-constructor -- A refused operation unwinds one synchronous evaluation; the renderer turns it into its RenderError. */
import type { CompiledSource } from "../compiled-template";
import { PREPARE_INPUT, PREPARE_LIMITS, type PreparationProgram, type PrepareCall } from "./ir";

// Runs the operations a `prepare.js` compiled to. Values keep their JavaScript meaning, and an
// operation whose JavaScript result would be `NaN`, "undefined" or a coercion is refused instead.
// Nothing here is a function the template supplies: every operation is one case below.

export class PrepareRefusal extends Error {
  constructor(
    readonly code: "prepare-limit" | "prepare-value" | "invalid-ir",
    message: string,
    readonly src: CompiledSource | undefined,
  ) {
    super(message);
    this.name = "PrepareRefusal";
  }
}

/** Where the records of a prepared view came from: an input row, by its path. */
export type PrepareOrigins = WeakMap<object, string>;

export interface PrepareOptions {
  readonly format: (name: string, args: readonly unknown[]) => string;
  /**
   * Records the input row behind each record of the result. It is kept beside the values and never
   * in them, so the result is the same with and without it.
   */
  readonly origins?: PrepareOrigins | undefined;
}

/** What finding the next item of a list costs, in the characters `PREPARE_LIMITS.scan` counts. */
const ITEM_COST = 8;
/** What a formatter costs, in the same characters: it can have to read a language's rules. */
const FORMAT_COST = 16 * PREPARE_LIMITS.scan;

type Dictionary = Record<string, unknown>;
type Flow = { readonly value: unknown } | "next" | "stop" | undefined;

const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const isRecord = (value: unknown): value is Dictionary =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Map) &&
  !(value instanceof Set);
const has = (value: object, key: string): boolean => Object.hasOwn(value, key);

/** Whether two paths run through different rows of one list, as two items of an order do. */
const areSiblings = (left: string, right: string): boolean => {
  const [a, b] = [left.split("."), right.split(".")];
  const at = a.findIndex((segment, index) => segment !== b[index]);
  return at >= 0 && at < b.length && /^\d+$/.test(a[at]!) && /^\d+$/.test(b[at]!);
};

/** Where each `needle` starts, as `replace` or `replaceAll` finds them. */
const matches = (text: string, needle: string, all: boolean): readonly number[] => {
  const found: number[] = [];
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at)) {
    found.push(at);
    at += Math.max(1, needle.length);
    // An empty needle is found once more at the end, and then again at the same place.
    if (!all || at > text.length) break;
  }
  return found;
};

/** How long a replacement is at one match, with `$$`, `$&`, `` $` `` and `$'` written out. */
const replacedLength = (text: string, needle: string, replacement: string, at: number): number => {
  const written: Readonly<Record<string, number>> = {
    $$: 1,
    "$&": needle.length,
    "$`": at,
    "$'": text.length - at - needle.length,
  };
  return [...replacement.matchAll(/\$[$&`']/g)].reduce(
    (length, [pattern]) => length + written[pattern]! - pattern.length,
    replacement.length,
  );
};

const describe = (value: unknown): string => {
  if (value === undefined) return "missing";
  if (value === null) return "null";
  if (Array.isArray(value)) return "a list";
  if (value instanceof Map) return "a Map";
  if (value instanceof Set) return "a Set";
  switch (typeof value) {
    case "string":
      return "text";
    case "number":
      return "a number";
    case "boolean":
      return "true or false";
    default:
      return "an object";
  }
};

class Evaluation {
  private readonly variables = new Map<string, unknown>();
  /** Lists, records, maps and sets this run created. The input is not among them. */
  private readonly owned = new WeakSet<object>();
  private readonly origins: PrepareOrigins | undefined;
  /** The input rows the value being computed has read, when origins are kept. */
  private rows: Set<string> | undefined;
  /** The input rows each variable was computed from. */
  private readonly sources = new Map<string, ReadonlySet<string>>();
  /** For each loop around the current step, the input row it is on, when it is on one. */
  private readonly visiting: (string | undefined)[] = [];
  /** The `[key, item]` pairs a visit of entries made, each of which stands for its item. */
  private readonly pairs = new WeakSet<object>();
  /** The records that hold a list, Map, Set or record this run created. */
  private readonly holders = new WeakMap<object, object[]>();
  /** Objects the input holds in more than one place, which no one path names. */
  private readonly shared = new WeakSet<object>();
  private steps = 0;
  private entries = 0;
  private characters = 0;
  private src: CompiledSource | undefined;

  constructor(
    input: unknown,
    private readonly options: PrepareOptions,
  ) {
    this.variables.set(PREPARE_INPUT, input);
    this.origins = options.origins;
    if (this.origins !== undefined) this.name(input, "", 0);
  }

  private refuse(message: string): never {
    throw new PrepareRefusal("prepare-value", message, this.src);
  }
  private malformed(): never {
    throw new PrepareRefusal("invalid-ir", "The preparation holds an unknown operation.", this.src);
  }
  private exceed(what: string): never {
    throw new PrepareRefusal("prepare-limit", `The preparation ${what}.`, this.src);
  }

  private name(value: unknown, path: string, depth: number): void {
    if (typeof value !== "object" || value === null || depth > PREPARE_LIMITS.depth) return;
    if (this.shared.has(value)) return;
    if (this.origins!.has(value)) {
      this.origins!.delete(value);
      this.shared.add(value);
    } else if (path !== "") this.origins!.set(value, path);
    for (const [key, item] of Object.entries(value))
      this.name(item, path === "" ? key : `${path}.${key}`, depth + 1);
  }

  private spend(depth: number): void {
    if (++this.steps > PREPARE_LIMITS.steps)
      this.exceed(`takes more than ${PREPARE_LIMITS.steps} operations`);
    if (depth > PREPARE_LIMITS.depth)
      this.exceed(`nests more than ${PREPARE_LIMITS.depth} operations inside one another`);
  }
  private store(count = 1): void {
    this.entries += count;
    if (this.entries > PREPARE_LIMITS.entries)
      this.exceed(`writes more than ${PREPARE_LIMITS.entries} list, record and Map entries`);
  }
  /** Account for text before it is created, so a doubling string never exists at full size. */
  private write(length: number): void {
    this.characters += length;
    if (this.characters > PREPARE_LIMITS.characters)
      this.exceed(`creates more than ${PREPARE_LIMITS.characters} characters of text`);
  }
  /** Account for reading text or a list, which writes nothing and still takes as long as it is. */
  private scan(length: number): void {
    this.steps += length / PREPARE_LIMITS.scan;
    if (this.steps > PREPARE_LIMITS.steps)
      this.exceed(`takes more than ${PREPARE_LIMITS.steps} operations`);
  }
  /** Account for finding a key, which reads all of one that is text. */
  private key(value: unknown): unknown {
    if (typeof value === "string") this.scan(value.length);
    return value;
  }
  /** `===`, which reads two texts of one length to their end. */
  private same(left: unknown, right: unknown): boolean {
    if (typeof left === "string" && typeof right === "string" && left.length === right.length)
      this.scan(left.length);
    return left === right;
  }
  private own<Value extends object>(value: Value): Value {
    this.owned.add(value);
    return value;
  }
  private list(items: readonly unknown[]): unknown[] {
    this.store(items.length);
    return this.own([...items]);
  }

  // ── Origins ───────────────────────────────────────────────────────────────

  /** Run one turn of a loop over `item`, remembering the input row it is on. */
  private turn<Result>(item: unknown, run: () => Result): Result {
    if (this.origins === undefined) return run();
    const row = Array.isArray(item) && this.pairs.has(item) ? (item[1] as unknown) : item;
    this.visiting.push(this.rowOf(row));
    const result = run();
    this.visiting.pop();
    return result;
  }

  /** The input row a value is, or stands for. */
  private rowOf(value: unknown): string | undefined {
    const origin =
      typeof value === "object" && value !== null ? this.origins?.get(value) : undefined;
    return origin !== undefined && /\.\d+$/.test(origin) ? origin : undefined;
  }

  /** Note that the value being computed reads an input row. */
  private reading(owner: unknown): void {
    const row = this.rows === undefined ? undefined : this.rowOf(owner);
    if (row !== undefined) this.rows!.add(row);
  }

  /** Compute a value, and say which input rows it read. */
  private noting<Value>(compute: () => Value): readonly [Value, ReadonlySet<string>] {
    const outer = this.rows;
    const rows = new Set<string>();
    if (this.origins !== undefined) this.rows = rows;
    const value = compute();
    this.rows = outer;
    return [value, rows];
  }

  /** Reading a variable reads what this turn computed it from. What an earlier turn read is past. */
  private recall(name: string): void {
    const row = this.visiting.at(-1);
    if (this.rows === undefined || row === undefined) return;
    for (const source of this.sources.get(name) ?? [])
      if (source === row || source.startsWith(`${row}.`) || row.startsWith(`${source}.`))
        this.rows.add(source);
  }

  /** Remember that a record holds what this run created, since a change to it changes the record. */
  private hold(record: object, value: unknown): void {
    if (this.origins === undefined || typeof value !== "object" || value === null) return;
    if (!this.owned.has(value)) return;
    const holders = this.holders.get(value) ?? [];
    holders.push(record);
    this.holders.set(value, holders);
  }

  /** A record this run created no longer stands for one input row, nor does one that holds it. */
  private unplace(value: unknown): void {
    if (this.origins === undefined || typeof value !== "object" || value === null) return;
    if (!this.owned.has(value)) return;
    this.origins.delete(value);
    const holders = this.holders.get(value) ?? [];
    this.holders.delete(value);
    for (const holder of holders) this.unplace(holder);
  }

  // ── Steps ─────────────────────────────────────────────────────────────────

  block(steps: unknown, depth: number): Flow {
    if (!Array.isArray(steps)) return this.malformed();
    for (const step of steps as readonly unknown[]) {
      const flow = this.step(step, depth);
      if (flow !== undefined) return flow;
    }
    return undefined;
  }

  private step(step: unknown, depth: number): Flow {
    this.spend(depth);
    if (!isRecord(step)) return this.malformed();
    if (Array.isArray(step.src)) this.src = step.src as unknown as CompiledSource;
    if (has(step, "let")) {
      const [value, rows] = this.noting(() => this.value(step.value, depth + 1));
      this.variables.set(String(step.let), value);
      if (this.origins !== undefined) this.sources.set(String(step.let), rows);
      return undefined;
    }
    if (has(step, "put")) {
      const target = this.value(step.of, depth + 1);
      const name = String(step.put);
      const [value, rows] = this.noting(() => this.value(step.value, depth + 1));
      if (!isRecord(target) || !this.owned.has(target) || FORBIDDEN.has(name))
        return this.refuse(
          `\`${name}\` can be set on an object this file creates, and this is ${describe(target)} of the input.`,
        );
      this.store();
      target[name] = value;
      const row = this.rowOf(target);
      if (
        row === undefined ||
        row !== this.visiting.at(-1) ||
        [...rows].some((other) => areSiblings(row, other))
      )
        this.unplace(target);
      this.hold(target, value);
      return undefined;
    }
    if (has(step, "for")) {
      for (const item of this.visited(step.of, depth + 1)) {
        this.spend(depth);
        this.variables.set(String(step.for), item);
        const flow = this.turn(item, () => this.block(step.do, depth + 1));
        if (flow === "stop") break;
        if (flow !== undefined && flow !== "next") return flow;
      }
      return undefined;
    }
    if (has(step, "count")) {
      const by = step.by;
      const up = step.while === "lt" || step.while === "le";
      if (typeof by !== "number" || !(up ? by > 0 : by < 0)) return this.malformed();
      const name = String(step.count);
      let at = this.number(this.value(step.from, depth + 1));
      for (;;) {
        // The limit can read the counter, and reads the one it is compared with.
        this.variables.set(name, at);
        if (!this.compare(step.while, at, this.value(step.to, depth + 1))) break;
        this.spend(depth);
        const flow = this.block(step.do, depth + 1);
        if (flow === "stop") break;
        if (flow !== undefined && flow !== "next") return flow;
        at += by;
      }
      return undefined;
    }
    if (has(step, "when")) {
      if (this.value(step.when, depth + 1)) return this.block(step.do, depth + 1);
      return step.else === undefined ? undefined : this.block(step.else, depth + 1);
    }
    if (has(step, "return")) return { value: this.value(step.return, depth + 1) };
    if (has(step, "do")) {
      this.value(step.do, depth + 1);
      return undefined;
    }
    if (step.next === true) return "next";
    if (step.stop === true) return "stop";
    return this.malformed();
  }

  /** The items a loop or a spread visits. A list may grow while it is visited, as in JavaScript. */
  private iterate(value: unknown): Iterable<unknown> {
    if (Array.isArray(value)) return value as readonly unknown[];
    if (value instanceof Set) return value;
    if (value instanceof Map) return this.entriesOf(value);
    return this.refuse(`A loop needs a list, and this is ${describe(value)}.`);
  }
  /** The items of what a loop or a spread is written over, which may be the visit of a collection. */
  private visited(node: unknown, depth: number): Iterable<unknown> {
    if (!isRecord(node) || !has(node, "visit")) return this.iterate(this.value(node, depth));
    const of = this.value(node.of, depth);
    const collection = Array.isArray(of) ? (of as readonly unknown[]) : of;
    if (!Array.isArray(collection) && !(collection instanceof Map) && !(collection instanceof Set))
      return this.refuse(
        `\`${String(node.visit)}\` needs a list, a Map or a Set, and this is ${describe(of)}.`,
      );
    switch (node.visit) {
      case "keys":
        return collection.keys();
      case "values":
        return collection.values();
      case "entries":
        return this.entriesOf(collection.entries());
      default:
        return this.malformed();
    }
  }
  private *entriesOf(entries: Iterable<readonly [unknown, unknown]>): Iterable<unknown> {
    for (const entry of entries) {
      const pair = this.list(entry);
      this.pairs.add(pair);
      yield pair;
    }
  }

  // ── Values ────────────────────────────────────────────────────────────────

  private value(node: unknown, depth: number): unknown {
    this.spend(depth);
    if (node === null || typeof node === "string" || typeof node === "boolean") return node;
    if (typeof node === "number") return Number.isFinite(node) ? node : this.malformed();
    if (!isRecord(node)) return this.malformed();
    const next = depth + 1;
    if (has(node, "get")) {
      this.recall(String(node.get));
      return this.variables.get(String(node.get));
    }
    if (has(node, "field")) {
      const owner = this.value(node.of, next);
      if (node.optional === true && (owner === undefined || owner === null)) return undefined;
      return this.field(owner, String(node.field));
    }
    if (has(node, "item")) {
      const owner = this.value(node.of, next);
      if (node.optional === true && (owner === undefined || owner === null)) return undefined;
      const index = this.value(node.item, next);
      if (!Array.isArray(owner))
        return this.refuse(`\`[…]\` reads a list by position, and this is ${describe(owner)}.`);
      return typeof index === "number"
        ? (owner as readonly unknown[])[index]
        : this.refuse(`A position in a list is a number, and this is ${describe(index)}.`);
    }
    if (has(node, "call")) return this.call(node, next);
    if (has(node, "each")) return this.each(node, next);
    if (has(node, "list")) {
      const items: unknown[] = this.own([]);
      for (const part of this.array(node.list)) {
        if (isRecord(part) && has(part, "spread"))
          for (const item of this.visited(part.spread, next)) {
            this.store();
            items.push(item);
          }
        else {
          this.store();
          items.push(this.value(part, next));
        }
      }
      return items;
    }
    if (has(node, "record")) return this.record(this.array(node.record), next);
    if (has(node, "concat"))
      return this.join(
        this.array(node.concat).map((part) => this.text(this.value(part, next), "text")),
        "",
      );
    if (has(node, "if")) return this.value(this.value(node.if, next) ? node.then : node.else, next);
    if (has(node, "and")) {
      const [left, right] = this.pair(node.and);
      const value = this.value(left, next);
      return value ? this.value(right, next) : value;
    }
    if (has(node, "or")) {
      const [left, right] = this.pair(node.or);
      const value = this.value(left, next);
      return value ? value : this.value(right, next);
    }
    if (has(node, "fallback")) {
      const [left, right] = this.pair(node.fallback);
      return this.value(left, next) ?? this.value(right, next);
    }
    if (has(node, "default")) {
      const [left, right] = this.pair(node.default);
      const value = this.value(left, next);
      return value === undefined ? this.value(right, next) : value;
    }
    if (has(node, "not")) return !this.value(node.not, next);
    if (has(node, "missing")) {
      const value = this.value(node.missing, next);
      return value === undefined || value === null;
    }
    if (has(node, "op")) {
      const [left, right] = this.pair(node.args);
      return this.arithmetic(node.op, this.value(left, next), this.value(right, next));
    }
    if (has(node, "cmp")) {
      const [left, right] = this.pair(node.args);
      return this.compare(node.cmp, this.value(left, next), this.value(right, next));
    }
    if (has(node, "format")) {
      const args = this.array(node.args).map((arg) => this.value(arg, next));
      this.formatting(args);
      const text = this.options.format(String(node.format), args);
      this.write(text.length);
      return text;
    }
    if (has(node, "run")) {
      const flow = this.block(node.run, next);
      return typeof flow === "object" ? flow.value : undefined;
    }
    if (has(node, "lit")) return node.lit;
    if (node.absent === true) return undefined;
    return this.malformed();
  }

  private array(value: unknown): readonly unknown[] {
    return Array.isArray(value) ? (value as readonly unknown[]) : this.malformed();
  }
  private args(parts: readonly unknown[], depth: number): unknown[] {
    return parts.flatMap((part) => {
      if (!isRecord(part) || !has(part, "spread")) return [this.value(part, depth)];
      return this.list([...this.visited(part.spread, depth)]);
    });
  }
  private pair(value: unknown): readonly unknown[] {
    const items = this.array(value);
    return items.length === 2 ? items : this.malformed();
  }

  private field(owner: unknown, name: string): unknown {
    if (!isRecord(owner))
      return this.refuse(`\`.${name}\` reads an object, and this is ${describe(owner)}.`);
    this.reading(owner);
    return FORBIDDEN.has(name) || !has(owner, name) ? undefined : owner[name];
  }

  private record(parts: readonly unknown[], depth: number): unknown {
    let copied = false;
    const [record, rows] = this.noting(() => this.written(parts, depth, () => (copied = true)));
    if (this.origins === undefined) return record;
    for (const row of rows) this.rows?.add(row);
    // A record written from the row a loop is on stands for that row. One that also reads another
    // row of the list, or extends a record that stands for none, is a group or a total.
    const row = this.visiting.at(-1);
    if (row !== undefined && rows.has(row) && !copied)
      if (![...rows].some((other) => areSiblings(row, other))) this.origins.set(record, row);
    return record;
  }

  private written(parts: readonly unknown[], depth: number, copies: () => void): Dictionary {
    const record: Dictionary = this.own({});
    for (const part of parts) {
      if (isRecord(part) && has(part, "spread")) {
        const from = this.value(part.spread, depth);
        if (from === undefined || from === null) continue;
        if (!isRecord(from))
          this.refuse(`\`...\` in an object copies an object, and this is ${describe(from)}.`);
        this.reading(from);
        if (this.owned.has(from) && this.rowOf(from) === undefined) copies();
        for (const [name, value] of Object.entries(from)) {
          if (FORBIDDEN.has(name)) continue;
          this.store();
          record[name] = value;
          this.hold(record, value);
        }
        continue;
      }
      const [name, value] = this.pair(part);
      if (typeof name !== "string" || FORBIDDEN.has(name)) this.malformed();
      this.store();
      const written = this.value(value, depth);
      record[name as string] = written;
      this.reading(written);
      this.hold(record, written);
    }
    return record;
  }

  /** Account for a formatter, which reads its arguments and keeps one set of rules for each kind. */
  private formatting(args: readonly unknown[]): void {
    this.scan(FORMAT_COST);
    for (const arg of args)
      if (Array.isArray(arg)) {
        this.scan(arg.length);
      } else if (isRecord(arg)) {
        for (const value of Object.values(arg)) this.key(value);
      } else this.key(arg);
  }

  /** Text or a number, as text. Anything else would read "undefined" or "[object Object]". */
  private text(value: unknown, what: string): string {
    if (typeof value === "string") return value;
    if (typeof value === "number") return String(value);
    return this.refuse(`This needs ${what}, and it is ${describe(value)}.`);
  }
  private number(value: unknown): number {
    return typeof value === "number"
      ? value
      : this.refuse(`Arithmetic needs numbers, and this is ${describe(value)}.`);
  }
  private finite(value: number): number {
    return Number.isFinite(value) ? value : this.refuse("This does not come to a finite number.");
  }
  private join(parts: readonly string[], separator: string): string {
    this.write(
      parts.reduce((total, part) => total + part.length, 0) +
        separator.length * Math.max(0, parts.length - 1),
    );
    return parts.join(separator);
  }

  private arithmetic(op: unknown, left: unknown, right: unknown): unknown {
    if (op === "+" && (typeof left === "string" || typeof right === "string"))
      return this.join([this.text(left, "text"), this.text(right, "text")], "");
    const a = this.number(left);
    const b = this.number(right);
    switch (op) {
      case "+":
        return this.finite(a + b);
      case "-":
        return this.finite(a - b);
      case "*":
        return this.finite(a * b);
      case "/":
        return this.finite(a / b);
      case "%":
        return this.finite(a % b);
      default:
        return this.malformed();
    }
  }

  private compare(cmp: unknown, left: unknown, right: unknown): boolean {
    if (cmp === "is") return this.same(left, right);
    if (cmp === "isNot") return !this.same(left, right);
    if (
      !(typeof left === "number" && typeof right === "number") &&
      !(typeof left === "string" && typeof right === "string")
    )
      return this.refuse(
        `Ordering compares two numbers or two texts, and these are ${describe(left)} and ${describe(right)}.`,
      );
    if (typeof left === "string" && typeof right === "string")
      this.scan(Math.min(left.length, right.length));
    const a = left as number;
    const b = right as number;
    switch (cmp) {
      case "lt":
        return a < b;
      case "gt":
        return a > b;
      case "le":
        return a <= b;
      case "ge":
        return a >= b;
      default:
        return this.malformed();
    }
  }

  // ── Methods ───────────────────────────────────────────────────────────────

  private each(node: Dictionary, depth: number): unknown {
    const of = this.value(node.of, depth);
    if (node.optional === true && (of === undefined || of === null)) return undefined;
    if (node.each === "group") return this.group(this.iterate(of), node, depth);
    if (!Array.isArray(of))
      return this.refuse(`\`${String(node.each)}\` needs a list, and this is ${describe(of)}.`);
    const items = of as readonly unknown[];
    // The first value of a `reduce` is an argument, so what it adds to the list is there in time.
    let total = node.each === "reduce" ? this.value(node.from, depth) : undefined;
    // Like JavaScript's methods, each of these visits the items that were there when it started. A
    // list only ever grows, so its first `length` items are those.
    const { length } = items;
    const run = (...args: readonly unknown[]): unknown =>
      this.run(node, args, args[node.each === "reduce" ? 1 : 0], depth);
    /** The first item whose turn comes to `wanted`, after which no turn runs. */
    const first = (wanted: boolean): number => {
      for (let index = 0; index < length; index += 1)
        if (Boolean(run(items[index], index)) === wanted) return index;
      return -1;
    };
    switch (node.each) {
      case "forEach":
        for (let index = 0; index < length; index += 1) run(items[index], index);
        return undefined;
      case "map":
      case "flatMap":
      case "filter": {
        const made: unknown[] = this.own([]);
        for (let index = 0; index < length; index += 1) {
          const value = run(items[index], index);
          const added =
            node.each === "filter"
              ? value
                ? [items[index]]
                : []
              : node.each === "flatMap" && Array.isArray(value)
                ? (value as readonly unknown[])
                : [value];
          this.store(added.length);
          for (const item of added) made.push(item);
        }
        return made;
      }
      case "find":
        return items[first(true)];
      case "some":
        return first(true) >= 0;
      case "every":
        return first(false) < 0;
      case "reduce": {
        for (let index = 0; index < length; index += 1) total = run(total, items[index], index);
        this.unplace(total);
        return total;
      }
      case "sort": {
        // The items are taken before any two are compared. `undefined` never is: it comes last.
        const present = items.filter((item) => item !== undefined);
        const missing = Array.from({ length: length - present.length }, () => undefined);
        this.store(missing.length);
        const ordered = this.sorted(present, (left, right) => {
          const order = run(left, right);
          return typeof order === "number"
            ? order
            : this.refuse(
                `The order of two items is a number, such as a.total - b.total, and this is ${describe(order)}.`,
              );
        });
        return this.own([...ordered, ...missing]);
      }
      default:
        return this.malformed();
    }
  }

  /** Run a function given to a method once, for the item its turn is over. */
  private run(node: Dictionary, args: readonly unknown[], item: unknown, depth: number): unknown {
    for (const [index, name] of this.array(node.as).entries())
      this.variables.set(String(name), args[index]);
    const flow = this.turn(item, () => this.block(node.do, depth + 1));
    return typeof flow === "object" ? flow.value : undefined;
  }

  /** `Map.groupBy`, which visits what its function adds on the way, as a loop does. */
  private group(items: Iterable<unknown>, node: Dictionary, depth: number): unknown {
    const groups = this.own(new Map<unknown, unknown[]>());
    let index = 0;
    for (const item of items) {
      const key = this.key(this.run(node, [item, index++], item, depth));
      const rows = groups.get(key);
      this.store();
      if (rows === undefined) groups.set(key, this.own([item]));
      else rows.push(item);
    }
    return groups;
  }

  /**
   * A stable merge sort, so an inconsistent comparison gives one order in every engine. As in
   * JavaScript's, the later of two items comes first only when the comparison puts it there.
   */
  private sorted(
    items: readonly unknown[],
    order: (left: unknown, right: unknown) => number,
  ): unknown[] {
    this.store(items.length);
    if (items.length < 2) return [...items];
    const middle = items.length >> 1;
    const left = this.sorted(items.slice(0, middle), order);
    const right = this.sorted(items.slice(middle), order);
    const merged: unknown[] = [];
    let at = 0;
    let other = 0;
    while (at < left.length && other < right.length)
      merged.push(order(right[other], left[at]) < 0 ? right[other++] : left[at++]);
    return [...merged, ...left.slice(at), ...right.slice(other)];
  }

  /** Where a list holds a value, from a position on. */
  private position(list: readonly unknown[], wanted: unknown, from = 0): number {
    const start = Math.trunc(from) || 0;
    for (let at = start < 0 ? Math.max(0, list.length + start) : start; at < list.length; at += 1) {
      this.scan(ITEM_COST);
      if (this.same(list[at], wanted)) return at;
    }
    return -1;
  }

  private call(node: Dictionary, depth: number): unknown {
    const written = this.array(node.args);
    // `?.` asks about the receiver before the rest is read. A spread can put nothing first.
    let given: readonly unknown[] = [];
    let read = 0;
    while (given.length === 0 && read < written.length) given = this.args([written[read++]], depth);
    if (node.optional === true && (given[0] === undefined || given[0] === null)) return undefined;
    const [on, ...rest] = [...given, ...this.args(written.slice(read), depth)];
    const name = String(node.call) as PrepareCall;
    const unfit = (): never =>
      this.refuse(
        `\`${name}\` does not apply to ${describe(on)}${rest.length === 0 ? "" : ` with ${rest.map(describe).join(" and ")}`}.`,
      );
    const optionalNumber = (value: unknown): number | undefined =>
      value === undefined || typeof value === "number" ? value : unfit();
    switch (name) {
      case "map": {
        const map = this.own(new Map<unknown, unknown>());
        if (on === undefined) return map;
        for (const pair of this.iterate(on)) {
          if (!Array.isArray(pair)) return unfit();
          this.store();
          map.set(this.key(pair[0]), pair[1]);
        }
        return map;
      }
      case "unique": {
        const set = this.own(new Set<unknown>());
        if (on === undefined) return set;
        for (const item of this.iterate(on)) {
          this.store();
          set.add(this.key(item));
        }
        return set;
      }
      case "text":
        return typeof on === "boolean" ? String(on) : this.text(on, "text or a number");
      case "min":
      case "max":
        return this.finite(Math[name](...[on, ...rest].map((value) => this.number(value))));
      case "round":
      case "floor":
      case "ceil":
      case "trunc":
      case "abs":
        return this.finite(Math[name](this.number(on)));
      default:
        break;
    }
    if (on instanceof Map) {
      switch (name) {
        case "size":
          return on.size;
        case "get":
          return on.get(this.key(rest[0]));
        case "has":
          return on.has(this.key(rest[0]));
        case "set":
          this.store();
          on.set(this.key(rest[0]), rest[1]);
          // Other rows find it again by its key, so it is a group even while it has one row.
          this.unplace(rest[1]);
          this.unplace(on);
          return on;
        case "delete":
          this.unplace(on);
          return on.delete(this.key(rest[0]));
        default:
          return unfit();
      }
    }
    if (on instanceof Set) {
      switch (name) {
        case "size":
          return on.size;
        case "has":
          return on.has(this.key(rest[0]));
        case "add":
          this.store();
          on.add(this.key(rest[0]));
          this.unplace(on);
          return on;
        case "delete":
          this.unplace(on);
          return on.delete(this.key(rest[0]));
        default:
          return unfit();
      }
    }
    if (Array.isArray(on)) {
      const list = on as readonly unknown[];
      switch (name) {
        case "length":
          return list.length;
        case "slice":
          return this.list(list.slice(optionalNumber(rest[0]), optionalNumber(rest[1])));
        case "at":
          return typeof rest[0] === "number" ? list.at(rest[0]) : unfit();
        case "includes":
          return this.position(list, rest[0], optionalNumber(rest[1])) >= 0;
        case "indexOf":
          return this.position(list, rest[0], optionalNumber(rest[1]));
        case "concat":
          return this.list(
            list.concat(...rest.map((item) => (Array.isArray(item) ? item : [item]))),
          );
        case "join":
          this.scan(list.length);
          return this.join(
            list.map((item) => this.text(item, "a list of texts")),
            rest[0] === undefined ? "," : this.text(rest[0], "text"),
          );
        case "toReversed":
          return this.list(list.toReversed());
        case "push": {
          if (!this.owned.has(on))
            return this.refuse("The input cannot be changed, so nothing can be added to its list.");
          this.store(rest.length);
          this.unplace(on);
          return on.push(...rest);
        }
        default:
          return unfit();
      }
    }
    if (typeof on !== "string") return unfit();
    const created = (value: string): string => {
      this.write(value.length);
      return value;
    };
    const words = rest.every((item) => typeof item === "string");
    /** Looking for text reads this text once for each character of it, at worst. */
    const search = (needle: string): void => this.scan(on.length * Math.max(1, needle.length));
    switch (name) {
      case "length":
        return on.length;
      case "slice":
        return created(on.slice(optionalNumber(rest[0]), optionalNumber(rest[1])));
      case "toUpperCase":
        return created(on.toUpperCase());
      case "toLowerCase":
        return created(on.toLowerCase());
      case "trim":
        this.scan(on.length);
        return created(on.trim());
      case "at":
        return typeof rest[0] === "number" ? on.at(rest[0]) : unfit();
      case "startsWith":
      case "endsWith":
        if (!words) return unfit();
        this.key(rest[0]);
        return on[name](rest[0] as string);
      case "includes":
      case "indexOf":
        if (!words) return unfit();
        search(rest[0] as string);
        return on[name](rest[0] as string);
      case "split":
        if (!words) return unfit();
        search(rest[0] as string);
        this.write(on.length);
        return this.list(on.split(rest[0] as string));
      case "replace":
      case "replaceAll": {
        if (!words) return unfit();
        const [needle, replacement] = rest as readonly string[] as readonly [string, string];
        search(needle);
        this.write(on.length);
        // The length is known before the text is created.
        for (const at of matches(on, needle, name === "replaceAll"))
          this.write(replacedLength(on, needle, replacement, at));
        return on[name](needle, replacement);
      }
      case "padStart":
      case "padEnd": {
        const [width, fill] = rest;
        if (typeof width !== "number" || (fill !== undefined && typeof fill !== "string"))
          return unfit();
        this.write(Math.max(on.length, width));
        return on[name](width, fill);
      }
      default:
        return unfit();
    }
  }

  // ── The result ────────────────────────────────────────────────────────────

  /** Check that the result is display data. Nothing is copied, so its records keep their identity. */
  result(value: unknown): Dictionary {
    if (!isRecord(value))
      return this.refuse(
        `prepare returns an object of named values, and this is ${describe(value)}.`,
      );
    let entries = 0;
    const visit = (item: unknown, depth: number): void => {
      if (++entries > PREPARE_LIMITS.entries)
        this.exceed(`returns more than ${PREPARE_LIMITS.entries} values`);
      if (depth > PREPARE_LIMITS.depth)
        this.exceed(`returns values nested more than ${PREPARE_LIMITS.depth} deep`);
      if (item instanceof Map || item instanceof Set)
        this.refuse(
          `prepare returns ${describe(item)}, and a message repeats lists. Return [...groups.values()] or a list built from it.`,
        );
      if (typeof item !== "object" || item === null) return;
      for (const child of Object.values(item)) visit(child, depth + 1);
    };
    visit(value, 0);
    return value;
  }
}

/** Run a preparation over one validated input. Throws only `PrepareRefusal`. */
export const evaluatePreparation = (
  preparation: PreparationProgram,
  input: unknown,
  options: PrepareOptions,
): Readonly<Record<string, unknown>> => {
  const evaluation = new Evaluation(input, options);
  const flow = evaluation.block(preparation.steps, 0);
  return evaluation.result(typeof flow === "object" ? flow.value : undefined);
};
