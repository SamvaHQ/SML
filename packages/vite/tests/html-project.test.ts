import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { render } from "@samva/markup/render";

import { buildTemplates } from "../src/build";
import { EditorFileStore } from "../src/editor-store";
import { editProject, exportProject, loadProject, type LoadedProject } from "../src/project";
import { cleanupProjects, emailTemplate, htmlProject, tempProject } from "./support/project";

afterEach(cleanupProjects);

const codes = (project: LoadedProject) => project.diagnostics.map((item) => item.code);
const ids = (project: LoadedProject) =>
  Object.fromEntries(project.catalog.templates.map((entry) => [entry.entryPath, entry.id]));
const EMAIL = "templates/parcel/email.html";

describe("an HTML project", () => {
  it("is read only where sml.json asks for it", async () => {
    const files: Readonly<Record<string, string | Uint8Array>> = {
      ...htmlProject(),
      "templates/old.tsx": emailTemplate("old"),
    };
    const html = await loadProject({ root: await tempProject(files) });
    expect(html.profile).toBe("html");
    expect(html.catalog.templates.map((entry) => entry.entryPath)).not.toContain(
      "templates/old.tsx",
    );
    const { "sml.json": _, ...without } = files;
    const tsx = await loadProject({
      root: await tempProject(without),
      assetBase: "https://assets.example.com",
    });
    expect(tsx.profile).toBe("tsx");
    expect(tsx.catalog.templates.map((entry) => entry.id)).toEqual(["old"]);
  });

  it("gives every channel of a message its own id and keeps the family beside it", async () => {
    const project = await loadProject({ root: await tempProject(htmlProject()) });
    expect(codes(project)).toEqual([]);
    expect(
      project.catalog.templates.map(({ id, family, channels }) => [id, family, channels]),
    ).toEqual([
      ["notice-email", "notice", ["email"]],
      ["parcel-email", "parcel", ["email"]],
      ["parcel-sms", "parcel", ["sms"]],
      ["parcel-whatsapp", "parcel", ["whatsapp"]],
    ]);
  });

  it.each([
    ["{", /is not JSON/],
    ["[]", /does not hold an object/],
    ['{ "profile": "mjml" }', /names no profile/],
    ['{ "profile": "html", "themes": 1 }', /nothing reads: themes/],
    ['{ "profile": "html", "ids": [1] }', /ids|string/],
    ['{ "profile": "html", "ids": { "a": 1 } }', /something other than a string/],
  ])("refuses the setting %s instead of guessing a profile", async (config, message) => {
    const project = await loadProject({
      root: await tempProject(htmlProject({ "sml.json": config })),
    });
    expect(codes(project)).toEqual(["invalid-project-config"]);
    expect(project.diagnostics[0]!.message).toMatch(message);
    expect(project.diagnostics[0]).toMatchObject({ fix: expect.stringMatching(/./) });
    expect(project.catalog.templates).toEqual([]);
  });

  it("keeps a pinned id through a rename, and says when a pin lost its file", async () => {
    const pin = (path: string) =>
      `{\n  "profile": "html",\n  "ids": { "${path}": "parcel-moved" }\n}\n`;
    const root = await tempProject(htmlProject({ "sml.json": pin(EMAIL) }));
    expect(ids(await loadProject({ root }))[EMAIL]).toBe("parcel-moved");

    await rename(join(root, "templates/parcel"), join(root, "templates/delivery"));
    const stray = await loadProject({ root });
    expect(stray.diagnostics).toMatchObject([
      {
        code: "unmatched-template-id",
        severity: "error",
        origins: [{ fileName: "sml.json", lineNumber: 3, columnNumber: 12 }],
      },
    ]);

    await writeFile(join(root, "sml.json"), pin("templates/delivery/email.html"));
    const moved = await loadProject({ root });
    expect(codes(moved)).toEqual([]);
    expect(ids(moved)["templates/delivery/email.html"]).toBe("parcel-moved");
  });

  it("reports two messages that arrive at one id", async () => {
    const project = await loadProject({
      root: await tempProject(
        htmlProject({
          "sml.json": `{ "profile": "html", "ids": { "templates/notice/email.html": "parcel-email" } }`,
        }),
      ),
    });
    expect(codes(project)).toEqual(["duplicate-template-id"]);
    expect(project.diagnostics[0]!.message).toContain(EMAIL);
    expect(project.diagnostics[0]!.message).toContain("templates/notice/email.html");
  });

  it("blocks the example that lacks a value, on the channels that need it", async () => {
    const root = await tempProject(
      htmlProject({
        "templates/parcel/examples/nameless.json": JSON.stringify({
          parcel: { code: "P-2", lines: [], url: "https://example.com/p/2" },
        }),
        "templates/parcel/examples/unlinked.json": JSON.stringify({
          reader: { name: "Ada" },
          parcel: { code: "P-3", lines: [] },
        }),
      }),
    );
    const { files } = await buildTemplates({ root });
    const outcome = (path: string) =>
      Object.fromEntries(
        files
          .find((file) => file.id === path)!
          .template!.fixtures.map((fixture) => [fixture.name, fixture.ok]),
      );
    expect(outcome(EMAIL)).toEqual({ nameless: true, unlinked: false, usual: true });
    expect(outcome("templates/parcel/whatsapp.html")).toEqual({
      nameless: false,
      unlinked: true,
      usual: true,
    });
    expect(outcome("templates/parcel/sms.txt")).toEqual({
      nameless: true,
      unlinked: true,
      usual: true,
    });
    const blocked = files
      .find((file) => file.id === EMAIL)!
      .template!.fixtures.find((fixture) => fixture.name === "unlinked")!;
    expect(blocked.email).toBeUndefined();
    expect(blocked.diagnostics[0]).toMatchObject({
      severity: "error",
      origins: [{ fileName: EMAIL, lineNumber: 5 }],
      fixtures: ["unlinked"],
    });
    expect(blocked.diagnostics[0]!.message).toContain("parcel.url");
  });

  it("exports each channel under its own id", async () => {
    const root = await tempProject(htmlProject());
    const receipt = await exportProject({ root, out: join(root, "dist") });
    expect(receipt.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
    expect(await readFile(join(root, "dist/templates/parcel-sms/usual.sms.txt"), "utf8")).toBe(
      "Parcel P-1 moved.",
    );
    expect(await readFile(join(root, "dist/templates/parcel-email/usual.html"), "utf8")).toContain(
      "Hello, Ada.",
    );
  });
});

describe("editProject", () => {
  const LABEL = "Open parcel";
  const started = async () => {
    const root = await tempProject(htmlProject());
    const project = await loadProject({ root });
    const entry = project.catalog.templates.find((item) => item.entryPath === EMAIL)!;
    const label = entry.trace!.values.find((value) => value.text === LABEL)!.source;
    return { root, project, revision: entry.trace!.revision, label };
  };

  it("replaces only the named characters and reports whose revision moved", async () => {
    const { root, project, revision, label } = await started();
    const before = await readFile(join(root, EMAIL), "utf8");
    const result = await editProject(
      { root },
      {
        template: "parcel-email",
        revision,
        file: label.file,
        replacements: [{ start: label.start, end: label.end, before: LABEL, after: "See parcel" }],
      },
    );
    expect(await readFile(join(root, EMAIL), "utf8")).toBe(before.replace(LABEL, "See parcel"));
    const after = await loadProject({ root });
    expect(result).toEqual({
      ok: true,
      written: true,
      file: EMAIL,
      templates: [
        {
          id: "parcel-email",
          entryPath: EMAIL,
          family: "parcel",
          channel: "email",
          before: revision,
          after: after.catalog.templates.find((item) => item.entryPath === EMAIL)!.trace!.revision,
          examples: [
            {
              name: "usual",
              changes: [
                {
                  part: "text",
                  before: "Open parcel (https://example.com/p/1)",
                  after: "See parcel (https://example.com/p/1)",
                },
                {
                  part: "link",
                  before: "Open parcel → https://example.com/p/1",
                  after: "See parcel → https://example.com/p/1",
                },
              ],
            },
          ],
        },
      ],
      unaffected: ["notice-email", "parcel-sms", "parcel-whatsapp"],
    });
    const others = (loaded: LoadedProject) =>
      loaded.catalog.templates.filter((item) => item.entryPath !== EMAIL);
    expect(others(after)).toEqual(others(project));
  });

  it("names every template a shared file moves", async () => {
    const { root, project, revision } = await started();
    const shell = project.files["components/plain-shell.html"] as string;
    const start = shell.indexOf("by hand");
    const result = await editProject(
      { root },
      {
        template: "parcel-email",
        revision,
        file: "components/plain-shell.html",
        replacements: [{ start, end: start + 7, before: "by hand", after: "slowly" }],
      },
    );
    expect(result.ok && result.templates.map((item) => item.id)).toEqual([
      "notice-email",
      "parcel-email",
    ]);
  });

  it("writes nothing for an edit read from an older revision, even when its text still matches", async () => {
    const { root, revision, label } = await started();
    const shell = join(root, "components/plain-shell.html");
    await writeFile(shell, (await readFile(shell, "utf8")).replace("by hand", "in haste"));
    const before = await readFile(join(root, EMAIL), "utf8");
    const result = await editProject(
      { root },
      {
        template: "parcel-email",
        revision,
        file: label.file,
        replacements: [{ start: label.start, end: label.end, before: LABEL, after: "See parcel" }],
      },
    );
    expect(result).toMatchObject({
      ok: false,
      kind: "stale",
      diagnostics: [{ code: "stale-edit" }],
    });
    expect(await readFile(join(root, EMAIL), "utf8")).toBe(before);
  });

  it.each([
    ["other text than the file holds", { before: "Shut parcel" }, {}, "stale"],
    ["markup nothing defines", { after: "</a><missing-part></missing-part><a>" }, {}, "refused"],
    ["a range past the end", { start: 0, end: 1e6 }, {}, "refused"],
    ["a file the template does not read", {}, { file: "templates/notice/email.html" }, "refused"],
    ["a path outside the project", {}, { file: "../outside.html" }, "refused"],
    ["a template that is not there", {}, { template: "nobody" }, "refused"],
  ])("writes nothing for %s", async (_name, replacement, edit, kind) => {
    const { root, revision, label } = await started();
    const before = (await loadProject({ root })).files;
    const result = await editProject(
      { root },
      {
        template: "parcel-email",
        revision,
        file: label.file,
        replacements: [
          { start: label.start, end: label.end, before: LABEL, after: "See", ...replacement },
        ],
        ...edit,
      },
    );
    expect(result).toMatchObject({ ok: false, kind });
    expect((await loadProject({ root })).files).toEqual(before);
  });
});

describe("the editor's documents of an HTML project", () => {
  it("opens each file as one document at the revision a check reports", async () => {
    const root = await tempProject(htmlProject());
    const store = new EditorFileStore({ root });
    expect(
      (await store.list()).map(({ id, channel, sourceKind }) => [id, channel, sourceKind]),
    ).toEqual([
      ["templates/notice/email.html", "email", "html"],
      [EMAIL, "email", "html"],
      ["templates/parcel/sms.txt", "sms", "html"],
      ["templates/parcel/whatsapp.html", "whatsapp", "html"],
    ]);
    const project = await loadProject({ root });
    for (const entry of project.catalog.templates) {
      const snapshot = (await store.open(entry.entryPath))!;
      expect(snapshot.rev).toBe(entry.trace!.revision);
      expect(snapshot.origin).toMatchObject({
        kind: "html",
        file: entry.entryPath,
        authoredSource: project.files[entry.entryPath],
      });
    }
    const email = (await store.open(EMAIL))!;
    const html = email.channel === "email" ? email.render?.html : undefined;
    const compiled = project.catalog.templates.find((entry) => entry.entryPath === EMAIL)!;
    const plain = render(compiled.compiled, compiled.fixtures["usual"], { target: "email" }).html;
    expect(html?.replaceAll(/ data-samva-instance="[^"]*"/g, "")).toBe(plain);
  });

  it("sends an email the components it uses as they are now, and nothing else", async () => {
    const shell = "components/plain-shell.html";
    const unused = { "components/spare-note.html": "<p>Spare</p>\n" };
    const root = await tempProject(htmlProject(unused));
    const store = new EditorFileStore({ root });
    const components = async (path = EMAIL) => {
      const snapshot = (await store.open(path))!;
      return "components" in snapshot ? snapshot.components : undefined;
    };
    expect(await components()).toEqual({ [shell]: await readFile(join(root, shell), "utf8") });
    expect(await components("templates/parcel/sms.txt")).toBeUndefined();

    const changes: unknown[] = [];
    store.subscribe((change) => {
      if (change.id === EMAIL) changes.push("components" in change && change.components);
    });
    const next = "<main><slot></slot></main>\n";
    await writeFile(join(root, shell), next);
    await store.refreshAll();
    expect(changes).toEqual([{ [shell]: next }]);
  });

  it("refuses a save made against a revision a shared file has since moved", async () => {
    const root = await tempProject(htmlProject());
    const store = new EditorFileStore({ root });
    const { rev, origin } = (await store.open(EMAIL))!;
    const source = origin.kind === "html" ? origin.authoredSource : "";
    const next = source.replace("Open parcel", "See parcel");
    await writeFile(join(root, "components/plain-shell.html"), "<main><slot></slot></main>\n");
    expect(await store.saveSource(EMAIL, rev, next)).toMatchObject({
      ok: false,
      kind: "conflict",
    });
    expect(await readFile(join(root, EMAIL), "utf8")).toBe(source);
    const reread = (await store.open(EMAIL))!;
    expect(await store.saveSource(EMAIL, reread.rev, next)).toMatchObject({
      ok: true,
    });
    expect(await readFile(join(root, EMAIL), "utf8")).toBe(next);
  });
});
