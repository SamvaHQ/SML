import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import {
  compareContracts,
  entryContract,
  readContracts,
  type ContractChange,
  type EntryContract,
} from "../src/html/contract";
import { inputSchema, jsonSchema } from "../src/input-schema";

const WHATSAPP = "templates/late/whatsapp.html";
const SOURCE = `<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ name }}, order {{ order.id }} is late.</wa-body>
  <wa-url href="https://example.com/t/{{ order.tracking }}">Track</wa-url>
  <wa-reply>Stop</wa-reply>
</wa-template>
`;
const INPUT = { name: "Real", nickname: "Re", order: { id: "A-1", tracking: "T1" } };
const REVIEW = { name: "Ada", nickname: "Ada", order: { id: "1042", tracking: "T7" } };

interface Family {
  readonly source?: string;
  readonly review?: unknown;
  readonly examples?: Readonly<Record<string, unknown>>;
}

/** The contract of a compiled HTML WhatsApp family. */
const whatsapp = async ({
  source = SOURCE,
  review = REVIEW,
  examples = { standard: INPUT },
}: Family = {}): Promise<EntryContract> => {
  const result = await compileTemplate({
    files: {
      [WHATSAPP]: source,
      "templates/late/whatsapp.review.json": JSON.stringify(review),
      ...Object.fromEntries(
        Object.entries(examples).map(([name, value]) => [
          `templates/late/examples/${name}.json`,
          JSON.stringify(value),
        ]),
      ),
    },
    entry: WHATSAPP,
    assetBase: "https://assets.example",
  });
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  expect(result.registration).toBeDefined();
  return entryContract({ template: result.template!, registration: result.registration });
};

/** A TSX template, which states its schema itself. */
const tsx = async (schema: unknown, subject = "Hello") => {
  const result = await compileTemplate({
    files: {
      "templates/entry.tsx": `
import { defineTemplate } from "@samva/markup";
import { Email } from "@samva/markup/email";
import { Sms } from "@samva/markup/sms";
import { WhatsApp } from "@samva/markup/whatsapp";
import { jsonSchema } from "@samva/markup/input-schema";

export default defineTemplate({
  id: "note",
  schema: jsonSchema<{ name: string }>(${JSON.stringify(schema)}),
  fixtures: { default: { name: "Ada", code: "abc" } },
  email: { subject: () => ${JSON.stringify(subject)}, body: (input) => <Email><p>{input.name}</p></Email> },
  sms: (input) => <Sms>Hi {input.name}</Sms>,
  whatsapp: (input) => (
    <WhatsApp language="en_US" category="utility">
      <WhatsApp.Body>Hi {input.name}, welcome.</WhatsApp.Body>
    </WhatsApp>
  ),
});
`,
    },
    entry: "templates/entry.tsx",
    assetBase: "https://assets.example",
  });
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  const template = result.template!;
  return Promise.all(
    (["email", "sms", "whatsapp"] as const).map((channel) => entryContract({ template, channel })),
  );
};

const object = (properties: Record<string, unknown>, required: readonly string[] = []) => ({
  type: "object",
  properties,
  required,
});
const BASE = object({ name: { type: "string" } }, ["name"]);

const summary = (changes: readonly ContractChange[]) =>
  changes.map((item) => [item.review, item.change, item.path, item.breaking]);

/** Two contracts that differ in their schema alone. */
const schemas = async (before: unknown, after: unknown) => {
  const [email] = await tsx(BASE);
  return summary(
    compareContracts([{ ...email!, validation: before }], [{ ...email!, validation: after }]),
  );
};

