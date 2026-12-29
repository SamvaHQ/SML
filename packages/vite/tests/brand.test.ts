import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import type { BrandPlugin } from "@samva/markup/brand";
import { projectBrandSpecifier } from "@samva/markup/compiler";

import { buildTemplates } from "../src/build";
import type { BrandResolver } from "../src/project";
import { exportProject } from "../src/project";
import { renderTemplate } from "../src/render";
import { cleanupProjects, emailMessage, tempProject } from "./support/project";

afterEach(cleanupProjects);

const FOOTER = "<brand-footer></brand-footer>";

describe("host brand resolution", () => {
  const issue = (body: string) => ({
    "issues/samples.md": `---\ntitle: Samples\nslug: samples\ntopic: product\n---\n\n${body}\n`,
    "layout.html": "<issue-content></issue-content>",
  });

  it.each([
    ["inline code", "Try `<brand-logo>` or `<BrandLogo />`."],
    ["a fence", "```html\n<BrandLogo />\n<brand-footer>\n```"],
    ["an indented block", "Try:\n\n    <BrandLogo />"],
  ])("renders a brand tag in %s of an issue without a resolver", async (_, body) => {
    const result = await buildTemplates({ root: await tempProject(issue(body)) });
    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.files[0]?.template?.fixtures[0]?.email?.html).toContain("BrandLogo");
  });

  it.each([
    ["alone", "<BrandLogo />"],
    ["in a list", "- One\n\n    <BrandFooter />"],
    ["after an example", "    <BrandLogo />\n\n<BrandLogo />"],
  ])("fails loudly on a brand an issue shows %s without a resolver", async (_, body) => {
    const result = await buildTemplates({ root: await tempProject(issue(body)) });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "brand-unavailable",
        message: expect.stringMatching(/^The project uses a brand, .*brandResolver/),
      }),
    );
  });

  it("fails loudly on a brand import without a resolver", async () => {
    const root = await tempProject({
      "theme.css": '@import "samva:brand";',
      ...emailMessage("templates/welcome"),
    });
    const result = await buildTemplates({ root });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "brand-unavailable",
        severity: "error",
        message: expect.stringMatching(/^The project uses a brand, .*brandResolver/),
      }),
    );
  });

  it("compiles without any resolver when no brand is imported", async () => {
    const root = await tempProject(emailMessage("templates/welcome"));
    const result = await buildTemplates({ root });
    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([]);
  });

  it("compiles a project's own logo and footer without a resolver", async () => {
    const root = await tempProject({
      ...emailMessage("templates/welcome", "Hello", { body: FOOTER }),
      "components/brand-footer.html": "<p>Studio, 1 Example Street</p>\n",
    });
    const result = await buildTemplates({ root });
    expect(result.diagnostics).toEqual([]);
    expect(result.files[0]?.template?.fixtures[0]?.email?.html).toContain("1 Example Street");
  });

  it.each([
    ["an HTML email", emailMessage("templates/welcome", "Hello", { body: FOOTER })],
    [
      "a component",
      {
        ...emailMessage("templates/welcome", "Hello", { body: "<page-end></page-end>" }),
        "components/page-end.html": `${FOOTER}\n`,
      },
    ],
  ])("resolves the brand of a project that names it only by a tag in %s", async (_, files) => {
    const root = await tempProject(files);
    // A host asks what the project names before it fetches a brand.
    const brandResolver: BrandResolver = {
      resolve: async (projectFiles) => ({
        ok: true,
        brand:
          projectBrandSpecifier(projectFiles) === undefined
            ? undefined
            : {
                slug: "studio",
                css: "@theme { --color-brand: #e11d48; }",
                footer: { companyName: "Studio Parity Ltd" },
              },
        source: "studio",
        warnings: [],
      }),
    };
    const built = await buildTemplates({ root, brandResolver });
    expect(built.diagnostics).toEqual([]);
    expect(built.files[0]?.template?.fixtures[0]?.email?.html).toContain("Studio Parity Ltd");

    const unresolved = await buildTemplates({ root });
    expect(unresolved.ok).toBe(false);
    expect(unresolved.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "brand-unavailable",
        message: expect.stringMatching(/^The project uses a brand, .*brandResolver/),
      }),
    );
  });

  it("passes custom brand markers through build, render and export", async () => {
    const root = await tempProject({
      "theme.css": '@import "studio:brand";',
      ...emailMessage("templates/welcome", "Hello", {
        body: '<p class="bg-brand">Hello {{ name }}</p>\n<brand-footer></brand-footer>',
      }),
    });
    const brandPlugin: BrandPlugin = {
      specifier: "studio:brand",
      footerAttribute: "data-studio-footer",
      unsubscribeRowAttribute: "data-studio-unsubscribe",
      unsubscribeUrlPlaceholder: "{{studio.unsubscribe}}",
      noTrackAttribute: "data-studio-no-track",
    };
    const brandResolver: BrandResolver = {
      resolve: async () => ({
        ok: true,
        brand: { slug: "studio", css: "@theme { --color-brand: #e11d48; }" },
        source: "studio",
        warnings: [],
      }),
    };
    const options = { root, brandPlugin, brandResolver };
    const built = await buildTemplates(options);
    expect(built.ok).toBe(true);
    const rendered = await renderTemplate({
      ...options,
      template: "welcome-email",
      fixture: "first",
    });
    expect(rendered.ok).toBe(true);
    if (!rendered.ok) return;
    const receipt = await exportProject({ ...options, out: join(root, "out") });
    const exportedPath = receipt.templates[0]?.fixtures[0]?.html;
    expect(exportedPath).toBeDefined();
    if (exportedPath === undefined) throw new Error("Export did not write HTML");
    const exported = await readFile(join(root, "out", exportedPath), "utf8");
    for (const html of [
      built.files[0]?.template?.fixtures[0]?.email?.html,
      rendered.html,
      exported,
    ]) {
      expect(html).toContain('data-studio-footer=""');
      expect(html).toContain("data-studio-no-track");
      expect(html).toContain('href="{{studio.unsubscribe}}"');
    }
  });
});
