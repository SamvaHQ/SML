/* oxlint-disable samva/no-try-catch-or-throw -- The helper observes the RenderError of a refused input. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";

import type { CompiledTemplate } from "../src/compiled-template";
import { compileTemplate } from "../src/compiler";
import { render, RenderError } from "../src/render";

// One rule for every template: a field the schema requires must be there to be shown, and
// a condition may ask whether it is.

const compiled = async (files: Record<string, string>, entry: string) => {
  const result = await compileTemplate({ files, entry, assetBase: "https://assets.example" });
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  return result.template!;
};

/** A compiled template frozen at version 2, whose schema requires all it reads. */
const version2 = (name: string): CompiledTemplate =>
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, "fixtures/compiled-templates", `static-missing-${name}.golden`),
      "utf8",
    ),
  ).template;

const html = (body: string, example: unknown, components: Record<string, string> = {}) =>
  compiled(
    {
      "templates/greeting/email.html": `<title>Hello</title>\n${body}\n`,
      "templates/greeting/examples/standard.json": JSON.stringify(example),
      ...components,
    },
    "templates/greeting/email.html",
  );

const outcome = (template: CompiledTemplate, input: unknown): unknown => {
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

describe("a version 2 template", () => {
  it("shows what a condition on a missing field chooses", () => {
    const chosen = version2("chosen");
    expect(outcome(chosen, {})).toBe("Hi there");
    expect(outcome(chosen, { name: "Ada" })).toBe("Hi Ada");

    const guarded = version2("guarded");
    expect(outcome(guarded, {})).toBe("Standard\n\nEnd");
    expect(outcome(guarded, { name: "VIP" })).toBe("End");

    expect(outcome(version2("fallback"), {})).toBe("Hi there");
    expect(outcome(version2("styled"), {})).toBe("Hi");
  });

  it("refuses to show a missing field", () => {
    for (const [name, path] of [
      ["text", "name"],
      ["template-string", "name"],
      ["href", "url"],
      ["formatter", "total"],
      ["rows", "items"],
      ["length", "items"],
      ["branch", "name"],
      ["guarded-branch", "name"],
      ["subject", "name"],
    ] as const)
      expect([name, outcome(version2(name), {})]).toEqual([name, [["missing-input", path]]]);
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
