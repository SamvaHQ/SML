import { mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";

import { EditorFileStore } from "../src/editor-store";
import { digestOf } from "../src/internal/digest";
import {
  editHistory,
  editProject,
  loadProject,
  redoProjectEdit,
  undoProjectEdit,
  type SourceEdit,
} from "../src/project";
import { cleanupProjects, htmlProject, LOGO, tempProject } from "./support/project";

afterEach(cleanupProjects);

const EMAIL = "templates/parcel/email.html";
const EXAMPLE = "templates/parcel/examples/usual.json";
const SHELL = "components/plain-shell.html";
const MARK = "assets/mark.png";
const NEW_LOGO = new Uint8Array([...LOGO, 9, 9]);

/** Where these projects say their images are served from. */
const assetBase = "https://assets.example.com";

const started = async () => {
  const root = await tempProject(
    htmlProject({
      [MARK]: LOGO,
      [SHELL]: `<main><img src="../${MARK}" width="36" height="36" alt="Parcels" /><slot></slot><p>Written by hand.</p></main>\n`,
    }),
  );
  const text = (path: string) => readFile(join(root, path), "utf8");
  const revision = async (template = "parcel-email") =>
    (await loadProject({ root, assetBase })).catalog.templates.find(
      (entry) => entry.id === template,
    )!.trace!.revision;
  const replace = async (file: string, before: string, after: string): Promise<SourceEdit> => {
    const start = (await text(file)).indexOf(before);
    return {
      template: "parcel-email",
      revision: await revision(),
      file,
      replacements: [{ start, end: start + before.length, before, after }],
    };
  };
  return { root, text, revision, replace };
};

describe("an edit of a project", () => {
  it("is described without being written, exactly as it is when written", async () => {
    const { root, text, replace } = await started();
    const source = await text(SHELL);
    const edit = await replace(SHELL, "by hand", "slowly");
    const planned = await editProject({ root }, edit, { dryRun: true });
    expect(await text(SHELL)).toBe(source);
    expect(await editHistory({ root })).toEqual({ undo: undefined, redo: undefined });
    expect(planned).toMatchObject({
      ok: true,
      written: false,
      templates: [
        // A message that reads no input has the empty example.
        {
          id: "notice-email",
          examples: [{ name: "standard", changes: [{ part: "text" }] }],
        },
        {
          id: "parcel-email",
          examples: [
            {
              name: "usual",
              changes: [{ part: "text", before: "Written by hand.", after: "Written slowly." }],
            },
          ],
        },
      ],
      unaffected: ["parcel-sms", "parcel-whatsapp"],
    });
    expect(await editProject({ root }, edit)).toEqual({ ...planned, written: true });
  });

  it("changes one example without touching a template or another example", async () => {
    const { root, text, replace } = await started();
    await writeFile(
      join(root, "templates/parcel/examples/other.json"),
      (await text(EXAMPLE)).replace("Lamp", "Kettle"),
    );
    const source = await text(EMAIL);
    const result = await editProject({ root }, await replace(EXAMPLE, "Lamp", "Lantern"));
    expect(result).toMatchObject({
      ok: true,
      templates: [
        {
          id: "parcel-email",
          examples: [
            { name: "usual", changes: [{ part: "text", before: "Lamp", after: "Lantern" }] },
          ],
        },
        // The other channels read the example too, and say nothing about its lines.
        { id: "parcel-sms", examples: [] },
        { id: "parcel-whatsapp", examples: [] },
      ],
      unaffected: ["notice-email"],
    });
    expect(await text(EMAIL)).toBe(source);
  });

  it("replaces a shared image, names it by its file, and keeps an edit made beside it", async () => {
    const { root, text, revision, replace } = await started();
    const old = await revision();
    await editProject({ root }, await replace(SHELL, "by hand", "slowly"));
    const swap = { template: "parcel-email", file: MARK, content: NEW_LOGO };
    // The logo is as it was, and the frame around it is not what this edit's author saw.
    expect(await editProject({ root }, { ...swap, revision: old })).toMatchObject({
      ok: false,
      kind: "stale",
    });
    const result = await editProject({ root }, { ...swap, revision: await revision() });
    expect(result).toMatchObject({
      ok: true,
      templates: [
        { id: "notice-email" },
        {
          id: "parcel-email",
          examples: [
            {
              changes: [
                {
                  part: "image",
                  before: expect.stringMatching(/^assets\/mark\.png#[\da-f]{8} \(Parcels\)$/),
                  after: expect.stringMatching(/^assets\/mark\.png#[\da-f]{8} \(Parcels\)$/),
                },
              ],
            },
          ],
        },
      ],
    });
    expect(new Uint8Array(await readFile(join(root, MARK)))).toEqual(NEW_LOGO);
    expect(await text(SHELL)).toContain("Written slowly.");
  });

  it.each([
    ["bytes that are not what the name says", { content: new Uint8Array([1, 2, 3]) }, MARK],
    ["bytes for a text file", { content: NEW_LOGO }, SHELL],
    ["text for an image", { replacements: [{ start: 0, end: 0, before: "", after: "x" }] }, MARK],
  ])("refuses %s", async (_name, change, file) => {
    const { root, revision } = await started();
    const before = (await loadProject({ root, assetBase })).files;
    expect(
      await editProject(
        { root },
        { template: "parcel-email", revision: await revision(), file, ...change },
      ),
    ).toMatchObject({ ok: false, kind: "refused", diagnostics: [{ code: "edit-refused" }] });
    expect((await loadProject({ root, assetBase })).files).toEqual(before);
  });
});

describe("an edit whose damage only shows in an example", () => {
  it.each([
    [
      "an address no email may link to",
      EXAMPLE,
      "https://example.com/p/1",
      "javascript:x",
      "unsafe-url",
    ],
    ["text no one can read", "theme.css", "#1b1d1c", "#ffffff", "email-contrast"],
  ])("is refused for %s", async (_name, file, before, after, code) => {
    const { root, text, replace } = await started();
    await writeFile(
      join(root, "theme.css"),
      "@theme { --color-ink: #1b1d1c; }\np { color: var(--color-ink); background-color: #ffffff; }\n",
    );
    const source = await text(file);
    const result = await editProject({ root }, await replace(file, before, after));
    expect(result).toMatchObject({ ok: false, kind: "refused" });
    expect(result.ok ? [] : result.diagnostics.map((item) => item.code)).toContain(code);
    expect(await text(file)).toBe(source);
  });

  it("is allowed where the example was no better before", async () => {
    const { root, text, replace } = await started();
    await writeFile(
      join(root, "theme.css"),
      "p { color: #eeeeee; background-color: #ffffff; }\na { color: #1b1d1c; }\n",
    );
    // Still too light, and closer to right.
    expect(
      await editProject({ root }, await replace("theme.css", "#eeeeee", "#dddddd")),
    ).toMatchObject({ ok: true, written: true });
    expect(await text("theme.css")).toContain("#dddddd");
  });
});

describe("the history of a project's edits", () => {
  it("comes to an end in both directions when an edit went back to earlier words", async () => {
    const { root, text } = await started();
    const source = await text(EMAIL);
    const store = new EditorFileStore({ root, assetBase });
    let rev = (await store.open(EMAIL))!.rev;
    const save = async (next: string, client: string) => {
      const saved = await store.saveSource(EMAIL, rev, next, client);
      rev = saved.ok ? saved.rev : "";
    };
    await save(source.replace("Open", "See"), "one");
    // One burst of typing that passes through other words and ends where the file began.
    await save(source.replace("Open", "Sees"), "two");
    await save(source, "two");
    const steps = async (step: typeof undoProjectEdit) => {
      let count = 0;
      // oxlint-disable-next-line no-await-in-loop -- one step after another until there is none
      while (count < 9 && (await step({ root })).ok) count += 1;
      return count;
    };
    const back = await steps(undoProjectEdit);
    expect(back).toBe(2);
    expect(await steps(redoProjectEdit)).toBe(back);
    expect(await text(EMAIL)).toBe(source);
    expect((await editHistory({ root })).redo).toBeUndefined();
  });

  it("goes back and forward through edits of different files, bytes included", async () => {
    const { root, text, revision, replace } = await started();
    const files = async () => (await loadProject({ root, assetBase })).files;
    const states = [await files()];
    await editProject({ root }, await replace(EMAIL, "Open parcel", "See parcel"));
    states.push(await files());
    await editProject(
      { root },
      { template: "parcel-email", revision: await revision(), file: MARK, content: NEW_LOGO },
    );
    states.push(await files());

    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true, file: MARK });
    expect(await files()).toEqual(states[1]);
    expect(await undoProjectEdit({ root }, { dryRun: true })).toMatchObject({ written: false });
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true, file: EMAIL });
    expect(await files()).toEqual(states[0]);
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: false, kind: "refused" });
    await redoProjectEdit({ root });
    await redoProjectEdit({ root });
    expect(await files()).toEqual(states[2]);

    // A new edit after an undo ends the line that was undone.
    await undoProjectEdit({ root });
    await editProject({ root }, await replace(SHELL, "by hand", "slowly"));
    expect((await editHistory({ root })).redo).toBeUndefined();
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true, file: SHELL });
    expect(await text(SHELL)).toContain("by hand");
  });

  it("refuses an undo that would lose what another program wrote since", async () => {
    const { root, text, replace } = await started();
    await editProject({ root }, await replace(EMAIL, "Open parcel", "See parcel"));
    const newer = (await text(EMAIL)).replace("Hello", "Good morning");
    await writeFile(join(root, EMAIL), newer);
    expect(await undoProjectEdit({ root })).toMatchObject({
      ok: false,
      kind: "stale",
      diagnostics: [{ code: "stale-edit" }],
    });
    expect(await text(EMAIL)).toBe(newer);
  });

  it("holds the local editor's saves, so a new process can undo them", async () => {
    const { root, text } = await started();
    const source = await text(EMAIL);
    const store = new EditorFileStore({ root, assetBase });
    const { rev } = (await store.open(EMAIL))!;
    const edited = source.replace("Open parcel", "See parcel");
    const saved = await store.saveSource(EMAIL, rev, edited);
    expect(saved.ok).toBe(true);
    expect((await editHistory({ root })).undo).toMatchObject({ file: EMAIL });
    // Going back in the editor is the same step, not a new edit.
    await store.saveSource(EMAIL, saved.ok ? saved.rev : "", source);
    expect((await editHistory({ root })).undo).toBeUndefined();
    await redoProjectEdit({ root });
    expect(await text(EMAIL)).toBe(edited);
  });

  it("keeps a bounded number of edits and no bytes behind them", async () => {
    const { root, text, replace } = await started();
    const store = new EditorFileStore({ root, assetBase });
    let rev = (await store.open(EMAIL))!.rev;
    const source = await text(EMAIL);
    for (let index = 0; index < 55; index += 1) {
      // Each save starts from the one before it.
      const saved = await store.saveSource(EMAIL, rev, source.replace("Open", `Open ${index}`));
      rev = saved.ok ? saved.rev : "";
    }
    // 50 edits of one file are 51 contents, beside the index and the ignore file.
    expect(await readdir(join(root, ".samva/edits"))).toHaveLength(53);
    await editProject({ root }, await replace(EMAIL, "Open 54", "Open"));
    expect(await readdir(join(root, ".samva/edits"))).toHaveLength(53);
  }, 60_000);

  it("reads a damaged journal as an empty one and a missing copy as gone", async () => {
    const { root, replace } = await started();
    const directory = join(root, ".samva/edits");
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "journal.json"), `{"version":1,"applied":1,"entries":[{}]}`);
    expect(await editHistory({ root })).toEqual({});
    await editProject({ root }, await replace(EMAIL, "Open parcel", "See parcel"));
    await rm(join(directory, (await editHistory({ root })).undo!.before));
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: false, kind: "refused" });
  });
});

