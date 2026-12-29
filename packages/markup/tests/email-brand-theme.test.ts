import { describe, expect, it } from "@effect/vitest";

import type { EmailBrand } from "../src/email/brand";
import type { Stylesheet } from "../src/email/css";
import { EmailCompileError, type EmailDiagnostic } from "../src/email/diagnostics";
import { projectBrandSpecifier, transformProject } from "../src/email/transform";

const options = { assetBase: "https://assets.samva.test/brand" } as const;

const STARTER = `@theme {
  --color-primary: #4f46e5;
  --color-surface: #f4f4f5;
  --font-sans: Helvetica, sans-serif;
}`;

const BRAND: EmailBrand = {
  slug: "acme",
  css: `@font-face {
  font-family: "Acme Sans";
  src: url("https://cdn.acme.test/acme-sans.woff2") format("woff2");
}
@theme {
  --color-primary: #e11d48;
  --color-accent: #0ea5e9;
  --font-sans: "Acme Sans", Helvetica, sans-serif;
}
@media (prefers-color-scheme: dark) {
  @theme {
    --color-primary: #fb7185;
  }
}`,
};

/** The compiled Tailwind sheet, which a project using any utility always has. */
const registered = (sheet: Stylesheet | undefined): Stylesheet => {
  expect(sheet).toBeDefined();
  return sheet as Stylesheet;
};

const refusal = async (run: () => Promise<unknown>): Promise<readonly EmailDiagnostic[]> => {
  const error = await run().then(
    () => undefined,
    (cause: unknown) => cause,
  );
  expect(error).toBeInstanceOf(EmailCompileError);
  return (error as EmailCompileError).diagnostics;
};

