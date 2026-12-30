import { describe, expect, it } from "@effect/vitest";

import { checkInput, compileTemplate, inputUses } from "../src/compiler";
import { previewEmail, previewPage } from "../src/edit";
import { render, RenderError, type CompiledTemplate } from "../src/render";

const dir = "templates/notice";
const email = `${dir}/email.html`;
const schema = `${dir}/schema.json`;
const inputs = `${dir}/inputs.json`;
const preparation = `${dir}/prepare.js`;
const example = `${dir}/examples/standard.json`;
const languages = { enum: ["en", "fr"] };
const document = (lang: string, body = "<p>Notice</p>") =>
  `<html lang="${lang}"><title>Notice</title><body>${body}</body></html>`;
const compile = (
  source: string,
  input: unknown,
  files: Record<string, string> = {},
  entry = email,
) =>
  compileTemplate({
    entry,
    files: { [entry]: source, [example]: JSON.stringify(input), ...files },
    assetBase: "https://assets.example",
    tailwind: false,
  });

const build = async (...args: Parameters<typeof compile>) => {
  const result = await compile(...args);
  expect(result.diagnostics).toEqual([]);
  expect(result.template?.requires).toContain("constrained-bindings");
  const template: CompiledTemplate = JSON.parse(JSON.stringify(result.template));
  return { template, trace: result.trace! };
};

const refusesDowngrade = (template: CompiledTemplate, input: unknown) => {
  const { requires: _, ...rest } = template;
  for (const target of ["email", "web"] as const) {
    expect(() => render({ ...rest, sml: 2 }, input, { target })).toThrow(/constrained-bindings/);
    expect(() => render({ ...template, requires: ["time-zone"] }, input, { target })).toThrow(
      /constrained-bindings/,
    );
  }
};

describe("document language", () => {
  it("uses a declared enum for email, page hints and both previews", async () => {
    const source = document("{{ language }}");
    const { template, trace } = await build(
      source,
      { language: "en" },
      {
        [inputs]: JSON.stringify({ language: languages }),
      },
    );
    const input = { language: "fr" };
    expect(template.locale).toBeUndefined();
    expect(template.schema).toMatchObject({
      required: ["language"],
      properties: { language: languages },
    });
    expect(render(template, input, { target: "email" }).html).toContain('<html lang="fr"');
    expect(render(template, input, { target: "web" }).headHints.lang).toBe("fr");
    for (const preview of [previewPage, previewEmail])
      expect(preview(template, input, { trace }).html).toContain('lang="fr"');
    const range = inputUses(trace, "language")[0]!.source;
    expect(source.slice(range.start, range.end)).toBe("{{ language }}");
    expect(checkInput(template, trace, { language: "de" })).not.toEqual([]);
    for (const language of ["de", "en-US", 'fr" dir="rtl', 1, null, undefined])
      for (const target of ["email", "web"] as const)
        expect(() => render(template, { language }, { target })).toThrow(RenderError);
    refusesDowngrade(template, input);
  });

  it("projects a preparation read only by lang and follows the field's reference", async () => {
    const { template, trace } = await build(
      document("{{ view.tag }}"),
      { settings: { tag: "fr" } },
      {
        [preparation]:
          "export function prepare(input) { return { tag: input.settings.tag, unused: input.other } }",
        [schema]: JSON.stringify({
          type: "object",
          properties: {
            settings: { type: "object", properties: { tag: { $ref: "#/$defs/tag" } } },
          },
          $defs: { tag: languages },
        }),
      },
    );
    expect(template.requires).toContain("preparation");
    expect(JSON.stringify(template.prepare)).not.toContain("other");
    expect(trace.values).toContainEqual(
      expect.objectContaining({ input: "settings.tag", view: "view.tag", attribute: "lang" }),
    );
    expect(render(template, { settings: { tag: "fr" } }, { target: "web" }).headHints.lang).toBe(
      "fr",
    );
    expect(() => render(template, { settings: { tag: "de" } }, { target: "email" })).toThrow(
      /invalid-locale/,
    );
  });

  it("keeps both literal outcomes of a preparation", async () => {
    const { template } = await build(
      document("{{ view.tag }}"),
      { french: true },
      {
        [preparation]:
          'export function prepare(input) { return { tag: input.french ? "fr" : "en" } }',
      },
    );
    for (const french of [false, true])
      expect(render(template, { french }, { target: "web" }).headHints.lang).toBe(
        french ? "fr" : "en",
      );
  });

  it("refuses open or unsafe choices, mixed text, and a competing locale", async () => {
    const source = document("{{ language }}");
    const stated = { [inputs]: JSON.stringify({ language: languages }) };
    for (const [text, files, entry = email] of [
      [source, {}],
      [source, { [inputs]: JSON.stringify({ language: { enum: ["en", "xx bad"] } }) }],
      [document("{{ language }}-US"), stated],
      [source.replace("<body>", '<body lang="en">'), stated],
      [source, stated, `${dir}/email.en.html`],
      [source, { ...stated, "locales/en.json": '{"default":true,"strings":{}}' }],
    ] as const) {
      const result = await compile(text, { language: "en" }, files, entry);
      expect(result.template).toBeUndefined();
      expect(
        result.diagnostics.some((item) => ["binding-syntax", "invalid-locale"].includes(item.code)),
      ).toBe(true);
    }
  });
});