const CARD = "components/promo-card.html";
const HERO = "assets/hero.png";
const CARD_SOURCE = `<div><img src="../${HERO}" width="36" height="36" alt="Offer" /><p>Two for one.</p></div>\n`;
const ADDS = [
  { file: CARD, content: CARD_SOURCE },
  { file: HERO, content: NEW_LOGO },
];

/** A started project, and the edit that puts a new card with a new image into the parcel email. */
const inserting = async () => {
  const project = await started();
  const insert = async (adds: SourceEdit["adds"] = ADDS): Promise<SourceEdit> => ({
    ...(await project.replace(
      EMAIL,
      "</plain-shell>",
      "  <promo-card></promo-card>\n</plain-shell>",
    )),
    adds,
  });
  const files = async () => (await loadProject({ root: project.root, assetBase })).files;
  return { ...project, insert, files };
};

describe("an edit that adds files", () => {
  it("writes them with the replacement, after a dry run that writes nothing", async () => {
    const { root, text, insert, files } = await inserting();
    const before = await files();
    const planned = await editProject({ root }, await insert(), { dryRun: true });
    expect(planned).toMatchObject({ ok: true, written: false });
    expect(await files()).toEqual(before);
    expect(await editHistory({ root })).toEqual({ undo: undefined, redo: undefined });

    expect(await editProject({ root }, await insert())).toEqual({ ...planned, written: true });
    expect(await text(CARD)).toBe(CARD_SOURCE);
    expect(new Uint8Array(await readFile(join(root, HERO)))).toEqual(NEW_LOGO);
    expect(await text(EMAIL)).toContain("<promo-card>");
    expect((await editHistory({ root })).undo).toMatchObject({
      file: EMAIL,
      added: [{ file: CARD }, { file: HERO }],
    });
  });

  it.each([
    ["a path out of the project", "../hero.png", NEW_LOGO],
    ["an absolute path", "/tmp/hero.png", NEW_LOGO],
    ["a path that is not normalized", "assets//hero.png", NEW_LOGO],
    ["a dotfile", "assets/.hero.png", NEW_LOGO],
    ["a dot-directory", ".samva/hero.png", NEW_LOGO],
    ["an installed package's folder", "node_modules/hero.png", NEW_LOGO],
    ["a message", "templates/promo/sms.txt", NEW_LOGO],
    ["a stylesheet", "theme-two.css", "p {}"],
    ["a component no tag names", "components/card.html", "<p></p>"],
    ["another message's preparation", "templates/notice/prepare.js", ""],
    ["a component as bytes", CARD, NEW_LOGO],
    ["an image as text", HERO, "png"],
    ["bytes that are not what the name says", HERO, new Uint8Array([1, 2, 3])],
    ["the edited file", "templates/parcel/Email.html", ""],
    ["other bytes over a file", MARK, NEW_LOGO],
    ["a name that differs in case", "assets/Mark.png", LOGO],
    ["a folder that differs in case", "Assets/hero.png", NEW_LOGO],
  ])("refuses %s and leaves the files alone", async (_name, file, content) => {
    const { root, insert, files } = await inserting();
    const before = await files();
    expect(await editProject({ root }, await insert([...ADDS, { file, content }]))).toMatchObject({
      ok: false,
      kind: "refused",
      diagnostics: [{ code: "edit-refused" }],
    });
    expect(await files()).toEqual(before);
    expect(await editHistory({ root })).toEqual({ undo: undefined, redo: undefined });
  });

  it("refuses two adds of one path, and a folder that is a link", async () => {
    const { root, insert, files } = await inserting();
    const elsewhere = await tempProject({});
    await symlink(elsewhere, join(root, "linked"));
    const before = await files();
    for (const adds of [
      [...ADDS, { file: "assets/HERO.png", content: NEW_LOGO }],
      [...ADDS, { file: "linked/hero.png", content: NEW_LOGO }],
    ])
      // oxlint-disable-next-line no-await-in-loop -- one refusal at a time
      expect(await editProject({ root }, await insert(adds))).toMatchObject({
        ok: false,
        kind: "refused",
      });
    expect(await files()).toEqual(before);
    expect(await readdir(elsewhere)).toEqual(["package.json"]);
  });

  it("leaves a file that is there with the same bytes, and does not count it as added", async () => {
    const { root, insert } = await inserting();
    await writeFile(join(root, HERO), NEW_LOGO);
    expect(await editProject({ root }, await insert())).toMatchObject({ ok: true });
    expect((await editHistory({ root })).undo?.added).toEqual([
      { file: CARD, digest: expect.any(String) },
    ]);
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true });
    expect(new Uint8Array(await readFile(join(root, HERO)))).toEqual(NEW_LOGO);
  });

  it("goes back and forward as one step, from what the journal holds", async () => {
    const { root, insert, files } = await inserting();
    const before = await files();
    await editProject({ root }, await insert(), { burst: "tab-1" });
    const after = await files();

    expect(await undoProjectEdit({ root }, { dryRun: true })).toMatchObject({ written: false });
    expect(await files()).toEqual(after);
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true, file: EMAIL });
    expect(await files()).toEqual(before);
    expect(await redoProjectEdit({ root })).toMatchObject({ ok: true, file: EMAIL });
    expect(await files()).toEqual(after);
  });

  it("is not taken for the undo or redo of a save that writes the same source", async () => {
    const { root, text, insert } = await inserting();
    const source = await text(EMAIL);
    const store = new EditorFileStore({ root, assetBase });
    const save = async (next: string) =>
      store.saveSource(EMAIL, (await store.open(EMAIL))!.rev, next);
    await editProject({ root }, await insert());
    const inserted = await text(EMAIL);

    await save(source);
    expect((await editHistory({ root })).undo).toMatchObject({ file: EMAIL });
    expect((await editHistory({ root })).undo?.added).toBeUndefined();
    await undoProjectEdit({ root });
    await undoProjectEdit({ root });
    expect(await text(EMAIL)).toBe(source);
    await store.refreshAll();
    await save(inserted.replace("  <promo-card></promo-card>\n", ""));
    expect((await editHistory({ root })).redo?.added).toHaveLength(2);
  });

  it("is not undone over an added file that changed, nor redone over a new one", async () => {
    const { root, text, insert } = await inserting();
    await editProject({ root }, await insert());
    const inserted = await text(EMAIL);
    await writeFile(join(root, CARD), CARD_SOURCE.replace("Two", "Three"));
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: false, kind: "stale" });
    expect(await text(EMAIL)).toBe(inserted);

    await writeFile(join(root, CARD), CARD_SOURCE);
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true });
    await writeFile(join(root, HERO), new Uint8Array([...LOGO, 1]));
    expect(await redoProjectEdit({ root })).toMatchObject({ ok: false, kind: "stale" });
    expect(await text(EMAIL)).not.toBe(inserted);
    await expect(text(CARD)).rejects.toThrow();
  });

  it.each([
    [
      "a message reads",
      "<title>Notice</title>\n<plain-shell><promo-card></promo-card></plain-shell>\n",
    ],
    ["a broken message names", "<title>Notice</title>\n<promo-card></promo-card>{{ broken. }}\n"],
  ])("keeps what %s when it is undone, and redoes around it", async (_name, notice) => {
    const { root, text, insert, files } = await inserting();
    const before = await files();
    await editProject({ root }, await insert());
    const after = await files();
    await writeFile(join(root, "templates/notice/email.html"), notice);

    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true });
    expect(await text(EMAIL)).toBe(before[EMAIL]);
    // The card stays, and with it the image the card shows.
    expect(await text(CARD)).toBe(CARD_SOURCE);
    expect(new Uint8Array(await readFile(join(root, HERO)))).toEqual(NEW_LOGO);
    expect(await redoProjectEdit({ root })).toMatchObject({ ok: true });
    expect(await files()).toEqual({ ...after, "templates/notice/email.html": notice });
  });

  it("adds the preparation behind a fallback, and takes it away unless a message beside it reads it", async () => {
    const { root, text, replace, files } = await inserting();
    const PREPARE = "templates/parcel/prepare.js";
    const source = `export function prepare({ reader }) {\n  return { name: reader.name || "there" };\n}\n`;
    const fallback = async (): Promise<SourceEdit> => ({
      ...(await replace(EMAIL, "{{ reader.name }}", "{{ view.name }}")),
      adds: [{ file: PREPARE, content: source }],
    });
    const before = await files();
    expect(await editProject({ root }, await fallback())).toMatchObject({ ok: true });
    const after = await files();
    expect(after[PREPARE]).toBe(source);
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true });
    expect(await files()).toEqual(before);
    expect(await redoProjectEdit({ root })).toMatchObject({ ok: true });
    expect(await files()).toEqual(after);

    await writeFile(join(root, "templates/parcel/sms.txt"), "Hi {{ view.name }}.\n");
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true });
    expect(await text(EMAIL)).toBe(before[EMAIL]);
    expect(await text(PREPARE)).toBe(source);
  });

  it("leaves no added file behind when a write fails", async () => {
    const { root, insert, files } = await inserting();
    const before = await files();
    // The second file cannot be made: its folder is one the first add has made a file of.
    const result = await editProject(
      { root },
      await insert([
        ...ADDS,
        { file: "shots/a.png", content: NEW_LOGO },
        { file: "shots/a.png/b.png", content: NEW_LOGO },
      ]),
    );
    expect(result).toMatchObject({ ok: false, kind: "stale" });
    expect(await files()).toEqual(before);
    expect(await editHistory({ root })).toEqual({ undo: undefined, redo: undefined });
  });

  it("still undoes what a journal without added files holds", async () => {
    const { root, text } = await started();
    const source = await text(EMAIL);
    const edited = source.replace("Open parcel", "See parcel");
    const directory = join(root, ".samva/edits");
    await mkdir(directory, { recursive: true });
    for (const content of [source, edited])
      // oxlint-disable-next-line no-await-in-loop -- two small files
      await writeFile(join(directory, digestOf(content)), content);
    await writeFile(join(root, EMAIL), edited);
    await writeFile(
      join(directory, "journal.json"),
      JSON.stringify({
        version: 1,
        applied: 1,
        entries: [
          {
            id: "one",
            file: EMAIL,
            before: digestOf(source),
            after: digestOf(edited),
            at: "2026-01-01T00:00:00.000Z",
          },
        ],
      }),
    );
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true, file: EMAIL });
    expect(await text(EMAIL)).toBe(source);
  });
});
