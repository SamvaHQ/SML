import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { checkInput } from "@samva/markup/compiler";

import { runCli } from "../src/cli";
import { EditorFileStore } from "../src/editor-store";
import {
  editProject,
  loadProject,
  redoProjectEdit,
  undoProjectEdit,
  type EditedTemplate,
  type ProjectEdit,
  type ProjectEditResult,
} from "../src/project";
import { cleanupProjects, tempProject } from "./support/project";
import {
  EXAMPLES,
  NOTICE,
  PREPARE,
  PREPARED,
  RAW,
  REQUIRED,
  walkingClub,
  WEEK,
} from "./support/walking-club";

afterEach(cleanupProjects);

const started = async (files: Readonly<Record<string, string>> = {}) => {
  const root = await tempProject(walkingClub(files));
  const text = (path: string) => readFile(join(root, path), "utf8");
  const entry = async (id = "week-email") =>
    (await loadProject({ root })).catalog.templates.find((item) => item.id === id)!;
  const replace = async (file: string, before: string, after: string): Promise<ProjectEdit> => {
    const start = (await text(file)).indexOf(before);
    expect(start).toBeGreaterThan(-1);
    return {
      template: "week-email",
      revision: (await entry()).trace!.revision,
      file,
      replacements: [{ start, end: start + before.length, before, after }],
    };
  };
  return { root, text, entry, replace };
};

const reached = (result: ProjectEditResult, id = "week-email"): EditedTemplate => {
  expect(result).toMatchObject({ ok: true });
  return (result.ok ? result.templates : []).find((item) => item.id === id)!;
};

const at = async (text: (path: string) => Promise<string>, file: string, written: string) => {
  const source = await text(file);
  const start = source.indexOf(written);
  return { file, start, end: start + written.length };
};