describe("a contract", () => {
  it("holds the schema, the bindings and the approved message, and survives JSON", async () => {
    const contract = await whatsapp();
    expect(contract).toMatchObject({
      id: "late-whatsapp",
      channel: "whatsapp",
      validation: { type: "object", required: ["name", "order"] },
      binding: [
        { component: "body", parameter: "1", inputs: ["name"] },
        { component: "body", parameter: "2", inputs: ["order.id"] },
        { component: "button", button: 0, parameter: "text", inputs: ["order.tracking"] },
      ],
      registration: {
        category: "utility",
        review: { complete: true, missing: [] },
      },
    });
    expect(JSON.stringify(contract.registration)).toContain(
      '"value":{"body_text":[["Ada","1042"]]}',
    );
    expect(contract.digests.validation).toMatch(/^[0-9a-f]{64}$/);
    const stored: unknown = JSON.parse(JSON.stringify([contract]));
    expect(stored).toStrictEqual([contract]);
    expect(readContracts(stored)).toEqual([contract]);
  });

  it("stores a registration without where a missing example was written", async () => {
    const contract = await whatsapp({ review: { name: "Ada" } });
    expect(contract.registration).toMatchObject({
      review: {
        complete: false,
        missing: [
          { component: "body", parameter: "2" },
          { component: "button", button: 0, parameter: "text" },
        ],
      },
    });
    expect(JSON.stringify(contract)).not.toContain("source");
    expect(readContracts(JSON.parse(JSON.stringify([contract])))).toBeDefined();
  });

  it("does not change with key order, descriptions or the order of examples", async () => {
    const other = { ...INPUT, name: "Other" };
    const before = await whatsapp({ examples: { standard: INPUT, second: other } });
    const after = await whatsapp({
      examples: { second: other, standard: INPUT },
      review: { order: { tracking: "T7", id: "1042" }, nickname: "Ada", name: "Ada" },
    });
    expect(after).toEqual(before);
    expect(compareContracts([before], [after])).toEqual([]);

    const [described] = await tsx({
      required: ["name"],
      description: "Who to greet.",
      properties: { name: { description: "Their name.", type: "string" } },
      type: "object",
    });
    const [plain] = await tsx(BASE);
    expect(described!.digests).toEqual(plain!.digests);
    expect(compareContracts([plain!], [described!])).toEqual([]);
  });
});

describe("comparing contracts", () => {
  it("reports a new required input as a breaking validation change alone", async () => {
    const before = await tsx(BASE);
    const after = await tsx(
      object({ name: { type: "string" }, code: { type: "string" } }, ["name", "code"]),
    );
    expect(summary(compareContracts(before, after))).toEqual([
      ["validation", "required-added", "code", true],
      ["validation", "required-added", "code", true],
      ["validation", "required-added", "code", true],
    ]);
  });

  it("leaves the approved message alone when only the schema asks for more", async () => {
    const result = await compileTemplate({
      files: { [WHATSAPP]: SOURCE, "templates/late/examples/standard.json": JSON.stringify(INPUT) },
      entry: WHATSAPP,
      assetBase: "https://assets.example",
    });
    const template = result.template!;
    const { registration } = result;
    const schema = template.schema as { required: string[]; properties: Record<string, unknown> };
    const before = await entryContract({ template, registration });
    const after = await entryContract({
      template: {
        ...template,
        schema: {
          ...schema,
          properties: { ...schema.properties, locale: { type: "string" } },
          required: [...schema.required, "locale"],
        },
      },
      registration,
    });
    expect(summary(compareContracts([before], [after]))).toEqual([
      ["validation", "required-added", "locale", true],
    ]);
  });

  it("reports a remapped placeholder as a binding change and no registration change", async () => {
    const before = await whatsapp();
    const after = await whatsapp({ source: SOURCE.replace("{{ name }}", "{{ nickname }}") });
    const changes = compareContracts([before], [after]);
    expect(changes.filter((item) => item.review === "registration")).toEqual([]);
    expect(changes.filter((item) => item.review === "binding")).toEqual([
      expect.objectContaining({
        change: "parameter-remapped",
        path: "body.1",
        before: ["name"],
        after: ["nickname"],
        breaking: true,
      }),
    ]);
    expect(after.digests.registration).toBe(before.digests.registration);
    expect(after.digests.binding).not.toBe(before.digests.binding);
  });

  it("reports reworded fixed text as a registration change alone", async () => {
    const before = await whatsapp();
    const after = await whatsapp({ source: SOURCE.replace("is late", "is running late") });
    expect(summary(compareContracts([before], [after]))).toEqual([
      ["registration", "text-changed", "body", true],
    ]);
  });

  it("reports a changed button, language and category", async () => {
    const before = await whatsapp();
    const after = await whatsapp({
      source: SOURCE.replace("en_US", "en_GB")
        .replace('category="utility"', 'category="marketing"')
        .replace(">Stop<", ">Pause<"),
    });
    expect(summary(compareContracts([before], [after]))).toEqual([
      ["registration", "language-changed", "language", true],
      ["registration", "category-changed", "category", true],
      ["registration", "button-changed", "buttons[1]", true],
    ]);
  });

  it("reports a changed review example apart from the wording, as not breaking", async () => {
    const before = await whatsapp();
    const after = await whatsapp({ review: { ...REVIEW, name: "Bo" } });
    expect(compareContracts([before], [after])).toEqual([
      expect.objectContaining({
        review: "registration",
        change: "example-changed",
        path: "body",
        before: { body_text: [["Ada", "1042"]] },
        after: { body_text: [["Bo", "1042"]] },
        breaking: false,
      }),
    ]);
    expect(after.digests.registration).toBe(before.digests.registration);
  });

  it("keeps an email change out of the other channels", async () => {
    expect(compareContracts(await tsx(BASE), await tsx(BASE, "Welcome"))).toEqual([]);

    const [email, ...others] = await tsx(BASE);
    const [wider] = await tsx(
      object({ name: { type: "string" }, vip: { type: "boolean" } }, ["name"]),
    );
    expect(
      compareContracts([email!, ...others], [wider!, ...others]).map((item) => item.channel),
    ).toEqual(["email"]);
  });

  it("reports an entry that was added or removed, once for each review it has", async () => {
    const contract = await whatsapp();
    expect(summary(compareContracts([], [contract]))).toEqual([
      ["validation", "entry-added", "", false],
      ["binding", "entry-added", "", false],
      ["registration", "entry-added", "", false],
    ]);
    expect(compareContracts([contract], []).map((item) => [item.change, item.breaking])).toEqual([
      ["entry-removed", true],
      ["entry-removed", true],
      ["entry-removed", true],
    ]);
  });

  it("never passes over a review that only one side recorded", async () => {
    const contract = await whatsapp();
    const { registration: _, ...without } = contract;
    const [change, ...others] = compareContracts([without], [contract]);
    expect(others).toEqual([]);
    expect(change).toMatchObject({ review: "registration", breaking: true });
    expect(change!.message).toContain("could not be compared");
  });
});

