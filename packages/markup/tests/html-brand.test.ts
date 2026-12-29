import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import { elementValues, previewEmail } from "../src/edit";
import type { EmailBrand } from "../src/email/brand";
import { render } from "../src/render";

const ENTRY = "templates/welcome/email.html";
const BRAND: EmailBrand = {
  slug: "acme",
  css: "",
  assets: { logoUrl: "https://assets.example/logo.png" },
  footer: { companyName: "Acme & Co.", socialLinks: [] },
};

const compile = (body: string, files: Readonly<Record<string, string>> = {}) =>
  compileTemplate({
    files: {
      [ENTRY]: `<!doctype html>
<html lang="en">
  <head><title>Hello</title></head>
  <body>${body}</body>
</html>`,
      ...files,
    },
    entry: ENTRY,
    assetBase: "https://assets.example",
    brand: BRAND,
  });
const codes = (result: Awaited<ReturnType<typeof compile>>) =>
  result.diagnostics.filter(({ severity }) => severity === "error").map(({ code }) => code);
const html = async (...input: Parameters<typeof compile>) => {
  const result = await compile(...input);
  expect(codes(result)).toEqual([]);
  return render(result.template!, result.fixtures["standard"], { target: "email" }).html;
};

const LOGO = "<brand-logo></brand-logo>";
const FOOTER = "<brand-footer></brand-footer>";

describe("the brand's tags", () => {
  it("draw the brand of the build, with their attributes", async () => {
    const shown = await html(
      `<brand-logo width="120" alt="A &amp; B" align="center" class="rounded"></brand-logo>
       <brand-footer unsubscribe-label="Opt out &amp; more" class="text-left"></brand-footer>`,
    );
    expect(shown).toContain('src="https://assets.example/logo.png"');
    expect(shown).toContain('alt="A &amp; B"');
    expect(shown).toContain('width="120"');
    expect(shown).toContain("Acme &amp; Co.");
    expect(shown).toContain("Opt out &amp; more");
    expect(shown).toContain("data-samva-footer");
  });

  it("read the input where a name is shown", async () => {
    const files = { "templates/welcome/examples/standard.json": '{ "team": "A <b>" }' };
    const shown = await html(
      '<brand-logo alt="{{ team }} team"></brand-logo><brand-footer data-bind-unsubscribe-label="team"></brand-footer>',
      files,
    );
    expect(shown).toContain('alt="A &lt;b&gt; team"');
    expect(shown).toContain(">A &lt;b&gt;</a>");
  });

  it.each([LOGO, FOOTER])("%s needs a brand", async (tag) => {
    const { template, diagnostics } = await compileTemplate({
      files: {
        [ENTRY]: `<!doctype html><html lang="en"><head><title>Hello</title></head><body>${tag}</body></html>`,
      },
      entry: ENTRY,
      assetBase: "",
    });
    expect(template).toBeUndefined();
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "brand-unavailable",
        origins: [expect.objectContaining({ fileName: ENTRY })],
      }),
    ]);
  });

  it.each(["brand-logo", "brand-footer"])(
    "give way to components/%s.html, which needs no brand",
    async (name) => {
      const files = {
        [ENTRY]: `<!doctype html><html lang="en"><head><title>Hello</title></head><body><${name} tone="warm"></${name}></body></html>`,
        [`components/${name}.html`]: "<p>Our own, {{ props.tone }}</p>",
      };
      for (const brand of [undefined, BRAND]) {
        const result = await compileTemplate({
          files,
          entry: ENTRY,
          assetBase: "https://assets.example",
          ...(brand === undefined ? {} : { brand }),
        });
        expect(codes(result)).toEqual([]);
        const shown = render(result.template!, {}, { target: "email" }).html;
        expect(shown).toContain("Our own, warm");
        expect(shown).not.toContain("Acme");
        expect(shown).not.toContain("logo.png");
      }
    },
  );

  it.each([
    ['<brand-logo src="x"></brand-logo>', "unknown-prop"],
    ["<brand-logo>Acme</brand-logo>", "invalid-slot"],
    ['<brand-footer width="3"></brand-footer>', "unknown-prop"],
    ["<brand-footer>Acme</brand-footer>", "invalid-slot"],
    ["<brand-logo>", "html-structure"],
    ["<brand-footer />", "html-structure"],
  ])("refuse %s", async (tag, code) => {
    const result = await compile(tag);
    expect(result.template).toBeUndefined();
    expect(codes(result)).toContain(code);
  });

  it("are shown once by a component, on a condition and in planned columns", async () => {
    const files = {
      "components/mail-frame.html": `<div style="display: flex; gap: 12px">${LOGO}<p style="flex: 1"><slot></slot></p></div>`,
      "templates/welcome/examples/standard.json": '{ "member": true, "name": "Ada" }',
    };
    const shown = await html(
      `<mail-frame>Hi {{ name }}</mail-frame><div data-if="member">${FOOTER}</div>`,
      files,
    );
    expect(shown.split("logo.png")).toHaveLength(2);
    expect(shown.split("data-samva-footer")).toHaveLength(2);
    expect(shown).toContain("Hi Ada");
  });

  it("are one selection each, whose origin is the tag, with the text it says", async () => {
    const files = { "templates/welcome/examples/standard.json": '{ "team": "Ada" }' };
    const body = `<p>Hi</p><brand-logo alt="{{ team }}"></brand-logo>`;
    const result = await compile(body, files);
    const preview = previewEmail(result.template!, result.fixtures["standard"], {
      trace: result.trace!,
    });
    const trace = result.trace!;
    const image = preview.selections.find(({ tag }) => tag === "img")!;
    expect(image.origins[0]?.fileName).toBe(ENTRY);
    expect(image.origins[0]?.lineNumber).toBe(4);
    expect(trace.values).toContainEqual(expect.objectContaining({ input: "team" }));
    expect(elementValues(trace, image, files)).toEqual(
      expect.arrayContaining([expect.objectContaining({ input: "team", attribute: "alt" })]),
    );
  });
});
