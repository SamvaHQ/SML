import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rename, stat, utimes, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";

import { EditorFileStore } from "../src/editor-store";
import { EDIT_LOCK, withProjectWriter } from "../src/internal/project-writer";
import { editProject, loadProject, type ProjectEdit } from "../src/project";
import { cleanupProjects, htmlProject, tempProject } from "./support/project";

// Every call goes through unless a test says otherwise.
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return { ...actual, rename: vi.fn(actual.rename) };
});

afterEach(cleanupProjects);

const run = promisify(execFile);
const EMAIL = "templates/parcel/email.html";
const SHELL = "components/plain-shell.html";
const LABEL = "Open parcel";
const ROUNDS = 5;

const started = async () => {
  const root = await tempProject(htmlProject());
  const { files, catalog } = await loadProject({ root });
  const { trace } = catalog.templates.find((entry) => entry.entryPath === EMAIL)!;
  const replace = (file: string, before: string, after: string): ProjectEdit => {
    const start = (files[file] as string).indexOf(before);
    return {
      template: "parcel-email",
      revision: trace!.revision,
      file,
      replacements: [{ start, end: start + before.length, before, after }],
    };
  };
  return { root, source: files[EMAIL] as string, revision: trace!.revision, replace };
};
const read = (root: string, path = EMAIL) => readFile(join(root, path), "utf8");
/** What the writers left beside the journal of their edits. */
const left = async (root: string) =>
  (await readdir(join(root, ".samva"))).filter((name) => name !== "edits");

