import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";

import { EditorFileStore } from "../src/editor-store";
import {
  editHistory,
  editProject,
  loadProject,
  redoProjectEdit,
  undoProjectEdit,
  type ProjectEdit,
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
  const replace = async (file: string, before: string, after: string): Promise<ProjectEdit> => {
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
