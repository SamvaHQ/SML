import { describe, expect, it } from "@effect/vitest";

import {
  checkInput,
  compareContracts,
  compileTemplate,
  entryContract,
  explainInputs,
  inputTypes,
  unreadDeclarations,
} from "../src/compiler";
import { render } from "../src/render";

const DIR = "templates/trip";
const EMAIL = `${DIR}/email.html`;
const INPUTS = `${DIR}/inputs.json`;

interface Trip {
  readonly body: string;
  readonly inputs?: unknown;
  readonly examples?: Readonly<Record<string, unknown>>;
  readonly files?: Readonly<Record<string, string>>;
}

const project = ({ body, inputs, examples = {}, files = {} }: Trip): Record<string, string> => ({
  [EMAIL]: `<title>Trip</title>\n${body}\n`,
  ...(inputs === undefined
    ? {}
    : { [INPUTS]: typeof inputs === "string" ? inputs : JSON.stringify(inputs, null, 2) }),
  ...Object.fromEntries(
    Object.entries(examples).map(([name, value]) => [
      `${DIR}/examples/${name}.json`,
      JSON.stringify(value),
    ]),
  ),
  ...files,
});

const compile = async (trip: Trip, entry = EMAIL) => {
  const files = project(trip);
  const result = await compileTemplate({
    files,
    entry,
    assetBase: "https://assets.example",
    tailwind: false,
  });
  const found = result.diagnostics.map(({ severity, code, message, origins, span }) => ({
    severity,
    code,
    message,
    file: origins[0]?.fileName,
    at: span && files[origins[0]!.fileName]?.slice(span.start, span.end),
  }));
  return { ...result, files, found, errors: found.filter(({ severity }) => severity === "error") };
};

const usable = async (trip: Trip, entry = EMAIL) => {
  const result = await compile(trip, entry);
  expect(result.errors).toEqual([]);
  const { template, trace } = result;
  return {
    ...result,
    template: template!,
    trace: trace!,
    check: (input: unknown) =>
      checkInput(template!, trace!, input).map(({ code, message }) => `${code} ${message}`),
  };
};

const properties = (schema: Readonly<Record<string, unknown>>) =>
  schema["properties"] as Readonly<Record<string, unknown>>;