describe("comparing schemas", () => {
  const name = (schema: unknown) => object({ name: schema }, ["name"]);

  it.each<[string, unknown, unknown, string, boolean]>([
    ["a longer minimum", { minLength: 1 }, { minLength: 2 }, "constraint-changed", true],
    ["a shorter minimum", { minLength: 2 }, { minLength: 1 }, "constraint-changed", false],
    ["a lower maximum", { maxLength: 9 }, { maxLength: 8 }, "constraint-changed", true],
    ["a dropped maximum", { maximum: 9 }, {}, "constraint-changed", false],
    ["a new pattern", {}, { pattern: "a" }, "constraint-changed", true],
    ["a dropped pattern", { pattern: "a" }, {}, "constraint-changed", false],
    ["fewer values", { enum: ["a", "b"] }, { enum: ["a"] }, "enum-narrowed", true],
    ["more values", { const: "a" }, { enum: ["b", "a"] }, "enum-widened", false],
    ["an added type", { type: "string" }, { type: ["null", "string"] }, "type-changed", false],
    ["a removed type", { type: ["null", "string"] }, { type: "string" }, "type-changed", true],
    ["a whole number", { type: "number" }, { type: "integer" }, "type-changed", true],
    [
      "another alternative",
      { anyOf: [{ minLength: 1 }] },
      { anyOf: [{ minLength: 1 }, { const: "" }] },
      "constraint-changed",
      false,
    ],
    [
      "one more condition",
      { allOf: [{ minLength: 1 }] },
      { allOf: [{ minLength: 1 }, { maxLength: 2 }] },
      "constraint-changed",
      true,
    ],
  ])("orders %s", async (_, before, after, change, breaking) => {
    expect(await schemas(name(before), name(after))).toEqual([
      ["validation", change, "name", breaking],
    ]);
  });

  it.each<[string, unknown, unknown]>([
    ["pattern", { pattern: "a" }, { pattern: "b" }],
    ["union", { anyOf: [{ minLength: 1 }] }, { anyOf: [{ minLength: 2 }] }],
    [
      "exclusive union",
      { oneOf: [{ minLength: 1 }] },
      { oneOf: [{ minLength: 1 }, { maxLength: 2 }] },
    ],
    ["negation", { not: { const: "a" } }, { not: { const: "b" } }],
    ["set of values", { enum: ["a"] }, { enum: ["b"] }],
    ["type", { type: "string" }, { type: "number" }],
    ["unknown keyword", { contentEncoding: "base64" }, { contentEncoding: "base32" }],
  ])("calls a changed %s breaking, and says it could not be compared", async (_, before, after) => {
    const [email] = await tsx(BASE);
    const changes = compareContracts(
      [{ ...email!, validation: name(before) }],
      [{ ...email!, validation: name(after) }],
    );
    expect(changes.map((item) => item.breaking)).toEqual([true]);
    expect(changes[0]!.message).toContain("could not be compared");
  });

  it("checks a new optional field against values a sender could already supply", async () => {
    const payload = { code: 123 };
    const after = object({ code: { type: "string" } });
    expect(inputSchema(jsonSchema(after)).validate(payload)).toBe(false);
    for (const before of [{ type: "object" }, { type: "object", additionalProperties: true }]) {
      expect(inputSchema(jsonSchema(before)).validate(payload)).toBe(true);
      expect(await schemas(before, after)).toEqual([["validation", "type-changed", "code", true]]);
      expect(await schemas(before, object({ code: {} }))).toEqual([
        ["validation", "field-added", "code", false],
      ]);
    }
  });

  it("tells a new, a dropped and a no longer required field apart", async () => {
    const two = object({ a: { type: "string" }, b: { type: "string" } }, ["a"]);
    const one = object({ a: { type: "string" } }, ["a"]);
    const closed = (schema: typeof one) => ({ ...schema, additionalProperties: false });
    expect(await schemas(closed(one), closed(two))).toEqual([
      ["validation", "field-added", "b", false],
    ]);
    expect(await schemas(two, one)).toEqual([["validation", "field-removed", "b", false]]);
    expect(await schemas(two, { ...one, additionalProperties: false })).toContainEqual([
      "validation",
      "field-removed",
      "b",
      true,
    ]);
    expect(await schemas(one, { ...one, required: [] })).toEqual([
      ["validation", "required-removed", "a", false],
    ]);
  });

  it("follows references, through rows and recursion", async () => {
    const tree = (label: unknown, key = "node") => ({
      ...object({ items: { type: "array", items: { $ref: `#/$defs/${key}` } } }),
      $defs: {
        [key]: object({ label, next: { $ref: `#/$defs/${key}` } }, ["label"]),
      },
    });
    expect(await schemas(tree({ type: "string" }), tree({ type: "string" }, "leaf"))).toEqual([]);
    expect(await schemas(tree({ type: "string" }), tree({ type: "string", minLength: 1 }))).toEqual(
      [["validation", "constraint-changed", "items.*.label", true]],
    );
    const union = (label: unknown) => ({
      anyOf: [{ $ref: "#/$defs/a" }],
      $defs: { a: label },
    });
    expect(await schemas(union({ type: "string" }), union({ type: "number" }))).toEqual([
      ["validation", "constraint-changed", "", true],
    ]);
  });
});

describe("reading stored contracts", () => {
  it("refuses anything that is not a list of whole contracts", async () => {
    const contract = JSON.parse(JSON.stringify(await whatsapp())) as Record<string, unknown>;
    const deep = JSON.parse(`${"[".repeat(5000)}${"]".repeat(5000)}`) as unknown;
    for (const value of [
      undefined,
      null,
      "[]",
      {},
      [null],
      [{}],
      [contract, contract],
      [{ ...contract, channel: "fax" }],
      [{ ...contract, validation: { properties: [] } }],
      [{ ...contract, validation: { required: "name" } }],
      [{ ...contract, validation: deep }],
      [{ ...contract, binding: [{ component: "body" }] }],
      [{ ...contract, registration: { components: [] } }],
      [{ ...contract, digests: { validation: "x" } }],
      [{ ...contract, locale: 1 }],
    ])
      expect(readContracts(value)).toBeUndefined();
    expect(readContracts([])).toEqual([]);
    expect(readContracts([contract])).toEqual([contract]);
  });
});
