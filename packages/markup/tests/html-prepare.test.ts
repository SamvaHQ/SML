import { describe, expect, it } from "@effect/vitest";

import { checkInput, compileTemplate } from "../src/compiler";
import { previewEmail } from "../src/preview";
import { render, type CompiledTemplate } from "../src/render";

const DIR = "templates/split";
const PREPARE = `export function prepare({ order }) {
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
const EMAIL = `<title>Order {{ order.number }} ships in parts</title>
<h1>Your shipments</h1>
<shipment-list data-bind-groups="view.shipments"></shipment-list>
`;
const COMPONENT = `<section data-each="group in props.groups" data-key="group.id">
  <h2>Shipment {{ group.id }}</h2>
  <p data-each="item in group.visible" data-key="item.id">{{ item.title }} #{{ item.id }}</p>
  <p data-if="group.more">{{ group.more }} more</p>
</section>
`;

const row = (shipment: string, id: string, title = "Trail pack") => ({ id, shipment, title });
const SPLIT = {
  order: {
    number: "FW-2841",
    items: [row("A", "a1"), row("B", "b1"), row("A", "a2"), row("A", "a3"), row("A", "a4")],
  },
};

const compile = (files: Readonly<Record<string, string>> = {}, input: unknown = SPLIT) =>
  compileTemplate({
    files: {
      [`${DIR}/email.html`]: EMAIL,
      [`${DIR}/prepare.js`]: PREPARE,
      "components/shipment-list.html": COMPONENT,
      [`${DIR}/examples/standard.json`]: JSON.stringify(input),
      ...files,
    },
    entry: `${DIR}/email.html`,
    assetBase: "https://assets.example",
    tailwind: false,
  });

const usable = async (files?: Readonly<Record<string, string>>, input?: unknown) => {
  const result = await compile(files, input);
  expect(result.diagnostics).toEqual([]);
  return { ...result, template: result.template!, trace: result.trace! };
};

const lines = (template: CompiledTemplate, input: unknown) =>
  render(template, input, { target: "email" }).text.split(/\n+/);

describe("an email that shows a preparation", () => {
  it("requires the same list when concat receives it through a spread and only counts rows", async () => {
    const count = (args: string) =>
      usable({
        [`${DIR}/prepare.js`]: `export function prepare({ order }) {
          return { count: [].concat(${args}).length };
        }`,
        [`${DIR}/email.html`]: "<title>Order</title><p>{{ view.count }}</p>",
      });
    const direct = await count("order.items");
    const spread = await count("...[order.items]");
    expect(spread.template.schema).toEqual(direct.template.schema);
    for (const { template, trace } of [direct, spread])
      expect(checkInput(template, trace, { order: {} }).map((issue) => issue.code)).toEqual([
        "missing-input",
      ]);
  });

  it("traces rows through concat of spread lists and takes the first with at()", async () => {
    const { template, trace } = await usable({
      [`${DIR}/prepare.js`]: `export function prepare({ order }) {
        const rows = [].concat(...[order.items]);
        return { rows, first: rows.at()?.id ?? "none" };
      }`,
      [`${DIR}/email.html`]: `<title>{{ view.first }}</title>
        <p data-each="row in view.rows">{{ row.id }}</p>`,
    });
    expect(trace.values.find((value) => value.view === "view.rows.*.id")?.input).toBe(
      "order.items.*.id",
    );
    expect(template.schema).toMatchObject({
      properties: { order: { properties: { items: { items: { required: ["id"] } } } } },
    });
    expect(render(template, SPLIT, { target: "email" }).subject).toBe("a1");
    expect(render(template, { order: { items: [] } }, { target: "email" }).subject).toBe("none");
  });

  it("groups, bounds and counts its rows, in email, text and web", async () => {
    const { template } = await usable();
    expect(template).toMatchObject({ sml: 3, requires: ["preparation"] });
    const text = [
      "YOUR SHIPMENTS",
      "SHIPMENT A",
      "Trail pack #a1",
      "Trail pack #a2",
      "Trail pack #a3",
      "1 more",
      "SHIPMENT B",
      "Trail pack #b1",
    ];
    expect(lines(template, SPLIT).map((line) => line.toUpperCase())).toEqual(
      text.map((line) => line.toUpperCase()),
    );
    const web = render(template, SPLIT, { target: "web" }).html;
    expect([...web.matchAll(/#(\w\d)/g)].map((match) => match[1])).toEqual([
      "a1",
      "a2",
      "a3",
      "b1",
    ]);
  });

  it("carries data and no code", async () => {
    const { template } = await usable();
    const json = JSON.stringify(template);
    expect(json).not.toMatch(/=>|function|new Map/);
    expect(lines(JSON.parse(json) as CompiledTemplate, SPLIT)).toEqual(lines(template, SPLIT));
  });

  it("asks a send for the fields the preparation and the message read", async () => {
    const { template } = await usable();
    expect(template.schema).toMatchObject({
      required: ["order"],
      properties: {
        order: {
          required: ["items", "number"],
          properties: { items: { items: { required: ["id", "shipment", "title"] } } },
        },
      },
    });
  });

  it("traces a shown row to the input and a count to the line that computes it", async () => {
    const { trace } = await usable();
    const value = (view: string) => trace.values.find((item) => item.view === view)!;
    expect(value("view.shipments.*.visible.*.title").input).toBe("order.items.*.title");
    expect(value("view.shipments.*.id").input).toBe("order.items.*.shipment");
    const more = value("view.shipments.*.more");
    expect(more.input).toBeUndefined();
    const { source } = more.computed!;
    expect(source.file).toBe(`${DIR}/prepare.js`);
    expect(PREPARE.slice(source.start, source.end)).toBe("rows.length - Math.min(rows.length, 3)");
    expect(trace.files).toContain(`${DIR}/prepare.js`);
  });

  it("names the input row behind every shown row, wherever the preparation moved it", async () => {
    const { template, trace } = await usable();
    const preview = previewEmail(template, SPLIT, { trace });
    const rows = preview.selections
      .filter((item) => item.authored && item.tag === "p" && item.row?.key?.includes(","))
      .map((item) => [item.row!.key, item.row!.input]);
    expect(rows).toEqual([
      ['["A","a1"]', "order.items.0"],
      ['["A","a2"]', "order.items.2"],
      ['["A","a3"]', "order.items.3"],
      ['["B","b1"]', "order.items.1"],
    ]);
    const group = preview.selections.find((item) => item.tag === "h2")!;
    expect(group.row).toEqual({ key: '["A"]' });
    const plain = (html: string) => html.replaceAll(/ data-samva-instance="[\d.]+"/g, "");
    expect(plain(preview.html)).toBe(render(template, SPLIT, { target: "email" }).html);
  });

  it("names an input row only for a row that is one", async () => {
    const rows = async (prepare: string, body: string) => {
      const items = [
        { id: "a", tags: ["z", "x"], parts: [{ sku: "p" }, { sku: "q" }] },
        { id: "b", tags: ["y"], parts: [{ sku: "r" }] },
      ];
      const input = { order: { number: "1", items } };
      const { template, trace } = await usable(
        {
          [`${DIR}/email.html`]: `<title>x</title>${body}`,
          [`${DIR}/prepare.js`]: `export const prepare = ({ order }) => (${prepare});`,
        },
        input,
      );
      return previewEmail(template, input, { trace })
        .selections.filter((item) => item.authored && (item.tag === "b" || item.tag === "p"))
        .map((item) => [item.tag, item.row?.input]);
    };
    const nested = (inner: string) =>
      `<p data-each="row in view.rows" data-key="row.id">{{ row.id }}<b data-each="part in row.parts">${inner}</b></p>`;
    // The parts of a row keep the place they have in the input, however few of them are left.
    expect(
      await rows(
        '{ rows: order.items.map((i) => ({ id: i.id, parts: i.parts.filter((p) => p.sku !== "p") })) }',
        nested("{{ part.sku }}"),
      ),
    ).toEqual([
      ["p", "order.items.0"],
      ["b", "order.items.0.parts.1"],
      ["p", "order.items.1"],
      ["b", "order.items.1.parts.0"],
    ]);
    // Text has no identity, so a sorted list of it says no more than its row does.
    expect(
      await rows(
        "{ rows: order.items.map((i) => ({ id: i.id, parts: i.tags.toSorted((a, b) => (a < b ? -1 : 1)) })) }",
        nested("{{ part }}"),
      ),
    ).toEqual([
      ["p", "order.items.0"],
      ["b", undefined],
      ["b", undefined],
      ["p", "order.items.1"],
      ["b", undefined],
    ]);
    // A list handed on as it is has the places of the input.
    expect(
      await rows(
        "{ rows: order.items.map((i) => ({ id: i.id, parts: i.tags })) }",
        nested("{{ part }}"),
      ),
    ).toEqual([
      ["p", "order.items.0"],
      ["b", "order.items.0.tags.0"],
      ["b", "order.items.0.tags.1"],
      ["p", "order.items.1"],
      ["b", "order.items.1.tags.0"],
    ]);
  });

  it("points at the preparation when a send lacks a field only it reads", async () => {
    const { template, trace } = await usable();
    const input = { order: { number: "1", items: [{ id: "x", title: "t" }] } };
    const [finding] = checkInput(template, trace, input);
    expect(finding).toMatchObject({ code: "missing-input" });
  });

  const refusal = async (files: Readonly<Record<string, string>>, file: string) => {
    const { template, diagnostics } = await compile(files);
    expect(template).toBeUndefined();
    const [finding] = diagnostics.filter((item) => item.severity === "error");
    expect(finding!.origins[0]!.fileName).toBe(file);
    const source = files[file]!;
    return [finding!.code, source.slice(finding!.span!.start, finding!.span!.end)];
  };

  it("locates a value the preparation never returns, a list shown as text and an unguarded value", async () => {
    const email = `${DIR}/email.html`;
    const show = (path: string) => ({ [email]: `<title>x</title><p>{{ ${path} }}</p>` });
    expect(await refusal(show("view.shipment"), email)).toEqual([
      "unknown-field",
      "{{ view.shipment }}",
    ]);
    expect(await refusal(show("view.shipments"), email)).toEqual([
      "invalid-binding-type",
      "{{ view.shipments }}",
    ]);
    const files = {
      ...show("view.first"),
      [`${DIR}/prepare.js`]:
        "export const prepare = ({ order }) => ({ first: order.items.find((item) => item.id === 'a1')?.title });",
    };
    expect(await refusal(files, email)).toEqual(["unguarded-optional", "{{ view.first }}"]);
  });

  it("locates unsupported JavaScript in prepare.js", async () => {
    const file = `${DIR}/prepare.js`;
    const source = PREPARE.replace("rows.slice(0, 3)", "rows.splice(0, 3)");
    expect(await refusal({ [file]: source }, file)).toEqual(["prepare-syntax", "splice"]);
  });

  it("reads `view` from the input when the family has no preparation", async () => {
    const { template } = await compileTemplate({
      files: {
        [`${DIR}/email.html`]: "<title>x</title><p>{{ view.name }}</p>",
        [`${DIR}/examples/standard.json`]: '{"view":{"name":"Al"}}',
      },
      entry: `${DIR}/email.html`,
      assetBase: "https://assets.example",
      tailwind: false,
    });
    expect(template!.sml).toBe(2);
    expect(lines(template!, { view: { name: "Al" } })).toEqual(["Al"]);
  });

  for (const count of [0, 1, 8, 80, 120])
    it(`shows ${count} rows in the order of their first group`, async () => {
      const { template } = await usable();
      const items = Array.from({ length: count }, (_, at) => row(`S${(at * 3) % 7}`, `i${at}`));
      const shown = lines(template, { order: { number: "1", items } }).filter((line) =>
        line.includes("#"),
      );
      const groups = Map.groupBy(items, (item) => item.shipment);
      expect(shown.map((line) => line.split("#")[1])).toEqual(
        [...groups.values()].flatMap((rows) => rows.slice(0, 3).map((item) => item.id)),
      );
    });
});
