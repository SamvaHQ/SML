import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { render } from "@samva/markup/render";

import { buildTemplates } from "../src/build";
import { runCli } from "../src/cli";
import { EditorFileStore } from "../src/editor-store";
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

const layout = `<!doctype html>
<html><head><title>Layout</title></head><body><section><issue-content></issue-content></section></body></html>
`;
/** A plain email of a project, under its own heading. */
const ORDINARY = "<title>Ordinary</title>\n<p>Ordinary template</p>\n";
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
      "layout.html": layout.replace("<section>", "<section><p>From the editor</p>"),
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
    const store = new EditorFileStore({ root });
    await store.catalog();
    expect(
      await store.editProject("templates/note/email.html", { action: "plan", edit }),
    ).toMatchObject({ ok: true, templates: planned.ok ? planned.templates : [] });
    const affected = {
      id: "first",
      entryPath: "issues/first.md",
      examples: [{ name: "standard", changes: [{ part: "appearance" }] }],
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

  it("does not take a root layout for a message when the project has no issues", async () => {
    const root = await tempProject({
      "layout.html": layout,
      "templates/note/email.html": ORDINARY,
    });
    const project = await loadProject({ root, dir: "." });
    expect(project.diagnostics).toEqual([]);
    expect(project.catalog.templates.map((entry) => entry.entryPath)).toEqual([
      "templates/note/email.html",
    ]);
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
      const otherDirectory = directory === "templates" ? "emails" : "templates";
      const layoutPath = `${directory}/newsletter/email.html`;
      const ordinaryPath = `${directory}/ordinary/email.html`;
      const root = await tempProject({
        [layoutPath]: "<section><issue-content></issue-content></section>",
        [ordinaryPath]: ORDINARY,
        [`${otherDirectory}/newsletter/email.html`]: ORDINARY,
        "issues/first.md": issue("first", "First story"),
      });
      const issueLayout =
        path === "absolute"
          ? join(root, layoutPath)
          : path === "normalized"
            ? `./${directory}/nested/../newsletter/email.html`
            : layoutPath;
      const options = { root, issueLayout, ...(explicitDir ? { dir: directory } : {}) };
      const templatePaths = [
        ordinaryPath,
        ...(explicitDir ? [] : [`${otherDirectory}/newsletter/email.html`]),
      ].sort();
      const project = await loadProject(options);
      expect(project.diagnostics).toEqual([]);
      expect(project.catalog.failures).toEqual([]);
      expect(project.catalog.templates.map((entry) => entry.entryPath).sort()).toEqual(
        templatePaths,
      );
      expect(project.catalog.issues.map((entry) => entry.entryPath)).toEqual(["issues/first.md"]);

      const selected = await loadProject(options, [layoutPath, "issues/first.md"]);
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
        fixture: "standard",
      });
      expect(renderedIssue.ok).toBe(true);
      if (renderedIssue.ok) {
        expect(renderedIssue.subject).toBe("first news");
        expect(renderedIssue.html).toContain("First story");
      }
      const renderedTemplate = await renderTemplate({
        ...options,
        template: ordinaryPath,
        fixture: "standard",
      });
      expect(renderedTemplate.ok).toBe(true);
      if (renderedTemplate.ok) expect(renderedTemplate.html).toContain("Ordinary template");
    },
  );

  it("discovers issues by path separately from registered templates, using a configured layout", async () => {
    const root = await tempProject({
      "shell/newsletter.html": layout,
      "issues/first.md": issue("first", "First story"),
      "issues/second.md": issue("second", "Second story"),
      "issues/broken.md": issue("broken", "<Script />"),
      "ignored.md": issue("ignored", "Ignored"),
      "issues/.hidden.md": issue("hidden", "Hidden"),
    });
    const project = await loadProject({ root, issueLayout: "shell/newsletter.html" });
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
    // Neither the layout nor the issue reads an input, so no example is written for it.
    const root = await tempProject({
      "layout.html": layout,
      "issues/first.md": issue("first", "First story"),
    });
    const result = await renderTemplate({ root, template: "issues/first.md", fixture: "standard" });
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
    expect(exported.templates[0]?.fixtures[0]?.html).toBe("issues/first/standard.html");
    expect(await readFile(join(root, "export/issues/first/standard.html"), "utf8")).toContain(
      "First story",
    );
  });

  it("compares a template and an issue with the same name and pairs their own captures", async () => {
    const entry = "templates/note/email.html";
    const root = await tempProject({
      "sml.json": '{"profile":"html"}',
      [entry]: "<title>Update</title><h1>Tomorrow</h1>",
      "templates/note/examples/standard.json": "{}",
      "layout.html": layout,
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
            `${side}/${folder}/note-email/standard.html`,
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

  it("takes an issue's example inputs from beside its layout", async () => {
    const root = await tempProject({
      "shell/newsletter.html": layout.replace("<section>", "<section><p>For {{ club }}</p>"),
      "shell/examples/standard.json": '{ "club": "Alder Ramblers" }\n',
      "issues/first.md": issue("first", "First story"),
    });
    const options = { root, issueLayout: "shell/newsletter.html" };
    const rendered = await renderTemplate({ ...options, template: "first", fixture: "standard" });
    expect(rendered.ok).toBe(true);
    if (rendered.ok) expect(rendered.html).toContain("For Alder Ramblers");
    const build = await buildTemplates(options);
    expect(build.diagnostics).toEqual([]);
    expect(build.files[0]?.template?.fixtures.map((fixture) => fixture.name)).toEqual(["standard"]);
  });

  it("keeps issue slug conflicts separate from template identity", async () => {
    const root = await tempProject({
      "sml.json": '{ "ids": { "templates/same/email.html": "same" } }\n',
      "layout.html": layout,
      "templates/same/email.html": ORDINARY,
      "issues/first.md": issue("same", "First"),
      "issues/second.md": issue("same", "Second"),
    });
    const result = await renderTemplate({ root, template: "same", fixture: "standard" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.html).toContain("Ordinary template");
  });

  it("rejects duplicate slugs and reports a missing layout against the issue", async () => {
    const root = await tempProject({
      "layout.html": layout,
      "issues/first.md": issue("same", "First"),
      "issues/second.md": issue("same", "Second"),
    });
    expect(
      (await loadProject({ root })).diagnostics.some(
        (item) => item.code === "duplicate-issue-slug",
      ),
    ).toBe(true);
    const rendered = await renderTemplate({ root, template: "same", fixture: "standard" });
    expect(rendered.ok).toBe(false);
    const noLayout = await tempProject({ "issues/first.md": issue("first", "First") });
    expect((await loadProject({ root: noLayout })).catalog.failures[0]?.diagnostics[0]?.code).toBe(
      "issue-layout",
    );
  });
});
