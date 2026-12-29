import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";

import { runCli } from "../src/cli";
import { EditorFileStore, type EditorCase } from "../src/editor-store";
import {
  editHistory,
  editProject,
  loadProject,
  redoProjectEdit,
  undoProjectEdit,
} from "../src/project";
import { cleanupProjects, tempProject } from "./support/project";
import { EXAMPLES, PREPARED, RAW, walkingClub, WEEK } from "./support/walking-club";

afterEach(cleanupProjects);

const NEW = "templates/week/examples/no-meeting.json";

const started = async (files: Readonly<Record<string, string>> = {}) => {
  const root = await tempProject(walkingClub(files));
  const store = new EditorFileStore({ root });
  const text = (path: string) => readFile(join(root, path), "utf8");
  const there = (path: string) =>
    access(join(root, path)).then(
      () => true,
      () => false,
    );
  const entry = async () =>
    (await loadProject({ root })).catalog.templates.find((item) => item.id === "week-email")!;
  const found = async (label: string): Promise<EditorCase> =>
    (await store.cases(WEEK))!.cases.find((item) => item.label === label)!;
  const kept = async (name = "no-meeting") => ({
    template: "week-email",
    revision: (await entry()).trace!.revision,
    case: (await found("Without meeting")).id,
    name,
  });
  const raw = async () => writeFile(join(root, WEEK), (await text(WEEK)).replace(PREPARED, RAW));
  return { root, store, text, there, entry, found, kept, raw };
};

describe("keeping a generated case as an example", () => {
  it("writes one new file, which undo takes away and redo makes again", async () => {
    const { root, kept, text, there, entry } = await started();
    const before = await entry();
    const edit = await kept();
    const { meeting: _, ...omitted } = EXAMPLES["standard"]!;

    const planned = await editProject({ root }, edit, { dryRun: true });
    expect(planned).toMatchObject({ ok: true, written: false, file: NEW, warnings: [] });
    expect(JSON.parse((planned.ok && planned.content) || "")).toEqual(omitted);
    expect(await there(NEW)).toBe(false);

    expect(await editProject({ root }, edit)).toMatchObject({ ok: true, written: true });
    expect(await text(NEW)).toBe(planned.ok && planned.content);
    expect(Object.keys((await entry()).fixtures)).toContain("no-meeting");

    expect(await undoProjectEdit({ root })).toMatchObject({ ok: true, file: NEW });
    expect(await there(NEW)).toBe(false);
    expect((await entry()).trace!.revision).toBe(before.trace!.revision);
    expect(await redoProjectEdit({ root })).toMatchObject({ ok: true, file: NEW });
    expect(await text(NEW)).toBe(planned.ok && planned.content);
  });

  it("never writes over a file, whatever its case, nor outside the message's examples", async () => {
    const { root, kept, text } = await started();
    const source = await text("templates/week/examples/standard.json");
    for (const name of ["standard", "Standard", "../standard", "a/b", "", ".hidden"])
      expect(await editProject({ root }, await kept(name))).toMatchObject({
        ok: false,
        kind: "refused",
      });
    expect(await text("templates/week/examples/standard.json")).toBe(source);
    expect((await editHistory({ root })).undo).toBeUndefined();
  });

  it("is refused for a revision that is gone, and for an example that changed", async () => {
    const { root, kept, text } = await started();
    const edit = await kept();
    const standard = "templates/week/examples/standard.json";
    await writeFile(join(root, standard), (await text(standard)).replace("Noor", "Ines"));
    expect(await editProject({ root }, edit)).toMatchObject({ ok: false, kind: "stale" });
    const { revision } = await kept();
    expect(await editProject({ root }, { ...edit, revision })).toMatchObject({
      ok: false,
      kind: "stale",
    });
  });

  it("is refused when any message of the family would not take it", async () => {
    const { root, kept, there, raw } = await started();
    await raw();
    const result = await editProject({ root }, await kept());
    expect(result).toMatchObject({
      ok: false,
      kind: "refused",
      diagnostics: [{ code: "fixture-invalid" }],
    });
    expect(await there(NEW)).toBe(false);
  });

  it("does not take away a new example somebody has changed since", async () => {
    const { root, kept, text } = await started();
    await editProject({ root }, await kept());
    await writeFile(join(root, NEW), (await text(NEW)).replace("Noor", "Ines"));
    expect(await undoProjectEdit({ root })).toMatchObject({ ok: false, kind: "stale" });
    expect(await text(NEW)).toContain("Ines");
  });

  it("is an edit at the command line too", async () => {
    const { root, found, there } = await started();
    const { id } = await found("Without meeting");
    const run = async (...argv: readonly string[]) => {
      const out: string[] = [];
      const code = await runCli(argv, root, {
        out: (line) => void out.push(line),
        err: (line) => void out.push(line),
      });
      return { code, out: out.join("\n") };
    };
    const plan = await run("edit", "week/email", "--keep", id, "--as", "no-meeting", "--dry-run");
    expect(plan).toMatchObject({ code: 0, out: expect.stringContaining(`Would write ${NEW}`) });
    expect(await there(NEW)).toBe(false);
    expect(await run("edit", "week/email", "--keep", id, "--as", "no-meeting")).toMatchObject({
      code: 0,
    });
    expect(await there(NEW)).toBe(true);
    expect(await run("edit", "week/email", "--keep", id)).toMatchObject({ code: 2 });
    // The channels of a message share its examples, so naming the message is enough here.
    expect(await run("edit", "week", "--keep", id, "--as", "other", "--dry-run")).toMatchObject({
      code: 0,
    });
    expect(await run("undo")).toMatchObject({ code: 0 });
    expect(await there(NEW)).toBe(false);
  });
});