describe("an edit that asks more of the sender", () => {
  it("is named when all seven examples still render the same", async () => {
    const { root, text, entry, replace } = await started();
    const before = await entry();
    const condition = await at(text, WEEK, 'data-if="view.hasMeeting"');
    const edit = await replace(WEEK, PREPARED, RAW);

    const result = await editProject({ root }, edit, { dryRun: true });
    const { examples, sender } = reached(result);
    expect(Object.keys(before.fixtures).toSorted()).toEqual(Object.keys(EXAMPLES).toSorted());
    expect(examples).toEqual([]);
    expect(sender.status).toBe("changed");
    const changes = sender.status === "changed" ? sender.changes : [];
    // Eight other fields were needed before and still are, so nothing is said about them.
    expect(new Set(changes.map(({ path }) => path))).toEqual(new Set(["meeting"]));
    expect(changes[0]).toMatchObject({
      review: "validation",
      change: "required-added",
      breaking: true,
      path: "meeting",
      uses: [
        {
          source: await at(async () => (await text(WEEK)).replace(PREPARED, RAW), WEEK, RAW),
          conditions: [{ source: condition, reads: "view.hasMeeting" }],
        },
      ],
      regression: {
        example: "standard",
        edits: [{ omit: ["meeting"] }],
        diagnostics: [{ code: "missing-input" }],
      },
    });
    expect(result).toMatchObject({ unaffected: expect.arrayContaining(["week-sms"]) });

    // The claim holds when the same input is given to both versions.
    const { meeting: _, ...omitted } = EXAMPLES["standard"]!;
    expect(checkInput(before.compiled, before.trace!, omitted)).toEqual([]);
    await editProject({ root }, edit);
    const after = await entry();
    expect(checkInput(after.compiled, after.trace!, omitted)).toMatchObject([
      { code: "missing-input" },
    ]);
  });

  it("is named alike by a dry run, the save, undo and redo", async () => {
    const { root, replace } = await started();
    const edit = await replace(WEEK, PREPARED, RAW);
    const planned = reached(await editProject({ root }, edit, { dryRun: true }));
    const saved = reached(await editProject({ root }, edit));
    expect(saved).toEqual(planned);
    // The same edit again is about a revision that is gone, and says nothing of a sender.
    expect(await editProject({ root }, edit, { dryRun: true })).toMatchObject({
      ok: false,
      kind: "stale",
    });

    const undone = reached(await undoProjectEdit({ root }));
    expect(undone.sender).toMatchObject({
      status: "changed",
      changes: expect.arrayContaining([
        expect.objectContaining({ path: "meeting", change: "required-removed", breaking: false }),
      ]),
    });
    expect(JSON.stringify(undone.sender)).not.toContain('"breaking":true');
    expect(reached(await redoProjectEdit({ root })).sender).toEqual(planned.sender);
  });

  it("goes away when the prepared field is shown again", async () => {
    const { root, replace } = await started();
    await editProject({ root }, await replace(WEEK, PREPARED, RAW));
    const repair = await editProject({ root }, await replace(WEEK, RAW, PREPARED));
    const { examples, sender } = reached(repair);
    expect(examples).toEqual([]);
    expect(JSON.stringify(sender)).not.toContain('"breaking":true');
  });

  it("follows a read into the preparation and through a component", async () => {
    const { root, text, replace } = await started({
      "components/meet-card.html": '<div data-if="props.shown"><slot></slot></div>\n',
      [WEEK]: `<title>Week</title>\n<meet-card data-bind-shown="view.hasMeeting"><p>${PREPARED}</p></meet-card>\n`,
    });
    const slotted = await editProject({ root }, await replace(WEEK, PREPARED, RAW), {
      dryRun: true,
    });
    expect(reached(slotted).sender).toMatchObject({
      changes: expect.arrayContaining([
        expect.objectContaining({
          change: "required-added",
          uses: [
            expect.objectContaining({
              conditions: [
                {
                  source: expect.objectContaining({ file: "components/meet-card.html" }),
                  reads: "view.hasMeeting",
                },
              ],
            }),
          ],
        }),
      ]),
    });
    const undefaulted = await editProject(
      { root },
      await replace(PREPARE, 'meeting ?? ""', "meeting.trim()"),
      { dryRun: true },
    );
    expect(reached(undefaulted).sender).toMatchObject({
      changes: expect.arrayContaining([
        expect.objectContaining({
          change: "required-added",
          uses: [expect.objectContaining({ source: expect.objectContaining({ file: PREPARE }) })],
        }),
      ]),
    });
    expect(await text(PREPARE)).toContain("??");
  });

  it("finds a field of a row, and the first example that has one", async () => {
    const { root, replace } = await started();
    const edit = await replace(
      WEEK,
      "{{ walk.trail }}",
      "{{ walk.trail }}, {{ walk.distance }} km",
    );
    const { sender } = reached(await editProject({ root }, edit, { dryRun: true }));
    expect(sender).toMatchObject({
      changes: [
        {
          path: "walks.*.distance",
          change: "required-added",
          regression: { edits: [{ omit: ["walks", 0, "distance"] }] },
        },
      ],
    });
  });

  it("stays quiet about a change of words, and of a message that asks for nothing more", async () => {
    const { root, replace } = await started();
    const words = await editProject({ root }, await replace(WEEK, "All walks", "Every walk"));
    expect(reached(words).sender).toEqual({ status: "unchanged" });
    const example = await editProject(
      { root },
      await replace("templates/week/examples/standard.json", "Noor", "Ines"),
    );
    expect(reached(example, "week-sms").sender).toEqual({ status: "unchanged" });
  });

  it("says a message that did not compile could not be compared", async () => {
    const { root, replace, text } = await started();
    await editProject({ root }, await replace(WEEK, "All walks", "Every walk"));
    await writeFile(join(root, NOTICE), "{{ club }: broken {{");
    const edited = await editProject({ root }, await replace(WEEK, PREPARED, RAW), {
      dryRun: true,
    });
    expect(edited).toMatchObject({ ok: true, uncompared: [{ id: "week-sms", entryPath: NOTICE }] });
    expect(edited.ok && edited.unaffected).not.toContain("week-sms");
    expect(await text(WEEK)).toContain(PREPARED);
  });

  it("does not hold a step back to source that did not compile to be safe", async () => {
    const { root, text } = await started();
    const store = new EditorFileStore({ root });
    const good = await text(WEEK);
    const opened = await store.open(WEEK);
    const broken = await store.saveSource(WEEK, opened!.rev, `${good}{{ `, "one");
    const mended = await store.saveSource(WEEK, broken.ok ? broken.rev : "", `${good}\n`, "two");
    expect(mended).toMatchObject({ ok: true });
    const { sender, after } = reached(await undoProjectEdit({ root }, { dryRun: true }));
    expect(after).toBeUndefined();
    expect(sender).toMatchObject({ status: "unknown", diagnostics: [{ severity: "error" }] });
    await undoProjectEdit({ root });
    expect(reached(await redoProjectEdit({ root }, { dryRun: true })).sender).toMatchObject({
      status: "unknown",
    });
  });

  it("rejects the same eight omissions before and after", async () => {
    const { root, entry, replace } = await started();
    const refusals = async () => {
      const { compiled, trace } = await entry();
      return REQUIRED.map((path) => {
        const input = structuredClone(EXAMPLES["standard"]!);
        const owner = path
          .slice(0, -1)
          // oxlint-disable-next-line samva/no-unsafe-type-assertion -- The paths are of this file's own example.
          .reduce<Record<string, unknown>>((value, part) => value[part] as never, input);
        delete owner[path.at(-1)!];
        return checkInput(compiled, trace!, input).map(({ code, message }) => [code, message]);
      });
    };
    const before = await refusals();
    expect(before.every((found) => found.length === 1)).toBe(true);
    await editProject({ root }, await replace(WEEK, PREPARED, RAW));
    expect(await refusals()).toEqual(before);
  });
});

