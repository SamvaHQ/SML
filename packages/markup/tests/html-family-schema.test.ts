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

  it("keeps a union whole when it relates a field that is read to others", async () => {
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
    const body = `<a data-if="delivery.trackingUrl" data-bind-href="delivery.trackingUrl">Track</a>`;
    const courier = {
      delivery: { kind: "courier", trackingUrl: "https://example.com/t/1" },
      phone: "1",
    };
    const { template, trace, diagnostics } = await reads(schema, body, courier);
    expect(diagnostics).toEqual([]);
    expect(template!.schema).toMatchObject({
      properties: { delivery: { type: "object", allOf: [delivery] } },
    });
    expect(template!.schema).not.toHaveProperty("allOf");
    const problems = (input: unknown) =>
      checkInput(template!, trace!, input).map(({ code, message }) => `${code}: ${message}`);
    expect(problems(courier)).toEqual([]);
    expect(problems({ delivery: { kind: "pickup", shop: "Main street" } })).toEqual([]);
    expect(problems({ delivery: { kind: "courier", shop: "Main street" } })).toEqual([
      "invalid-input: `delivery` does not match the schema, which asks for one of the shapes the schema allows.",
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
