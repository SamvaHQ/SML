/* oxlint-disable samva/no-try-catch-or-throw -- The helper observes the RenderError of a refused input. */
import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import { render, RenderError } from "../src/render";

// One rule in both authoring profiles: a field the schema requires must be there to be shown, and
// a condition may ask whether it is.

const compiled = async (files: Record<string, string>, entry: string) => {
  const result = await compileTemplate({ files, entry, assetBase: "https://assets.example" });
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  return result.template!;
};

const tsx = (body: string, subject = '"Hello"') =>
  compiled(
    {
      "template.tsx": `
import { defineTemplate } from "@samva/markup";
import { Email } from "@samva/markup/email";
import { fmt } from "@samva/markup/fmt";
import { jsonSchema } from "@samva/markup/input-schema";

export default defineTemplate({
  id: "greeting",
  schema: jsonSchema<{ name: string; url: string; total: number; items: string[] }>({
    type: "object",
    properties: {
      name: { type: "string" },
      url: { type: "string" },
      total: { type: "number" },
      items: { type: "array", items: { type: "string" } },
    },
    required: ["name", "url", "total", "items"],
    additionalProperties: false,
  }),
  fixtures: { default: { name: "Ada", url: "https://example.com", total: 1, items: ["a"] } },
  email: { subject: (input) => ${subject}, body: (input) => <Email>${body}</Email> },
});
`,
    },
    "template.tsx",
  );

const html = (body: string, example: unknown, components: Record<string, string> = {}) =>
  compiled(
    {
      "templates/greeting/email.html": `<title>Hello</title>\n${body}\n`,
      "templates/greeting/examples/standard.json": JSON.stringify(example),
      ...components,
    },
    "templates/greeting/email.html",
  );

type Template = Awaited<ReturnType<typeof compiled>>;

const outcome = (template: Template, input: unknown): unknown => {
  try {
    const { text } = render(template, input, { target: "email" });
    render(template, input, { target: "web" });
    return text;
  } catch (error) {
    if (error instanceof RenderError)
      return error.diagnostics.map((item) => [item.code, item.path]);
    throw error;
  }
};

describe("a TSX template", () => {
  it("shows what a condition on a missing field chooses", async () => {
    const chosen = await tsx("<p>{input.name === undefined ? 'Hi there' : `Hi ${input.name}`}</p>");
    expect(outcome(chosen, {})).toBe("Hi there");
    expect(outcome(chosen, { name: "Ada" })).toBe("Hi Ada");

    const guarded = await tsx('{input.name !== "VIP" && <p>Standard</p>}<p>End</p>');
    expect(outcome(guarded, {})).toBe("Standard\n\nEnd");
    expect(outcome(guarded, { name: "VIP" })).toBe("End");

    const fallback = await tsx('<p>Hi {input.name || "there"}</p>');
    expect(outcome(fallback, {})).toBe("Hi there");

    const styled = await tsx('<p className={input.name === "VIP" ? "text-lg" : "text-sm"}>Hi</p>');
    expect(outcome(styled, {})).toBe("Hi");
  });

  it("refuses to show a missing field", async () => {
    for (const [body, path] of [
      ["<p>Hi {input.name}</p>", "name"],
      ["<p>{`Hi ${input.name}`}</p>", "name"],
      ["<a href={input.url}>Open</a>", "url"],
      ["<p>{fmt.number(input.total)}</p>", "total"],
      ["<ul>{input.items.map((item) => <li>{item}</li>)}</ul>", "items"],
      ["<p>{input.items.length}</p>", "items"],
      ["<p>{input.name === undefined ? input.name : 'x'}</p>", "name"],
      ['{input.name !== "VIP" && <p>Dear {input.name}</p>}', "name"],
    ] as const)
      expect([body, outcome(await tsx(body), {})]).toEqual([body, [["missing-input", path]]]);
    expect(outcome(await tsx("<p>x</p>", "`Hi ${input.name}`"), {})).toEqual([
      ["missing-input", "name"],
    ]);
  });
});

describe("an HTML entry", () => {
  const CARD = "components/x-card.html";
  const note = (component: string) =>
    html('<x-card note="{{ name }}!"></x-card>', { name: "Ada" }, { [CARD]: component });

  it("shows what a condition on a missing field chooses", async () => {
    const template = await note('<p>Start</p><p data-if="props.note">Note</p>\n');
    expect(template.schema).toMatchObject({ required: ["name"] });
    expect(outcome(template, {})).toBe("Start\n\nNote");
    const guarded = await html('<p>Start</p><p data-if="extra">{{ extra }}</p>', { extra: "x" });
    expect(outcome(guarded, {})).toBe("Start");
  });

  it("refuses to show a missing field, in a branch or outside one", async () => {
    const refused = [["missing-input", "name"]];
    expect(outcome(await html("<p>{{ name }}</p>", { name: "Ada" }), {})).toEqual(refused);
    expect(outcome(await html('<p title="{{ name }}">x</p>', { name: "Ada" }), {})).toEqual(
      refused,
    );
    expect(outcome(await note('<p data-if="props.note">{{ props.note }}</p>\n'), {})).toEqual(
      refused,
    );
    const rows = await html('<p data-each="row in rows">{{ row.sku }}</p>', {
      rows: [{ sku: "A" }],
    });
    expect(outcome(rows, {})).toEqual([["missing-input", "rows"]]);
    expect(outcome(rows, { rows: [{ sku: "A" }, {}] })).toEqual([["missing-input", "rows.1.sku"]]);
  });
});
