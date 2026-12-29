import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { render } from "@samva/markup/render";

import { buildTemplates } from "../src/build";
import { runCli } from "../src/cli";
import {
  compareExports,
  editHistory,
  editProject,
  exportProject,
  loadProject,
  undoProjectEdit,
} from "../src/project";
import { renderTemplate } from "../src/render";
import { cleanupProjects, LOGO, tempProject } from "./support/project";

afterEach(cleanupProjects);

const layout = `
import { defineTemplate } from "@samva/markup";
import { jsonSchema } from "@samva/markup/input-schema";
import { Email, Section, IssueContent } from "@samva/markup/email";
export default defineTemplate({ id: "newsletter-layout", schema: jsonSchema({ type: "object", properties: {}, additionalProperties: false }), fixtures: { default: {} }, email: { subject: () => "Layout", body: () => <Email><Section><IssueContent /></Section></Email> } });
`;
const issue = (slug: string, prose: string) =>
  `---\ntitle: ${slug} news\nslug: ${slug}\ntopic: product\n---\n# ${slug}\n\n${prose}\n`;

describe("Markdown issue projects", () => {
  it("checks and reports a shared theme change that only alters the newsletter", async () => {
    const theme =
      "@theme { --color-ink: #1b1d1c; }\np { color: var(--color-ink); background-color: #ffffff; }\n";
    const root = await tempProject({
      "sml.json": '{"profile":"html"}',
      "theme.css": theme,
      "templates/note/email.html": "<title>Update</title><h1>Tomorrow</h1>",
      "templates/note/examples/usual.json": "{}",
      "layout.tsx": layout.replace("<Section>", "<Section><p>From the editor</p>"),
      "issues/first.md": issue("first", "First story"),
    });
    const { catalog } = await loadProject({ root });
    const start = theme.indexOf("#1b1d1c");
    const ink = (after: string) => ({
      template: "note-email",
      revision: catalog.templates[0]!.trace!.revision,
      file: "theme.css",
      replacements: [{ start, end: start + 7, before: "#1b1d1c", after }],
    });
    for (const dryRun of [true, false]) {
      const result = await editProject({ root }, ink("#ffffff"), { dryRun });
      expect(result).toMatchObject({ ok: false, kind: "refused" });
      expect(result.ok ? [] : result.diagnostics.map((item) => item.code)).toContain(
        "email-contrast",
      );
    }
    expect(await readFile(join(root, "theme.css"), "utf8")).toBe(theme);
    expect((await editHistory({ root })).undo).toBeUndefined();

    const edit = ink("#123456");
    const planned = await editProject({ root }, edit, { dryRun: true });
    const affected = {
      id: "first",
      entryPath: "issues/first.md",
      examples: [{ name: "default", changes: [{ part: "appearance" }] }],
    };
    expect(planned).toMatchObject({
      ok: true,
      templates: [affected, { id: "note-email", examples: [] }],
    });
    expect(await editProject({ root }, edit)).toEqual({ ...planned, written: true });
    expect(await undoProjectEdit({ root })).toMatchObject({
      ok: true,
      templates: [affected, { id: "note-email", examples: [] }],
    });
    expect(await readFile(join(root, "theme.css"), "utf8")).toBe(theme);
  });

  it("keeps an ordinary root layout entry when the project has no issues or selected issue layout", async () => {
    const ordinary = layout.replace("<IssueContent />", "<p>Ordinary template</p>");
    const root = await tempProject({ "layout.tsx": ordinary });
    const project = await loadProject({ root, dir: "." });
    expect(project.catalog.templates.map((entry) => entry.entryPath)).toEqual(["layout.tsx"]);
    expect(project.catalog.failures).toEqual([]);
  });
  it.each([
    { directory: "templates", explicitDir: false, path: "relative" },
    { directory: "emails", explicitDir: false, path: "relative" },
    { directory: "templates", explicitDir: true, path: "relative" },
    { directory: "emails", explicitDir: true, path: "relative" },
    { directory: "templates", explicitDir: false, path: "normalized" },
    { directory: "emails", explicitDir: true, path: "absolute" },
  ])(
    "keeps the selected $directory layout separate (explicit dir: $explicitDir, $path path)",
    async ({ directory, explicitDir, path }) => {
      const ordinary = layout
        .replace('id: "newsletter-layout"', 'id: "ordinary"')
        .replace("<IssueContent />", "<p>Ordinary template</p>");
      const otherDirectory = directory === "templates" ? "emails" : "templates";
      const root = await tempProject({
        [`${directory}/layout.tsx`]: layout,
        [`${directory}/ordinary.tsx`]: ordinary,
        [`${otherDirectory}/layout.tsx`]: ordinary.replace('id: "ordinary"', 'id: "other"'),
        "issues/first.md": issue("first", "First story"),
      });
      const issueLayout =
        path === "absolute"
          ? join(root, directory, "layout.tsx")
          : path === "normalized"
            ? `./${directory}/nested/../layout.tsx`
            : `${directory}/layout.tsx`;
      const options = { root, issueLayout, ...(explicitDir ? { dir: directory } : {}) };
      const templatePaths = [
        `${directory}/ordinary.tsx`,
        ...(explicitDir ? [] : [`${otherDirectory}/layout.tsx`]),
      ].sort();
      const project = await loadProject(options);
      expect(project.diagnostics).toEqual([]);
      expect(project.catalog.failures).toEqual([]);
      expect(project.catalog.templates.map((entry) => entry.entryPath).sort()).toEqual(
        templatePaths,
      );
      expect(project.catalog.issues.map((entry) => entry.entryPath)).toEqual(["issues/first.md"]);

      const selected = await loadProject(options, [`${directory}/layout.tsx`, "issues/first.md"]);
      expect(selected.catalog.templates).toEqual([]);
      expect(selected.catalog.failures).toEqual([]);
      expect(selected.catalog.issues.map((entry) => entry.entryPath)).toEqual(["issues/first.md"]);

      const build = await buildTemplates(options);
      expect(build.ok).toBe(true);
      expect(build.files.map((entry) => entry.id)).toEqual(
        [...templatePaths, "issues/first.md"].sort(),
      );

      const renderedIssue = await renderTemplate({
        ...options,
        template: "first",
        fixture: "default",
      });
      expect(renderedIssue.ok).toBe(true);
      if (renderedIssue.ok) expect(renderedIssue.html).toContain("First story");
      const renderedTemplate = await renderTemplate({
        ...options,
        template: `${directory}/ordinary.tsx`,
        fixture: "default",
      });
      expect(renderedTemplate.ok).toBe(true);
      if (renderedTemplate.ok) expect(renderedTemplate.html).toContain("Ordinary template");
    },
  );

  it("discovers issues by path separately from registered templates, using a configured layout", async () => {
    const root = await tempProject({
      "shell/newsletter.tsx": layout,
      "issues/first.md": issue("first", "First story"),
      "issues/second.md": issue("second", "Second story"),
      "issues/broken.md": issue("broken", "<Script />"),
      "ignored.md": issue("ignored", "Ignored"),
      "issues/.hidden.md": issue("hidden", "Hidden"),
    });
    const project = await loadProject({ root, issueLayout: "shell/newsletter.tsx" });
    expect(project.catalog.templates).toEqual([]);
    expect(project.catalog.issues.map((entry) => entry.entryPath)).toEqual([
      "issues/first.md",
      "issues/second.md",
    ]);
    expect(project.catalog.failures.map((entry) => entry.entryPath)).toEqual(["issues/broken.md"]);
    expect(project.files["issues/first.md"]).toContain("First story");
    const first = project.catalog.issues[0]!;
    expect(render(first.compiled, first.fixtures.default, { target: "web" }).html).toContain(
      "First story",
    );
    expect(first.frontmatter.topic).toBe("product");
  });

  it("renders, builds and exports a Markdown issue through the normal project boundaries", async () => {
    const root = await tempProject({
      "layout.tsx": layout,
      "issues/first.md": issue("first", "First story"),
    });
    const result = await renderTemplate({ root, template: "issues/first.md", fixture: "default" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.subject).toBe("first news");
      expect(result.html).toContain("First story");
    }
    const build = await buildTemplates({ root });
    expect(build.files.map(({ id, kind }) => ({ id, kind }))).toEqual([
      { id: "issues/first.md", kind: "md" },
    ]);
    expect(build.files[0]?.template?.fixtures[0]?.email?.html).toContain("First story");
    const exported = await exportProject({ root, out: join(root, "export") });
    expect(exported.templates[0]?.fixtures[0]?.html).toBe("issues/first/default.html");
    expect(await readFile(join(root, "export/issues/first/default.html"), "utf8")).toContain(
      "First story",
    );
  });

  it("compares a template and an issue with the same name and pairs their own captures", async () => {
    const entry = "templates/note/email.html";
    const root = await tempProject({
      "sml.json": '{"profile":"html"}',
      [entry]: "<title>Update</title><h1>Tomorrow</h1>",
      "templates/note/examples/default.json": "{}",
      "layout.tsx": layout,
      "issues/first.md": issue("note-email", "First story"),
      "shot.png": LOGO,
    });
    const save = async (side: string) => {
      const out = join(root, side);
      await exportProject({ root, out });
      const capture = (folder: string) =>
        runCli(
          [
            "capture",
            `${side}/${folder}/note-email/default.html`,
            "--image",
            "shot.png",
            "--kind",
            "synthetic",
            "--client",
            "Example",
            "--platform",
            "Web",
            "--viewport",
            "600x900",
          ],
          root,
          { out: () => {}, err: (error) => expect.fail(error) },
        );
      expect(await capture("templates")).toBe(0);
      expect(await capture("issues")).toBe(0);
      return out;
    };
    const before = await save("before");
    await writeFile(join(root, entry), "<title>Update</title><h1>Tonight</h1>");
    await rename(join(root, "issues/first.md"), join(root, "issues/moved.md"));
    const after = await save("after");
    const report = await compareExports(before, after);
    if ("missing" in report) return expect.fail(report.missing);
    const pair = (from: string, to: string) => [
      { before: { message: { entry: from } }, after: { message: { entry: to } } },
    ];
    expect(report.messages).toHaveLength(2);
    expect(report.diagnostics).toEqual([]);
    expect(report.messages.find((message) => message.entry === entry)).toMatchObject({
      status: "changed",
      captures: pair(entry, entry),
    });
    expect(report.messages.find((message) => message.entry === "issues/moved.md")).toMatchObject({
      status: "same",
      captures: pair("issues/first.md", "issues/moved.md"),
    });
  });

  it("keeps issue slug conflicts separate from template identity", async () => {
    const ordinary = layout
      .replace('id: "newsletter-layout"', 'id: "same"')
      .replace("<IssueContent />", "<p>Ordinary template</p>");
    const root = await tempProject({
      "layout.tsx": layout,
      "templates/same.tsx": ordinary,
      "issues/first.md": issue("same", "First"),
      "issues/second.md": issue("same", "Second"),
    });
    const result = await renderTemplate({ root, template: "same", fixture: "default" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.html).toContain("Ordinary template");
  });

  it("rejects duplicate slugs and reports a missing layout against the issue", async () => {
    const root = await tempProject({
      "layout.tsx": layout,
      "issues/first.md": issue("same", "First"),
      "issues/second.md": issue("same", "Second"),
    });
    expect(
      (await loadProject({ root })).diagnostics.some(
        (item) => item.code === "duplicate-issue-slug",
      ),
    ).toBe(true);
    const rendered = await renderTemplate({ root, template: "same", fixture: "default" });
    expect(rendered.ok).toBe(false);
    const noLayout = await tempProject({ "issues/first.md": issue("first", "First") });
    expect((await loadProject({ root: noLayout })).catalog.failures[0]?.diagnostics[0]?.code).toBe(
      "issue-layout",
    );
  });
});
