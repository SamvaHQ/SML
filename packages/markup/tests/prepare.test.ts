import { describe, expect, it } from "@effect/vitest";

import { createFmt, callFormatter } from "../src/fmt";
import type { InputKind } from "../src/html/lower";
import { evaluatePreparation, PrepareRefusal, type PrepareOrigins } from "../src/prepare/evaluate";
import {
  GLOBALS,
  LIST_METHODS,
  MAP_METHODS,
  MATH,
  REPLACED,
  SET_METHODS,
  TEXT_METHODS,
} from "../src/prepare/language";
import { lowerPreparation } from "../src/prepare/lower";
import { fieldOf, inputsOf, itemOf } from "../src/prepare/shape";

// Each program below runs twice: as the JavaScript its author wrote, and as the operations it
// compiles to. The compiler never runs it; only this test does.

const GROUPED = `
export function prepare({ order }) {
  const groups = new Map();
  for (const item of order.items) {
    const rows = groups.get(item.shipment) ?? [];
    rows.push(item);
    groups.set(item.shipment, rows);
  }
  const shipments = [];
  for (const [id, rows] of groups) {
    shipments.push({ id, visible: rows.slice(0, 3), more: rows.length - Math.min(rows.length, 3) });
  }
  return { shipments };
}
`;

const row = (shipment: string, id: string, extra: object = {}) => ({
  id,
  shipment,
  title: "Trail pack",
  price: 10,
  qty: 1,
  ...extra,
});
interface Grouped {
  readonly shipments: readonly {
    readonly id: string;
    readonly visible: readonly object[];
    readonly more: number;
  }[];
}
const SPLIT = {
  order: {
    number: "FW-2841",
    items: [
      row("A", "a1"),
      row("B", "b1", { price: 249 }),
      row("A", "a2"),
      row("A", "a3"),
      row("A", "a4"),
    ],
  },
};

const kindOf =
  (input: unknown) =>
  (path: readonly string[]): InputKind | undefined => {
    let value: any = input; // oxlint-disable-line typescript/no-explicit-any -- Walks arbitrary example JSON.
    for (const segment of path) value = segment === "*" ? value?.[0] : value?.[segment];
    return Array.isArray(value) ? "array" : value == null ? undefined : (typeof value as InputKind);
  };

const lower = (source: string, input: unknown = SPLIT) =>
  lowerPreparation({ file: "prepare.js", index: 1, source, kindOf: kindOf(input) });

const evaluate = <View = Readonly<Record<string, unknown>>>(
  source: string,
  input: unknown,
  origins?: PrepareOrigins,
): View => {
  const { compiled, findings } = lower(source, input);
  expect(findings).toEqual([]);
  const program = JSON.parse(JSON.stringify(compiled));
  const view: Readonly<Record<string, unknown>> = evaluatePreparation(program, input, {
    format: (name, args) => callFormatter(createFmt({}), name, args),
    origins,
  });
  return view as View;
};

