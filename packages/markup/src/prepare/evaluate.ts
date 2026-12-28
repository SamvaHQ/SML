/* oxlint-disable samva/no-hand-rolled-object-guard, samva/no-unsafe-type-assertion -- The evaluator walks untrusted compiled JSON and input; the guards here are the validation, and the narrowing casts follow a key-presence check. */
/* oxlint-disable samva/no-try-catch-or-throw, samva/no-error-constructor -- A refused operation unwinds one synchronous evaluation; the renderer turns it into its RenderError. */
import type { CompiledSource } from "../compiled-template";
import { PREPARE_INPUT, PREPARE_LIMITS, type CompiledPreparation, type PrepareCall } from "./ir";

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
  /** The input rows the record being written has read, when origins are kept. */
  private rows: Set<string> | undefined;
  /** The input rows the loops around the current step are on. */
  private readonly visiting: string[] = [];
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
    if (path !== "") this.origins!.set(value, path);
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
  private own<Value extends object>(value: Value): Value {
    this.owned.add(value);
    return value;
  }
  private list(items: readonly unknown[]): unknown[] {
    this.store(items.length);
    return this.own([...items]);
  }

  /** Run one turn of a loop over `item`, remembering the input row it is on. */
  private turn<Result>(item: unknown, run: () => Result): Result {
    const row =
      this.origins !== undefined && typeof item === "object" && item !== null
        ? this.origins.get(item)
        : undefined;
    if (row === undefined) return run();
    this.visiting.push(row);
    const result = run();
    this.visiting.pop();
    return result;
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
      this.variables.set(String(step.let), this.value(step.value, depth + 1));
      return undefined;
    }
    if (has(step, "put")) {
      const target = this.value(step.of, depth + 1);
      const name = String(step.put);
      const value = this.value(step.value, depth + 1);
      if (!isRecord(target) || !this.owned.has(target) || FORBIDDEN.has(name))
        return this.refuse(
          `\`${name}\` can be set on an object this file creates, and this is ${describe(target)} of the input.`,
        );
      this.store();
      target[name] = value;
      return undefined;
    }
    if (has(step, "for")) {
      for (const item of this.iterate(this.value(step.of, depth + 1))) {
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
      while (this.compare(step.while, at, this.value(step.to, depth + 1))) {
        this.spend(depth);
        this.variables.set(name, at);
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
    if (value instanceof Map) return this.pairs(value);
    return this.refuse(`A loop needs a list, and this is ${describe(value)}.`);
  }
  private *pairs(map: ReadonlyMap<unknown, unknown>): Iterable<unknown> {
    for (const pair of map) yield this.list(pair);
  }

  // ── Values ────────────────────────────────────────────────────────────────

  private value(node: unknown, depth: number): unknown {
    this.spend(depth);
    if (node === null || typeof node === "string" || typeof node === "boolean") return node;
    if (typeof node === "number") return Number.isFinite(node) ? node : this.malformed();
    if (!isRecord(node)) return this.malformed();
    const next = depth + 1;
    if (has(node, "get")) return this.variables.get(String(node.get));
    if (has(node, "field")) {
      const owner = this.value(node.of, next);
      if (node.optional === true && (owner === undefined || owner === null)) return undefined;
      return this.field(owner, String(node.field));
    }
    if (has(node, "item")) {
      const owner = this.value(node.of, next);
      const index = this.value(node.item, next);
      if (node.optional === true && (owner === undefined || owner === null)) return undefined;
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
          for (const item of this.iterate(this.value(part.spread, next))) {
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
      return this.list([...this.iterate(this.value(part.spread, depth))]);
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
    const outer = this.rows;
    const read = this.origins === undefined ? undefined : new Set<string>();
    this.rows = read;
    const record: Dictionary = this.own({});
    for (const part of parts) {
      if (isRecord(part) && has(part, "spread")) {
        const from = this.value(part.spread, depth);
        if (from === undefined || from === null) continue;
        if (!isRecord(from))
          this.refuse(`\`...\` in an object copies an object, and this is ${describe(from)}.`);
        this.reading(from);
        for (const [name, value] of Object.entries(from)) {
          if (FORBIDDEN.has(name)) continue;
          this.store();
          record[name] = value;
        }
        continue;
      }
      const [name, value] = this.pair(part);
      if (typeof name !== "string" || FORBIDDEN.has(name)) this.malformed();
      this.store();
      record[name as string] = this.value(value, depth);
    }
    this.rows = outer;
    // A record a loop writes from the row it is on stands for that row. One that reads a row it is
    // not on, such as the first of a group, stands for more than that row.
    const [origin, ...others] = read ?? [];
    if (origin !== undefined && others.length === 0 && this.visiting.includes(origin))
      this.origins!.set(record, origin);
    return record;
  }

  /** Note that the record being written reads an input row. */
  private reading(owner: object): void {
    const origin = this.rows === undefined ? undefined : this.origins?.get(owner);
    if (origin !== undefined && /(?:^|\.)\d+$/.test(origin)) this.rows!.add(origin);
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
    if (cmp === "is") return left === right;
    if (cmp === "isNot") return left !== right;
    if (
      !(typeof left === "number" && typeof right === "number") &&
      !(typeof left === "string" && typeof right === "string")
    )
      return this.refuse(
        `Ordering compares two numbers or two texts, and these are ${describe(left)} and ${describe(right)}.`,
      );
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
    if (!Array.isArray(of))
      return this.refuse(`\`${String(node.each)}\` needs a list, and this is ${describe(of)}.`);
    const names = this.array(node.as).map(String);
    // Like JavaScript's methods, each of these visits the items that were there when it started.
    const items = [...(of as readonly unknown[])];
    const run = (...args: readonly unknown[]): unknown => {
      for (const [index, name] of names.entries()) this.variables.set(name, args[index]);
      const flow = this.turn(args[node.each === "reduce" ? 1 : 0], () =>
        this.block(node.do, depth + 1),
      );
      return typeof flow === "object" ? flow.value : undefined;
    };
    switch (node.each) {
      case "map":
        return this.list(items.map((item, index) => run(item, index)));
      case "flatMap":
        return this.list(
          items.flatMap((item, index) => {
            const value = run(item, index);
            return Array.isArray(value) ? (value as readonly unknown[]) : [value];
          }),
        );
      case "filter":
        return this.list(items.filter((item, index) => Boolean(run(item, index))));
      case "find":
        return items.find((item, index) => Boolean(run(item, index)));
      case "some":
        return items.some((item, index) => Boolean(run(item, index)));
      case "every":
        return items.every((item, index) => Boolean(run(item, index)));
      case "group": {
        const groups = this.own(new Map<unknown, unknown[]>());
        for (const [index, item] of items.entries()) {
          const key = run(item, index);
          const rows = groups.get(key);
          this.store();
          if (rows === undefined) groups.set(key, this.own([item]));
          else rows.push(item);
        }
        return groups;
      }
      case "reduce":
        return items.reduce(
          (total, item, index) => run(total, item, index),
          this.value(node.from, depth),
        );
      case "sort":
        return this.own(
          this.sorted(items, (left, right) => {
            const order = run(left, right);
            return typeof order === "number"
              ? order
              : this.refuse(
                  `The order of two items is a number, such as a.total - b.total, and this is ${describe(order)}.`,
                );
          }),
        );
      default:
        return this.malformed();
    }
  }

  /** A stable merge sort, so an inconsistent comparison gives one order in every engine. */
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
      merged.push(order(left[at], right[other]) <= 0 ? left[at++] : right[other++]);
    return [...merged, ...left.slice(at), ...right.slice(other)];
  }

  private call(node: Dictionary, depth: number): unknown {
    const [first, ...others] = this.array(node.args);
    const spread = isRecord(first) && has(first, "spread");
    const leading = first === undefined ? [] : spread ? this.args([first], depth) : undefined;
    const on = leading === undefined ? this.value(first, depth) : leading[0];
    if (node.optional === true && (on === undefined || on === null)) return undefined;
    const rest = [...(leading ?? []).slice(1), ...this.args(others, depth)];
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
          map.set(pair[0], pair[1]);
        }
        return map;
      }
      case "unique": {
        const set = this.own(new Set<unknown>());
        if (on === undefined) return set;
        for (const item of this.iterate(on)) {
          this.store();
          set.add(item);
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
          return on.get(rest[0]);
        case "has":
          return on.has(rest[0]);
        case "set":
          this.store();
          on.set(rest[0], rest[1]);
          return on;
        case "delete":
          return on.delete(rest[0]);
        case "keys":
          return this.list([...on.keys()]);
        case "values":
          return this.list([...on.values()]);
        case "entries":
          return this.list([...this.pairs(on)]);
        default:
          return unfit();
      }
    }
    if (on instanceof Set) {
      switch (name) {
        case "size":
          return on.size;
        case "has":
          return on.has(rest[0]);
        case "add":
          this.store();
          on.add(rest[0]);
          return on;
        case "delete":
          return on.delete(rest[0]);
        case "keys":
        case "values":
          return this.list([...on]);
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
          return list.includes(rest[0]);
        case "indexOf":
          return list.indexOf(rest[0]);
        case "concat":
          return this.list(
            list.concat(...rest.map((item) => (Array.isArray(item) ? item : [item]))),
          );
        case "join":
          return this.join(
            list.map((item) => this.text(item, "a list of texts")),
            rest[0] === undefined ? "," : this.text(rest[0], "text"),
          );
        case "toReversed":
          return this.list(list.toReversed());
        case "keys":
          return this.list([...list.keys()]);
        case "values":
          return this.list(list);
        case "entries":
          return this.list([...list.entries()].map((pair) => this.list(pair)));
        case "push": {
          if (!this.owned.has(on))
            return this.refuse("The input cannot be changed, so nothing can be added to its list.");
          this.store(rest.length);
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
        return created(on.trim());
      case "at":
        return typeof rest[0] === "number" ? on.at(rest[0]) : unfit();
      case "includes":
      case "startsWith":
      case "endsWith":
        return words ? on[name](rest[0] as string) : unfit();
      case "indexOf":
        return words ? on.indexOf(rest[0] as string) : unfit();
      case "split":
        if (!words) return unfit();
        this.write(on.length);
        return this.list(on.split(rest[0] as string));
      case "replace":
      case "replaceAll": {
        if (!words || rest[0] === "") return unfit();
        if (/\$[$&`']/.test(rest[1] as string))
          return this.refuse(
            "`$` before `$`, `&` or a quote has a meaning of its own in a replacement.",
          );
        const parts = on.split(rest[0] as string);
        // Joined rather than replaced, so the size is known first.
        return name === "replace" && parts.length > 2
          ? this.join([parts[0]!, parts.slice(1).join(rest[0] as string)], rest[1] as string)
          : this.join(parts, rest[1] as string);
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
  preparation: CompiledPreparation,
  input: unknown,
  options: PrepareOptions,
): Readonly<Record<string, unknown>> => {
  const evaluation = new Evaluation(input, options);
  const flow = evaluation.block(preparation.steps, 0);
  return evaluation.result(typeof flow === "object" ? flow.value : undefined);
};
