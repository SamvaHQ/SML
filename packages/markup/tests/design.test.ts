import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import {
  applySourceReplacements,
  blockMarkup,
  designDigest,
  locateTarget,
  planDesign,
  readPartStyle,
  readStructure,
  targetAt,
  type DesignOperation,
  type DesignPlan,
  type DesignTarget,
} from "../src/edit";

const ENTRY = "templates/order/email.html";
const LAYOUT = "components/shop-frame.html";
const BUTTON = "components/primary-button.html";

const SOURCE = `<title>Order {{ order.number }}</title>
<meta name="preheader" content="On its way" />

<shop-frame>
  <h1 class="text-3xl">Your order is ready</h1>
  <p class="my-4 text-base">Hello {{ customer }}, thanks.</p>
  <img class="block w-full" src="https://example.com/bag.png" alt="A canvas bag" />
  <p data-if="order.note">{{ order.note }}</p>
  <table>
    <tbody>
      <tr data-each="item in order.items" data-key="item.id">
        <td><p class="m-0">{{ item.name }}</p></td>
      </tr>
    </tbody>
  </table>
  <primary-button href="https://example.com/track">Track it</primary-button>
</shop-frame>
`;

const FILES = {
  [ENTRY]: SOURCE,
  [LAYOUT]: `<div class="mx-auto w-full max-w-[600px] px-6"><slot></slot><p>Reply to this email.</p></div>\n`,
  [BUTTON]: `<p><a class="bg-primary px-6 py-3 text-primary-foreground" data-bind-href="props.href"><slot></slot></a></p>\n`,
  "templates/order/examples/one.json": JSON.stringify({
    customer: "Mina",
    order: { number: "P-1", note: "Ring twice", items: [{ id: "a", name: "Strap" }] },
  }),
};

const withEntry = (source: string) => ({ ...FILES, [ENTRY]: source });

const element = (markup: string, source = SOURCE, tag = /^<([\w-]+)/.exec(markup)![1]!) => {
  const start = source.indexOf(markup);
  expect(start, markup).toBeGreaterThanOrEqual(0);
  const end =
    tag === "img"
      ? source.indexOf("/>", start) + 2
      : source.indexOf(`</${tag}>`, start) + tag.length + 3;
  return targetAt(source, ENTRY, { start, end });
};

const plan = (
  operations: readonly DesignOperation[],
  source = SOURCE,
  protect?: boolean,
): DesignPlan => planDesign({ files: withEntry(source), entry: ENTRY, operations, protect });

const planned = (operations: readonly DesignOperation[], source = SOURCE) => {
  const result = plan(operations, source);
  if (!result.ok) throw new Error(result.reason);
  const applied = applySourceReplacements(source, result.edits[0]?.replacements ?? []);
  if (!applied.ok) throw new Error(applied.reason);
  return { ...result, source: applied.source };
};

