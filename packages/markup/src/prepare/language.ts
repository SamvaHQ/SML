// The JavaScript a `prepare.js` can use, by name: what the compiler turns into operations, and what to
// write instead of what it does not. The published reference is generated from these tables.

export const ARITHMETIC: ReadonlySet<string> = new Set(["+", "-", "*", "/", "%"]);
export const COMPARISON = { "<": "lt", ">": "gt", "<=": "le", ">=": "ge" } as const;
export const isComparison = (operator: string): operator is keyof typeof COMPARISON =>
  Object.hasOwn(COMPARISON, operator);
export const MATH: ReadonlySet<string> = new Set([
  "min",
  "max",
  "round",
  "floor",
  "ceil",
  "trunc",
  "abs",
]);
export const FORBIDDEN: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** Methods that change a list where it is, or that need a form this file does not have. */
export const REPLACED: Readonly<Record<string, string>> = {
  pop: "Read the last item with .at(-1), and take the rest with .slice(0, -1).",
  shift: "Read the first item with .at(0), and take the rest with .slice(1).",
  unshift: "Write [item, ...items].",
  splice: "Build the list you need with .slice() or .filter().",
  fill: "Build the list with .map().",
  localeCompare: "Order with a.name < b.name ? -1 : a.name > b.name ? 1 : 0.",
  toLocaleString: 'Use fmt from "@samva/markup/fmt", such as fmt.number(value).',
  toLocaleDateString: 'Use fmt from "@samva/markup/fmt", such as fmt.date(value).',
  toFixed:
    'Use fmt from "@samva/markup/fmt", such as fmt.number(value, { minimumFractionDigits: 2 }).',
  toString: "Write String(value).",
  match: "Send the parts as fields of the input.",
  reduceRight: "Write items.toReversed().reduce(…).",
  findLast: "Write items.toReversed().find(…).",
  findIndex: "Write for (const [index, item] of items.entries()).",
};

/** Where JavaScript has a global this file does not. */
export const GLOBALS: Readonly<Record<string, string>> = {
  Date: 'A message is the same each time it is rendered. Send the date in the input and format it with fmt.date from "@samva/markup/fmt".',
  Intl: 'Use fmt from "@samva/markup/fmt".',
  fetch: "Read what the message needs before the send, and put it in the input.",
  console: "Remove it, and look at the prepared values in the preview.",
  Number: "Send a number in the input.",
  parseInt: "Send a number in the input.",
  parseFloat: "Send a number in the input.",
  JSON: "Read the fields the message shows.",
  Promise: "Read what the message needs before the send, and put it in the input.",
  Symbol: "Use text or a number.",
  RegExp: "Use .includes(), .startsWith() or .split() with text.",
  globalThis: "Read only the input.",
  process: "Read only the input.",
  window: "Read only the input.",
};

export const GROUP = "Write Map.groupBy(items, (item) => item.shipment).";

export const EACH_METHODS: ReadonlySet<string> = new Set([
  "map",
  "flatMap",
  "filter",
  "find",
  "some",
  "every",
  "forEach",
  "reduce",
  "toSorted",
]);
/** List methods that make a new list. */
export const FRESH: ReadonlySet<string> = new Set([
  "map",
  "flatMap",
  "filter",
  "slice",
  "concat",
  "toSorted",
  "toReversed",
  "from",
  "sort",
  "reverse",
]);