describe("theme imports", () => {
  it("layers the starter, then the brand, then the project's own overrides", async () => {
    const theme = `@import "./starter.css";\n@import "samva:brand";\n@theme {\n  --color-accent: #111111;\n}`;
    const project = await transformProject(
      {
        "theme.css": theme,
        "starter.css": STARTER,
      },
      {
        ...options,
        tailwind: {
          css: theme,
          safelist: ["bg-primary", "text-accent", "bg-surface", "font-sans"],
        },
        brand: BRAND,
      },
    );
    expect(project.diagnostics).toEqual([]);
    const sheet = registered(project.tailwindSheet);
    // The brand beats the starter; the project beats the brand.
    expect(sheet.variables["--color-primary"]).toBe("#e11d48");
    expect(sheet.variables["--color-accent"]).toBe("#111111");
    // Where the brand is silent, the starter still applies.
    expect(sheet.variables["--color-surface"]).toBe("#f4f4f5");
    // The brand's dark-mode @theme is the dark value of the same variable; a color
    // the project sets without a dark value holds in dark mode too.
    expect(sheet.darkVariables["--color-primary"]).toBe("#fb7185");
    expect(sheet.darkVariables["--color-accent"]).toBe("#111111");
    expect(sheet.darkVariables["--color-surface"]).toBe("#f4f4f5");
    expect(sheet.fontFaces.map((face) => face.family)).toEqual(["Acme Sans"]);
    expect(sheet.fontFaces[0]?.css).toContain("https://cdn.acme.test/acme-sans.woff2");
    // The theme file's own parse does not report the imports Tailwind resolved.
    expect(project.stylesheets.has("theme.css")).toBe(true);
  });

  it("gives a template the contrast foreground when the brand leaves it out", async () => {
    const theme = `@import "samva:brand";`;
    const project = await transformProject(
      { "theme.css": theme },
      {
        ...options,
        tailwind: { css: theme, safelist: ["bg-primary", "text-primary-foreground"] },
        brand: BRAND,
      },
    );
    expect(project.diagnostics).toEqual([]);
    const sheet = registered(project.tailwindSheet);
    // #e11d48 carries white text; the dark brand #fb7185 carries black.
    expect(sheet.variables["--color-primary-foreground"]).toBe("#ffffff");
    expect(sheet.darkVariables["--color-primary-foreground"]).toBe("#000000");
  });

  it("compiles a theme's fonts when no utility class is in use", async () => {
    const theme = `@import "samva:brand";`;
    const project = await transformProject(
      { "theme.css": theme },
      { ...options, tailwind: { css: theme }, brand: BRAND },
    );
    const sheet = registered(project.tailwindSheet);
    expect(sheet.fontFaces.map((face) => face.family)).toEqual(["Acme Sans"]);
  });

  it("resolves a named brand and a stylesheet in a subdirectory", async () => {
    const theme = `@import "./styles/starter.css";\n@import "samva:brand/acme";`;
    const project = await transformProject(
      {
        "theme.css": theme,
        "styles/starter.css": `@import "./tokens.css";`,
        "styles/tokens.css": STARTER,
      },
      { ...options, tailwind: { css: theme, safelist: ["bg-surface"] }, brand: BRAND },
    );
    expect(registered(project.tailwindSheet).variables["--color-surface"]).toBe("#f4f4f5");
  });

  it("refuses any other import with the file and line that asked for it", async () => {
    const theme = `@theme { --color-a: #000; }\n@import "tailwindcss";`;
    const diagnostics = await refusal(() =>
      transformProject({ "theme.css": theme }, { ...options, tailwind: { css: theme } }),
    );
    expect(diagnostics.map((finding) => [finding.code, finding.origins[0]])).toEqual([
      ["css-import-unresolved", { fileName: "theme.css", lineNumber: 2, columnNumber: 1 }],
    ]);
  });

  it("refuses an import that names no project stylesheet", async () => {
    const theme = `@import "./missing.css";`;
    const diagnostics = await refusal(() =>
      transformProject({ "theme.css": theme }, { ...options, tailwind: { css: theme } }),
    );
    expect(diagnostics[0]?.message).toContain("names no stylesheet in the project");
  });

  it("refuses a brand import the build has no brand for", async () => {
    const theme = `@import "samva:brand";`;
    const diagnostics = await refusal(() =>
      transformProject({ "theme.css": theme }, { ...options, tailwind: { css: theme } }),
    );
    expect(diagnostics.map((finding) => finding.code)).toEqual(["brand-unavailable"]);
  });

  it("refuses a named brand the build did not resolve", async () => {
    const theme = `@import "samva:brand/other";`;
    const diagnostics = await refusal(() =>
      transformProject(
        { "theme.css": theme },
        { ...options, tailwind: { css: theme }, brand: BRAND },
      ),
    );
    expect(diagnostics[0]?.message).toContain("resolved brand acme");
  });

  it("refuses a brand theme outside the brand grammar, located in samva:brand", async () => {
    const theme = `@import "samva:brand";`;
    const diagnostics = await refusal(() =>
      transformProject(
        { "theme.css": theme },
        {
          ...options,
          tailwind: { css: theme },
          brand: { slug: "acme", css: "@theme {\n  --color-a: #000;\n}\n.card { color: red; }" },
        },
      ),
    );
    expect(diagnostics.map((finding) => [finding.code, finding.origins[0]?.lineNumber])).toEqual([
      ["brand-css-unsupported", 4],
    ]);
  });

  it("refuses two different brands in one project", async () => {
    const theme = `@import "samva:brand";\n@import "./more.css";`;
    const diagnostics = await refusal(() =>
      transformProject(
        {
          "theme.css": theme,
          "more.css": `@import "samva:brand/acme";`,
        },
        { ...options, tailwind: { css: theme }, brand: BRAND },
      ),
    );
    expect(diagnostics.map((finding) => finding.code)).toEqual(["brand-import-conflict"]);
  });
});

describe("the brand a project imports", () => {
  it("names the brand from the theme or a tag that shows it, for the host to fetch", () => {
    expect(projectBrandSpecifier({ "theme.css": "@theme { --color-a: #000; }" })).toBeUndefined();
    expect(
      projectBrandSpecifier({
        "theme.css": `@import "./starter.css";\n@import "samva:brand/acme";`,
        "starter.css": "",
      }),
    ).toBe("samva:brand/acme");
    for (const files of [
      { "templates/a/email.html": "<brand-footer></brand-footer>" },
      { "components/sign-off.html": '<brand-logo width="96"></brand-logo>' },
      { "issues/news.md": "<BrandFooter />" },
    ])
      expect(projectBrandSpecifier(files)).toBe("samva:brand");
  });

  it("asks for no brand when the project draws its own or only mentions the tag", () => {
    const uses = { "templates/a/email.html": "<brand-logo></brand-logo>" };
    expect(
      projectBrandSpecifier({ ...uses, "components/brand-logo.html": "<b>Fieldwork</b>" }),
    ).toBeUndefined();
    expect(
      projectBrandSpecifier({
        "components/page-end.html": "<!-- or\n<brand-footer></brand-footer> -->",
      }),
    ).toBeUndefined();
    // One component of its own does not stand in for the other.
    expect(
      projectBrandSpecifier({
        "templates/a/email.html": "<brand-logo></brand-logo><brand-footer></brand-footer>",
        "components/brand-logo.html": "<b>Fieldwork</b>",
      }),
    ).toBe("samva:brand");
  });
});