const compiles = async (source: string, files = withEntry(source)) => {
  const result = await compileTemplate({
    files,
    entry: ENTRY,
    assetBase: "https://assets.example",
  });
  expect(result.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  return result;
};

const headline = element("<h1");
const greeting = element(`<p class="my-4`);
const picture = element("<img");

describe("styles", () => {
  it("writes each field as a class of its own and reads it back", () => {
    const set = {
      padding: 16,
      inset: 24,
      above: 0,
      below: 12,
      radius: 8,
      border: 1,
      fontSize: 18,
      lineHeight: 160,
      align: "center",
      surface: "tint",
    } as const;
    const { source } = planned([{ op: "style", target: greeting, set }]);
    const start = source.indexOf("<p class=");
    expect(readPartStyle(source, ENTRY, { start })?.style.base).toEqual(set);
    expect(source).not.toContain("my-4");
  });

  it("keeps a phone's own values apart from the base and resets one alone", () => {
    const first = planned([
      { op: "style", target: greeting, set: { padding: 24, fontSize: 18 } },
      { op: "style", target: greeting, scope: "phone", set: { padding: 8, fontSize: 14 } },
    ]);
    const start = first.source.indexOf("<p class=");
    expect(readPartStyle(first.source, ENTRY, { start })?.style).toEqual({
      base: { above: 16, below: 16, padding: 24, fontSize: 18 },
      phone: { padding: 8, fontSize: 14 },
    });
    const target = element("<p class=", first.source);
    const second = planned(
      [{ op: "style", target, scope: "phone", set: { padding: null } }],
      first.source,
    );
    expect(readPartStyle(second.source, ENTRY, { start })?.style).toEqual({
      base: { above: 16, below: 16, padding: 24, fontSize: 18 },
      phone: { fontSize: 14 },
    });
  });

  it("splits a shorthand, leaving the side nobody asked about", () => {
    const source = SOURCE.replace('class="my-4 text-base"', 'class="m-4 p-6"');
    const target = element(`<p class="m-4`, source);
    const next = planned([{ op: "style", target, set: { above: 0, inset: 8 } }], source);
    expect(next.source).toContain('class="mx-4 mb-4 mt-0 py-6 px-[8px]"');
  });

  it("touches only the class names that changed", () => {
    const { edits } = planned([{ op: "style", target: greeting, set: { fontSize: 18 } }]);
    expect(edits).toEqual([
      {
        file: ENTRY,
        replacements: [
          {
            start: SOURCE.indexOf("text-base"),
            end: SOURCE.indexOf("text-base") + 9,
            before: "text-base",
            after: "text-[18px]",
          },
        ],
      },
    ]);
  });

  it("leaves what somebody chose when a preset only fills gaps", () => {
    const { source, skipped } = planned([
      { op: "style", target: greeting, unset: true, set: { above: 40 } },
      { op: "style", target: greeting, unset: true, set: { lineHeight: 180 } },
    ]);
    expect(source).toContain('class="my-4 text-base leading-[180%]"');
    expect(skipped.map(({ operation }) => operation)).toEqual([0]);
  });

  it("refuses a value out of range, a component and a list that reads the input", () => {
    expect(plan([{ op: "style", target: greeting, set: { padding: 400 } }])).toMatchObject({
      ok: false,
      kind: "unsupported",
      operation: 0,
      reason: "`padding` takes a number from 0 to 48.",
    });
    const call = element("<primary-button");
    expect(plan([{ op: "style", target: call, set: { padding: 4 } }])).toMatchObject({
      reason:
        "<primary-button> is a component, so its styles are written in components/primary-button.html.",
    });
  });

  it("shows a part on one kind of screen and brings its own layout back", () => {
    const row = planned([{ op: "columns", targets: [headline, picture] }]).source;
    const columns = readStructure(row, ENTRY)!.sections[0]!.target;
    const phone = planned([{ op: "show", target: columns, on: "phone" }], row).source;
    const section = readStructure(phone, ENTRY)!.sections[0]!;
    expect(section.show).toBe("phone");
    expect(section.columns?.ratio).toBe(50);
    expect(planned([{ op: "show", target: section.target, on: "both" }], phone).source).toMatch(
      /<div class="[^"]*\bflex\b(?!-)[^"]*">/,
    );
    const desktop = planned([{ op: "show", target: greeting, on: "desktop" }]).source;
    expect(desktop).toContain('class="my-4 text-base max-[480px]:hidden"');
  });
});

describe("structure", () => {
  it("says what each section is for and which are one piece", () => {
    const { sections } = readStructure(SOURCE, ENTRY)!;
    expect(sections.map(({ role }) => role)).toEqual([
      "headline",
      "text",
      "artwork",
      "text",
      "details",
      "action",
    ]);
    expect(sections.map(({ opaque }) => opaque !== undefined)).toEqual([
      false,
      false,
      false,
      true,
      false,
      true,
    ]);
    expect(sections[1]!.excerpt).toBe("Hello {{ customer }}, thanks.");
  });

  it("finds a target again only when it never had an equal", () => {
    const twin = '  <p class="my-4 text-base">Same words.</p>\n';
    const source = SOURCE.replace("  <img", `${twin}${twin}  <img`);
    const first = element('<p class="my-4 text-base">Same', source);
    expect(first.alike).toBeDefined();
    // The first of the two went away. What is left may be either.
    const one = source.replace(twin, "");
    expect(locateTarget(one, first)).toBeUndefined();
    const other = element("<img", source);
    expect(locateTarget(one, other)?.start).toBe(one.indexOf("<img"));
    // The same place now holds the other paragraph, so a plan may not take it for the first.
    expect(plan([{ op: "remove", target: first }], one)).toMatchObject({
      ok: false,
      kind: "stale",
    });
  });
});

describe("a message inside a shared card", () => {
  const CARD = "components/message-card.html";
  const PARTS = {
    "components/page-header.html": `<p class="text-sm">Acme</p>\n`,
    "components/page-footer.html": `<p class="text-xs"><slot></slot></p>\n`,
    [CARD]: `<table role="presentation" class="w-full"><tbody><tr>
  <td class="bg-card px-6 py-8"><slot></slot></td>
</tr></tbody></table>\n`,
    "components/call-out.html": `<div class="rounded-md p-4"><p><slot></slot></p></div>\n`,
    "components/line-items.html": `<ul><li data-each="line in props.lines" data-key="line.id"><slot></slot></li></ul>\n`,
  };
  const WRAPPED = `<title>Welcome</title>
<page-header></page-header>

<message-card>
  <h1 class="m-0 text-3xl">Welcome, {{ customer }}</h1>
  <p class="mt-4">Your workspace is ready.</p>
  <primary-button href="https://example.com/open">Open it</primary-button>
  <p data-if="order.note">{{ order.note }}</p>
  <call-out>Reply to this email.</call-out>
</message-card>

<page-footer>You made this workspace.</page-footer>
`;
  const project = (source = WRAPPED, parts: Readonly<Record<string, string>> = {}) => ({
    ...FILES,
    ...PARTS,
    ...parts,
    [ENTRY]: source,
  });
  const part = (markup: string, source = WRAPPED) => element(markup, source);
  const change = (
    operations: readonly DesignOperation[],
    source = WRAPPED,
    parts: Readonly<Record<string, string>> = {},
  ) => {
    const result = planDesign({ files: project(source, parts), entry: ENTRY, operations });
    if (!result.ok) return result.reason;
    expect(result.edits.map(({ file }) => file)).toEqual([ENTRY]);
    const applied = applySourceReplacements(source, result.edits[0]!.replacements);
    return applied.ok ? applied.source : applied.reason;
  };
  const body = (parts: Readonly<Record<string, string>> = {}, source = WRAPPED) =>
    readStructure(source, ENTRY, project(source, parts))!.body;

  it("reads what the card holds as the message, and the card as its surface", () => {
    const { sections } = readStructure(WRAPPED, ENTRY, project())!;
    expect(sections.map(({ tag, wrapper }) => [tag, wrapper])).toEqual([
      ["page-header", undefined],
      ["message-card", true],
      ["page-footer", undefined],
    ]);
    expect(sections[1]!.opaque).toBeUndefined();
    expect(sections[1]!.inside).toEqual(body());
    expect(body().map(({ tag, role, opaque }) => [tag, role, opaque !== undefined])).toEqual([
      ["h1", "headline", false],
      ["p", "text", false],
      ["primary-button", "action", true],
      ["p", "text", true],
      ["call-out", "component", true],
    ]);
  });

  it("lays out the parts in place, with the card's file and the condition as they were", async () => {
    const laid = change([
      { op: "style", target: part("<h1"), set: { align: "center" } },
      { op: "columns", targets: [part(`<p class="mt-4"`), part("<primary-button")], ratio: 50 },
      { op: "move", target: part("<call-out"), beside: part("<h1"), side: "before" },
      { op: "insert", file: ENTRY, markup: "<p>Last</p>", at: "message" },
    ]);
    expect(laid).toContain(`<p data-if="order.note">{{ order.note }}</p>`);
    expect(laid).toMatch(/<message-card>\s*<call-out>/);
    expect(laid).toMatch(/<p>Last<\/p>\s*<\/message-card>/);
    await compiles(laid, project(laid));
  });

  it("starts an empty card inside it, not after the footer", () => {
    const empty =
      "<page-header></page-header>\n<message-card></message-card>\n<page-footer>Bye</page-footer>\n";
    expect(body({}, empty)).toEqual([]);
    expect(
      change([{ op: "insert", file: ENTRY, markup: "<p>First</p>", at: "message" }], empty),
    ).toMatch(/<message-card>\s*<p>First<\/p>\s*<\/message-card>/);
  });

  it.each([
    ["a file that is not there", undefined, "is not among these files"],
    ["a slot shown sometimes", `<div data-if="props.on"><slot></slot></div>`, "only shows"],
    [
      "a slot shown for each row",
      `<div data-each="row in props.rows" data-key="row.id"><slot></slot></div>`,
      "once for each row",
    ],
    ["no slot", "<div><p>Fixed</p></div>", "changed in components/message-card.html"],
    ["a slot in a paragraph", "<p><slot></slot></p>", "inside a line"],
    ["a slot in a row", `<div class="flex gap-4"><slot></slot></div>`, "a row of its own"],
  ])("keeps a card whole with %s, and says what to do", (_, markup, reason) => {
    const { [CARD]: _card, ...others } = project();
    const files = markup === undefined ? others : { ...others, [CARD]: markup };
    const card = readStructure(WRAPPED, ENTRY, files)!.sections[1]!;
    expect(card).toMatchObject({ tag: "message-card", inside: [] });
    expect(card.wrapper).toBeUndefined();
    expect(card.opaque).toContain(reason);
    const refused = planDesign({
      files,
      entry: ENTRY,
      operations: [{ op: "style", target: part("<h1"), set: { align: "center" } }],
    });
    expect(refused).toMatchObject({ ok: false, kind: "unsupported" });
    expect(refused.ok ? "" : refused.reason).toContain(reason);
  });

  it("keeps a card whole when it only shows sometimes, or holds words of its own", () => {
    const sometimes = WRAPPED.replace("<message-card>", `<message-card data-if="order.note">`);
    expect(readStructure(sometimes, ENTRY, project(sometimes))!.sections[1]!.opaque).toContain(
      "only shows when a field has a value",
    );
    const loose = WRAPPED.replace("<message-card>", "<message-card>Loose words");
    expect(readStructure(loose, ENTRY, project(loose))!.sections[1]!.opaque).toContain(
      "Put them in one",
    );
  });

  it("styles no card from a message that uses it", () => {
    expect(
      change([{ op: "style", target: part("<message-card"), set: { align: "center" } }]),
    ).toContain("components/message-card.html");
  });

  it("does not compile a card that stands in itself", () => {
    const loop = { [CARD]: "<message-card><slot></slot></message-card>" };
    expect(readStructure(WRAPPED, ENTRY, project(WRAPPED, loop))!.sections[1]!.opaque).toContain(
      "does not compile",
    );
  });
});

describe("moving and composing", () => {
  it("puts two parts side by side and compiles", async () => {
    const result = planned([
      { op: "columns", targets: [picture, headline], ratio: 35, phone: "stack", gap: 24 },
    ]);
    expect(result.content).toEqual([]);
    const [section] = readStructure(result.source, ENTRY)!.sections;
    expect(section).toMatchObject({
      role: "columns",
      columns: { ratio: 35, phone: "stack", gap: 24 },
      inside: [{ role: "artwork" }, { role: "headline" }],
    });
    await compiles(result.source);
  });

  it("starts two columns that are read as columns and compile", async () => {
    const { source } = planned([
      {
        op: "insert",
        file: ENTRY,
        at: { beside: headline, side: "after" },
        markup: blockMarkup("columns"),
      },
    ]);
    const columns = readStructure(source, ENTRY)!.sections[1]!;
    expect(columns).toMatchObject({
      role: "columns",
      columns: { ratio: 50, phone: "stack", gap: 16 },
      inside: [{ role: "text" }, { role: "text" }],
    });
    await compiles(source);
  });

  it("writes what a phone shows first before the rest", async () => {
    const { source } = planned([
      { op: "columns", targets: [picture, headline], ratio: 35, phone: "reverse" },
    ]);
    expect(source.indexOf("<h1")).toBeLessThan(source.indexOf("<img"));
    const section = readStructure(source, ENTRY)!.sections[0]!;
    expect(section.columns).toMatchObject({ ratio: 35, phone: "reverse" });
    const back = planned(
      [{ op: "arrange", target: section.target, phone: "side", ratio: 65 }],
      source,
    ).source;
    expect(back.indexOf("<img")).toBeLessThan(back.indexOf("<h1"));
    expect(readStructure(back, ENTRY)!.sections[0]!.columns).toMatchObject({
      ratio: 65,
      phone: "side",
    });
    await compiles(source);
    await compiles(back);
  });

  it("carries a target through the changes before it", () => {
    const { source, touched } = planned([
      { op: "columns", targets: [picture, headline] },
      { op: "style", target: headline, set: { align: "center" } },
      { op: "move", target: greeting, beside: headline, side: "after" },
      { op: "style", target: greeting, set: { above: 0 } },
    ]);
    expect(source).toContain('<h1 class="text-3xl text-center">Your order is ready</h1>');
    expect(source).toMatch(/<\/h1>\s*<p class="mb-4 mt-0 text-base">Hello/);
    expect(source.slice(touched[3]!.start, touched[3]!.end)).toBe(
      '<p class="mb-4 mt-0 text-base">Hello {{ customer }}, thanks.</p>',
    );
    expect(source.slice(touched[0]!.start, touched[0]!.start + 4)).toBe("<div");
  });

  it("gives the whole page back when one of two columns empties", () => {
    const row = planned([{ op: "columns", targets: [picture, headline] }]).source;
    const [art, title] = readStructure(row, ENTRY)!.sections[0]!.inside;
    const removed = planned([{ op: "remove", target: art!.target }], row).source;
    expect(readStructure(removed, ENTRY)!.sections[0]!.role).toBe("headline");
    expect(removed).not.toContain("flex");
    const after = element(`<p class="my-4`, row);
    const left = planned(
      [{ op: "move", target: title!.target, beside: after, side: "after" }],
      row,
    );
    expect(
      readStructure(left.source, ENTRY)!
        .sections.map(({ role }) => role)
        .slice(0, 3),
    ).toEqual(["artwork", "text", "headline"]);
  });

  it("boxes neighbours and takes the box away again", () => {
    const boxed = planned([
      { op: "group", targets: [headline, greeting], set: { surface: "tint", padding: 16 } },
    ]).source;
    const section = readStructure(boxed, ENTRY)!.sections[0]!;
    expect(section).toMatchObject({ role: "group", style: { base: { surface: "tint" } } });
    expect(planned([{ op: "ungroup", target: section.target }], boxed).source).toBe(SOURCE);
  });

  it("refuses parts that are not neighbours, a piece of a part, and a way out of a condition", () => {
    expect(plan([{ op: "group", targets: [headline, picture] }])).toMatchObject({
      reason: "Only parts that follow each other go in one box.",
      target: picture,
    });
    const row = { ...element("<tr"), rows: "all" } as const;
    expect(plan([{ op: "move", target: row, beside: headline, side: "before" }])).toMatchObject({
      reason: "This is a piece of a larger part, which moves as a whole.",
    });
    const source = SOURCE.replace(
      '<p data-if="order.note">{{ order.note }}</p>',
      '<div data-if="order.note"><p>{{ order.note }}</p><p>Thanks.</p></div>',
    );
    const inner = element("<p>{{ order.note }}", source);
    expect(
      plan([{ op: "move", target: inner, beside: element("<h1", source), side: "after" }], source),
    ).toMatchObject({ ok: false, kind: "unsupported" });
  });

  it("starts an empty message, inside its layout when it has one", async () => {
    const markup = '<p class="my-4">First words.</p>';
    const empty = `<title>New</title>\n\n<shop-frame>\n</shop-frame>\n`;
    const framed = planned([{ op: "insert", file: ENTRY, at: "message", markup }], empty);
    expect(framed.source).toBe(`<title>New</title>\n\n<shop-frame>\n  ${markup}\n</shop-frame>\n`);
    const bare = planned([{ op: "insert", file: ENTRY, at: "message", markup }], "");
    expect(bare.source).toBe(`${markup}\n`);
    expect(framed.source.slice(framed.touched[0]!.start, framed.touched[0]!.end)).toBe(markup);
    await compiles(framed.source);
  });
});

describe("guards", () => {
  it("refuses a design whose target changed and plans nothing of it", () => {
    const source = SOURCE.replace("Your order is ready", "It is ready");
    const result = plan(
      [
        { op: "style", target: element("<img", source), set: { radius: 8 } },
        { op: "style", target: headline, set: { align: "center" } },
      ],
      source,
    );
    expect(result).toMatchObject({ ok: false, kind: "stale", operation: 1, target: headline });
  });

  it("refuses a change of one row that would show in every row, until all are meant", () => {
    const cell = element('<p class="m-0">{{ item.name }}');
    const change = (target: DesignTarget) =>
      plan([{ op: "style", target, set: { align: "center" } }]);
    expect(change(cell)).toMatchObject({ ok: false, kind: "repeats", target: cell });
    expect(change({ ...cell, rows: "all" })).toMatchObject({
      ok: true,
      touched: [{ repeats: true }],
    });
    // The list as a whole is one part, however many rows it shows.
    expect(
      plan([{ op: "move", target: element("<table"), beside: headline, side: "before" }]),
    ).toMatchObject({ ok: true });
  });

  it("holds a protected message to its words, links and fields", () => {
    const layout = [
      { op: "move", target: picture, beside: headline, side: "before" },
      { op: "style", target: headline, set: { align: "center" } },
    ] as const;
    expect(plan(layout, SOURCE, true)).toMatchObject({ ok: true, content: [] });
    expect(plan([...layout, { op: "remove", target: greeting }], SOURCE, true)).toMatchObject({
      ok: false,
      kind: "content",
    });
  });

  it("refuses a result that does not compile", () => {
    const start = SOURCE.indexOf("Your order");
    const replacements = [{ start, end: start + 4, before: "Your", after: "<nope-tag>" }];
    expect(plan([{ op: "edit", file: ENTRY, replacements }])).toMatchObject({
      ok: false,
      kind: "invalid",
    });
  });

  it("keeps Windows line endings", () => {
    const source = SOURCE.replaceAll("\n", "\r\n");
    const result = planned(
      [{ op: "columns", targets: [element("<img", source), element("<h1", source)] }],
      source,
    );
    expect(result.source.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("gives equal designs one digest, whatever order their keys have", async () => {
    const one = await designDigest({
      revision: "r1",
      operations: [{ op: "show", target: headline, on: "phone" }],
    });
    const same = await designDigest({
      operations: [{ on: "phone", target: { ...headline }, op: "show" }],
      revision: "r1",
    });
    const other = await designDigest({
      revision: "r2",
      operations: [{ op: "show", target: headline, on: "phone" }],
    });
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(same).toBe(one);
    expect(other).not.toBe(one);
  });
});
