import { describe, expect, it } from "@effect/vitest";

import { checkInput, compileTemplate, entryContract, inputTypes } from "../src/compiler";
import { inputSchema, jsonSchema } from "../src/input-schema";
import { render } from "../src/render";

const email = "templates/receipt/email.html";
const sms = "templates/receipt/sms.txt";
const schema = "templates/receipt/schema.json";
const standard = "templates/receipt/examples/standard.json";
const source = '<html data-input-schema="full"><title>Receipt</title><p>{{ name }}</p></html>';
const contract = {
  type: "object",
  required: ["reference", "name"],
  properties: {
    name: { type: "string" },
    reference: { $ref: "#/$defs/receipt.code" },
    address: {
      type: "object",
      required: ["city"],
      properties: { city: { type: "string", minLength: 2 } },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
  minProperties: 2,
  $defs: { "receipt.code": { type: "string", pattern: "^R[0-9]+$" }, unused: { type: "boolean" } },
};
const valid = { name: "Ada", reference: "R14" };
const files = {
  [email]: source,
  [sms]: "Hi {{ name }}",
  [schema]: JSON.stringify(contract),
  [standard]: JSON.stringify(valid),
};

const compile = (changes: Record<string, string> = {}, entry = email) =>
  compileTemplate({ files: { ...files, ...changes }, entry, assetBase: "https://assets.example" });

describe("a complete sender contract", () => {
  it("preserves the original validator, exported JSON and types for this email alone", async () => {
    const result = await compile();
    expect(result.diagnostics).toEqual([]);
    const template = result.template!;
    expect(template.sml).toBe(2);
    expect(template.schema).toEqual(contract);
    const exported = JSON.parse(JSON.stringify(template));
    const consumer = inputSchema(jsonSchema(exported.schema));
    expect(consumer.validationIdentity).toBe(inputSchema(jsonSchema(contract)).validationIdentity);
    expect((await entryContract({ template })).digests.validation).toBe(
      (await entryContract({ template: { ...template, schema: contract } })).digests.validation,
    );
    expect(inputTypes([{ name: "receipt", schema: template.schema }])).toMatch(/reference: [^;]+;/);
    expect(consumer.validate(valid)).toBe(true);
    expect(checkInput(template, result.trace!, valid)).toEqual([]);
    for (const bad of [
      { name: "Ada" },
      { ...valid, reference: 14 },
      { ...valid, reference: "unknown" },
      { ...valid, extra: true },
      { ...valid, address: { city: "A" } },
      { ...valid, address: { city: "Rome", extra: true } },
    ]) {
      expect(consumer.validate(bad)).toBe(false);
      expect(checkInput(template, result.trace!, bad)).not.toEqual([]);
    }
    expect(checkInput(template, result.trace!, { name: "Ada" })[0]?.message).toContain(
      "schema.json",
    );
    for (const entry of [sms, email]) {
      const sibling = await compile(
        entry === sms ? {} : { [email]: source.replace(' data-input-schema="full"', "") },
        entry,
      );
      expect(sibling.template?.schema).toMatchObject({ required: ["name"] });
      expect(checkInput(sibling.template!, sibling.trace!, { name: "Ada" })).toEqual([]);
      expect(sibling.diagnostics.map(({ code }) => code)).toContain("unchecked-constraint");
    }
  });

  it("resolves URI escapes in the preserved schema for input types and diagnostics", async () => {
    const declared = {
      ...contract,
      properties: { ...contract.properties, reference: { $ref: "#/$defs/receipt%20code" } },
      $defs: { "receipt code": contract.$defs["receipt.code"] },
    };
    const result = await compile({ [schema]: JSON.stringify(declared) });
    expect(result.template?.schema).toEqual(declared);
    const types = inputTypes([{ name: "receipt", schema: result.template!.schema }]);
    expect(types).not.toMatch(/does not resolve|unknown/);
    expect(checkInput(result.template!, result.trace!, { ...valid, reference: "X" })).not.toEqual(
      [],
    );
  });

  it("follows preserved object pointers in render checks and bundles same-file paths", async () => {
    for (const prefix of ["", "schema.json"]) {
      const result = await compile({
        [email]: source.replace("{{ name }}", "{{ user.name }}"),
        [standard]: '{"user":{"name":"Ana"}}',
        [schema]: JSON.stringify({
          type: "object",
          required: ["user"],
          properties: { user: { $ref: prefix + "#/$defs/display%20user" } },
          $defs: {
            "display user": {
              type: "object",
              required: ["name"],
              properties: { name: { type: "string" } },
            },
          },
        }),
      });
      expect(result.diagnostics).toEqual([]);
      expect(JSON.stringify(result.template!.schema)).not.toContain("schema.json#");
      expect(() => render(result.template!, { user: {} }, { target: "email" })).toThrow(
        /user.name/,
      );
    }
  });

  it("checks even unread references before a consumer has to follow them", async () => {
    const declared = {
      ...contract,
      properties: { ...contract.properties, reference: { $ref: "#/$defs/a%2Bb" } },
      $defs: { "a+b": { type: "string" } },
    };
    for (const text of [source, source.replace("name", "reference")]) {
      const result = await compile({ [email]: text, [schema]: JSON.stringify(declared) });
      expect(result.template).toBeUndefined();
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          code: "invalid-schema",
          fix: expect.stringContaining("#/$defs/a+b"),
        }),
      );
    }
    const absent = await compile({
      [schema]: JSON.stringify({ ...declared, required: ["name"] }),
      [standard]: '{"name":"Ana"}',
    });
    expect(absent.template).toBeUndefined();
    expect(absent.diagnostics.map(({ code }) => code)).toContain("invalid-schema");
    const scalar = await compile({
      [schema]: JSON.stringify(declared).replace("a%2Bb", "a+b/type"),
    });
    expect(scalar.template).toBeUndefined();
    expect(scalar.diagnostics.map(({ code }) => code)).toContain("invalid-schema");
    const fixed = await compile({ [schema]: JSON.stringify(declared).replace("a%2Bb", "a+b") });
    expect(fixed.diagnostics).toEqual([]);
    expect(inputSchema(jsonSchema(fixed.template!.schema)).validate(valid)).toBe(true);
    expect(checkInput(fixed.template!, fixed.trace!, { ...valid, reference: 123 })).not.toEqual([]);
  });

  it("bundles project references even for unread fields and checks examples", async () => {
    const file = "schemas/code.json";
    const result = await compile({
      [schema]: JSON.stringify({
        ...contract,
        $defs: { "receipt.code": { $ref: "../../schemas/code.json" } },
      }),
      [file]: JSON.stringify({ type: "string", minLength: 3 }),
      [standard]: JSON.stringify({ ...valid, reference: "R" }),
    });
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["fixture-invalid"]);
    expect(JSON.stringify(result.template!.schema)).not.toContain("code.json");
    expect(checkInput(result.template!, result.trace!, valid)).toEqual([]);
    expect(checkInput(result.template!, result.trace!, { ...valid, reference: "R" })).not.toEqual(
      [],
    );
  });

  it("reports forbidden fields and extra tuple positions once, including in examples", async () => {
    for (const [field, value, path] of [
      [false, "a", "sku"],
      [{ type: "array", prefixItems: [{ type: "integer" }], items: false }, [1, 2], "sku.1"],
    ] as const) {
      const input = { ...valid, sku: value };
      const result = await compile({
        [schema]: JSON.stringify({
          ...contract,
          properties: { ...contract.properties, sku: field },
        }),
        [standard]: JSON.stringify(input),
      });
      expect(result.diagnostics.map(({ code }) => code)).toEqual(["fixture-invalid"]);
      const problems = checkInput(result.template!, result.trace!, input);
      expect(problems).toHaveLength(1);
      expect(problems[0]?.message).toContain(path);
    }
  });

  it("keeps path, type and reference errors and refuses a misplaced or unsupported mode", async () => {
    for (const [text, code] of [
      [source.replace("name", "missing"), "unknown-field"],
      [source.replace("name", "address"), "invalid-binding-type"],
      [source.replace("full", "all"), "invalid-input-schema"],
      [
        '<head data-input-schema="full"><title>Receipt</title></head><p>Hi</p>',
        "invalid-input-schema",
      ],
      ['<title>Receipt</title><p data-input-schema="full">Hi</p>', "invalid-input-schema"],
    ] as const) {
      expect((await compile({ [email]: text })).diagnostics.map((d) => d.code)).toContain(code);
    }
    const invalid = {
      ...contract,
      $defs: { ...contract.$defs, unused: { $ref: "#/$defs/missing" } },
    };
    expect((await compile({ [schema]: JSON.stringify(invalid) })).template).toBeUndefined();
    for (const inputs of [{}, { "templates/receipt/inputs.json": "{}" }]) {
      const result = await compileTemplate({
        files: { [email]: source, [standard]: JSON.stringify(valid), ...inputs },
        entry: email,
        assetBase: "https://assets.example",
      });
      expect(result.diagnostics.map(({ code }) => code)).toContain("invalid-input-schema");
    }
  });
});

