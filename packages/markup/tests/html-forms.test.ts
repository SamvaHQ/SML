import { describe, expect, it } from "@effect/vitest";

import contract from "../generated/contract.json";
import { compileTemplate } from "../src/compiler";
import type { EmailBrand } from "../src/email/brand";
import { HTML_FORMS, HTML_REFUSED, ISSUE_FORMS, PROJECT_FILES } from "../src/html/forms";
import { compileIssue } from "../src/issue";
import { render } from "../src/render";
import { checkCompatibility } from "../src/sml/compatibility";

const ENTRY = "templates/shipped/email.html";
const INPUT = {
  customer: { name: "Ada" },
  order: {
    id: "A-1",
    total: 84,
    ink: "#14532d",
    note: "Gift",
    trackingUrl: "https://example.com/t/A-1",
    items: [{ id: "pack", name: "Trail pack" }],
  },
};
const BRAND: EmailBrand = {
  slug: "fieldwork",
  css: "@theme {\n  --color-primary: #14532d;\n}",
  assets: { logoUrl: "https://cdn.example/logo.png" },
  footer: { companyName: "Fieldwork Supply" },
};

const compile = (body: string) =>
  compileTemplate({
    files: {
      [ENTRY]: `<title>Note</title>\n${body}\n`,
      "templates/shipped/examples/standard.json": JSON.stringify(INPUT),
      "components/order-card.html": "<div><h2>{{ props.title }}</h2><slot></slot></div>\n",
    },
    entry: ENTRY,
    assetBase: "https://assets.example",
    brand: BRAND,
  });

const errors = <Item extends { readonly severity: string }>(items: readonly Item[]) =>
  items.filter((item) => item.severity === "error");

describe("the forms an entry can write", () => {
  it.each(HTML_FORMS.map((entry) => [entry.form, entry.example] as const))(
    "compiles %s",
    async (_, example) => {
      const result = await compile(`<div>\n${example}\n</div>`);
      expect(errors(result.diagnostics)).toEqual([]);
      expect(result.template).toBeDefined();
    },
  );

  it.each(HTML_REFUSED.map((entry) => [entry.form, entry.example, entry.code] as const))(
    "refuses %s with its code",
    async (_, example, code) => {
      const result = await compile(`<div>\n${example}\n</div>`);
      expect(errors(result.diagnostics).map((item) => item.code)).toEqual([code]);
      expect(result.template).toBeUndefined();
    },
  );

  it.each(ISSUE_FORMS.map((entry) => [entry.form, entry.example] as const))(
    "lays an issue out with %s",
    async (form, example) => {
      const body = form === "Content" ? example : `<issue-content></issue-content>${example}`;
      const result = await compileIssue({
        entry: "issues/october.md",
        files: {
          "issues/october.md":
            "---\ntitle: October news\nslug: october\ntopic: product\ndate: 2026-10-28\n---\nProse\n",
          "layout.html": `<!doctype html>\n<html lang="en"><body>${body}</body></html>\n`,
        },
        assetBase: "https://assets.example",
      });
      expect(errors(result.diagnostics)).toEqual([]);
      const { text } = render(result.template!, {}, { target: "email" });
      expect(text).toContain("Prose");
      if (form === "Title") expect(text).toContain("October news");
      if (form === "Date") expect(text).toContain("28 October 2026");
    },
  );

  it("are what the published contract lists, with the files a project keeps", () => {
    expect(contract.project.files).toEqual(PROJECT_FILES.map(([path, note]) => ({ path, note })));
    expect(contract.html).toEqual({ forms: HTML_FORMS, refused: HTML_REFUSED });
    expect(contract.issue.tags).toEqual(ISSUE_FORMS);
  });
});

describe("the forms of a WhatsApp entry", () => {
  const WHATSAPP = "templates/shipped/whatsapp.html";
  const codes = async (parts: string) => {
    const result = await compileTemplate({
      files: {
        [WHATSAPP]: `<wa-template language="en_US" category="marketing">${parts}</wa-template>`,
        "templates/shipped/examples/standard.json": JSON.stringify({ name: "Ada" }),
      },
      entry: WHATSAPP,
      assetBase: "https://assets.example",
    });
    return errors(result.diagnostics).map((item) => item.code);
  };

  it("shows one value of a header twice", async () => {
    expect(
      await codes("<wa-header>{{ name }} {{ name }}</wa-header><wa-body>Hi</wa-body>"),
    ).toEqual([]);
  });

  it.each([
    ["a flow from the input", 'flow="{{ name }}" screen="A"', "invalid-attribute"],
    ["an action from the input", 'flow="a" action="{{ name }}" screen="A"', "invalid-attribute"],
    ["a screen from the input", 'flow="a" screen="{{ name }}"', "invalid-attribute"],
    ["a handle past 64 characters", `flow="${"a".repeat(65)}" screen="A"`, "invalid-attribute"],
    ["an unknown action", 'flow="a" action="submit" screen="A"', "invalid-attribute"],
    ["a screen that is no screen id", 'flow="a" screen="not-valid"', "invalid-attribute"],
    ["the reserved screen", 'flow="a" screen="SUCCESS"', "invalid-attribute"],
    ["an unknown attribute", 'flow="a" screen="A" extra="1"', "unknown-attribute"],
    ["no flow", 'screen="A"', "missing-attribute"],
  ])("refuses a flow button with %s", async (_, attributes, code) => {
    expect(await codes(`<wa-body>Hi</wa-body><wa-flow ${attributes}>Go</wa-flow>`)).toEqual([code]);
  });
});

describe("compatibility of an entry", () => {
  it("locates a client finding at the element that produced it", async () => {
    const result = await compile(
      '<p>Start</p>\n<p style="box-shadow: 0 0 4px #000000">Shadowed</p>',
    );
    expect(errors(result.diagnostics)).toEqual([]);
    const findings = checkCompatibility(result.template!, result.fixtures);
    const shadow = findings.find((item) => item.code === "caniemail/box-shadow");
    expect(shadow?.origins[0]).toMatchObject({ fileName: ENTRY, lineNumber: 3, columnNumber: 1 });
    expect(shadow?.fixtures).toEqual(["standard"]);
  });
});
