import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { DIAGNOSTIC_CODES } from "@samva/markup/diagnostics";

import { buildTemplates } from "../src/build";
import { runCli } from "../src/cli";
import { EditorFileStore } from "../src/editor-store";
import { exportProject, loadProject } from "../src/project";
import { renderChannel, renderTemplate } from "../src/render";
import { cleanupProjects, htmlProject, LEGACY_TEMPLATE, tempProject } from "./support/project";

// A project that still holds a TSX template hears so from every command and surface, as an error
// with the steps that convert it, and never as an empty project.

afterEach(cleanupProjects);

const TSX = "templates/welcome.tsx";
const LEGACY = {
  code: "legacy-tsx-template",
  severity: "error",
  upgrade: DIAGNOSTIC_CODES["legacy-tsx-template"].upgrade,
};

const run = async (root: string, ...argv: readonly string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, root, {
    out: (text) => void out.push(text),
    err: (text) => void err.push(text),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
};

const codes = (items: readonly { readonly code: string }[]) => items.map((item) => item.code);

/** The files the TSX findings of a list are about, one for each finding. */
const legacyFiles = (
  items: readonly {
    readonly code: string;
    readonly origins: readonly { readonly fileName: string }[];
  }[],
) =>
  items
    .filter((item) => item.code === "legacy-tsx-template")
    .map((item) => item.origins[0]?.fileName);

describe("a project of TSX templates only", () => {
  it.each([
    ["a named import", 'import { defineTemplate } from "@samva/markup";\ndefineTemplate({});\n'],
    [
      "an aliased import",
      'import { defineTemplate as template } from "@samva/markup";\nexport default template({});\n',
    ],
    [
      "a namespace import",
      'import * as sml from "@samva/markup";\nexport default sml.defineTemplate({});\n',
    ],
    [
      "the older defineEmail",
      'import { defineEmail } from "@samva/markup";\nexport default defineEmail({});\n',
    ],
  ])("reports a template that takes %s", async (_, source) => {
    const built = await buildTemplates({ root: await tempProject({ [TSX]: source }) });
    expect(built.ok).toBe(false);
    expect(built.files).toEqual([]);
    expect(built.diagnostics).toEqual([expect.objectContaining(LEGACY)]);
    expect(legacyFiles(built.diagnostics)).toEqual([TSX]);
  });

  it.each(["emails/welcome.tsx", "templates/nested/welcome.jsx"])("reports %s", async (path) => {
    const { diagnostics } = await loadProject({
      root: await tempProject({ [path]: LEGACY_TEMPLATE }),
    });
    expect(legacyFiles(diagnostics)).toEqual([path]);
  });

  it("is reported by sml check, with no word of missing templates", async () => {
    const root = await tempProject({ [TSX]: LEGACY_TEMPLATE });
    for (const names of [[], ["welcome"], [TSX]]) {
      const result = await run(root, "check", ...names, "--json");
      const answered = JSON.parse(result.out);
      expect(result.code).not.toBe(0);
      expect(codes(answered.findings)).toEqual(["legacy-tsx-template"]);
      expect(Object.keys(answered.upgrades)).toEqual(["legacy-tsx-template"]);
    }
    const text = await run(root, "check");
    expect(`${text.out}\n${text.err}`).toContain("legacy-tsx-template");
    expect(`${text.out}\n${text.err}`).not.toContain("no-template");
  });

  it.each([
    ["build"],
    ["inspect", "welcome"],
    ["types", "welcome"],
    ["contract", "welcome"],
    ["edit", "welcome", "--replace", "Hi", "--with", "Hello"],
  ])("is reported by sml %s", async (...argv) => {
    const root = await tempProject({ [TSX]: LEGACY_TEMPLATE });
    const result = await run(root, ...argv);
    expect(result.code).not.toBe(0);
    const said = `${result.out}\n${result.err}`;
    expect(said).toContain("legacy-tsx-template");
    expect(said).not.toContain("unknown-template");
    expect(said).not.toContain("no-template");
  });

  it("is reported by a render, by id or by file, in every channel", async () => {
    const root = await tempProject({ [TSX]: LEGACY_TEMPLATE });
    for (const template of ["welcome", TSX, `./${TSX}`]) {
      const email = await renderTemplate({ root, template, fixture: "default" });
      expect(!email.ok && codes(email.diagnostics)).toEqual(["legacy-tsx-template"]);
      const sms = await renderChannel({ root, template, fixture: "default", channel: "sms" });
      expect(!sms.ok && codes(sms.diagnostics)).toEqual(["legacy-tsx-template"]);
    }
  });

  it("is reported by an export", async () => {
    const root = await tempProject({ [TSX]: LEGACY_TEMPLATE });
    const receipt = await exportProject({ root, out: join(root, "out") });
    expect(receipt.diagnostics).toEqual([expect.objectContaining(LEGACY)]);
  });

  it("is reported in the editor's catalog", async () => {
    const root = await tempProject({ [TSX]: LEGACY_TEMPLATE });
    const catalog = await new EditorFileStore({ root }).catalog();
    expect(catalog.templates).toEqual([]);
    expect(catalog.diagnostics).toEqual([expect.objectContaining({ file: TSX, ...LEGACY })]);
  });
});

describe("a project with TSX templates beside HTML messages", () => {
  const mixed = () => tempProject(htmlProject({ [TSX]: LEGACY_TEMPLATE }));

  it("reports each TSX file once and compiles and renders the messages", async () => {
    const root = await mixed();
    const built = await buildTemplates({ root });
    expect(built.ok).toBe(false);
    expect(legacyFiles(built.diagnostics)).toEqual([TSX]);
    expect(built.files.map((file) => [file.id, file.ok])).toEqual([
      ["templates/notice/email.html", true],
      ["templates/parcel/email.html", true],
      ["templates/parcel/sms.txt", true],
      ["templates/parcel/whatsapp.html", true],
    ]);
    const rendered = await renderTemplate({ root, template: "parcel-email", fixture: "usual" });
    expect(rendered.ok && rendered.html).toContain("Hello, Ada.");
    const sms = await renderChannel({
      root,
      template: "templates/parcel/sms.txt",
      fixture: "usual",
      channel: "sms",
    });
    expect(sms).toMatchObject({ ok: true, text: "Parcel P-1 moved." });
  });

  it("fails sml check for the TSX file alone", async () => {
    const result = await run(await mixed(), "check", "--json");
    const answered = JSON.parse(result.out);
    expect(result.code).toBe(1);
    expect(codes(answered.findings)).toEqual(["legacy-tsx-template"]);
    expect(answered.templates.map((template: { ok: boolean }) => template.ok)).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  it("lists the messages in the editor beside the finding", async () => {
    const catalog = await new EditorFileStore({ root: await mixed() }).catalog();
    expect(catalog.templates).toHaveLength(4);
    expect(catalog.diagnostics).toEqual([expect.objectContaining({ file: TSX, ...LEGACY })]);
  });

  it("says so for a TSX file asked for by name", async () => {
    const root = await mixed();
    const rendered = await renderTemplate({ root, template: TSX, fixture: "usual" });
    expect(!rendered.ok && codes(rendered.diagnostics)).toEqual(["legacy-tsx-template"]);
    const checked = await run(root, "check", TSX, "--json");
    expect(codes(JSON.parse(checked.out).findings)).toEqual(["legacy-tsx-template"]);
  });
});

describe("a TSX issue layout", () => {
  const layout = `import { Email, IssueContent } from "@samva/markup/email";

export default () => <Email><IssueContent /></Email>;
`;
  const issue = (slug: string) =>
    `---\ntitle: ${slug} news\nslug: ${slug}\ntopic: product\n---\n# ${slug}\n`;
  const issues = { "issues/first.md": issue("first"), "issues/second.md": issue("second") };

  it.each([
    ["layout.tsx", undefined],
    ["shell/newsletter.tsx", "shell/newsletter.tsx"],
  ])("is reported once at %s, however many issues it laid out", async (path, issueLayout) => {
    const root = await tempProject({ [path]: layout, ...issues });
    const options = { root, ...(issueLayout === undefined ? {} : { issueLayout }) };
    const built = await buildTemplates(options);
    expect(built.ok).toBe(false);
    expect(
      legacyFiles([...built.diagnostics, ...built.files.flatMap((file) => file.diagnostics)]),
    ).toEqual([path]);
    const { catalog } = await loadProject(options);
    expect(legacyFiles(catalog.diagnostics)).toEqual([path]);
  });

  it("is reported beside an HTML layout that lays the issues out", async () => {
    const root = await tempProject({
      "layout.tsx": layout,
      "layout.html": "<title>Layout</title>\n<issue-content></issue-content>\n",
      ...issues,
    });
    const built = await buildTemplates({ root });
    expect(legacyFiles(built.diagnostics)).toEqual(["layout.tsx"]);
    expect(built.files.map((file) => [file.id, file.ok])).toEqual([
      ["issues/first.md", true],
      ["issues/second.md", true],
    ]);
  });
});

describe("an app's own React files", () => {
  const component = "export default function Button() { return <button>Send</button>; }\n";

  it("are never reported, in the templates directories or outside them", async () => {
    const root = await tempProject(
      htmlProject({
        "templates/button.tsx": component,
        "templates/card.jsx": component,
        "emails/helpers.tsx": 'export const note = "@samva/markup";\n',
        "layout.tsx": component,
        "src/App.tsx": component,
      }),
    );
    const built = await buildTemplates({ root });
    expect(built.diagnostics).toEqual([]);
    expect(built.ok).toBe(true);
  });

  it("leave a project of nothing else with no templates rather than old ones", async () => {
    const root = await tempProject({ "templates/button.tsx": component, "src/App.tsx": component });
    const result = await run(root, "check", "--json");
    expect(codes(JSON.parse(result.out).findings)).toEqual(["no-template"]);
  });

  it.each([
    ["layout.tsx", undefined, "layout.html"],
    ["src/App.tsx", "src/App.tsx", "src/App.tsx"],
  ])("are no issue layout to convert at %s", async (path, issueLayout, asked) => {
    const root = await tempProject({
      [path]: component,
      "issues/a.md": "---\ntitle: News\nslug: news\ntopic: product\n---\n# News\n",
    });
    const built = await buildTemplates({
      root,
      ...(issueLayout === undefined ? {} : { issueLayout }),
    });
    expect(built.ok).toBe(false);
    const found = [...built.diagnostics, ...built.files.flatMap((file) => file.diagnostics)];
    expect(codes(found)).toEqual(["issue-layout"]);
    expect(found[0]?.message).toContain(asked);
  });

  it("are left alone outside the templates directories whatever they import", async () => {
    const root = await tempProject(htmlProject({ "src/mail.tsx": LEGACY_TEMPLATE }));
    const { diagnostics } = await loadProject({ root });
    expect(diagnostics).toEqual([]);
  });
});