describe("what a full sender schema guarantees", () => {
  const tags = { enum: ["en", "fr"] };
  const rows = { type: "array", items: { type: "string" } };
  const message = (body: string, lang = "en") =>
    `<html data-input-schema="full" lang="${lang}"><title>Example</title>${body}</html>`;
  const list = '<p data-each="r in rows">{{ r }}</p>';
  const bound = (path: string) => message("<p>Hello</p>", `{{ ${path} }}`);
  const project = (text: string, properties: object, required: string[] = [], prepare?: string) =>
    compile({
      [email]: text,
      [standard]: "{}",
      [schema]: JSON.stringify({ type: "object", properties, required }),
      ...(prepare
        ? {
            "templates/receipt/prepare.js": `export function prepare(input) { return { tag: ${prepare} } }`,
          }
        : {}),
    });

  it("refuses reads that require a missing or nullable value, including its parents", async () => {
    for (const result of [
      await project(bound("tag"), { tag: tags }),
      await project(bound("view.tag"), { tag: tags }, [], "input.tag"),
      await project(bound("tag"), { tag: { anyOf: [tags, { type: "null" }] } }, ["tag"]),
      await project(bound("user.tag"), {
        user: { type: "object", properties: { tag: tags }, required: ["tag"] },
      }),
      await project(message(list), { rows }),
      await project(message(list), { rows: { ...rows, type: ["array", "null"] } }, ["rows"]),
      await project(message("<p>{{ name }}</p>"), { name: { type: "string" } }),
    ]) {
      expect(result.template).toBeUndefined();
      expect(result.diagnostics.map(({ code }) => code)).toContain("unguarded-optional");
    }
  });

  it("accepts a field required by every alternative", async () => {
    const result = await compile({
      [schema]: JSON.stringify({
        ...contract,
        required: ["reference"],
        anyOf: [{ required: ["name"] }, { required: ["name", "address"] }],
      }),
    });
    expect(result.diagnostics).toEqual([]);
    expect(checkInput(result.template!, result.trace!, valid)).toEqual([]);
  });

  it("honors guards, optional styles and defaults without strengthening the contract", async () => {
    const result = await project(
      message(
        `<div data-if="rows">${list}</div><p data-bind-style-color="ink">Hi</p>`,
        "{{ view.tag }}",
      ),
      { rows, ink: { type: "string" }, tag: { anyOf: [tags, { type: "null" }] } },
      [],
      'input.tag ?? "en"',
    );
    expect(result.diagnostics).toEqual([]);
    expect(checkInput(result.template!, result.trace!, {})).toEqual([]);
    for (const input of [{}, { tag: null }])
      expect(render(result.template!, input, { target: "email" }).html).toContain('lang="en"');
    expect(
      render(result.template!, { tag: "fr", rows: ["A"] }, { target: "email" }).html,
    ).toContain('lang="fr"');
    const projected = await project(message(list).replace(' data-input-schema="full"', ""), {
      rows,
    });
    expect(projected.template?.schema).toMatchObject({ required: ["rows"] });
  });
});
