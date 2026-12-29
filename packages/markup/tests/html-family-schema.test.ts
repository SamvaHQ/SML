// oxlint-disable typescript/no-explicit-any -- Each case breaks one place of a plain JSON document.
import { describe, expect, it } from "@effect/vitest";

import { checkInput } from "../src/html/lower-entry";
import { inputSchema, jsonSchema } from "../src/input-schema";
import { compileTemplate } from "../src/sml/compile";
import type { CompileResult } from "../src/sml/lower-project";

// `schema.json` beside a message is its input contract. Each channel's compiled schema is the part
// of it the channel reads: the same constraints, and nothing about the other channels' fields.

const SHIPPED = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  description: "Sent when an order leaves the workshop.",
  required: ["customer", "order"],
  additionalProperties: false,
  properties: {
    customer: {
      type: "object",
      properties: { firstName: { type: ["string", "null"], maxLength: 40 } },
    },
    order: {
      type: "object",
      required: ["number", "trackingId", "trackingUrl", "items"],
      properties: {
        number: { type: "string", pattern: "^FW-\\d+$" },
        trackingId: { type: "string" },
        trackingUrl: { type: "string" },
        items: {
          type: "array",
          minItems: 1,
          items: { $ref: "#/$defs/item" },
        },
      },
    },
  },
  $defs: {
    item: {
      type: "object",
      required: ["id", "name", "price"],
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        price: { $ref: "../../schemas/money.json#/$defs/shown" },
      },
    },
  },
};
/** The same contract in one file, as a library that knows no project files writes it. */
const SHIPPED_ALONE = {
  ...SHIPPED,
  $defs: {
    item: {
      ...SHIPPED.$defs.item,
      properties: { ...SHIPPED.$defs.item.properties, price: { type: "string", minLength: 2 } },
    },
  },
};
const MONEY = { $defs: { shown: { type: "string", minLength: 2 } } };
const STANDARD = {
  customer: { firstName: "Mina" },
  order: {
    number: "FW-2841",
    trackingId: "a93",
    trackingUrl: "https://example.com/t/a93",
    items: [{ id: "pack", name: "Trail pack", price: "$249.00" }],
  },
};
const EMAIL = `<title>Order {{ order.number }}</title>
<p data-if="customer.firstName">Thanks, {{ customer.firstName }}.</p>
<p data-each="item in order.items" data-key="item.id">{{ item.name }} {{ item.price }}</p>
<a data-bind-href="order.trackingUrl">Track order</a>`;
const WHATSAPP = `<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} is on its way.</wa-body>
  <wa-url href="https://example.com/t/{{ order.trackingId }}">Track order</wa-url>
</wa-template>`;
const SMS = "Order {{ order.number }}: https://example.com/t/{{ order.trackingId }}";

type Files = Readonly<Record<string, unknown>>;

const compile = (entry: string, files: Files = {}): Promise<CompileResult> => {
  const project = {
    "templates/shipped/email.html": EMAIL,
    "templates/shipped/whatsapp.html": WHATSAPP,
    "templates/shipped/sms.txt": SMS,
    "templates/shipped/schema.json": SHIPPED,
    "templates/shipped/examples/standard.json": STANDARD,
    "templates/shipped/whatsapp.review.json": STANDARD,
    "schemas/money.json": MONEY,
    ...files,
  };
  return compileTemplate({
    entry: `templates/shipped/${entry}`,
    assetBase: "https://assets.example",
    files: Object.fromEntries(
      Object.entries(project).map(([path, value]) => [
        path,
        typeof value === "string" ? value : JSON.stringify(value, null, 2),
      ]),
    ),
  });
};
const schemaOf = async (entry: string, files?: Files): Promise<unknown> => {
  const result = await compile(entry, files);
  expect(result.diagnostics).toEqual([]);
  return result.template?.schema;
};
/** The schema of one family whose email shows `body`. */
const reads = (schema: unknown, body: string, example: unknown): Promise<CompileResult> =>
  compile("email.html", {
    "templates/shipped/schema.json": schema,
    "templates/shipped/email.html": `<title>x</title><p>x</p>${body}`,
    "templates/shipped/examples/standard.json": example,
  });

