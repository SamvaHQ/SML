import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import { render, RenderError, whatsappSend, type CompiledTemplate } from "../src/render";

// An input that lacks what a prepared message needs is refused by the name of the field, whichever
// way the message goes out. A field the author guarded, or the schema lets be null, is not needed.

const DIR = "templates/hello";
const text = { type: "string" };
const object = (properties: object, required: readonly string[] = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
});
const NAMED = object({
  user: object({ name: text }),
  rows: { type: "array", items: object({ name: text }) },
});
const INPUT = { user: { name: "Ada" }, rows: [{ name: "Tent" }, { name: "Rope" }] };
const ROWS = `<title>Hello</title>
<p>Hi {{ view.name }}</p>
<p data-each="row in view.rows">{{ row.name }}</p>
`;
const EMAIL = "<title>Hello</title>\n<p>Hi {{ view.name }}</p>\n";
const WHATSAPP =
  '<wa-template language="en_US" category="utility"><wa-body>Hi {{ view.name }}, thanks.</wa-body></wa-template>';
const prepare = (returned: string, parameters = "{ user, rows }") =>
  `export function prepare(${parameters}) {\n  return ${returned};\n}\n`;
const AS_IS = prepare("{ name: user.name, rows: rows.map((row) => ({ name: row.name })) }");

const compile = async (
  prepareSource: string,
  schema: unknown,
  message = ROWS,
  input: unknown = INPUT,
): Promise<CompiledTemplate> => {
  const entry = `${DIR}/${message.startsWith("<wa-") ? "whatsapp.html" : message.startsWith("<") ? "email.html" : "sms.txt"}`;
  const result = await compileTemplate({
    files: {
      [entry]: message,
      [`${DIR}/prepare.js`]: prepareSource,
      [`${DIR}/examples/standard.json`]: JSON.stringify(input),
      [`${DIR}/whatsapp.review.json`]: JSON.stringify(input),
      ...(schema === undefined ? {} : { [`${DIR}/schema.json`]: JSON.stringify(schema) }),
    },
    entry,
    assetBase: "https://assets.example",
    tailwind: false,
  });
  expect(result.diagnostics).toEqual([]);
  return result.template!;
};

/** What a send says is missing: `["user.name"]`, and nothing when it goes out. */
const missing = (send: () => unknown): readonly (string | undefined)[] => {
  try {
    send();
    return [];
  } catch (error) {
    if (!RenderError.is(error)) throw error;
    return error.diagnostics.map(({ code, path }) => (code === "missing-input" ? path : code));
  }
};
const inEmail = (template: CompiledTemplate, input: unknown) =>
  missing(() => render(template, input, { target: "email" }));

describe("a field a prepared message needs", () => {
  it.each<[string, unknown]>([
    ["its examples", undefined],
    ["the family's schema", NAMED],
  ])("is refused by name in every form of the message, by %s", async (_name, schema) => {
    const lacking = [
      { ...INPUT, user: { name: null } },
      { ...INPUT, user: {} },
    ];
    const email = await compile(AS_IS, schema);
    const sms = await compile(AS_IS, schema, "Hi {{ view.name }}");
    const whatsapp = await compile(AS_IS, schema, WHATSAPP);
    for (const input of lacking) {
      expect(inEmail(email, input)).toEqual(["user.name"]);
      expect(missing(() => render(email, input, { target: "web" }))).toEqual(["user.name"]);
      expect(missing(() => render(sms, input, { target: "sms" }))).toEqual(["user.name"]);
      expect(missing(() => render(whatsapp, input, { target: "whatsapp" }))).toEqual(["user.name"]);
      expect(missing(() => whatsappSend(whatsapp, input))).toEqual(["user.name"]);
    }
    expect(inEmail(email, INPUT)).toEqual([]);
    expect(missing(() => whatsappSend(whatsapp, INPUT))).toEqual([]);
  });

  it("is refused in each row that lacks it, and as a whole list or object", async () => {
    const template = await compile(AS_IS, NAMED);
    const rows = [{ name: null }, { name: "Rope" }, {}, null];
    expect(inEmail(template, { ...INPUT, rows })).toEqual(["rows.0.name", "rows.2.name", "rows.3"]);
    expect(inEmail(template, { rows: null, user: null }).toSorted()).toEqual(["rows", "user"]);
    expect(inEmail(template, {}).toSorted()).toEqual(["rows", "user"]);
  });

  it("is refused where a definition, a refinement or a union promises it", async () => {
    const forms = [
      { $ref: "#/$defs/name" },
      { allOf: [{ $ref: "#/$defs/name" }, { minLength: 1 }] },
      { anyOf: [{ const: "Ada" }, { type: "string", minLength: 1 }] },
      { type: "string", enum: ["Ada", "Bo"] },
    ];
    for (const name of forms) {
      const schema = { ...object({ user: object({ name }) }), $defs: { name: text } };
      const template = await compile(prepare("{ name: user.name }"), schema, EMAIL);
      expect(inEmail(template, { user: { name: null } })).toEqual(["user.name"]);
      expect(inEmail(template, { user: { name: "Ada" } })).toEqual([]);
    }
  });
});

describe("a field a prepared message can do without", () => {
  const shown = (template: CompiledTemplate, input: unknown) =>
    render(template, input, { target: "email" }).text;

  it.each<[string, unknown]>([
    ["its examples", undefined],
    ["the family's schema", NAMED],
  ])("is not asked for where prepare.js covers it, by %s", async (_name, schema) => {
    for (const returned of [
      '{ name: user.name ?? "there" }',
      '{ name: user.name ? user.name.trim() : "there" }',
      "{ name: user?.name || 'there' }",
    ]) {
      const template = await compile(prepare(returned), schema, EMAIL);
      for (const user of [{ name: null }, {}])
        expect(shown(template, { ...INPUT, user }), returned).toBe("Hi there");
    }
  });

  it("is not asked for where the message covers it", async () => {
    const guarded = `<title>Hello</title><p>Hello</p><p data-if="view.name">Hi {{ view.name }}</p>`;
    for (const schema of [undefined, NAMED]) {
      const template = await compile(AS_IS, schema, guarded);
      expect(shown(template, { ...INPUT, user: { name: null } })).toBe("Hello");
    }
  });

  it("may be null or left out where the schema says so", async () => {
    const nullable = object({ user: object({ name: { type: ["string", "null"] } }) });
    const optional = object({ user: object({ name: text }, []) });
    const covered = prepare('{ name: user.name ?? "there" }');
    expect(shown(await compile(covered, nullable, EMAIL), { user: { name: null } })).toBe(
      "Hi there",
    );
    expect(shown(await compile(covered, optional, EMAIL), { user: {} })).toBe("Hi there");
  });

  it("takes a default for a field left out, and refuses null, which no default replaces", async () => {
    const schema = object({ user: object({ name: text }, []) });
    const source = prepare("{ name }", '{ user: { name = "there" } }');
    const template = await compile(source, schema, EMAIL);
    expect(shown(template, { user: {} })).toBe("Hi there");
    expect(inEmail(template, { user: { name: null } })).toEqual(["user.name"]);
  });
});