describe("inputs.json", () => {
  it("gives a type to what no example shows, and leaves the rest to inference", async () => {
    const trip = {
      body: '<p>{{ city }}</p><p data-each="walk in walks" data-key="walk.id">{{ walk.trail }}, {{ walk.distance }} km</p>',
      examples: { standard: { city: "Oslo", walks: [] } },
    };
    const guessed = await usable(trip);
    expect(guessed.found.map(({ code }) => code)).toEqual(["unproven-binding"]);
    const row = { id: "a", trail: "Pier", distance: 4 };
    expect(guessed.check({ city: "Oslo", walks: [row] })).toHaveLength(1);

    const told = await usable({
      ...trip,
      inputs: {
        walks: {
          maxItems: 3,
          items: {
            properties: {
              id: { type: "string" },
              trail: { type: "string" },
              distance: { type: "number", minimum: 0 },
            },
          },
        },
      },
    });
    expect(told.found).toEqual([]);
    expect(told.check({ city: "Oslo", walks: [row] })).toEqual([]);
    expect(told.check({ city: "Oslo", walks: [{ ...row, distance: 0 }] })).toEqual([]);
    expect(told.check({ city: "Oslo", walks: [{ ...row, distance: -1 }] })).toHaveLength(1);
    expect(told.check({ city: "Oslo", walks: [row, row, row, row] })).toHaveLength(1);
    expect(properties(told.template.schema)["city"]).toEqual({ type: "string" });
    expect(told.trace.files).toContain(INPUTS);
    expect(told.trace.revision).not.toBe(guessed.trace.revision);
  });

  it("tells absent, null, blank and zero apart", async () => {
    const body = '<p data-if="note">{{ note }}</p><p data-if="count">{{ count }}</p>';
    const examples = { standard: { note: "Boots", count: 2 } };
    const { check } = await usable({
      body,
      examples,
      inputs: { note: { nullable: false }, count: { optional: false, type: "integer" } },
    });
    expect(check({ count: 0 })).toEqual([]);
    expect(check({ note: "", count: 1 })).toEqual([]);
    expect(check({ note: null, count: 1 })).toHaveLength(1);
    expect(check({ note: "Boots", count: null })).toEqual([]);
    expect(check({ note: "Boots", count: 1.5 })).toHaveLength(1);
    expect(check({ note: "Boots" })).toEqual([
      `missing-input \`count\` is absent, and ${INPUTS} requires it.`,
    ]);
  });

  it("excludes null without inventing a type for a condition", async () => {
    const body = '<p data-if="gate">Hello</p>';
    const inputs = { gate: { nullable: false } };
    const { template, trace, fixtures, check } = await usable({
      body,
      inputs,
      examples: { standard: {} },
    });
    expect(check({})).toEqual([]);
    expect(check({ gate: null })).toHaveLength(1);
    for (const gate of [false, 0, "", {}, []]) expect(check({ gate })).toEqual([]);
    expect(explainInputs(template, trace, fixtures)).toContainEqual(
      expect.objectContaining({ path: "gate", nullable: false, presence: "optional" }),
    );

    const examples = { standard: { gate: null } };
    const inferred = await usable({ body, examples });
    expect(inferred.check({ gate: null })).toEqual([]);
    const { errors } = await compile({ body, inputs, examples });
    expect(errors).toMatchObject([
      { code: "fixture-invalid", file: `${DIR}/examples/standard.json`, at: "null" },
    ]);
  });

  it("refuses an edit that needs a field a sender may leave out", async () => {
    const examples = { standard: { meeting: "Mill Lane" } };
    const inputs = { meeting: { type: "string", optional: true } };
    const files = {
      [`${DIR}/prepare.js`]:
        'export function prepare({ meeting }) {\n  const place = meeting ?? "";\n  return { hasMeeting: place !== "", meeting: place };\n}\n',
    };
    const shown = (value: string) =>
      compile({
        body: `<div data-if="view.hasMeeting"><p>{{ ${value} }}</p></div>`,
        examples,
        inputs,
        files,
      });
    expect((await shown("view.meeting")).errors).toEqual([]);
    const { errors, template } = await shown("meeting");
    expect(template).toBeUndefined();
    expect(errors).toEqual([
      expect.objectContaining({ code: "unguarded-optional", file: EMAIL, at: "{{ meeting }}" }),
    ]);
    // Both sites are named: the read, and the line of the promise.
    expect(errors[0]!.message).toContain(`${INPUTS}:2`);
  });

  it("refuses null, a type and a calculation the message cannot use", async () => {
    const codes = async (body: string, inputs: unknown, files = {}) =>
      (await compile({ body, inputs, files, examples: { standard: { a: "x" } } })).errors.map(
        ({ code, file }) => [code, file],
      );
    expect(await codes("<p>{{ a }}</p>", { a: { nullable: true } })).toEqual([
      ["unguarded-optional", EMAIL],
    ]);
    expect(await codes("<p>{{ a }}</p>", { a: { type: "boolean" } })).toContainEqual([
      "invalid-binding-type",
      EMAIL,
    ]);
    expect(await codes('<p data-each="b in a">x</p>', { a: { type: "string" } })).toContainEqual([
      "invalid-binding-type",
      EMAIL,
    ]);
    const prepare = {
      [`${DIR}/prepare.js`]: "export function prepare({ n }) {\n  return { m: n.trim() };\n}\n",
    };
    expect(await codes("<p>{{ view.m }}</p>", { n: { type: "number" } }, prepare)).toEqual([
      ["prepare-syntax", `${DIR}/prepare.js`],
    ]);
    const defaulted = {
      [`${DIR}/prepare.js`]:
        'export function prepare({ a = "" }) {\n  return { m: a.trim() };\n}\n',
    };
    expect(await codes("<p>{{ view.m }}</p>", { a: { nullable: true } }, defaulted)).toEqual([
      ["unguarded-optional", `${DIR}/prepare.js`],
    ]);
    expect(await codes("<p>{{ view.m }}</p>", { a: { optional: true } }, defaulted)).toEqual([]);
  });

  it("holds every example to the file, where the example is written", async () => {
    const { errors, found } = await compile({
      body: "<p>{{ status }}</p>",
      examples: { standard: { status: "planned", spare: 3 }, late: { status: "delayed" } },
      inputs: { status: { enum: ["planned", "confirmed"] }, spare: { type: "string" } },
    });
    expect(errors.map(({ code, file, at }) => [code, file, at])).toEqual([
      ["fixture-invalid", `${DIR}/examples/standard.json`, "3"],
      ["fixture-invalid", `${DIR}/examples/late.json`, '"delayed"'],
    ]);
    expect(found[1]!.message).toContain('one of "planned", "confirmed"');
  });

  it("puts the values a field can have in the schema and the generated type", async () => {
    const { template, check } = await usable({
      body: '<p>{{ status }}</p><p data-if="tier">{{ tier }}</p>',
      examples: { standard: { status: "planned", tier: 1 } },
      inputs: { status: { enum: ["planned", "confirmed"] }, tier: { enum: [1, 2] } },
    });
    expect(check({ status: "planned", tier: null })).toEqual([]);
    expect(check({ status: "other" })).toHaveLength(1);
    const types = inputTypes([{ name: "trip", schema: template.schema }]);
    expect(types).toContain('"planned" | "confirmed"');
    expect(types).toMatch(/tier\?: .*1 \| 2/);
  });

  it.each([
    ["not JSON", "{ nope", "nope"],
    ["a list", [], "[]"],
    ["a repeated key", '{ "a": { "optional": true }, "a": {} }', '"a"'],
    ["a repeated fact", '{ "a": { "type": "string", "type": "number" } }', '"type"'],
    ["a field that is no object", { a: "string" }, '"string"'],
    ["an unknown word", { a: { $ref: "#/x" } }, '"#/x"'],
    ["a type of its own", { a: { type: "date" } }, '"date"'],
    ["values of two types", { a: { enum: ["x", 1] } }, undefined],
    ["a value listed twice", { a: { enum: ["x", "x"] } }, undefined],
    ["a type and values that disagree", { a: { type: "string", enum: [1] } }, undefined],
    ["limits nothing can meet", { a: { minimum: 3, maximum: 2 } }, "2"],
    ["a limit of another type", { a: { type: "string", minimum: 3 } }, "3"],
    ["a length that is no count", { a: { minLength: -1 } }, "-1"],
    ["an optional row", { a: { items: { optional: true } } }, "true"],
    ["a promise that is no yes or no", { a: { optional: "yes" } }, '"yes"'],
  ])("refuses %s where it is written", async (_, inputs, at) => {
    const { errors } = await compile({
      body: '<p data-if="a">Hi</p>',
      inputs,
      examples: { standard: { a: "x" } },
    });
    const own = errors.filter(({ code }) => code === "invalid-inputs");
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ file: INPUTS, ...(at === undefined ? {} : { at }) });
  });

  it.each([
    [
      { "trip.name": { optional: true } },
      '"trip.name"',
      '"trip": { "properties": { "name": { … } } }',
    ],
    [
      { "walks.*.d": { minimum: 1 } },
      '"walks.*.d"',
      '"walks": { "items": { "properties": { "d": { … } } } }',
    ],
    [
      { trip: { properties: { "from.city": {} } } },
      '"from.city"',
      '"from": { "properties": { "city": { … } } }',
    ],
    [{ walks: { items: { properties: { "stops.0": {} } } } }, '"stops.0"', '"stops": { "items": '],
    [{ walks: { properties: { "*": {} } } }, '"*"', 'each row of a list holds under its "items"'],
  ])("refuses a path as the name of a field: %j", async (inputs, at, fix) => {
    const { diagnostics, files } = await compile({
      body: "<p>{{ trip.name }}</p>",
      inputs,
      examples: { standard: { trip: { name: "Pier", from: { city: "Oslo" } }, walks: [] } },
    });
    const [own, ...others] = diagnostics.filter(({ code }) => code === "invalid-inputs");
    expect(others).toEqual([]);
    expect(own).toMatchObject({ severity: "error", origins: [{ fileName: INPUTS }] });
    expect(own!.fix).toContain(fix);
    expect(files[INPUTS]!.slice(own!.span!.start, own!.span!.end)).toBe(at);
  });

  it("suggests the word a misspelled one meant", async () => {
    const { diagnostics } = await compile({
      body: '<p data-if="a">Hi</p>',
      inputs: { a: { optionl: true } },
    });
    expect(diagnostics.find(({ code }) => code === "invalid-inputs")?.fix).toContain("`optional`");
  });

  it("does not stand beside a schema.json", async () => {
    const { errors } = await compile({
      body: "<p>{{ a }}</p>",
      inputs: { a: { type: "string" } },
      examples: { standard: { a: "x" } },
      files: {
        [`${DIR}/schema.json`]: JSON.stringify({
          type: "object",
          properties: { a: { type: "string" } },
        }),
      },
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: "invalid-inputs", file: INPUTS });
    expect(errors[0]!.message).toContain(`${DIR}/schema.json`);
  });

  it("asks each channel and language only for what it reads", async () => {
    const files = {
      [`${DIR}/sms.txt`]: "{{ city }} is on.\n",
      [`${DIR}/sms.hi.txt`]: "{{ city }}: {{ guide }}\n",
      [`${DIR}/whatsapp.html`]:
        '<wa-template language="en_US" category="utility"><wa-body>Trip to {{ city }} is on.</wa-body></wa-template>\n',
      [`${DIR}/whatsapp.review.json`]: JSON.stringify({ city: "Oslo" }),
    };
    const trip = {
      body: '<p>{{ city }}</p><p data-if="guide">{{ guide }}</p>',
      examples: { standard: { city: "Oslo", guide: "Kim" } },
      inputs: { city: { maxLength: 20 }, guide: { type: "string", optional: true } },
      files,
    };
    const { template: email } = await usable(trip);
    const { template: sms } = await usable(trip, `${DIR}/sms.txt`);
    expect(Object.keys(properties(email.schema))).toEqual(["city", "guide"]);
    expect(sms.schema["properties"]).toEqual({ city: { type: "string", maxLength: 20 } });
    const { template: whatsapp } = await usable(trip, `${DIR}/whatsapp.html`);
    expect(whatsapp.schema["properties"]).toEqual({
      city: { type: "string", maxLength: 20, minLength: 1 },
    });
    // Only the language that always shows the guide breaks the promise.
    const { errors } = await compile(trip, `${DIR}/sms.hi.txt`);
    expect(errors.map(({ code, file }) => [code, file])).toEqual([
      ["unguarded-optional", `${DIR}/sms.hi.txt`],
    ]);
  });

  it("stays out of the message and shows in the contract", async () => {
    const trip = { body: "<p>{{ city }}</p>", examples: { standard: { city: "Oslo" } } };
    const plain = await usable(trip);
    const typed = await usable({ ...trip, inputs: { city: { type: "string" } } });
    expect(typed.template).toEqual(plain.template);
    const limited = await usable({ ...trip, inputs: { city: { maxLength: 9 } } });
    const html = ({ template }: typeof plain) =>
      render(template, { city: "Oslo" }, { target: "email" }).html;
    expect(html(limited)).toBe(html(plain));
    const contract = ({ template }: typeof plain) => entryContract({ template, channel: "email" });
    expect(compareContracts([await contract(plain)], [await contract(limited)])).toMatchObject([
      { review: "validation", path: "city", breaking: true },
    ]);
  });
});