describe("schema.json", () => {
  it("asks each channel's delivery for what that channel reads", async () => {
    const $schema = SHIPPED.$schema;
    expect(await schemaOf("email.html")).toEqual({
      $schema,
      type: "object",
      required: ["customer", "order"],
      properties: {
        customer: {
          type: "object",
          properties: { firstName: { type: ["string", "null"], maxLength: 40 } },
        },
        order: {
          type: "object",
          required: ["items", "number", "trackingUrl"],
          properties: {
            number: { type: "string", pattern: "^FW-\\d+$" },
            trackingUrl: { type: "string" },
            items: {
              type: "array",
              minItems: 1,
              items: {
                type: "object",
                required: ["id", "name", "price"],
                properties: {
                  id: { type: "string" },
                  name: { type: "string" },
                  price: { type: "string", minLength: 2 },
                },
              },
            },
          },
        },
      },
    });
    // The WhatsApp message always shows the name the email can go without.
    expect(await schemaOf("whatsapp.html")).toEqual({
      $schema,
      type: "object",
      required: ["customer", "order"],
      properties: {
        customer: {
          type: "object",
          required: ["firstName"],
          properties: { firstName: { type: "string", maxLength: 40, minLength: 1 } },
        },
        order: {
          type: "object",
          required: ["number", "trackingId"],
          properties: {
            number: { type: "string", pattern: "^FW-\\d+$", minLength: 1 },
            trackingId: { type: "string", minLength: 1 },
          },
        },
      },
    });
    expect(await schemaOf("sms.txt")).toEqual({
      $schema,
      type: "object",
      required: ["order"],
      properties: {
        order: {
          type: "object",
          required: ["number", "trackingId"],
          properties: {
            number: { type: "string", pattern: "^FW-\\d+$" },
            trackingId: { type: "string" },
          },
        },
      },
    });
  });

  it("keeps a contract as it was when only another channel's fields change", async () => {
    const before = await Promise.all(["whatsapp.html", "sms.txt"].map((entry) => schemaOf(entry)));
    const changed = structuredClone(SHIPPED) as any;
    changed.description = "Reworded.";
    changed.properties.order.properties.items.minItems = 2;
    changed.$defs.item.properties.weight = { type: "number" };
    changed.$defs.item.required.push("weight");
    const example = structuredClone(STANDARD) as any;
    example.order.items = [
      { ...example.order.items[0], weight: 2 },
      { ...example.order.items[0], id: "cover", weight: 1 },
    ];
    const files = {
      "templates/shipped/schema.json": changed,
      "templates/shipped/examples/standard.json": example,
      "templates/shipped/email.html": EMAIL.replace("{{ item.price }}", "{{ item.weight }}"),
    };
    expect(
      await Promise.all(["whatsapp.html", "sms.txt"].map((entry) => schemaOf(entry, files))),
    ).toEqual(before);
    expect(await schemaOf("email.html", files)).not.toEqual(await schemaOf("email.html"));
  });

  const problems = ({ template, trace }: CompileResult, input: unknown) =>
    checkInput(template!, trace!, input).map(({ code, message }) => `${code}: ${message}`);
  /** The family's own verdict on an input, whatever a channel reads of it. */
  const allows = (schema: unknown, input: unknown) =>
    inputSchema(jsonSchema<unknown>(schema as Record<string, unknown>)).validate(input);

  it("keeps what a union says of the fields a channel reads", async () => {
    const delivery = {
      oneOf: [
        {
          type: "object",
          required: ["kind", "shop"],
          properties: { kind: { const: "pickup" }, shop: { type: "string" } },
        },
        {
          type: "object",
          required: ["kind", "trackingUrl"],
          properties: { kind: { const: "courier" }, trackingUrl: { type: "string" } },
        },
      ],
    };
    const schema = {
      type: "object",
      required: ["delivery"],
      properties: { delivery },
      anyOf: [{ required: ["email"] }, { required: ["phone"] }],
    };
    const link = `<a data-if="delivery.trackingUrl" data-bind-href="delivery.trackingUrl">Track</a>`;
    const courier = {
      delivery: { kind: "courier", trackingUrl: "https://example.com/t/1" },
      phone: "1",
    };
    const both = await reads(schema, `<p>{{ delivery.kind }}</p>${link}`, courier);
    expect(both.diagnostics).toEqual([]);
    expect(both.template!.schema).toMatchObject({
      properties: {
        delivery: {
          type: "object",
          allOf: [
            {
              anyOf: [
                { required: ["kind"], properties: { kind: { const: "pickup" } } },
                {
                  required: ["kind", "trackingUrl"],
                  properties: { kind: { const: "courier" }, trackingUrl: { type: "string" } },
                },
              ],
            },
          ],
        },
      },
    });
    expect(both.template!.schema).not.toHaveProperty("allOf");
    expect(JSON.stringify(both.template!.schema)).not.toMatch(/shop|phone/);
    expect(problems(both, courier)).toEqual([]);
    expect(problems(both, { delivery: { kind: "pickup" } })).toEqual([]);
    expect(problems(both, { delivery: { kind: "courier" } })).toEqual([
      "invalid-input: `delivery` does not match the schema, which asks for one of the shapes the schema allows.",
    ]);

    // What only the kind decides says nothing to a message that never reads the kind.
    const one = await reads(schema, link, courier);
    expect(one.diagnostics).toEqual([]);
    expect(JSON.stringify(one.template!.schema)).not.toMatch(/kind|shop|phone|anyOf|oneOf/);
    expect(problems(one, { delivery: {} })).toEqual([]);
  });

  const text = { type: "string" };
  const branch = (kind: string, field: string) => ({
    type: "object",
    required: ["name", "kind", field],
    properties: { name: text, kind: { const: kind }, [field]: text },
  });
  const named = (more: object) => ({
    type: "object",
    required: ["name"],
    properties: { name: text, note: text, gift: { type: "boolean" }, code: text },
    ...more,
  });
  it.each<readonly [name: string, schema: object, body: string, input: object]>([
    [
      "anyOf",
      { type: "object", anyOf: [branch("html", "html"), branch("image", "img")] },
      "<p>{{ name }}</p>",
      { name: "x", kind: "html", html: "x" },
    ],
    [
      "oneOf, where two branches differ only in what is not read",
      { type: "object", oneOf: [branch("html", "html"), branch("image", "img")] },
      "<p>{{ name }}</p>",
      { name: "x", kind: "image", img: "x" },
    ],
    [
      "not",
      named({ not: { required: ["gift", "code"] } }),
      '<p>{{ name }}</p><p data-if="code">{{ code }}</p>',
      { name: "x", code: "c" },
    ],
    [
      "if",
      named({
        if: { required: ["gift"] },
        then: { required: ["note"] },
        else: { required: ["code"] },
      }),
      '<p>{{ name }}</p><p data-if="note">{{ note }}</p>',
      { name: "x", code: "c" },
    ],
    [
      "dependentSchemas",
      named({ dependentSchemas: { note: { required: ["gift"] }, gift: { required: ["code"] } } }),
      '<p>{{ name }}</p><p data-if="note">{{ note }}</p>',
      { name: "x", note: "n", gift: true, code: "c" },
    ],
  ])(
    "asks nothing about a field a channel does not read, through %s",
    async (_name, schema, body, input) => {
      expect(allows(schema, input)).toBe(true);
      const result = await reads(schema, body, input);
      expect(result.diagnostics).toEqual([]);
      const shown = Object.entries(input).filter(([field]) => body.includes(`{{ ${field} }}`));
      expect(problems(result, input)).toEqual([]);
      expect(problems(result, Object.fromEntries(shown))).toEqual([]);
      const unread = Object.keys(input).filter((field) => !body.includes(`{{ ${field} }}`));
      for (const field of unread)
        expect(JSON.stringify(result.template!.schema)).not.toContain(`"${field}"`);
    },
  );

  it("keeps a relation between fields a channel does read", async () => {
    const schema = named({
      if: { required: ["note"] },
      then: { required: ["code"] },
      not: { properties: { code: { const: "none" } }, required: ["code"] },
    });
    const body =
      '<p>{{ name }}</p><p data-if="note">{{ note }}</p><p data-if="code">{{ code }}</p>';
    const result = await reads(schema, body, { name: "x", note: "n", code: "c" });
    expect(result.diagnostics).toEqual([]);
    expect(problems(result, { name: "x" })).toEqual([]);
    expect(problems(result, { name: "x", note: "n" })).toHaveLength(1);
    expect(problems(result, { name: "x", code: "none" })).toHaveLength(1);
  });

  it("reads each position of a list as the schema describes it", async () => {
    const row = (field: string) => ({
      type: "object",
      required: ["id", field],
      properties: { id: text, [field]: text },
    });
    const schema = {
      type: "object",
      required: ["rows"],
      properties: { rows: { type: "array", prefixItems: [row("total")], items: row("name") } },
    };
    const input = {
      rows: [
        { id: "a", total: "1" },
        { id: "b", name: "n" },
      ],
    };
    expect(allows(schema, input)).toBe(true);
    const result = await reads(schema, '<p data-each="row in rows">{{ row.id }}</p>', input);
    expect(result.diagnostics).toEqual([]);
    expect(problems(result, input)).toEqual([]);
    expect(problems(result, { rows: [{ id: "a" }, {}] })).not.toEqual([]);
  });

  const list = (rows: object) => object({ rows: { type: "array", ...rows } });
  const object = (properties: object, more: object = {}) => ({
    type: "object",
    required: Object.keys(properties),
    properties,
    ...more,
  });
  const ROWS = '<p data-each="row in rows">{{ row }}</p>';
  const rowsOf = (result: CompileResult) =>
    (result.template!.schema as { properties: { rows: unknown } }).properties.rows;

  it("reads a tuple of one kind as a list with an end", async () => {
    const pair = { prefixItems: [text, text], items: false };
    const result = await reads(list(pair), ROWS, { rows: ["a", "b"] });
    expect(result.diagnostics).toEqual([]);
    expect(rowsOf(result)).toEqual({ type: "array", maxItems: 2, items: text });
    for (const rows of [[], ["a"], ["a", "b"], ["a", "b", "c"], ["a", 1]])
      expect(problems(result, { rows }).length === 0, JSON.stringify(rows)).toBe(
        allows(list(pair), { rows }),
      );

    const exact = await reads(list({ ...pair, minItems: 2, maxItems: 5 }), ROWS, {
      rows: ["a", "b"],
    });
    expect(rowsOf(exact)).toEqual({ type: "array", minItems: 2, maxItems: 2, items: text });
    // The end can be stated apart from the positions, or by a position itself.
    for (const rows of [
      { allOf: [{ prefixItems: [text, text] }], prefixItems: [text, text, false] },
      { prefixItems: [text, text], allOf: [{ maxItems: 2 }], items: text },
    ]) {
      const same = await reads(list(rows), ROWS, { rows: ["a", "b"] });
      expect(same.diagnostics).toEqual([]);
      expect(rowsOf(same)).toEqual({ type: "array", maxItems: 2, items: text });
    }
  });

  it("reads a tuple of objects, and keeps what differs between positions", async () => {
    const row = (name: object) => object({ id: text, name });
    const body = '<p data-each="row in rows" data-key="row.id">{{ row.name }}</p>';
    const input = {
      rows: [
        { id: "a", name: "x" },
        { id: "b", name: "y" },
      ],
    };
    const alike = list({ prefixItems: [row(text), row(text)], items: false });
    const result = await reads(alike, body, input);
    expect(result.diagnostics).toEqual([]);
    expect(rowsOf(result)).toMatchObject({ maxItems: 2, items: { required: ["id", "name"] } });
    expect(problems(result, input)).toEqual([]);

    const other = list({ prefixItems: [row(text), row({ type: "number" })], items: false });
    const mixed = await reads(other, body, { rows: [input.rows[0], { id: "b", name: 2 }] });
    expect(mixed.diagnostics).toEqual([]);
    expect(problems(mixed, { rows: [input.rows[0], { id: "b", name: 2 }] })).toEqual([]);
    expect(problems(mixed, input)).not.toEqual([]);
  });

  it("refuses a tuple with a position the message cannot show, and a list with no row", async () => {
    const codes = async (rows: object, input: unknown) =>
      (await reads(list(rows), ROWS, { rows: input })).diagnostics.map(({ message }) => message);
    expect(
      await codes({ prefixItems: [text, { type: "boolean" }], items: false }, ["a", true]),
    ).toEqual([expect.stringContaining("`rows.*` can be true or false")]);
    expect(await codes({ prefixItems: [text, {}], items: false }, ["a", "b"])).toEqual([
      expect.stringContaining("gives `rows.*` no type"),
    ]);
    expect(await codes({ items: false }, [])).toEqual([
      expect.stringContaining("does not say what `rows` holds"),
    ]);
  });

  it("counts the fields of an object the message reads all of", async () => {
    const one = {
      type: "object",
      minProperties: 1,
      maxProperties: 1,
      additionalProperties: false,
      properties: { a: text, b: text },
    };
    const both = '<p data-if="a">{{ a }}</p><p data-if="b">{{ b }}</p>';
    const result = await reads(one, both, { a: "A" });
    expect(result.diagnostics).toEqual([]);
    for (const input of [{ a: "A" }, { b: "B" }, {}, { a: "A", b: "B" }, { c: "C" }])
      expect(problems(result, input).length === 0, JSON.stringify(input)).toBe(allows(one, input));

    // The same through a definition, a nested object and limits in two places.
    const nested = {
      ...object({ pick: { $ref: "#/$defs/pick", allOf: [{ minProperties: 1 }] } }),
      $defs: { pick: { ...one, minProperties: 0 } },
    };
    const inner = await reads(nested, both.replaceAll(/\b([ab])\b(?=["\s])/g, "pick.$1"), {
      pick: { a: "A" },
    });
    expect(inner.diagnostics).toEqual([]);
    for (const pick of [{ a: "A" }, {}, { a: "A", b: "B" }, { c: "C" }])
      expect(problems(inner, { pick }).length === 0, JSON.stringify(pick)).toBe(
        allows(nested, { pick }),
      );
  });

  it.each<readonly [string, object, object]>([
    ["minProperties", named({ minProperties: 3 }), { name: "x", note: "n", code: "c" }],
    [
      "maxProperties",
      named({ maxProperties: 2, additionalProperties: false }),
      { name: "x", code: "c" },
    ],
  ])(
    "reports %s where it counts fields the message does not read",
    async (keyword, schema, input) => {
      const result = await reads(schema, "<p>{{ name }}</p>", input);
      expect(result.diagnostics).toMatchObject([
        {
          severity: "warning",
          code: "unchecked-constraint",
          origins: [{ fileName: "templates/shipped/schema.json" }],
        },
      ]);
      expect(result.diagnostics[0]!.message).toContain(`\`${keyword}\``);
      expect(JSON.stringify(result.template!.schema)).not.toContain(keyword);
      // A delivery of what the message reads, or of more, is not refused for what it leaves out.
      expect(problems(result, input)).toEqual([]);
      expect(problems(result, { name: "x" })).toEqual([]);
    },
  );

  it("says nothing of a limit the fields it asks for already meet", async () => {
    const schema = named({ minProperties: 1, maxProperties: 4, additionalProperties: false });
    const result = await reads(schema, "<p>{{ name }}</p>", { name: "x" });
    expect(result.diagnostics).toEqual([]);
    expect(JSON.stringify(result.template!.schema)).not.toMatch(/Properties/);
  });

  it("compares rows it reads whole, and reports the others", async () => {
    const schema = list({ uniqueItems: true, items: object({ id: text, name: text }) });
    const twice = {
      rows: [
        { id: "a", name: "x" },
        { id: "a", name: "x" },
      ],
    };
    const once = {
      rows: [
        { id: "a", name: "x" },
        { id: "b", name: "x" },
      ],
    };
    const whole = await reads(
      schema,
      '<p data-each="row in rows">{{ row.id }} {{ row.name }}</p>',
      once,
    );
    expect(whole.diagnostics).toEqual([]);
    expect(problems(whole, twice)).toHaveLength(1);
    expect(problems(whole, once)).toEqual([]);
    const some = await reads(schema, '<p data-each="row in rows">{{ row.name }}</p>', once);
    expect(some.diagnostics.map(({ code }) => code)).toEqual(["unchecked-constraint"]);
    expect(problems(some, { rows: [{ name: "x" }, { name: "x" }] })).toEqual([]);
  });

  it("holds a field named after what every object inherits", async () => {
    const schema = {
      type: "object",
      required: ["name"],
      properties: { name: text, constructor: text, toString: { type: "number" } },
      additionalProperties: false,
    };
    const result = await reads(schema, "<p>{{ name }}</p>", { name: "x" });
    expect(result.diagnostics).toEqual([]);
    expect(allows(schema, { name: "x" })).toBe(true);
    expect(allows(schema, { name: "x", constructor: 1 })).toBe(false);
    const shown = await reads(schema, '<p>{{ name }}</p><p data-if="toString">{{ toString }}</p>', {
      name: "x",
      toString: 1,
    });
    expect(shown.diagnostics).toEqual([]);
    expect(problems(shown, { name: "x" })).toEqual([]);
    expect(problems(shown, { name: "x", toString: "one" })).toHaveLength(1);
  });

  it("takes a default for a field left out, and not for one the schema lets be null", async () => {
    const files = (note: unknown) => ({
      "templates/shipped/schema.json": { type: "object", properties: { note } },
      "templates/shipped/prepare.js":
        'export function prepare({ note = "none" }) {\n  return { note: note.trim() };\n}\n',
      "templates/shipped/email.html": "<title>x</title><p>{{ view.note }}</p>",
      "templates/shipped/examples/standard.json": {},
    });
    const result = await compile("email.html", files(text));
    expect(result.diagnostics).toEqual([]);
    expect(problems(result, {})).toEqual([]);
    expect(problems(result, { note: null })).toHaveLength(1);
    const { diagnostics } = await compile("email.html", files({ type: ["string", "null"] }));
    expect(diagnostics.map((item) => [item.code, item.message])).toEqual([
      [
        "unguarded-optional",
        "templates/shipped/schema.json says `note` can be null, and a default stands in only for a field that is left out.",
      ],
    ]);
  });

  it("follows a list that refers to itself", async () => {
    const schema = {
      type: "object",
      required: ["menu"],
      properties: { menu: { $ref: "#/$defs/entry" } },
      $defs: {
        entry: {
          type: "object",
          required: ["name"],
          properties: {
            name: { type: "string" },
            entries: { type: "array", items: { $ref: "#/$defs/entry" } },
          },
        },
      },
    };
    const { template, diagnostics } = await reads(
      schema,
      '<p data-each="item in menu.entries">{{ item.name }}<b data-each="inner in item.entries">{{ inner.name }}</b></p>',
      { menu: { name: "a", entries: [{ name: "b", entries: [{ name: "c" }] }] } },
    );
    expect(diagnostics).toEqual([]);
    expect(template!.schema).toMatchObject({
      properties: {
        menu: {
          properties: {
            entries: {
              items: {
                required: ["entries", "name"],
                properties: { entries: { items: { required: ["name"] } } },
              },
            },
          },
        },
      },
    });
  });

  it("accepts the schema a Standard JSON Schema library writes", async () => {
    const { schema } = inputSchema(jsonSchema<unknown>(SHIPPED_ALONE));
    expect(await schemaOf("sms.txt", { "templates/shipped/schema.json": schema })).toEqual(
      await schemaOf("sms.txt"),
    );
  });

  it("types what a preparation computes with", async () => {
    const files = {
      "templates/shipped/prepare.js":
        "export function prepare(input) {\n  return { double: input.order.weight * 2 };\n}\n",
      "templates/shipped/email.html": "<title>x</title><p>{{ view.double }}</p>",
      "templates/shipped/examples/standard.json": {
        ...STANDARD,
        order: { ...STANDARD.order, weight: 2 },
      },
    };
    const weigh = (type: string) => {
      const schema = structuredClone(SHIPPED) as any;
      schema.properties.order.properties.weight = { type };
      return { ...files, "templates/shipped/schema.json": schema };
    };
    expect(await schemaOf("email.html", weigh("number"))).toMatchObject({
      properties: { order: { required: ["weight"], properties: { weight: { type: "number" } } } },
    });
    const { diagnostics } = await compile("email.html", weigh("string"));
    expect(diagnostics.filter((item) => item.severity === "error")).not.toEqual([]);
  });

  it("is covered by the revision, with every file it refers to", async () => {
    const { trace } = await compile("email.html");
    expect(trace!.files).toEqual(
      expect.arrayContaining(["schemas/money.json", "templates/shipped/schema.json"]),
    );
  });
});

const text = (files: Files, path: string): string => {
  const value = files[path];
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
};

describe("what schema.json refuses", () => {
  const SCHEMA = "templates/shipped/schema.json";
  const EMAIL_FILE = "templates/shipped/email.html";
  const object = (properties: unknown, more: object = {}) => ({
    type: "object",
    properties,
    ...more,
  });
  const page = (body: string) => `<title>x</title><p>x</p>${body}`;
  const refusals: readonly (readonly [
    name: string,
    files: Files,
    expected: readonly (readonly [code: string, file: string, at: string, message: RegExp])[],
  ])[] = [
    [
      "a field the schema does not declare",
      { [EMAIL_FILE]: page("<p>{{ order.numbr }}</p>") },
      [["unknown-field", EMAIL_FILE, "{{ order.numbr }}", /declares no `order.numbr`/]],
    ],
    [
      "an undeclared field behind a guard",
      { [EMAIL_FILE]: page('<p data-if="order.gift">{{ order.gift }}</p>') },
      [
        ["unknown-field", EMAIL_FILE, 'data-if="order.gift"', /declares no `order.gift`/],
        ["unknown-field", EMAIL_FILE, "{{ order.gift }}", /declares no `order.gift`/],
      ],
    ],
    [
      "a list shown as text",
      { [EMAIL_FILE]: page("<p>{{ order.items }}</p>") },
      [["invalid-binding-type", EMAIL_FILE, "{{ order.items }}", /can be a list/]],
    ],
    [
      "text repeated as a list",
      { [EMAIL_FILE]: page('<p data-each="item in order.number">{{ item.id }}</p>') },
      [
        [
          "invalid-binding-type",
          EMAIL_FILE,
          'data-each="item in order.number"',
          /is text, and this needs a list/,
        ],
      ],
    ],
    [
      "a field with no type",
      {
        [EMAIL_FILE]: page("<p>{{ note }}</p>"),
        [SCHEMA]: object({ note: {} }),
        "templates/shipped/examples/standard.json": { note: "x" },
      },
      [["invalid-binding-type", EMAIL_FILE, "{{ note }}", /gives `note` no type/]],
    ],
    [
      "a keyword outside the portable subset",
      { [SCHEMA]: object({ order: { type: "object", unevaluatedProperties: false } }) },
      [["invalid-schema", SCHEMA, "false", /Unsupported input schema keyword in/]],
    ],
    [
      "a value a keyword does not take",
      { [SCHEMA]: object({ order: { type: "objects" } }) },
      [["invalid-schema", SCHEMA, "{", /Invalid JSON Schema/]],
    ],
    [
      "a reference to nothing",
      { [SCHEMA]: object({ order: { $ref: "#/$defs/order" } }) },
      [["invalid-schema", SCHEMA, '"#/$defs/order"', /names nothing/]],
    ],
    [
      "a reference to a file the project lacks",
      { [SCHEMA]: object({ order: { $ref: "../../schemas/order.json" } }) },
      [["invalid-schema", SCHEMA, '"../../schemas/order.json"', /not a schema of this project/]],
    ],
    [
      "a reference that is no URI",
      { [SCHEMA]: object({ order: { $ref: "#/$defs/%E0%A4%A" } }) },
      [["invalid-schema", SCHEMA, '"#/$defs/%E0%A4%A"', /not a valid reference/]],
    ],
    [
      "a schema that is only itself",
      {
        [SCHEMA]: object(
          { order: { $ref: "#/$defs/a" } },
          { $defs: { a: { anyOf: [{ $ref: "#/$defs/b" }] }, b: { $ref: "#/$defs/a" } } },
        ),
      },
      [["invalid-schema", SCHEMA, "{", /refers back to itself/]],
    ],
    [
      "a reference to the network",
      { [SCHEMA]: object({ order: { $ref: "https://example.com/order.json" } }) },
      [
        [
          "invalid-schema",
          SCHEMA,
          '"https://example.com/order.json"',
          /not a schema of this project/,
        ],
      ],
    ],
    [
      "a reference outside the project",
      { [SCHEMA]: object({ order: { $ref: "../../../order.json" } }) },
      [["invalid-schema", SCHEMA, '"../../../order.json"', /not a schema of this project/]],
    ],
    [
      "a pattern that is no expression",
      { [SCHEMA]: object({ order: { type: "string", pattern: "(" } }) },
      [["invalid-schema", SCHEMA, '"("', /not a regular expression/]],
    ],
    [
      "a file that is not JSON",
      { [SCHEMA]: '{ "type": object }' },
      [["invalid-schema", SCHEMA, "{", /is not JSON/]],
    ],
  ];

  it.each(refusals)("%s, where it is written", async (_name, files, expected) => {
    const { diagnostics, template } = await compile("email.html", files);
    expect(
      diagnostics.map((item) => {
        const file = item.origins[0]!.fileName;
        const source = text({ [EMAIL_FILE]: EMAIL, [SCHEMA]: SHIPPED, ...files }, file);
        return [item.code, file, source.slice(item.span!.start, item.span!.end)];
      }),
    ).toEqual(
      expected.map(([code, file, at]) => [
        code,
        file,
        at === "{" ? expect.stringMatching(/^\{/) : at,
      ]),
    );
    for (const [index, [, , , message]] of expected.entries())
      expect(diagnostics[index]!.message).toMatch(message);
    expect(template).toBeUndefined();
  });

  it("an example the contract does not allow, at the value, for every channel", async () => {
    const example = structuredClone(STANDARD) as any;
    example.order.number = "2841";
    example.order.items = [];
    delete example.order.trackingId;
    const path = "templates/shipped/examples/standard.json";
    const files = { [path]: example };
    const { diagnostics, template } = await compile("email.html", files);
    expect(template).toBeDefined();
    expect(
      diagnostics.map((item) => [
        item.code,
        item.message,
        item.origins[0]!.fileName,
        text({ ...files, [EMAIL_FILE]: EMAIL }, item.origins[0]!.fileName).slice(
          item.span!.start,
          item.span!.end,
        ),
      ]),
    ).toMatchInlineSnapshot(`
      [
        [
          "fixture-invalid",
          "In example "standard", \`order.trackingId\` is absent, and templates/shipped/schema.json requires it.",
          "templates/shipped/examples/standard.json",
          "{
          "number": "2841",
          "trackingUrl": "https://example.com/t/a93",
          "items": []
        }",
        ],
        [
          "fixture-invalid",
          "In example "standard", \`order.number\` does not match the schema, which asks for text matching ^FW-\\d+$.",
          "templates/shipped/examples/standard.json",
          ""2841"",
        ],
        [
          "fixture-invalid",
          "In example "standard", \`order.items\` does not match the schema, which asks for 1 or more rows.",
          "templates/shipped/examples/standard.json",
          "[]",
        ],
      ]
    `);
  });

  it("names the constraint an input breaks where the message shows the field", async () => {
    const { template, trace } = await compile("whatsapp.html");
    const input = structuredClone(STANDARD) as any;
    input.order.number = "2841";
    input.customer.firstName = null;
    expect(
      checkInput(template!, trace!, input).map(({ code, message, origins }) => [
        code,
        message,
        origins[0]!.lineNumber,
      ]),
    ).toMatchInlineSnapshot(`
      [
        [
          "invalid-input",
          "\`customer.firstName\` is null, and this message needs text.",
          2,
        ],
      ]
    `);
    input.customer.firstName = "Mina";
    expect(checkInput(template!, trace!, input).map(({ code, message }) => [code, message]))
      .toMatchInlineSnapshot(`
      [
        [
          "invalid-input",
          "\`order.number\` does not match the schema, which asks for text matching ^FW-\\d+$.",
        ],
      ]
    `);
  });
});
