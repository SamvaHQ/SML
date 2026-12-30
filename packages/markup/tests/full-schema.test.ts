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

  const user = { type: "object", properties: { tag: tags }, required: ["tag"] };
  const nullable = { ...user, type: ["object", "null"] };
  const items = (item: object) => ({ rows: { type: "array", items: item } });

  it("needs a compatible container at every step, even through alternatives", async () => {
    const { type: _type, ...untyped } = user;
    const alternative = (properties: object) =>
      compile({
        [email]: message("<p>{{ user.tag }}</p>"),
        [schema]: JSON.stringify({
          type: "object",
          required: ["user"],
          oneOf: [{ properties: { user } }, { properties }],
        }),
      });
    for (const result of [
      await project(bound("user.tag"), { user: untyped }, ["user"]),
      await project(bound("user.tag"), { user: { ...user, type: ["object", "string"] } }, ["user"]),
      await project(message(list), { rows: { items: rows.items } }, ["rows"]),
      await project(message(list), { rows: { type: "array", prefixItems: [rows.items] } }, [
        "rows",
      ]),
      await project(
        message("<p>{{ view.tag }}</p>"),
        items({}),
        ["rows"],
        'input.rows.map(r => r.toUpperCase())[0] ?? "none"',
      ),
      await project(message(list), { rows: { ...rows, type: ["array", "object"] } }, ["rows"]),
      await project(
        message('<p data-each="r in rows">{{ r.user.tag }}</p>'),
        items({
          type: "object",
          required: ["user"],
          properties: { user: { anyOf: [user, { type: "number" }] } },
        }),
        ["rows"],
      ),
      await alternative({ user: { type: "string" } }),
      await alternative({}),
    ]) {
      expect(result.template).toBeUndefined();
      expect(result.diagnostics.map(({ code }) => code)).toContain("invalid-binding-type");
    }
    for (const type of [undefined, ["object", "null"]]) {
      const result = await compile({ [schema]: JSON.stringify({ ...contract, type }) });
      expect(result.template).toBeUndefined();
      expect(result.diagnostics.map(({ code }) => code)).toContain("invalid-schema");
    }
  });

  it("checks nullable items wherever a row is read, including before a prepared fallback", async () => {
    const scalar = { type: ["string", "null"] };
    for (const result of [
      await project(message(list), items(scalar), ["rows"]),
      await project(
        message(list),
        { rows: { type: "array", prefixItems: [rows.items, scalar], items: false } },
        ["rows"],
      ),
      await project(message('<p data-each="r in rows">{{ r.tag }}</p>'), items(nullable), ["rows"]),
      await project(
        message('<p data-each="r in rows">{{ r.tag }}</p>'),
        items({ anyOf: [user, { type: "null" }] }),
        ["rows"],
      ),
      await project(
        bound("view.tag"),
        items(nullable),
        ["rows"],
        'input.rows.map(r => r.tag)[0] ?? "en"',
      ),
      await compile({
        [email]: message('<p data-each="tag in view.tags">{{ tag }}</p>'),
        [schema]: JSON.stringify({
          type: "object",
          properties: items(nullable),
          required: ["rows"],
        }),
        "templates/receipt/prepare.js": `export function prepare(input) {
          const tags = [];
          for (let i = 0; i < input.rows.length; i++) tags.push(input.rows[i].tag);
          return { tags };
        }`,
      }),
    ]) {
      expect(result.template).toBeUndefined();
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          code: "unguarded-optional",
          message: expect.stringContaining("rows.*"),
        }),
      );
    }
  });

  it("retains the exact nullable contract for guarded rows and prepared fallbacks", async () => {
    const input = { rows: [null, { tag: "fr" }] };
    const declared = { type: "object", properties: items(nullable), required: ["rows"] };
    const guarded = await compile({
      [email]: message('<p data-each="r in rows" data-if="r">{{ r.tag }}</p>', "{{ view.tag }}"),
      [standard]: JSON.stringify(input),
      [schema]: JSON.stringify(declared),
      "templates/receipt/prepare.js":
        'export function prepare(input) { return { tag: input.rows.map(r => r?.tag ?? "en")[0] ?? "en" } }',
    });
    expect(guarded.diagnostics).toEqual([]);
    expect(guarded.template!.schema).toEqual(declared);
    expect(checkInput(guarded.template!, guarded.trace!, input)).toEqual([]);
    const output = render(guarded.template!, input, { target: "email" }).html;
    expect(output).toContain('lang="en"');
    expect(output).toContain(">fr</p>");
    const projected = await project(
      message('<p data-each="r in rows">{{ r.tag }}</p>').replace(' data-input-schema="full"', ""),
      items(nullable),
      ["rows"],
    );
    expect(checkInput(projected.template!, projected.trace!, input)).not.toEqual([]);
  });

  const rowExample = { rows: [null, { tag: "fr" }] };
  const rowContract = {
    type: "object",
    properties: { ...items(nullable), user: nullable },
    required: ["rows"],
  };
  const mapped = (expression: string, guard = false) =>
    compile({
      [email]: message(`<p data-each="r in view.rows"${guard ? ' data-if="r"' : ""}>{{ r }}</p>`),
      [standard]: JSON.stringify(rowExample),
      [schema]: JSON.stringify(rowContract),
      "templates/receipt/prepare.js": `export function prepare(input) {
        return { rows: input.rows.map(r => ${expression}) };
      }`,
    });

  it.each(['r === null ? "en" : r.tag', 'r !== null ? r.tag : "en"', 'r == null ? "en" : r.tag'])(
    "recognizes the row guard in %s",
    async (expression) => {
      const result = await mapped(expression);
      expect(result.diagnostics).toEqual([]);
      expect(result.template!.schema).toEqual(rowContract);
      expect(render(result.template!, rowExample, { target: "email" }).text).toBe("en\n\nfr");
    },
  );

  it("guards a mapped optional chain only where its result is shown", async () => {
    const guarded = await mapped("r?.tag", true);
    expect(guarded.diagnostics).toEqual([]);
    expect(guarded.template!.schema).toEqual(rowContract);
    expect(render(guarded.template!, rowExample, { target: "email" }).text).toBe("fr");
    for (const [result, file] of [
      [await mapped("r?.tag"), email],
      [await mapped("r.tag", true), "templates/receipt/prepare.js"],
    ] as const) {
      expect(result.template).toBeUndefined();
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          code: "unguarded-optional",
          origins: [expect.objectContaining({ fileName: file })],
        }),
      );
    }
  });

  it("distinguishes a missing field or position from a null row", async () => {
    for (const expression of [
      'input.user !== null ? input.user.tag : "en"',
      'input.rows[9] === null ? "en" : input.rows[9].tag',
      'r === undefined ? "en" : r.tag',
    ]) {
      const result = await mapped(expression);
      expect(result.template, expression).toBeUndefined();
      expect(result.diagnostics.map(({ code }) => code)).toContain("unguarded-optional");
    }
  });

  it("only rules out a missing index when the same list bounds the counter", async () => {
    const counted = (limit: string) =>
      compile({
        [email]: message('<p data-each="r in view.rows">{{ r }}</p>'),
        [standard]: JSON.stringify(rowExample),
        [schema]: JSON.stringify(rowContract),
        "templates/receipt/prepare.js": `export function prepare(input) {
          const rows = [];
          for (let i = 0; i < ${limit}; i++) {
            const r = input.rows[i];
            rows.push(r !== null ? r.tag : "en");
          }
          return { rows };
        }`,
      });
    const unsafe = await counted("5");
    expect(unsafe.template).toBeUndefined();
    expect(unsafe.diagnostics.map(({ code }) => code)).toContain("unguarded-optional");
    const bounded = await counted("input.rows.length");
    expect(bounded.diagnostics).toEqual([]);
    expect(render(bounded.template!, rowExample, { target: "email" }).text).toBe("en\n\nfr");
  });

  it("allows guarded scalar rows and tuples whose length excludes an untyped tail", async () => {
    for (const [text, field, input] of [
      [
        list.replace("<p", '<p data-if="r"'),
        { type: "array", items: { type: ["string", "null"] } },
        { rows: [null, "hello"] },
      ],
      [list, { type: "array", prefixItems: [rows.items], maxItems: 1 }, { rows: ["hello"] }],
    ] as const) {
      const result = await compile({
        [email]: message(text),
        [standard]: JSON.stringify(input),
        [schema]: JSON.stringify({
          type: "object",
          properties: { rows: field },
          required: ["rows"],
        }),
      });
      expect(result.diagnostics).toEqual([]);
      expect(render(result.template!, input, { target: "email" }).html).toContain(">hello</p>");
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