const run = async (root: string, ...argv: readonly string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, root, {
    out: (line) => void out.push(line),
    err: (line) => void err.push(line),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
};

describe("sml edit", () => {
  const edit = ["edit", "week/email", "--replace", PREPARED, "--with", RAW, "--dry-run"];

  it("warns about the field, where it is read and what would now be refused", async () => {
    const { root } = await started();
    const { code, out, err } = await run(root, ...edit);
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(out).toContain("every example renders the same");
    expect(out).toContain("`meeting` is now required.");
    expect(out).toContain(`${WEEK}:4:6`);
    expect(out).toContain("view.hasMeeting");
    expect(out).toContain("{{ view.meeting }}");
    expect(out).not.toContain("Mill Lane");
  });

  it("carries the same as a warning in JSON, without values from an example", async () => {
    const { root } = await started();
    const { code, out } = await run(root, ...edit, "--json");
    expect(code).toBe(0);
    const result = JSON.parse(out);
    expect(result).toMatchObject({
      ok: true,
      written: false,
      findings: [{ severity: "warning", code: "sender-input-changed", file: WEEK, line: 4 }],
      templates: [{ id: "week-email", examples: [], sender: { status: "changed" } }],
    });
    for (const { meeting } of Object.values(EXAMPLES))
      if (meeting !== "") expect(out).not.toContain(String(meeting));
  });
});

describe("the local editor", () => {
  const narrowed = (content: { readonly diagnostics: readonly { readonly code: string }[] }) =>
    content.diagnostics.filter(({ code }) => code === "sender-input-changed");

  it("keeps the warning on the message until the change is taken back", async () => {
    const { root, replace, text } = await started();
    const store = new EditorFileStore({ root });
    expect(narrowed((await store.open(WEEK))!)).toEqual([]);
    const edit = await replace(WEEK, PREPARED, RAW);
    const planned = await store.editProject(WEEK, { action: "plan", edit });
    expect(reached(planned!).sender).toMatchObject({ status: "changed" });
    expect(narrowed((await store.open(WEEK))!)).toEqual([]);
    await store.editProject(WEEK, { action: "apply", edit });
    expect(narrowed((await store.open(WEEK))!)).toHaveLength(1);
    // Looking at another example is no change of the message.
    await store.viewFixture(WEEK, "long");
    expect(narrowed((await store.open(WEEK))!)).toHaveLength(1);
    await store.editProject(WEEK, { action: "undo" });
    expect(narrowed((await store.open(WEEK))!)).toEqual([]);

    // Text typed in Source, and a file another program writes, are changes like any other.
    const { rev } = (await store.open(WEEK))!;
    const source = await text(WEEK);
    await store.saveSource(WEEK, rev, source.replace(PREPARED, RAW));
    expect(narrowed((await store.open(WEEK))!)).toHaveLength(1);
    await writeFile(join(root, WEEK), source);
    await store.refreshAll();
    expect(narrowed((await store.open(WEEK))!)).toEqual([]);
  });
});