interface TextMethod {
  readonly gives: "text" | "number" | "boolean" | "list";
  readonly min: number;
  readonly max: number;
  readonly args: readonly ("string" | "number")[];
  readonly example: string;
}
const textMethod = (
  gives: TextMethod["gives"],
  min: number,
  args: TextMethod["args"],
  example: string,
): TextMethod => ({ gives, min, max: args.length, args, example });
export const TEXT_METHODS: Readonly<Record<string, TextMethod>> = {
  slice: textMethod("text", 0, ["number", "number"], "0, 10"),
  at: textMethod("text", 1, ["number"], "0"),
  toUpperCase: textMethod("text", 0, [], ""),
  toLowerCase: textMethod("text", 0, [], ""),
  trim: textMethod("text", 0, [], ""),
  includes: textMethod("boolean", 1, ["string"], '"text"'),
  startsWith: textMethod("boolean", 1, ["string"], '"text"'),
  endsWith: textMethod("boolean", 1, ["string"], '"text"'),
  indexOf: textMethod("number", 1, ["string"], '"text"'),
  split: textMethod("list", 1, ["string"], '", "'),
  replace: textMethod("text", 2, ["string", "string"], '"a", "b"'),
  replaceAll: textMethod("text", 2, ["string", "string"], '"a", "b"'),
  padStart: textMethod("text", 1, ["number", "string"], '2, "0"'),
  padEnd: textMethod("text", 1, ["number", "string"], '2, " "'),
};
export const TEXT_ONLY: ReadonlySet<string> = new Set(
  Object.keys(TEXT_METHODS).filter(
    (name) => !["slice", "at", "includes", "indexOf"].includes(name),
  ),
);

/** Every method of a list. */
export const LIST_METHODS: readonly string[] = [
  ...EACH_METHODS,
  "slice",
  "at",
  "includes",
  "indexOf",
  "concat",
  "join",
  "push",
  "keys",
  "values",
  "entries",
  "toReversed",
];
export const MAP_METHODS: readonly string[] = [
  "get",
  "set",
  "has",
  "delete",
  "keys",
  "values",
  "entries",
];
export const SET_METHODS: readonly string[] = ["add", "has", "delete", "values"];

/** The statements and expressions, each with what holds for it here. */
export const PREPARE_FORMS: readonly (readonly [form: string, note: string])[] = [
  [
    "const, let, =, +=, ++",
    "Destructuring takes defaults, which replace undefined and not null, and a list can take ...rest.",
  ],
  ["if / else, ?:, &&, ||, !", "A field that may be missing is checked before it is used."],
  [
    "for (const item of items)",
    "Over a list, a Map or a Set, or its keys(), values() or entries(), with break and continue.",
  ],
  ["for (let i = 0; i < items.length; i++)", "The counter moves by a fixed step to a fixed end."],
  [
    "===, !==, <, >, <=, >=, == null",
    "Text is ordered by code units, as JavaScript orders it. A field of the input is compared with == null, which covers null and left out.",
  ],
  ["+, -, *, /, %, `${value}`", "+ joins text or adds numbers, never one of each."],
  ["?., ??", "What is missing reads as undefined."],
  [
    "{ ...row, name }, [...items, item]",
    "An object names its fields literally. A list can spread a Map, a Set, or its keys(), values() or entries().",
  ],
  ["function name() {}, (item) => …", "A helper of the same file that does not call itself."],
  ["new Map(), new Set(), Map.groupBy(items, key), Array.from(items)", "In insertion order."],
  ["String(value), Boolean(value)", ""],
  ['import { fmt } from "@samva/markup/fmt"', "The one import."],
];
export const PREPARE_REFUSED: readonly (readonly [form: string, instead: string])[] = [
  ["while, do, for…in", "Write for…of, or a loop that counts."],
  ["switch", "Write if and else if."],
  ["try, throw", "Check for the value with if, or use ??."],
  ["async, await", "Read what the message needs before the send, and put it in the input."],
  ["class, this, var, a function that calls itself", "Write const, let and a loop."],
  ["/pattern/", "Use .includes(), .startsWith(), .split() or .replace() with text."],
  ["== and != between two values", "Write === or !==."],
  ["row[name] on an object", "Name the field, or make a Map."],
  ["Changing the input", "Build a new list or object."],
  ["Reading .find() or .get() without a check", "Use ?., ?? or if."],
  [".keys(), .values() or .entries() as a list", "Write [...map.values()]."],
  ["field === null, field === undefined on the input", "Write == null, which covers both."],
];