describe("writers of one project", () => {
  it("lets one of two edits of the same text win and refuses the other as stale", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const { root, source, replace } = await started();
      const labels = ["Track it", "Check it"];
      const results = await Promise.all(
        labels.map((label) => editProject({ root }, replace(EMAIL, LABEL, label))),
      );
      const won = results.findIndex((result) => result.ok);
      expect(results[1 - won]).toMatchObject({ ok: false, kind: "stale" });
      expect(await read(root)).toBe(source.replace(LABEL, labels[won]!));
      expect(await left(root)).toEqual([]);
    }
  });

  it("refuses an edit read before another writer changed a file its template shares", async () => {
    const { root, source, replace } = await started();
    const results = await Promise.all([
      editProject({ root }, replace(EMAIL, LABEL, "Track it")),
      editProject({ root }, replace(SHELL, "by hand", "slowly")),
    ]);
    const won = results.findIndex((result) => result.ok);
    expect(results[1 - won]).toMatchObject({ ok: false, kind: "stale" });
    expect((await read(root)) === source).toBe(won === 1);
    expect((await read(root, SHELL)).includes("by hand")).toBe(won === 0);
  });

  it("runs an editor's save and an edit one after the other", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const { root, source, revision, replace } = await started();
      const store = new EditorFileStore({ root });
      await store.catalog();
      const saved = source.replace(LABEL, "Saved label");
      const [save, edit] = await Promise.all([
        store.saveSource(EMAIL, revision, saved),
        editProject({ root }, replace(EMAIL, LABEL, "Edited label")),
      ]);
      expect([save.ok, edit.ok].toSorted()).toEqual([false, true]);
      if (save.ok) expect(edit).toMatchObject({ kind: "stale" });
      else expect(save.kind).toBe("conflict");
      expect(await read(root)).toBe(save.ok ? saved : source.replace(LABEL, "Edited label"));
    }
  });

  it("lets one of two editors open on the same project win", async () => {
    const { root, source, revision } = await started();
    const stores = [new EditorFileStore({ root }), new EditorFileStore({ root })];
    await Promise.all(stores.map((store) => store.catalog()));
    const saves = ["First label", "Second label"].map((label) => source.replace(LABEL, label));
    const results = await Promise.all(
      stores.map((store, index) => store.saveSource(EMAIL, revision, saves[index]!)),
    );
    const won = results.findIndex((result) => result.ok);
    expect(results[1 - won]).toMatchObject({ ok: false, kind: "conflict" });
    expect(await read(root)).toBe(saves[won]);
  });

  it("holds between separate processes", async () => {
    const { root, source, replace } = await started();
    const labels = ["One", "Two", "Three", "Four"];
    const child = (edit: ProjectEdit, at: number) =>
      run(process.execPath, [
        "--input-type=module",
        "--eval",
        `const { runnerImport } = await import(process.argv[1]);
         const { module } = await runnerImport(process.argv[2]);
         const [root, edit, at] = JSON.parse(process.argv[3]);
         await new Promise((done) => setTimeout(done, at - Date.now()));
         const result = await module.editProject({ root }, edit);
         console.log(JSON.stringify(result.ok ? "ok" : result.kind));`,
        import.meta.resolve("vite"),
        resolve(import.meta.dirname, "../src/project.ts"),
        JSON.stringify([root, edit, at]),
      ]);
    // Every process is up before the moment they all start editing.
    const at = Date.now() + 2_500;
    const outcomes = (
      await Promise.all(labels.map((label) => child(replace(EMAIL, LABEL, label), at)))
    ).map(({ stdout }) => JSON.parse(stdout) as string);
    expect(outcomes.toSorted()).toEqual(["ok", "stale", "stale", "stale"]);
    expect(await read(root)).toBe(source.replace(LABEL, labels[outcomes.indexOf("ok")]!));
    expect(await left(root)).toEqual([]);
  }, 60_000);

  it("releases the project when a writer fails", async () => {
    const { root, replace } = await started();
    await expect(
      withProjectWriter(root, () => Promise.reject(new Error("disk gone"))),
    ).rejects.toThrow("disk gone");
    expect(await left(root)).toEqual([]);
    expect(await editProject({ root }, replace(EMAIL, LABEL, "Track it"))).toMatchObject({
      ok: true,
    });
  });

  it("recovers at once from a writer that ended without releasing", async () => {
    const { root, replace } = await started();
    // A process that has ended, so its id names nothing.
    const { stdout } = await run(process.execPath, ["--print", "process.pid"]);
    await mkdir(join(root, ".samva"));
    await writeFile(join(root, EDIT_LOCK), `gone\n${stdout.trim()}\n${hostname()}`);
    const results = await Promise.all(
      ["Track it", "Check it"].map((label) => editProject({ root }, replace(EMAIL, LABEL, label))),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await left(root)).toEqual([]);
  });

  it("waits for a writer that is alive, and takes over once it stops saying so", async () => {
    const { root } = await started();
    const lock = join(root, EDIT_LOCK);
    await mkdir(join(root, ".samva"));
    // Another machine's process: nothing here can tell whether it still runs.
    await writeFile(lock, "elsewhere\n1\nanother-host");
    const beats = setInterval(() => void utimes(lock, new Date(), new Date()), 20);
    const timing = { heartbeat: 100, abandoned: 500, giveUp: 1_000 };
    const enter = () => withProjectWriter(root, () => Promise.resolve("in"), timing);
    expect(await enter()).toBeUndefined();
    expect(await read(root, EDIT_LOCK)).toContain("elsewhere");
    clearInterval(beats);
    expect(await enter()).toEqual({ value: "in" });
    expect(await left(root)).toEqual([]);
  });

  it("gives up in time on a lock that stays quiet for less than an abandoned one", async () => {
    const { root } = await started();
    await mkdir(join(root, ".samva"));
    await writeFile(join(root, EDIT_LOCK), "elsewhere\n1\nanother-host");
    const task = vi.fn(() => Promise.resolve("in"));
    const begun = performance.now();
    const timing = { heartbeat: 20, abandoned: 60_000, giveUp: 200 };
    expect(await withProjectWriter(root, task, timing)).toBeUndefined();
    expect(performance.now() - begun).toBeLessThan(5_000);
    expect(task).not.toHaveBeenCalled();
    expect(await read(root, EDIT_LOCK)).toContain("elsewhere");
  });

  it("gives up in time, trying less and less often, on a lock it cannot take away", async () => {
    const { root } = await started();
    const { stdout } = await run(process.execPath, ["--print", "process.pid"]);
    await mkdir(join(root, ".samva"));
    const lock = `gone\n${stdout.trim()}\n${hostname()}`;
    await writeFile(join(root, EDIT_LOCK), lock);
    const task = vi.fn(() => Promise.resolve("in"));
    const timing = { heartbeat: 20, abandoned: 50, giveUp: 600 };
    const refused = vi.mocked(rename);
    const passes = refused.getMockImplementation()!;
    refused.mockClear();
    refused.mockImplementation(() => Promise.reject(new Error("EACCES")));
    expect(await withProjectWriter(root, task, timing)).toBeUndefined();
    const attempts = refused.mock.calls.length;
    refused.mockImplementation(passes);
    // Waits of at least 30, 60, 120, 240 and 480 ms leave room for five in 600 ms. The last wait is
    // cut to end at the deadline, and a timer can fire just before its time, which adds one.
    expect(attempts).toBeGreaterThan(0);
    expect(attempts).toBeLessThanOrEqual(6);
    expect(task).not.toHaveBeenCalled();
    expect(await read(root, EDIT_LOCK)).toBe(lock);
    expect(await left(root)).toEqual(["edit.lock"]);

    expect(await withProjectWriter(root, task, timing)).toEqual({ value: "in" });
    expect(await left(root)).toEqual([]);
  });

  it("writes nothing once another writer has taken over", async () => {
    const { root, source } = await started();
    const lock = join(root, EDIT_LOCK);
    const wrote = await withProjectWriter(root, async (writer) => {
      await writeFile(lock, "another\n1\nanother-host");
      return writer.replace(join(root, EMAIL), source, "lost");
    });
    expect(wrote).toEqual({ value: false });
    expect(await read(root)).toBe(source);
    // The lock is the other writer's now, so it is left alone.
    expect((await stat(lock)).isFile()).toBe(true);
  });
});