describe("a generated case in the local editor", () => {
  const content = async (store: EditorFileStore) => (await store.open(WEEK))!;

  it("is shown beside the examples and never becomes one", async () => {
    const { store, found } = await started();
    const { id } = await found("Without meeting");
    const { rev, fixtures } = await content(store);
    expect(await store.viewFixture(WEEK, id)).toEqual({ ok: true });
    const shown = await content(store);
    expect(shown).toMatchObject({
      rev,
      fixtures,
      fixture: id,
      preview: { status: "current" },
      generated: { label: "Without meeting", example: "standard", outcome: "rendered" },
    });
    expect(shown.render).not.toBeNull();
    expect(JSON.stringify(shown.render)).not.toContain("Mill Lane");
    expect(await store.viewFixture(WEEK, "blank")).toEqual({ ok: true });
    expect((await content(store)).generated).toBeUndefined();
  });

  it("stays on show across an edit, and says a refusal instead of showing an older render", async () => {
    const { store, found, text } = await started();
    const { id } = await found("Without meeting");
    await store.viewFixture(WEEK, id);
    const source = await text(WEEK);
    const saved = await store.saveSource(
      WEEK,
      (await content(store)).rev,
      source.replace("All walks", "Every walk"),
    );
    expect(await content(store)).toMatchObject({ fixture: id, generated: { outcome: "rendered" } });
    await store.saveSource(WEEK, saved.ok ? saved.rev : "", source.replace(PREPARED, RAW));
    expect(await content(store)).toMatchObject({
      fixture: id,
      render: null,
      preview: { status: "current" },
      generated: { outcome: "refused", findings: [{ code: "missing-input" }] },
    });
  });

  it("gives way to its example when that changes", async () => {
    const { root, store, found, text } = await started();
    const { id } = await found("Without meeting");
    await store.viewFixture(WEEK, id);
    const standard = "templates/week/examples/standard.json";
    await writeFile(join(root, standard), (await text(standard)).replace("Noor", "Ines"));
    await store.refreshAll();
    const shown = await content(store);
    expect(shown.fixture).toBe("standard");
    expect(shown.generated).toBeUndefined();
    expect(shown.render).not.toBeNull();
    expect(await store.viewFixture(WEEK, id)).toMatchObject({ ok: false, kind: "refused" });
  });

  it("lists cases at a revision, a dozen at most, and none for a message it does not have", async () => {
    const { store } = await started();
    const listed = (await store.cases(WEEK))!;
    expect(listed.rev).toBe((await content(store)).rev);
    expect(listed.cases.length).toBeGreaterThan(5);
    expect(listed.cases.length).toBeLessThanOrEqual(12);
    expect(JSON.stringify(listed)).not.toContain("Mill Lane");
    expect(await store.cases("templates/none/email.html")).toBeUndefined();
  });
});

describe("a comparison with an earlier message", () => {
  it("says what senders must add since then, for the baseline that was chosen", async () => {
    const { store, text } = await started();
    const source = await text(WEEK);
    const first = (await store.open(WEEK))!.rev;
    const words = source.replace("All walks", "Every walk");
    const second = await store.saveSource(WEEK, first, words);
    await store.saveSource(WEEK, second.ok ? second.rev : "", words.replace(PREPARED, RAW));
    for (const revision of [first, second.ok ? second.rev : ""])
      expect((await store.compare(WEEK, revision, "standard"))!.sender).toMatchObject({
        status: "compared",
        warnings: [{ path: "meeting", origins: [{ fileName: WEEK, lineNumber: 4 }] }],
      });

    // The same input for both: one message shows it, and the other refuses it.
    const { cases } = (await store.cases(WEEK))!;
    const omitted = cases.find(({ label }) => label === "Without meeting");
    const { id } = omitted ?? { id: "" };
    if (id !== "")
      expect(await store.compare(WEEK, first, id)).toMatchObject({
        before: expect.anything(),
        changes: null,
      });
  });

  it("is not known while the source does not compile", async () => {
    const { store, text } = await started();
    const first = (await store.open(WEEK))!.rev;
    await store.saveSource(WEEK, first, `${await text(WEEK)}{{ `);
    expect(await store.compare(WEEK, first, "standard")).toMatchObject({
      changes: null,
      sender: { status: "unknown" },
    });
  });
});