describe("a declaration nothing reads", () => {
  const trip: Trip = {
    body: "<p>{{ city }}</p>",
    examples: { standard: { city: "Oslo", guide: "Kim", walks: [{ trail: "Pier" }] } },
    files: {
      [`${DIR}/sms.txt`]: "{{ city }}: {{ guide }}\n",
    },
  };
  const traces = async (inputs: unknown) =>
    Promise.all(
      [EMAIL, `${DIR}/sms.txt`].map(
        async (entry) => (await usable({ ...trip, inputs }, entry)).trace,
      ),
    );

  it("is one no channel of the family reads, with the name it probably meant", async () => {
    expect(
      unreadDeclarations(await traces({ guide: { type: "string" }, city: { type: "string" } })),
    ).toEqual([]);
    expect(
      unreadDeclarations(
        await traces({
          giude: { optional: true },
          walks: { items: { properties: { trail: { type: "string" } } } },
        }),
      ),
    ).toMatchObject([
      {
        code: "unread-input",
        severity: "warning",
        message: expect.stringContaining("`giude`"),
        fix: "Did you mean `guide`?",
        origins: [{ fileName: INPUTS, lineNumber: 2 }],
      },
      { message: expect.stringContaining("`walks`") },
    ]);
  });
});

describe("why a field is asked for", () => {
  it("names the example, the declaration, the use or nothing", async () => {
    const { template, trace, fixtures } = await usable({
      body: [
        "<p>{{ city }}, {{ status }}</p>",
        '<p data-if="note">{{ note }}</p>',
        '<p data-each="walk in walks" data-key="walk.id">{{ walk.trail }}</p>',
      ].join("\n"),
      examples: { standard: { city: "Oslo", status: "planned", walks: [], note: null } },
      inputs: { status: { enum: ["planned", "confirmed"], optional: false } },
    });
    const facts = new Map(
      explainInputs(template, trace, fixtures).map((fact) => [fact.path, fact] as const),
    );
    expect(facts.get("city")).toMatchObject({
      types: ["string"],
      typeFrom: "example",
      presence: "required",
      examples: ["standard"],
      uses: [{ source: { file: EMAIL } }],
    });
    expect(facts.get("status")).toMatchObject({
      typeFrom: "declared",
      limits: { enum: ["planned", "confirmed"] },
      declared: { file: INPUTS, optional: false },
    });
    expect(facts.get("note")).toMatchObject({
      typeFrom: "assumed",
      presence: "optional",
      nullable: true,
      uses: [],
      unproven: expect.stringContaining("text is assumed"),
    });
    expect(facts.get("walks")).toMatchObject({
      typeFrom: "example",
      unproven: expect.stringContaining("No example has a row"),
    });
    expect(facts.get("walks.*.trail")).toMatchObject({ typeFrom: "assumed" });
    // It says where a value comes from, and never the value.
    expect(JSON.stringify([...facts])).not.toContain("Oslo");
  });
});