const native = async (source: string, input: unknown) => {
  const module = await import(
    /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(source)}`
  );
  return module.prepare(input, {});
};

const body = (code: string): string => `export function prepare({ order }) {\n${code}\n}`;

const PROGRAMS: Readonly<Record<string, string>> = {
  "groups in order of first appearance": GROUPED,
  "Map.groupBy": body(`
    const groups = Map.groupBy(order.items, (item) => item.shipment);
    return { groups: [...groups].map(([id, rows]) => ({ id, rows })) };`),
  "totals with a counter, a compound assignment and a helper": `
    const LIMIT = 3;
    const total = (rows) => rows.reduce((sum, { price, qty }) => sum + price * qty, 0);
    function label(count) { if (count === 1) return "1 item"; return \`\${count} items\`; }
    export const prepare = ({ order }) => {
      let cost = 0;
      let index = 0;
      for (const item of order.items) { cost += item.price; index++; if (index >= LIMIT) break; }
      return { cost, all: total(order.items), label: label(order.items.length), one: label(1) };
    };`,
  "early exits, narrowing and else": body(`
    const kept = [];
    let last;
    for (const item of order.items) {
      if (!item.note) continue;
      last = item;
      kept.push({ ...item, note: item.note.trim().toUpperCase() });
    }
    if (last == null) return { kept, last: "none" };
    else return { kept, last: last.id };`),
  "a counting loop over positions": body(`
    const pairs = [];
    for (let i = 0; i < order.items.length; i += 2) {
      const next = order.items[i + 1];
      pairs.push({ first: order.items[i].id, second: next ? next.id : "-" });
    }
    for (let j = order.items.length - 1; j >= 0; j--) pairs.push({ first: order.items[j].id, second: "" });
    return { pairs };`),
  "list methods": body(`
    const sorted = order.items.toSorted((a, b) => b.price - a.price);
    const copy = [...order.items].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    return {
      sorted, copy,
      cheap: order.items.filter((item) => item.price < 100).map((item, at) => ({ at, id: item.id })),
      any: order.items.some((item) => item.shipment === "B"),
      every: order.items.every((item) => item.qty > 0),
      found: order.items.find((item) => item.id === "b1")?.price ?? 0,
      ids: order.items.map((item) => item.id).join(", "),
      flat: order.items.flatMap((item) => [item.id, item.shipment]),
      back: order.items.slice(1).toReversed(),
      tail: order.items.at(-1)?.id,
      places: order.items.map((item) => item.id).indexOf("a2"),
      has: order.items.map((item) => item.id).includes("zz"),
      keyed: [...order.items.entries()].map(([at, item]) => at + ":" + item.id),
    };`),
  "Maps and Sets": body(`
    const seen = new Set();
    const names = new Map(order.items.map((item) => [item.id, item.title]));
    const counts = new Map();
    order.items.forEach((item) => {
      seen.add(item.shipment);
      counts.set(item.shipment, (counts.get(item.shipment) ?? 0) + 1);
    });
    if (!counts.has("C")) counts.set("C", 0);
    const c = counts.get("C") ?? -1;
    names.delete("a1");
    return { seen: [...seen], size: seen.size, counts: [...counts], c, names: [...names.values()], keys: Array.from(names.keys()) };`),
  "a Map filled behind has()": body(`
    const groups = new Map();
    for (const item of order.items) {
      if (!groups.has(item.shipment)) groups.set(item.shipment, []);
      groups.get(item.shipment).push(item.id);
    }
    return { groups: Array.from(groups.values()) };`),
  "text methods": body(`
    const n = order.number;
    return {
      parts: n.split("-"), pad: n.padStart(9, "0"), starts: n.startsWith("FW"),
      swap: n.replaceAll("-", "$ "), once: "a-b-c-d".replace("-", "+"), none: n.replace("?", "!"), cut: n.slice(3), first: n.at(0), upper: n.toLowerCase(),
      text: String(12.5) + n, max: Math.max(...order.items.map((item) => item.price)),
      round: Math.round(2.5) + Math.floor(-1.5) + Math.trunc(3.9) + Math.abs(-4),
    };`),
  "fields set after an object is made": body(`
    const summary = { count: 0 };
    for (const item of order.items) { summary.count += item.qty; summary.last = item.id; }
    return { summary, more: { ...summary, count: 1 } };`),
  "names used twice in nested scopes": body(`
    const item = "outer";
    const lists = order.items.map((item) => { const id = item.id; { const id = "inner"; } return id; });
    const again = (item) => [item].map((item) => item + "!");
    return { item, lists, again: again(item) };`),
};

const INPUTS: Readonly<Record<string, unknown>> = {
  split: SPLIT,
  noted: {
    order: {
      ...SPLIT.order,
      items: SPLIT.order.items.map((item, at) => (at % 2 ? item : { ...item, note: ` n${at} ` })),
    },
  },
  empty: { order: { number: "", items: [] } },
  one: { order: { number: "1", items: [row("A", "x")] } },
  many: {
    order: {
      number: "FW-1",
      items: Array.from({ length: 120 }, (_, at) =>
        row(String(at % 7), `i${at}`, { price: (at * 37) % 11 }),
      ),
    },
  },
};

describe("a preparation gives what its JavaScript gives", () => {
  for (const [name, source] of Object.entries(PROGRAMS))
    for (const [example, input] of Object.entries(INPUTS)) {
      // Math.max() of nothing is -Infinity, which a message cannot show.
      if (name === "text methods" && example === "empty") continue;
      it(`${name}: ${example}`, async () => {
        const before = JSON.stringify(input);
        expect(evaluate(source, input)).toEqual(await native(source, input));
        expect(JSON.stringify(input)).toBe(before);
      });
    }
});

describe("the grouped shipment", () => {
  const { view } = lower(GROUPED);
  const group = itemOf(fieldOf(view, "shipments")!)!;

  it("knows which input rows each part shows", () => {
    expect(inputsOf(fieldOf(group, "id")!)).toEqual(["order.items.*.shipment"]);
    expect(inputsOf(fieldOf(itemOf(fieldOf(group, "visible")!)!, "title")!)).toEqual([
      "order.items.*.title",
    ]);
    expect(inputsOf(fieldOf(group, "more")!)).toEqual(["order.items.*"]);
    expect(fieldOf(group, "mroe")).toBeUndefined();
  });

  it("maps every shown row to its input row, and is the same when nothing is traced", () => {
    const origins: PrepareOrigins = new WeakMap();
    const traced = evaluate<Grouped>(GROUPED, SPLIT, origins);
    expect(traced.shipments.map(({ visible }) => visible.map((item) => origins.get(item)))).toEqual(
      [["order.items.0", "order.items.2", "order.items.3"], ["order.items.1"]],
    );
    expect(traced).toEqual(evaluate(GROUPED, SPLIT));
    expect(traced.shipments.map(({ id, more }) => [id, more])).toEqual([
      ["A", 1],
      ["B", 0],
    ]);
  });
});

const refusals: readonly (readonly [name: string, code: string, slice: string, kind?: string])[] = [
  ["while", "while (order.items.length > 0) {}", "while (order.items.length > 0) {}"],
  ["an endless for", "for (;;) {}", "for (;;) {}"],
  ["a loop away from its limit", "for (let i = 0; i < 3; i--) {}", "i--"],
  ["a clock", "return { now: Date.now() };", "Date"],
  ["randomness", "return { a: Math.random() };", "Math.random()"],
  ["the network", 'return { a: fetch("https://example.com") };', "fetch"],
  ["await", "return { a: order.items.map(async (item) => item) };", "async (item) => item"],
  ["a pattern", "return { a: order.number.split(/-/) };", "/-/"],
  ["a computed name", "return { [order.number]: 1 };", "[order.number]: 1"],
  [
    "Object.groupBy",
    "return { a: Object.groupBy(order.items, (i) => i.id) };",
    "Object.groupBy(order.items, (i) => i.id)",
  ],
  ["changing the input's list", "order.items.push(1); return {};", "order.items"],
  ["changing an input field", 'order.number = "x"; return {};', "order"],
  [
    "sorting the input where it is",
    "const a = order.items; a.sort((x, y) => x.price - y.price); return { a };",
    "sort",
  ],
  [
    "sorting without a comparison",
    "return { a: order.items.toSorted() };",
    "order.items.toSorted()",
  ],
  ["an unknown name", "return { a: ordr.items };", "ordr"],
  ["loose equality", 'return { a: order.number == "1" };', 'order.number == "1"'],
  ["recursion", "const f = (n) => f(n); return { a: f(1) };", "f(n)"],
  ["a function as a value", "return { a: (x) => x };", "(x) => x"],
  ["assigning a const", "const a = 1; a = 2; return { a };", "a"],
  ["reading before a declaration", "const b = a; const a = 1; return { b };", "a"],
  ["try", "try { return {}; } catch {}", "try { return {}; } catch {}"],
  ["a class", "class A {}\nreturn {};", "class A {}"],
  [
    "an unread result of find",
    "return { a: order.items.find((i) => i.id).title };",
    "order.items.find((i) => i.id)",
    "unguarded-optional",
  ],
  [
    "an unread Map entry",
    "const m = new Map(); m.set(1, order.items); return { a: m.get(2).length };",
    "m.get(2)",
    "unguarded-optional",
  ],
  ["a misspelled field", "const a = { total: 1 }; return { b: a.totl };", "totl", "unknown-field"],
  [
    "returning nothing",
    "if (order.number) return {};",
    "function prepare({ order }) ",
    "invalid-binding-type",
  ],
  ["looping over a number", "for (const a of 3) {} return {};", "3", "invalid-binding-type"],
];

/** One call of every method the reference lists, with the arguments it needs. */
const LIST_CALLS: Readonly<Record<string, string>> = {
  map: "(row) => row.id",
  flatMap: "(row) => [row.id]",
  filter: "(row) => row.price > 5",
  find: "(row) => row.price > 5",
  some: "(row) => row.price > 5",
  every: "(row) => row.price > 5",
  forEach: "(row) => { seen.push(row.id); }",
  reduce: "(total, row) => total + row.price, 0",
  toSorted: "(a, b) => a.price - b.price",
  at: "0",
  concat: "order.items",
};
const TEXT_LIST_CALLS: Readonly<Record<string, string>> = {
  includes: '"a1"',
  indexOf: '"a1"',
  join: '", "',
  push: '"z"',
};
const CALLS: readonly (readonly [name: string, code: string])[] = [
  ...LIST_METHODS.map((name) => {
    const list = name in TEXT_LIST_CALLS ? "ids" : "order.items";
    const call = `${list}.${name}(${LIST_CALLS[name] ?? TEXT_LIST_CALLS[name] ?? ""})`;
    const written = name === "forEach" || name === "push" ? `${call};` : "";
    const read = ["keys", "values", "entries"].includes(name) ? `[...${call}]` : call;
    return [
      `list.${name}`,
      `const seen = []; const ids = order.items.map((row) => row.id); ${written}
       return { seen, ids${written === "" ? `, a: ${read}` : ""} };`,
    ] as const;
  }),
  ...MAP_METHODS.map(
    (name) =>
      [
        `Map.${name}`,
        `const map = new Map([["a", 1]]); ${name === "set" ? 'map.set("b", 2);' : ""}
         ${name === "delete" ? 'map.delete("a");' : ""}
         return { size: map.size, a: ${name === "has" ? 'map.has("a")' : name === "get" ? 'map.get("a") ?? 0' : name === "set" || name === "delete" ? "[...map.keys()]" : `[...map.${name}()]`} };`,
      ] as const,
  ),
  ...SET_METHODS.map(
    (name) =>
      [
        `Set.${name}`,
        `const set = new Set(["a"]); ${name === "add" || name === "delete" ? `set.${name}("a");` : ""}
         return { size: set.size, has: set.has("a"), all: [...set.values()] };`,
      ] as const,
  ),
  ...Object.entries(TEXT_METHODS).map(
    ([name, method]) =>
      [`text.${name}`, `return { a: order.number.${name}(${method.example}) };`] as const,
  ),
  ...[...MATH].map((name) => [`Math.${name}`, `return { a: Math.${name}(-1.5) };`] as const),
];

describe("what the reference lists", () => {
  it.each(CALLS)("%s gives what JavaScript gives", async (_name, code) => {
    const source = body(code);
    expect(evaluate(source, SPLIT)).toEqual(await native(source, SPLIT));
  });

  it.each([
    ...Object.keys(REPLACED).map((name) => `order.items.${name}()`),
    ...Object.keys(GLOBALS),
  ])("%s is refused with another way to write it", (code) => {
    const [finding] = lower(body(`return { a: ${code} };`)).findings;
    expect(finding).toMatchObject({ code: "prepare-syntax" });
    const name = code.replace(/^order\.items\.|\(\)$/g, "");
    expect(finding!.fix).toBe(REPLACED[name] ?? GLOBALS[name]);
  });
});

describe("what a preparation cannot hold is reported where it is written", () => {
  it.each(refusals)("%s", (_name, code = "", slice, kind = "prepare-syntax") => {
    const source = body(code);
    const [finding, ...others] = lower(source).findings;
    expect(others).toEqual([]);
    expect(finding?.code).toBe(kind);
    expect(source.slice(finding!.where.start, finding!.where.end)).toBe(slice);
    expect(finding!.fix).not.toBe("");
  });

  it("refuses to change what every message would share", () => {
    const source = `const seen = new Set();\n${body("seen.add(1); return { a: [...seen] };")}`;
    expect(lower(source).findings).toMatchObject([{ code: "prepare-syntax" }]);
  });

  it("locates a syntax error", () => {
    expect(lower("export function prepare( {\n  return }").findings).toMatchObject([
      { code: "syntax-error", where: { line: 2 } },
    ]);
  });

  it("asks for the function", () => {
    expect(lower("const a = 1;").findings).toMatchObject([{ code: "prepare-missing" }]);
  });
});

describe("a preparation stops at its limits", () => {
  const refusal = (source: string, input: unknown) => {
    try {
      evaluate(source, input);
    } catch (error) {
      if (error instanceof PrepareRefusal) return error;
      throw error;
    }
    throw new Error("finished");
  };
  const rows = (length: number) => ({
    order: { number: "1", items: Array.from({ length }, (_, at) => row("A", String(at))) },
  });

  it("of work", () => {
    const source = body(
      "let n = 0; for (const a of order.items) for (const b of order.items) n += a.qty * b.qty; return { n };",
    );
    expect(refusal(source, rows(400))).toMatchObject({ code: "prepare-limit", src: [2, 70, 1] });
    expect(refusal(source, rows(400)).message).toContain("250000 operations");
  });
  it("of memory", () => {
    const source = body(
      "let a = [1]; for (const i of order.items) a = [...a, ...a]; return { a };",
    );
    expect(refusal(source, rows(80)).message).toContain("50000 list");
  });
  it("of text", () => {
    const source = body('let a = "ab"; for (const i of order.items) a = a + a; return { a };');
    expect(refusal(source, rows(80)).message).toContain("1000000 characters");
  });
  it("of a list that grows while it is visited", () => {
    const source = body("const a = [1]; for (const i of a) a.push(i); return { a };");
    expect(refusal(source, rows(1)).code).toBe("prepare-limit");
  });
});

describe("what a preparation needs from the input", () => {
  const needed = (code: string) => {
    const { reads, findings } = lower(body(code), {
      order: { number: "1", items: [row("A", "a", { note: "n" })] },
    });
    expect(findings).toEqual([]);
    return reads
      .filter((read) => read.use !== "condition" && read.proven.at(-1) === false)
      .map((read) => read.input.join("."));
  };
  it("asks for no field a condition guards", () => {
    expect(
      needed("return { a: order.items.filter((i) => i.note).map((i) => i.note.trim()) };"),
    ).not.toContain("order.items.*.note");
    expect(
      needed("return { a: order.items.map((i) => (i.note ? i.note.trim() : '')) };"),
    ).not.toContain("order.items.*.note");
    expect(needed("return { a: order.items.map((i) => i.note?.trim() ?? '') };")).not.toContain(
      "order.items.*.note",
    );
  });
  it("asks for a field it computes with", () => {
    expect(needed("return { a: order.items.map((i) => i.note.trim()) };")).toContain(
      "order.items.*.note",
    );
  });
});