const palette = {
  ink: "#aBc",
  paper: "#ffFfFf",
  edge: "#001122",
  width: 2,
  radius: "8px",
  line: "solid",
};
const styled = `<p data-bind-style-color="ink" data-bind-style-background-color="paper"
  style="padding:5px;color:#000" data-bind-style-border-color="edge"
  data-bind-style-border-width="width" data-bind-style-border-radius="radius"
  data-bind-style-border-style="line">Notice</p>`;
const message = `<title>Notice</title><style>p { margin: 1px }</style>${styled}`;

describe("bound style declarations", () => {
  it("keeps static declarations as fallbacks and applies the bindings last", async () => {
    const { template, trace } = await build(message, palette);
    const input = { ...palette, ink: "#142A66" };
    const css =
      "color:#142A66;background-color:#ffFfFf;border-color:#001122;border-width:2px;border-radius:8px;border-style:solid";
    const html = render(template, input, { target: "email" }).html;
    expect(html).toContain("margin:1px");
    expect(html).toContain(`padding:5px;color:#000;${css}`);
    expect(html).not.toContain("data-bind");
    expect(render(template, input, { target: "web" }).headHints.styles).toContain(css);
    for (const preview of [previewPage, previewEmail])
      expect(preview(template, input, { trace }).html).toContain(css);
    expect(trace.values).toContainEqual(
      expect.objectContaining({ attribute: "style-color", input: "ink" }),
    );
    expect(inputUses(trace, "ink")).toEqual([]);
    expect(checkInput(template, trace, {})).toEqual([]);
    for (const ink of ["", null, undefined]) {
      const fallback = render(template, { ink, width: 0 }, { target: "email" }).html;
      expect(fallback).toContain("color:#000;border-width:0");
    }
    refusesDowngrade(template, input);
  });

  it("moves the bound background and border with a stretched item in email only", async () => {
    for (const layout of ["display:flex", "display:grid;grid-template-columns:1fr 1fr"]) {
      const source = `<title>Notice</title><div style="${layout}">
        <div style="flex:1;border:1px solid #ccc;background-color:#fff" data-bind-style-border-color="edge"
          data-bind-style-background-color="paper" data-bind-style-color="ink">A</div>
        <div style="flex:1">B</div></div>`;
      const { template, trace } = await build(source, palette);
      expect(template.requires).toContain("email-layout");
      const css = "border-color:#001122;background-color:#ffFfFf";
      for (const html of [
        render(template, palette, { target: "email" }).html,
        previewEmail(template, palette, { trace }).html,
      ]) {
        expect(html).toMatch(
          /<td[^>]*#ccc[^>]*border-color:#001122;background-color:#ffFfFf[^>]*>/,
        );
        expect(html.split(css)).toHaveLength(2);
        expect(html).toMatch(/<div[^>]*color:#aBc[^>]*>A/);
      }
      const fallback = render(template, {}, { target: "email" }).html;
      expect(fallback).toMatch(/<td[^>]*#ccc[^>]*#fff[^>]*>/);
      expect(render(template, palette, { target: "web" }).headHints.styles).toContain(
        css + ";color:#aBc",
      );
      expect(() =>
        render({ ...template, requires: ["email-layout"] }, palette, { target: "email" }),
      ).toThrow(/constrained-bindings/);
    }
  });

  it("paints fully bound grid cells once per row and preserves the binding source", async () => {
    const source = `<title>Notice</title><div style="display:grid;grid-template-columns:1fr 1fr">
<div data-each="row in rows" data-bind-style-background-color="row.ink" data-bind-style-border-width="row.width"
  data-bind-style-border-style="row.line" data-bind-style-border-radius="row.radius" data-bind-style-border-color="row.edge">A</div></div>`;
    const input = { rows: [palette, { ...palette, ink: "#abc123" }, { ...palette, ink: "#f00" }] };
    const { template } = await build(source, input);
    const html = render(template, input, { target: "email" }).html;
    for (const { ink } of input.rows) {
      const css = `background-color:${ink};border-width:2px;border-style:solid;border-radius:8px;border-color:#001122`;
      expect(html.split(css)).toHaveLength(2);
      expect(html).toMatch(new RegExp(`<td[^>]*${css}`));
    }
    const bad = { rows: [palette, { ...palette, ink: "red" }] };
    expect(() => render(template, bad, { target: "email" })).toThrow(
      expect.objectContaining({
        diagnostics: [
          expect.objectContaining({ code: "invalid-style-value", src: [2, 1], path: "rows.1.ink" }),
        ],
      }),
    );
  });

  it("rejects unsafe CSS, wrong types and out-of-range sizes without a validator", async () => {
    const { template } = await build(message, palette);
    for (const bad of [
      { ink: "red" },
      { ink: "#fff!important" },
      { ink: "#000\n" },
      { ink: 123 },
      { edge: "url(https://example.com)" },
      { paper: "#fff;display:none" },
      { line: "solid dashed" },
      { line: "inherit" },
      { line: ["solid"] },
      { width: -1 },
      { width: 33 },
      { width: "9em" },
      { width: Infinity },
      { radius: "257px" },
      { radius: "calc(1px + 1vw)" },
      { radius: NaN },
    ]) {
      for (const target of ["email", "web"] as const)
        expect(() => render(template, { ...palette, ...bad }, { target })).toThrow(
          /invalid-style-value/,
        );
    }
  });

  it("binds a component prop in each row and retains the origin of the read", async () => {
    const file = "components/order-item.html";
    const input = { rows: [{ shade: "#abc" }, { shade: "#123456" }] };
    const { template, trace } = await build(
      '<title>Notice</title><order-item data-each="row in rows" data-bind-ink="row.shade"></order-item>',
      input,
      { [file]: '<p data-bind-style-color="props.ink">Item</p>' },
    );
    const html = render(template, input, { target: "email" }).html;
    expect(html).toContain('color:#abc"');
    expect(html).toContain('color:#123456"');
    const read = trace.values.find((value) => value.input === "rows.*.shade");
    expect(read?.source.file).toBe(file);
    expect(read?.through?.[0]?.file).toBe(email);
    expect(() => render(template, { rows: [{ shade: "red" }] }, { target: "email" })).toThrow(
      RenderError,
    );
  });

  it("combines full contracts, prepared styles, optional values and document language", async () => {
    const input = { reference: "N1", language: "en", color: "#367aB8", size: 3, highlight: true };
    const source = document(
      "{{ language }}",
      `<p data-bind-style-color="color" data-bind-style-border-width="view.width"
      data-bind-style-border-style="view.line" data-bind-style-border-radius="view.radius">Hi</p>`,
    ).replace("<html", '<html data-input-schema="full"');
    const declared = {
      type: "object",
      additionalProperties: false,
      required: ["reference", "language", "size"],
      properties: {
        reference: { type: "string" },
        language: languages,
        highlight: { type: "boolean" },
        color: { type: "string", pattern: "^#[a-fA-F0-9]{6}$" },
        size: { type: "integer", minimum: 0, maximum: 16 },
        radius: { type: ["number", "null"], minimum: 0, maximum: 256 },
      },
    };
    const { template, trace } = await build(source, input, {
      [schema]: JSON.stringify(declared),
      [preparation]:
        'export function prepare(input) { return { width: input.size * 2, line: input.highlight ? "dashed" : "", radius: input.radius } }',
    });
    expect(template.schema).toEqual(declared);
    expect(checkInput(template, trace, input)).toEqual([]);
    const html = render(template, input, { target: "email" }).html;
    expect(html).toContain('lang="en"');
    expect(html).toContain('color:#367aB8;border-width:6px;border-style:dashed"');
    expect(() => render(template, { ...input, size: 40 }, { target: "web" })).toThrow(
      /invalid-style-value/,
    );
    expect(
      render(template, { ...input, highlight: false, radius: 12 }, { target: "email" }).html,
    ).toContain('border-width:6px;border-radius:12px"');
  });

  it("checks styles only in branches that render", async () => {
    const input = { show: false, ink: "red" };
    const { template, trace } = await build(
      '<title>Notice</title><p data-if="show" data-bind-style-color="ink">Offer</p><p>Notice</p>',
      input,
      { [inputs]: JSON.stringify({ ink: { enum: ["#abc", "red"] }, show: { type: "boolean" } }) },
    );
    expect(checkInput(template, trace, input)).toEqual([]);
    expect(render(template, input, { target: "email" }).html).not.toContain("Offer");
    expect(() => render(template, { ...input, show: true }, { target: "email" })).toThrow(
      /invalid-style-value/,
    );
  });

  it("refuses free CSS, unsupported properties, interpolation and unsafe known choices", async () => {
    for (const attribute of [
      'style="color:{{ ink }}"',
      'data-bind-style="ink"',
      'data-bind-style-background="ink"',
      'data-bind-style-width="ink"',
      'data-bind-style-color="{{ ink }}"',
      'data-bind-style-color="ink"',
    ]) {
      const result = await compile(
        `<title>Notice</title><p ${attribute}>Notice</p>`,
        { ink: "red" },
        { [inputs]: JSON.stringify({ ink: { enum: ["red"] } }) },
      );
      expect(result.template).toBeUndefined();
      expect(result.diagnostics[0]?.fix).toBeTruthy();
    }
  });
});
