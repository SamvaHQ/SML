import { describe, expect, it } from "@effect/vitest";

import { createFmt, callFormatter } from "../src/fmt";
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
import { kindOf, pathsOf, projected, run, valueAt } from "./support/prepare-projection";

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

/** The same file run as JavaScript, with the formatters its import names. */
const native = async (source: string, input: unknown) => {
  const written = source.replace(/^import .*$/m, "");
  const module = await import(
    /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(`let fmt;\nexport const use = (given) => { fmt = given; };\n${written}`)}`
  );
  module.use(createFmt({}));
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
  "a limit that reads the counter": body(`
    const turns = []; const checked = [];
    let met = 0;
    for (let i = 0; i < 10 - i; i++) met++;
    const limit = (at) => { checked.push(at); return order.items.length - at; };
    for (let i = 0; i < limit(i); i++) {
      if (order.items[i].price > 100) continue;
      for (let j = 6; j > i + j / 2; j -= 2) { if (j === 2) break; turns.push(i * 10 + j); }
    }
    return { met, turns, checked };`),
  "an empty spread before other numbers": body(`
    const prices = order.items.filter((item) => item.price > 100).map((item) => item.price);
    const qtys = order.items.map((item) => item.qty);
    const read = [];
    const note = (value) => { read.push(value); return value; };
    return {
      most: Math.max(...prices, 0), least: Math.min(...prices, ...qtys, 7), none: Math.max(...[], ...[], -2),
      after: Math.max(note(1), ...prices, note(2)), before: Math.max(...prices.map(note), note(3), note(4)),
      rounded: Math.round(...[], 2.6), read,
    };`),
  "a method that is not reached, whatever it is given": body(`
    const read = [];
    const note = (value) => { read.push(value); return value; };
    const missing = order.items.find((item) => item.id === "none");
    const list = [];
    list.push(...[], ...[]);
    list.push(...[], note(5));
    return { skipped: missing?.title.slice(note(1)) ?? "-", joined: [].concat(...[], [note(2)]), list, read };`),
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
  "a comparison that never says two rows are equal": body(`
    return {
      up: order.items.toSorted((a, b) => (a.shipment < b.shipment ? -1 : 1)),
      down: order.items.toSorted((a, b) => (a.shipment > b.shipment ? 1 : -1)),
      dear: order.items.toSorted((a, b) => (a.price > b.price ? -1 : 1)),
      kept: order.items.toSorted((a, b) => (a.price < b.price ? -1 : 0)),
    };`),
  "a Map, a Set and a list changed while they are visited": body(`
    const m = new Map([["1", "a"], ["2", "b"], ["3", "c"]]);
    const keys = [];
    for (const id of m.keys()) { keys.push(id); if (id === "1") { m.delete("3"); m.set("4", "d"); } }
    const values = [];
    for (const value of m.values()) { values.push(value); if (value === "a") { m.delete("1"); m.set("1", "z"); } }
    const s = new Set(["x"]);
    const seen = [];
    for (const value of s.values()) { seen.push(value); if (s.size < 4) s.add(value + "y"); }
    const list = ["p"];
    const places = [];
    for (const [at, value] of list.entries()) { places.push(at + value); if (at < 3) list.push("q"); }
    const positions = [];
    for (const at of list.keys()) { positions.push(at); if (at < 1) list.push("r"); }
    return { keys, values, seen, places, positions, left: [...m] };`),
  "what a Map holds, taken all at once": body(`
    const m = new Map(order.items.map((item) => [item.id, item.price]));
    const [first = "-"] = m.keys();
    return {
      first,
      spread: ["-", ...m.keys(), ...m.values()],
      from: Array.from(m.values()),
      pairs: Array.from(m.entries()),
      copy: [...new Map(m.entries())],
      prices: [...new Set(m.values())],
      places: [...order.items.keys()],
    };`),
  "a search from a position": body(`
    const ids = ["A", "B", "A", ...order.items.map((item) => item.shipment)];
    const from = order.items.length;
    return {
      next: [ids.indexOf("A", 1), ids.indexOf("A", -1), ids.indexOf("A", 99), ids.indexOf("A", from)],
      has: [ids.includes("B", 2), ids.includes("B", -99), ids.includes("A", from)],
    };`),
  "null apart from undefined": body(`
    const m = new Map([["A", null], ["B", 0]]);
    const none = null;
    const empty = { a: null };
    const { a = 1 } = empty;
    const [x = 3, y = 4] = [null];
    const show = (value = "default") => value;
    return {
      a, x, y, given: show(null), omitted: show(), passed: show(undefined),
      stored: m.get("A") === null, missing: m.get("C") === null, absent: m.get("C") === undefined,
      strict: none === undefined, loose: none == undefined, other: none !== undefined,
      rows: order.items.map((item) => (m.get(item.shipment) === undefined ? "new" : "known")),
    };`),
  "an object spread into itself": body(`
    let summary = { count: 0, label: order.number };
    for (const item of order.items) summary = { ...summary, count: summary.count + item.qty };
    const totals = order.items.reduce((all, item) => ({ ...all, sum: all.sum + item.price }), { sum: 0, label: order.number });
    let list = [];
    for (const item of order.items) list = [...list, item.id];
    return { label: summary.label, count: summary.count, totals, name: totals.label, list };`),
  "a group found or made": body(`
    const groups = new Map();
    const list = [];
    for (const item of order.items) {
      let group = groups.get(item.shipment);
      if (!group) { group = { id: item.shipment, ids: [] }; groups.set(item.shipment, group); }
      group.ids.push(item.id);
      let other = list.find((known) => known.id === item.shipment);
      if (other === undefined) { other = { id: item.shipment, ids: [] }; list.push(other); }
      other.ids.push(item.id);
    }
    return { groups: [...groups.values()], list };`),
  "a fallback given to a variable": body(`
    return { notes: order.items.map((item) => {
      let note = item.note;
      if (!note) note = "none";
      return note.trim();
    }) };`),
  "chains that stop at what is missing": body(`
    const m = new Map(order.items.map((item) => [item.id, [item]]));
    const calls = [];
    const place = () => { calls.push("called"); return 0; };
    return {
      loud: order.items.map((item) => item.note?.trim().toUpperCase() ?? "-"),
      size: order.items.map((item) => item.note?.trim().length ?? 0),
      part: order.items.map((item) => item.note?.split("n").at(1) ?? "-"),
      none: m.get("zz")?.[place()] ?? "-",
      some: m.get("a1")?.[place()]?.id ?? "-",
      calls,
    };`),
  "a stored value that may be missing": body(`
    const notes = new Map(order.items.map((item) => [item.id, item.note ?? null]));
    return { has: notes.has("a1"), note: (notes.has("a1") ? notes.get("a1") : null)?.trim() ?? "-" };`),
  "at without an index takes the first item": body(`
    const xs = [1, 2];
    return { value: xs.at(), empty: [].at() ?? 0, first: order.items.at()?.id ?? "-" };`),
  "concat flattens spread lists once and push keeps each list": body(`
    const lists = [[1], [2]];
    const kept = [];
    kept.push(...lists);
    return {
      rows: [].concat(...lists).map(x => x + 1),
      mixed: [].concat(...[1, [2]], [3]).map(x => x + 1),
      nested: [].concat(...[[[4]]]).map(row => row.length),
      sizes: kept.map(row => row.length),
      ids: [].concat(...[order.items]).map(row => row.id),
    };`),
  "list positions outside a tuple or a mapped list": body(`
    const pair = [1, 2];
    const ids = order.items.map(item => item.id);
    return {
      negative: pair[-1] ?? 0,
      fractional: pair[0.5] ?? 0,
      past: pair[2] ?? 0,
      first: pair[-0],
      last: pair[1],
      missing: ids[-1] ?? "none",
    };`),
  "negative zero": `import { fmt } from "@samva/markup/fmt";
    export function prepare({ order }) {
      const zero = order.items.length * 0;
      return { text: fmt.number(-zero), value: -zero, literal: -0, rounded: Math.round(-0.2) };
    }`,
  "what forEach gives": body(`
    let count = 0;
    const result = order.items.forEach((item) => { count += 1; });
    return { count, result: result ? "something" : "nothing" };`),
  "replacement patterns": body(`
    const text = "a{name}b{name}";
    const marks = ["$&", "$$", "$\`", "$'", "$1", "$<x>", "$", "$$$&"];
    return {
      once: marks.map((mark) => text.replace("{name}", mark)),
      all: marks.map((mark) => text.replaceAll("{name}", mark)),
      empty: ["ab".replace("", "$&-"), "ab".replaceAll("", "-"), "".replaceAll("", "x")],
      name: "Hi {name}".replace("{name}", order.number),
    };`),
  "a total that starts by adding to its list": body(`
    const list = [1, 2];
    const sum = list.reduce((all, item) => all + item, list.push(order.items.length));
    return { sum, list };`),
};

/** Programs whose values share lists, objects, exits and calls with one another. */
const ENTANGLED: Readonly<Record<string, string>> = {
  "one list under two names": body(`
    const rows = [];
    const same = rows;
    const other = [];
    for (const item of order.items) { same.push(item.id); other.push(item.price * 2); }
    return { ids: rows, count: rows.length, prices: other };`),
  "a list reached through what holds it": body(`
    const holder = { rows: [], spare: [] };
    const table = new Map([["all", holder.rows]]);
    for (const item of order.items) { table.get("all")?.push(item.id); holder.spare.push(item.title); }
    return { ids: holder.rows, titles: holder.spare };`),
  "an object changed through a list, a spread and a helper": body(`
    const first = { name: "a", count: 0, note: "" };
    const list = [first];
    const copy = { ...first, extra: order.number.trim() };
    const touch = (row) => { row.count += order.items.length; row.note = order.number.toUpperCase(); return row.name; };
    const names = list.map((row) => touch(row));
    return { count: first.count, note: first.note, copied: copy.count, extra: copy.extra, names };`),
  "exits that skip some of a turn": body(`
    let seen = 0; let dear = 0; let last = "";
    const kept = [];
    for (const item of order.items) {
      seen += 1;
      if (item.price < 5) continue;
      dear += item.price;
      if (dear > 300) break;
      if (item.note) last = item.note.trim();
      kept.push(item.id);
    }
    return { seen, dear, last, kept };`),
  "a helper that leaves early": body(`
    const ids = []; const notes = [];
    const add = (item) => {
      ids.push(item.id);
      if (!item.note) return;
      notes.push(item.note.trim());
    };
    for (const item of order.items) add(item);
    order.items.forEach((item) => { if (item.qty < 0) return; ids.push(item.shipment); });
    return { ids, notes };`),
  "a value with a change inside it": body(`
    const log = [];
    const say = (text) => { log.push(text); return text.length; };
    const size = say(order.number);
    const row = { a: say("a"), b: say("b"), c: 1 };
    const [x, y] = [say("x"), 2];
    const picked = order.items.length > 2 ? say("many") : say("few");
    return { log, size, c: row.c, x, y, picked };`),
  "defaults of a helper, after all it is given": body(`
    const calls = []; let n = 0;
    const next = (name) => { calls.push(name); n++; return n; };
    const take = (a = next("no a"), b, c = next("no c")) => a * 100 + b * 10 + c;
    const two = take(undefined, next("b"));
    const three = take(next("a"), next("b"), undefined, next("more"));
    const most = take(undefined, next("b"), next("c"), next("more"), next("still more"));
    const labels = [];
    const label = (note = next("no note"), at) => { labels.push(note + ":" + at); };
    for (const item of order.items) label(item.note, next(item.id), next("more"));
    return { two, three, most, labels, calls, n };`),
  "patterns of a helper, after all it is given": body(`
    const pack = { size: 1, parts: ["a"] }; let n = 1;
    const grow = (name) => { pack.size = pack.size + 1; pack.parts.push(name); n++; return n; };
    const read = (m, { size, parts: [one = "none", two = "none"] }, by, { size: again } = { size: grow("late") }) =>
      ({ m, size, one, two, by, again });
    const given = read(n, pack, grow("b"), pack);
    const left = read(n, pack, grow("c"));
    const fresh = read(n, { size: n, parts: [] }, grow("d"), { size: n }, grow("e"));
    return { given, left, fresh, n, size: pack.size, parts: pack.parts };`),
  "arguments a method does not use": body(`
    const calls = []; const rows = [1];
    const add = (name) => { calls.push(name); rows.push(calls.length); return name; };
    const turned = rows.toReversed(add("toReversed"), add("again"));
    const made = [...rows].reverse(add("reverse"));
    const seen = [];
    for (const [at, value] of rows.slice().entries(add("a copy"))) seen.push([at, value]);
    const at = [...rows.entries(add("entries"))].map(([key, value]) => key + ":" + value);
    const values = [...rows.values(add("values"), add("more values"))];
    const keys = [...rows.keys(add("keys"))];
    rows.toReversed(add("a statement"));
    const none = order.gift?.lines?.toReversed(add("nothing to reverse"));
    for (const item of order.items) item.id.length > 1 ? rows.toReversed(add(item.id)) : rows;
    return { turned, made, seen, at, values, keys, none: none === undefined, rows, calls };`),
  "arguments a Map or a Set does not use": body(`
    const calls = []; const map = new Map([["a", 1]]); const set = new Set(["a"]);
    const add = (name) => { calls.push(name); map.set(name, calls.length); set.add(name); return name; };
    map.set("b", 2, add("set"), add("set again"));
    const got = map.get("get", add("get")) ?? 0;
    const has = map.has("has", add("has"));
    const gone = map.delete("delete", add("delete"));
    const keys = [...map.keys(add("keys"))];
    const values = [...map.values(add("values"))];
    const entries = [];
    for (const [key, value] of map.entries(add("entries"))) entries.push({ key, value });
    set.add("b", add("add"));
    const held = set.has("set has", add("set has"));
    const left = set.delete("set delete", add("set delete"));
    const members = [...set.values(add("set values")), ...set.keys(add("set keys"))];
    for (const item of order.items) map.set(item.id, item.qty, add(item.title ?? "none"));
    return { got, has, gone, keys, values, entries, held, left, members, size: map.size, calls };`),
  "defaults that give what they are taken from another value": body(`
    let pair = [undefined, order.items.length]; let named = { a: undefined, b: order.number, in: { c: undefined }, d: 4 };
    const pairs = () => { pair = [0, -1]; return 0; };
    const names = (value) => { named = { a: "-", b: "-", in: { c: "-" }, d: -1 }; return value; };
    const [a = pairs(), b] = pair;
    const { a: first = names("a"), b: second, in: { c = names("c") }, d } = named;
    pair = [undefined, 7]; named = { a: undefined, b: "b", in: { c: undefined }, d: 5 };
    const read = ([one = pairs(), two], { in: { c: three = names("late") }, d: four }) => [one, two, three, four].join("-");
    const given = read(pair, named);
    let row = { note: undefined, id: "none" }; const ids = [];
    for (const item of order.items) {
      row = { note: undefined, id: item.id };
      const other = () => { row = { note: "", id: "other" }; return "x"; };
      const { note = other(), id } = row; ids.push(note + id);
    }
    return { a, b, joined: [a, b].join("-"), first, second, c, d, given, ids, left: pair[1], after: named.d };`),
  "sorting lists with nothing in some places": body(`
    const by = (a, b) => (a ?? 0) - (b ?? 0); const shown = (list) => list.map((n) => n ?? "-").join(" ");
    let compared = 0; const some = [undefined, 2, undefined, 1]; const none = [undefined, undefined];
    const notes = order.items.map((item) => item.note).toSorted((a, b) => ((a ?? "") < (b ?? "") ? -1 : 1));
    return {
      up: shown(some.toSorted(by)), down: shown([...some].sort((a, b) => b - a)),
      none: shown(none.toSorted((a, b) => { compared++; return by(a, b); })),
      one: shown([undefined, 3].toSorted((a, b) => { compared++; return a - b; })), compared,
      nulls: shown([null, 2, undefined, -1].toSorted(by)), some: shown(some),
      size: some.toSorted(by).length, last: some.toSorted(by).at(-1) === undefined,
      notes: notes.map((note) => note ?? "-"),
    };`),
  "sorting a list its comparison adds to": body(`
    const items = [4, 3, 2, 1]; const rows = []; for (const item of order.items) rows.push(item);
    const sorted = items.toSorted((a, b) => { if (items.length === 4) items.push(5); return a - b; });
    const length = rows.length; let first = true;
    const ranked = rows.toSorted((a, b) => {
      if (first) { first = false; rows.push({ ...a, id: "late" }); }
      return a.price - b.price;
    });
    const seen = new Set(); const again = [3, 1, 2];
    const kept = again.toSorted((a, b) => { seen.add(a); seen.add(b); if (again.length < 9) again.push(0); return b - a; });
    return {
      result: sorted.join("-") + "/" + items.join("-"), ranked: ranked.map((item) => item.id),
      same: ranked.length === length, kept, seen: [...seen].toSorted((a, b) => a - b), grew: again.length > 3,
    };`),
  "Map.groupBy of what its function changes": body(`
    const items = [1]; const set = new Set([1, 2, 3]); const map = new Map([["a", 1]]); const at = [];
    const sizes = (groups) => [...groups.entries()].map(([key, rows]) => key + ":" + rows.length);
    const list = Map.groupBy(items, (item, index) => {
      at.push(index); if (item < 4) items.push(item + 1); return item > 2 ? "late" : "early";
    });
    const members = Map.groupBy(set, (item) => { if (item === 1) { set.delete(2); set.add(9); } return "all"; });
    const entries = Map.groupBy(map, ([key]) => { if (key === "a") map.set("b", 2); return key; });
    const added = [1]; const kept = added.map((item) => { added.push(item + 1); return item; });
    const rows = []; for (const item of order.items) rows.push(item);
    const grouped = Map.groupBy(rows, (item) => { if (rows.length < 6) rows.push(item); return item.shipment ?? "-"; });
    return {
      list: sizes(list), joined: [...list.values()].flatMap((part) => part).join("-"), at,
      members: [...members.values()].flatMap((part) => part), entries: sizes(entries), kept, added,
      grouped: [...grouped.values()].map((part) => ({ count: part.length, ids: part.map((item) => item.id) })),
    };`),
  "a list looked through while it is filled": body(`
    const seen = new Set(); const kept = []; let twice = 0;
    for (const item of order.items) {
      if (seen.has(item.shipment)) { twice += 1; continue; }
      seen.add(item.shipment);
      kept.push({ id: item.id, title: item.title });
    }
    return { kept, twice, size: seen.size };`),
  "ways out that differ in one value": body(`
    const count = order.items.length;
    if (count === 0) return { count, first: "", label: order.number };
    const first = order.items[0];
    if (!first) return { count, first: "-", label: order.number };
    return { count, first: first.id, label: order.number };`),
  "loops in loops, with a count": body(`
    const pairs = []; let steps = 0; let found = "";
    for (let i = 0; i < Math.min(order.items.length, 4); i++) {
      for (const other of order.items) {
        steps += 1;
        if (steps > 40) return { pairs, steps, found: "cut" };
        if (other.shipment === order.items[i].shipment) continue;
        pairs.push(other.id);
        if (other.price > 100) { found = other.id; break; }
      }
    }
    return { pairs, steps, found };`),
  "objects a formatter reads whole": `import { fmt } from "@samva/markup/fmt";
    export function prepare({ order }) {
      const forms = { one: "one parcel", other: "{count} parcels" };
      const style = { ...forms, other: "{count} rows" };
      const count = order.items.length;
      return { parcels: fmt.plural(count, forms), rows: fmt.plural(count, style), count };
    }`,
  "values deleted, replaced and named again": body(`
    const m = new Map(); let current = { id: "none", total: 0 };
    for (const item of order.items) {
      current = { id: item.id, total: current.total + item.price };
      m.set(item.shipment, current);
      if (item.price > 100) m.delete(item.shipment);
    }
    return { rows: [...m].map(([key, value]) => ({ key, id: value.id, total: value.total })), id: current.id };`),
  "a break that ends the defaults of the rows after it": body(`
    const unnamed = []; const labels = [];
    const nameIt = () => { unnamed.push(1); return "Parcel " + unnamed.length; };
    for (const { id, note = nameIt() } of order.items) {
      if (id === order.items[1]?.id) break;
      labels.push(note);
    }
    return { labels, unnamed: unnamed.length };`),
  "a break that ends the checks of a limit": body(`
    const checks = []; const shown = [];
    const most = () => { checks.push(1); return order.items.length; };
    for (let i = 0; i < most(); i++) {
      if (i === 1) break;
      shown.push(order.items[i].id);
    }
    return { shown, checks: checks.length };`),
  "a return that ends the defaults of the rows after it": body(`
    const unnamed = []; const labels = [];
    const nameIt = () => { unnamed.push(1); return "Parcel"; };
    const label = (last) => {
      for (const { id, note: [first = "-"] = [nameIt()] } of order.items.map((item) => ({ id: item.id, note: undefined }))) {
        if (id === last) return;
        labels.push(first);
      }
    };
    label(order.items[1]?.id);
    return { labels, unnamed: unnamed.length };`),
  "a return that ends the checks of a limit": body(`
    const checks = []; const shown = [];
    const most = () => { checks.push(1); return order.items.length; };
    const show = () => {
      for (let i = 0; i < most(); i++) {
        if (order.items[i].price > 5) return;
        shown.push(order.items[i].id);
      }
    };
    show();
    return { shown, checks: checks.length };`),
  "ways out of loops inside a map and another loop": body(`
    const unnamed = []; const checks = []; const labels = []; const shown = [];
    const nameIt = () => { unnamed.push(1); return "Parcel"; };
    const most = () => { checks.push(1); return order.items.length; };
    const titles = order.items.slice(0, 5).map((outer) => {
      for (const { id, note = nameIt() } of order.items) {
        if (id === outer.id) break;
        labels.push(note);
      }
      return outer.title;
    });
    for (const outer of order.items.slice(0, 5))
      for (let i = 0; i < most(); i++) {
        if (order.items[i].id === outer.id) break;
        shown.push(i);
      }
    return { titles, labels, shown, unnamed: unnamed.length, checks: checks.length };`),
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
  for (const [name, source] of Object.entries({ ...PROGRAMS, ...ENTANGLED }))
    for (const [example, input] of Object.entries(INPUTS)) {
      // Math.max() of nothing is -Infinity, which a message cannot show.
      if (name === "text methods" && example === "empty") continue;
      it(`${name}: ${example}`, async () => {
        const before = JSON.stringify(input);
        expect(evaluate(source, input)).toStrictEqual(await native(source, input));
        expect(JSON.stringify(input)).toBe(before);
      });
    }
});

describe("what a message takes of a preparation", () => {
  for (const [name, source] of Object.entries({ ...PROGRAMS, ...ENTANGLED }))
    it(`${name}: each value is what the whole gives`, async () => {
      for (const [example, input] of Object.entries(INPUTS)) {
        if (name === "text methods" && example === "empty") continue;
        const whole = await native(source, input);
        const { reads } = lower(source, input);
        const known = new Set(reads.map((read) => read.input.join(".")));
        const paths = pathsOf(whole);
        for (const [index, path] of paths.entries())
          for (const taken of [[path], [path, paths[(index * 7 + 3) % paths.length]!]]) {
            const program = projected(source, input, taken);
            if (program === undefined) continue;
            const view = run(program, input);
            for (const one of taken)
              expect(valueAt(view, one), `${example}: ${taken.join(" and ")}`).toStrictEqual(
                valueAt(whole, one),
              );
            for (const read of program.reads) expect(known).toContain(read.input.join("."));
          }
      }
    });
});

describe("a jump in a loop", () => {
  const source = body(`
    const unnamed = []; const checks = []; const labels = []; const shown = [];
    const nameIt = () => { unnamed.push(1); return "Parcel"; };
    const most = () => { checks.push(1); return order.items.length; };
    for (const { id, title = nameIt(), note } of order.items) {
      if (id === order.number) break;
      if (note === "skip") continue;
      labels.push(title);
    }
    for (let i = 0; i < most(); i++) {
      if (order.items[i].price > 5) break;
      if (order.items[i].shipment === "skip") continue;
      shown.push(order.items[i].qty);
    }
    return { labels, shown, unnamed: unnamed.length, checks: checks.length, count: order.items.length };`);

  // `continue` skips nothing at the start of a turn, so what decides it stays with the lists.
  it.each([
    ["count", ["order.items"]],
    [
      "unnamed",
      ["order.items", "order.items.*", "order.items.*.id", "order.items.*.title", "order.number"],
    ],
    ["checks", ["order.items", "order.items.*", "order.items.*.price"]],
  ])("asks a message that shows `%s` only for what decides it", (path, reads) => {
    const program = projected(source, SPLIT, [path])!;
    const read = new Set(program.reads.map(({ input }) => input.join(".")));
    read.delete("order");
    expect([...read].sort()).toEqual(reads);
  });
});

describe("what a helper is given", () => {
  const source = body(`
    const missed = []; const seen = [];
    const miss = () => { missed.push(1); return "Parcel"; };
    const see = (id) => { seen.push(id); return id; };
    const name = (title = miss(), at, { price } = { price: 0 }) => title + price;
    for (const item of order.items) name(item.title, see(item.id), item, item.qty);
    return { missed: missed.length, seen };`);

  // A default asks whether the field is there; the pattern and the last argument change nothing.
  it.each([
    ["missed", ["order.items.*.title"]],
    ["seen.*", []],
  ])("asks a message that shows `%s` only for what that takes", (path, fields) => {
    const program = projected(source, SPLIT, [path])!;
    const read = new Set(program.reads.map(({ input }) => input.join(".")));
    expect([...read].filter((input) => input.startsWith("order.items.*."))).toEqual(fields);
    expect(valueAt(run(program, SPLIT), path)).toEqual(
      path === "missed" ? 0 : SPLIT.order.items.map(({ id }) => id),
    );
  });
});

describe("what a pattern takes from a variable its default replaces", () => {
  const source = body(`
    let held = { note: order.items[0]?.note, count: order.items.length, number: order.number.toUpperCase() };
    const replace = () => { held = { note: "", count: 0, number: "" }; return "none"; };
    const { note = replace(), count, number } = held;
    return { note, count, number };`);

  it.each([
    ["count", ["order.items", "order.items.*", "order.items.*.note"]],
    ["number", ["order.items", "order.items.*", "order.items.*.note", "order.number"]],
  ])("asks a message that shows `%s` only for that and the default", (path, fields) => {
    const program = projected(source, SPLIT, [path])!;
    const read = new Set(program.reads.map(({ input }) => input.join(".")));
    read.delete("order");
    expect([...read].sort()).toEqual(fields);
    expect(valueAt(run(program, SPLIT), path)).toEqual(
      path === "count" ? SPLIT.order.items.length : SPLIT.order.number,
    );
  });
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

describe("the input row behind a row a preparation makes", () => {
  const INPUT = {
    order: {
      number: "1",
      items: [row("A", "a1"), row("B", "b1"), row("A", "a2")].map((item, at) => ({
        ...item,
        tags: [{ name: `t${at}` }, { name: "z" }],
      })),
    },
  };
  /** The path of each row of `view.rows`, and of the rows each holds under `inner`. */
  const paths = (code: string) => {
    const origins: PrepareOrigins = new WeakMap();
    const { rows } = evaluate<{ rows: readonly { readonly inner?: readonly object[] }[] }>(
      body(code),
      INPUT,
      origins,
    );
    return rows.map((item) =>
      item.inner === undefined
        ? origins.get(item)
        : [origins.get(item), ...item.inner.map((inner) => origins.get(inner))],
    );
  };
  const EACH = ["order.items.0", "order.items.1", "order.items.2"];

  it.each([
    ["a copy", "return { rows: order.items.map((i) => ({ ...i })) };"],
    ["its fields", "return { rows: order.items.map((i) => ({ id: i.id, at: i.price * 2 })) };"],
    [
      "fields taken apart in the parameter",
      "return { rows: order.items.map(({ id, title }) => ({ id, label: title })) };",
    ],
    [
      "fields taken apart in a loop",
      "const rows = []; for (const { id } of order.items) rows.push({ id }); return { rows };",
    ],
    [
      "a constant of the turn",
      "return { rows: order.items.map((i) => { const id = i.id; const upper = id.toUpperCase(); return { upper }; }) };",
    ],
    [
      "text made of rows below it",
      'return { rows: order.items.map((i) => ({ label: i.tags.map((t) => t.name).join("+") })) };',
    ],
  ])("is that row, for %s", (_name, code) => {
    expect(paths(code)).toEqual(EACH);
  });

  it("is none for a group made from its first row", () => {
    const group = `const m = new Map();
      for (const i of order.items) {
        if (!m.has(i.shipment)) m.set(i.shipment, { id: i.shipment, inner: [] });
        m.get(i.shipment).inner.push(i);
      }
      return { rows: [...m.values()] };`;
    expect(paths(group)).toEqual([
      [undefined, "order.items.0", "order.items.2"],
      [undefined, "order.items.1"],
    ]);
  });

  it("is none for a row put together from two rows", () => {
    expect(
      paths(
        'return { rows: order.items.map((i) => ({ id: i.id, last: order.items[2]?.id ?? "" })) };',
      ).slice(0, 2),
    ).toEqual([undefined, undefined]);
    expect(
      paths(`let last = { id: "", count: 0 };
        for (const i of order.items) last = { ...last, id: i.id };
        return { rows: [last] };`),
    ).toEqual([undefined]);
  });

  it("is the row's own for a list filtered inside it", () => {
    const code = `return { rows: order.items.map((i) => ({ id: i.id, inner: i.tags.filter((t) => t.name !== "t1") })) };`;
    expect(paths(code)).toEqual([
      ["order.items.0", "order.items.0.tags.0", "order.items.0.tags.1"],
      ["order.items.1", "order.items.1.tags.1"],
      ["order.items.2", "order.items.2.tags.0", "order.items.2.tags.1"],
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
  [
    "an iterator read as a list",
    "const m = new Map(); m.set(1, 2); return { a: m.values().length };",
    "m.values()",
  ],
  [
    "an iterator kept for later",
    "const m = new Map(); m.set(1, 2); const all = m.keys(); return { a: [...all], b: [...all] };",
    "m.keys()",
  ],
  [
    "an iterator returned",
    "const s = new Set(); s.add(1); return { a: s.values() };",
    "s.values()",
  ],
  [
    "an input field compared with null alone",
    "return { a: order.gift === null };",
    "order.gift === null",
  ],
  [
    "an unread find behind a chain",
    "const m = new Map(); m.set(1, order.items); return { a: m.get(1)?.find((i) => i.id).title };",
    "m.get(1)?.find((i) => i.id)",
    "unguarded-optional",
  ],
  [
    "a misspelled field of an object spread into itself",
    "let t = { count: 0 }; for (const i of order.items) t = { ...t, count: t.count + 1 }; return { a: t.cuont };",
    "cuont",
    "unknown-field",
  ],
  [
    "a default that fills the list it is taken from",
    "const a = []; const add = () => { a.push(1); a.push(2); return 0; }; const [b = add(), c] = a; return { b, c };",
    "c",
  ],
  [
    "a default that fills the list the rest is taken from",
    "const a = []; const add = () => { a.push(1); a.push(2); return 0; }; const [b = add(), ...c] = a; return { b, c };",
    "...c",
  ],
  [
    "a default that changes the Set it is taken from",
    "const s = new Set([1]); const add = () => { s.delete(1); return 0; }; const [b = add(), c = 1] = s; return { b, c };",
    "c = 1",
  ],
  [
    "a default that changes the Map whose values it is taken from",
    "const m = new Map(); const add = () => { m.set(1, 2); return 0; }; const [b = add(), c = 1] = m.values(); return { b, c };",
    "c = 1",
  ],
  ["a second value for a Map", "return { a: new Map([], order.items).size };", "order.items"],
  ["a second value for a Set", "return { a: new Set([], order.items).size };", "order.items"],
  [
    "a third value for Map.groupBy",
    "return { a: Map.groupBy(order.items, (i) => i.id, order.number).size };",
    "Map.groupBy(order.items, (i) => i.id, order.number)",
  ],
  [
    "a list spread where nothing is used",
    "return { a: [1].toReversed(...order.items) };",
    "...order.items",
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

  it("says how to write what an iterator holds as a list", () => {
    const code = "const m = new Map(); m.set(1, 2); return { a: m.values().length };";
    expect(lower(body(code)).findings).toMatchObject([{ fix: "Write [...m.values()]." }]);
  });

  it("compiles objects spread into one another without growing with each step", () => {
    const steps = Array.from({ length: 40 }, () => "o = { ...o, ...o };").join("\n");
    const code = `let o = { a: 1 };\n${steps}\nreturn { a: o.a, b: o.missing };`;
    expect(lower(body(code)).findings).toMatchObject([{ code: "unknown-field" }]);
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
    const spread = body(`const ids = order.items.map((item) => item.qty);
      let n = 0; for (const i of order.items) n += Math.max(...[], ...ids); return { n };`);
    expect(evaluate(spread, rows(200))).toEqual({ n: 200 });
    expect(refusal(spread, rows(230)).message).toContain("50000 list");
  });
  it("of what a helper is given before its defaults", () => {
    const source = body(`let a = [1];
      const grow = (n = 1, list, more) => { a = [...list, ...list]; return n; };
      let n = 0; for (const i of order.items) n += grow(undefined, a, [...a]);
      return { n };`);
    expect(evaluate(source, rows(10))).toEqual({ n: 10 });
    expect(refusal(source, rows(80)).message).toContain("50000 list");
  });
  it("of numbers, when every list it takes the largest of is empty", () => {
    const source = body("return { most: Math.max(...order.items, ...order.items) };");
    expect(refusal(source, rows(0)).code).toBe("prepare-value");
  });
  it("of text", () => {
    const source = body('let a = "ab"; for (const i of order.items) a = a + a; return { a };');
    expect(refusal(source, rows(80)).message).toContain("1000000 characters");
  });
  it("of text and lists it reads again and again", () => {
    const again = (code: string) =>
      body(`let n = 0;
        const text = "".padStart(490000, "a");
        const spaces = "".padStart(300000, " ");
        const list = "".padStart(45000, "a").split("");
        for (const a of order.items) for (const b of order.items) ${code}
        return { n };`);
    // The loops alone are well within the limits.
    expect(evaluate(again("n++;"), rows(100))).toEqual({ n: 10_000 });
    for (const code of [
      `if (text.includes("aaaaaaaab")) n++;`,
      `if (text.indexOf(text.slice(0, 1) + "b") > 0) n++;`,
      `if (text.startsWith(text)) n++;`,
      `if (text === text) n++;`,
      `n += spaces.trim().length;`,
      `if (list.includes("zz")) n++;`,
      `n += list.indexOf("zz", 1);`,
      `if (new Set([text]).has(text)) n++;`,
    ])
      expect([code, refusal(again(code), rows(100)).code]).toEqual([code, "prepare-limit"]);
  });
  it("of formatting, and well above what a long message formats", () => {
    const code = (times: number) => `import { fmt } from "@samva/markup/fmt";
      export const prepare = ({ order }) => ({
        rows: order.items.map((i) => ({ a: [${Array.from({ length: times }, (_, at) => `fmt.money(i.price + ${at}, "USD")`).join(", ")}] })),
      });`;
    expect(evaluate<{ rows: readonly unknown[] }>(code(4), rows(1000)).rows).toHaveLength(1000);
    expect(refusal(code(40), rows(1000)).code).toBe("prepare-limit");
  });
  it("of a list, a Set or a Map that grows while it is grouped", () => {
    for (const code of [
      "const a = [1]; const m = Map.groupBy(a, (i) => { a.push(i); return 1; });",
      "const a = new Set([1]); const m = Map.groupBy(a, (i) => { a.add(i + 1); return 1; });",
      "const a = new Map([[1, 1]]); const m = Map.groupBy(a, ([i]) => { a.set(i + 1, i); return 1; });",
    ])
      expect(refusal(body(`${code} return { n: m.size };`), rows(1)).code).toBe("prepare-limit");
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
  it("asks for no field a default or a fallback stands in for", () => {
    for (const code of [
      "return { a: order.items.map(({ note = 'none' }) => note.trim()) };",
      "return { a: order.items.map((i) => { let n = i.note; if (!n) n = 'none'; return n.trim(); }) };",
      "return { a: order.items.map((i) => { let n = i.note; if (n == null) n = 'none'; return n.trim(); }) };",
      "return { a: order.items.map((i) => i.note?.trim().toUpperCase() ?? '-') };",
      "return { a: order.items.map((i) => i.note?.split('n').length ?? 0) };",
    ])
      expect([code, needed(code)]).not.toEqual([
        code,
        expect.arrayContaining(["order.items.*.note"]),
      ]);
  });
  it("asks for a field a Map holds and the message computes with", () => {
    expect(
      needed(`const notes = new Map(order.items.map((i) => [i.id, i.note]));
        return { a: order.items.map((i) => (notes.has(i.id) ? notes.get(i.id).toUpperCase() : "-")) };`),
    ).toContain("order.items.*.note");
  });
  it("asks for a field it computes with", () => {
    expect(needed("return { a: order.items.map((i) => i.note.trim()) };")).toContain(
      "order.items.*.note",
    );
  });
});
