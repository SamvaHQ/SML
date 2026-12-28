import type { CompiledSource } from "../compiled-template";

// What a `prepare.js` compiles to. It is data: a fixed set of operations over lists, records, maps
// and text, in the order the author wrote them. There is no function value, no recursion, no loop
// without a collection or a counter behind it and no name that reaches outside the input, and a
// reader bounds what every program spends. An operation this list does not name cannot be written
// into a compiled template.

/** Methods and functions with fixed arguments. The first argument is the value a method is called on. */
const PREPARE_CALLS = [
  "length",
  "size",
  "slice",
  "at",
  "includes",
  "indexOf",
  "concat",
  "join",
  "toReversed",
  "push",
  "get",
  "set",
  "has",
  "add",
  "delete",
  "map",
  "unique",
  "toUpperCase",
  "toLowerCase",
  "trim",
  "startsWith",
  "endsWith",
  "split",
  "replace",
  "replaceAll",
  "padStart",
  "padEnd",
  "text",
  "min",
  "max",
  "round",
  "floor",
  "ceil",
  "trunc",
  "abs",
] as const;
export type PrepareCall = (typeof PREPARE_CALLS)[number];

/** Methods whose result is visited while the collection may still change. */
const PREPARE_VISITS = ["keys", "values", "entries"] as const;
export type PrepareVisit = (typeof PREPARE_VISITS)[number];

/** Methods that run a block once per item. */
const PREPARE_EACH = [
  "forEach",
  "map",
  "flatMap",
  "filter",
  "find",
  "some",
  "every",
  "group",
  "reduce",
  "sort",
] as const;
export type PrepareEach = (typeof PREPARE_EACH)[number];

export type PrepareArithmetic = "+" | "-" | "*" | "/" | "%";
/** `is` and `isNot` are `===` and `!==`. */
export type PrepareComparison = "is" | "isNot" | "lt" | "gt" | "le" | "ge";

export type PrepareValue =
  | string
  | number
  | boolean
  | null
  | { readonly absent: true }
  /** A literal list or record, such as a locale's strings. */
  | { readonly lit: unknown }
  | { readonly get: string }
  /** A property. With `optional`, a missing owner gives a missing value (`?.`). */
  | { readonly field: string; readonly of: PrepareValue; readonly optional?: true }
  | { readonly item: PrepareValue; readonly of: PrepareValue; readonly optional?: true }
  | { readonly list: readonly (PrepareValue | PrepareSpread)[] }
  | { readonly record: readonly (readonly [name: string, value: PrepareValue] | PrepareSpread)[] }
  | { readonly concat: readonly PrepareValue[] }
  | {
      readonly call: PrepareCall;
      readonly args: readonly (PrepareValue | PrepareSpread)[];
      readonly optional?: true;
    }
  | {
      readonly each: PrepareEach;
      readonly of: PrepareValue;
      /** The names the block reads its arguments by: item and index, or for `sort` two items. */
      readonly as: readonly string[];
      readonly do: PrepareBlock;
      /** The accumulator of a `reduce` before the first item. */
      readonly from?: PrepareValue;
      readonly optional?: true;
    }
  /**
   * The keys, values or entries of a collection, as they are when each is reached. It is no value of
   * its own: only the list of a `for` and a `spread` hold one.
   */
  | { readonly visit: PrepareVisit; readonly of: PrepareValue }
  /** A helper function written in the same file, expanded where it is called. */
  | { readonly run: PrepareBlock }
  | { readonly if: PrepareValue; readonly then: PrepareValue; readonly else: PrepareValue }
  | { readonly and: readonly [PrepareValue, PrepareValue] }
  | { readonly or: readonly [PrepareValue, PrepareValue] }
  /** `??`. */
  | { readonly fallback: readonly [PrepareValue, PrepareValue] }
  /** A default: the second value when the first is `undefined`. `null` stays. */
  | { readonly default: readonly [PrepareValue, PrepareValue] }
  | { readonly not: PrepareValue }
  /** Whether the value is `null` or missing (`== null`). */
  | { readonly missing: PrepareValue }
  | { readonly op: PrepareArithmetic; readonly args: readonly [PrepareValue, PrepareValue] }
  | { readonly cmp: PrepareComparison; readonly args: readonly [PrepareValue, PrepareValue] }
  | { readonly format: string; readonly args: readonly PrepareValue[] };

export interface PrepareSpread {
  readonly spread: PrepareValue;
}

interface Placed {
  readonly src?: CompiledSource;
}

export type PrepareStep = Placed &
  (
    | { readonly let: string; readonly value: PrepareValue }
    | { readonly put: string; readonly of: PrepareValue; readonly value: PrepareValue }
    | { readonly for: string; readonly of: PrepareValue; readonly do: PrepareBlock }
    /** Count from one number toward another, by a fixed step in that direction. */
    | {
        readonly count: string;
        readonly from: PrepareValue;
        readonly while: "lt" | "le" | "gt" | "ge";
        readonly to: PrepareValue;
        readonly by: number;
        readonly do: PrepareBlock;
      }
    | { readonly when: PrepareValue; readonly do: PrepareBlock; readonly else?: PrepareBlock }
    | { readonly do: PrepareValue }
    | { readonly return: PrepareValue }
    | { readonly next: true }
    | { readonly stop: true }
  );

export type PrepareBlock = readonly PrepareStep[];

/** The operations that compute a prepared view. */
export interface PreparationProgram {
  readonly steps: PrepareBlock;
}

/** What one message takes of a preparation. */
export interface CompiledPreparation extends PreparationProgram {
  /** The fields of the input it computes with or shows, with nothing standing in for them. */
  readonly needs: readonly PrepareNeed[];
}

/**
 * A field a prepared message cannot do without. An input that lacks one the schema promises is
 * refused by the name of the field, before any operation reads it.
 */
export interface PrepareNeed {
  /** Its path, with `*` for every row: `["order", "items", "*", "name"]`. */
  readonly path: readonly string[];
  /** A default stands in when it is left out, and nothing does when it is null. */
  readonly defaulted?: true;
}

/** The variable that holds the validated input. */
export const PREPARE_INPUT = "input";
/** The loop-variable name the prepared record has in a compiled template: `$view.shipments`. */
export const VIEW_VARIABLE = "$view";

/**
 * What one preparation may spend. The numbers are part of what version 3 means: a reader that
 * allowed less would refuse a message another reader sends.
 */
export const PREPARE_LIMITS = {
  /** Operations evaluated. */
  steps: 250_000,
  /**
   * Characters or list items one operation reads. Searching, comparing and trimming write nothing, so
   * they count as operations by how much they read; a search reads its text once for each character
   * it looks for.
   */
  scan: 256,
  /** Entries written to lists, records, maps and sets, and entries of the result. */
  entries: 50_000,
  /** Characters of text created. */
  characters: 1_000_000,
  /** Operations inside one another. */
  depth: 128,
} as const;
