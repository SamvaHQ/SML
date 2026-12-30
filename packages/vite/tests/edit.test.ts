import { describe, expect, it } from "@effect/vitest";

import {
  CASE_LIMITS,
  CaseRunner,
  caseFromId,
  channelsOf,
  describeEdit,
  errorsIn,
  factsOf,
  familyOf,
  introducedInExamples,
  newExample,
  rowKeysOf,
  senderImpact,
  senderWarnings,
  type CaseResult,
  type CompileChanged,
  type EditSide,
} from "../src/edit";
import { compileProject, type IdentifiedEntry, type ProjectFiles } from "../src/project";
import { NOTICE, PREPARED, RAW, walkingClub, WEEK } from "./support/walking-club";

const assetBase = "https://assets.example.com";
const snapshot = async (files: ProjectFiles, identity?: IdentifiedEntry): Promise<EditSide> => {
  const identities = identity && new Map([[identity.path, identity]]);
  const input = { files, entries: [WEEK, NOTICE], assetBase, identities };
  return { input, project: await compileProject(input) };
};

const emailOf = (side: EditSide) =>
  side.project.templates.find((entry) => entry.entryPath === WEEK)!;

const change = async () => {
  const files = walkingClub();
  const source = String(files[WEEK]);
  const from = await snapshot(files);
  const to = await snapshot({ ...files, [WEEK]: source.replace(PREPARED, RAW) });
  const before = { entry: emailOf(from), source };
  const after = { entry: emailOf(to), input: to.input };
  const impact = await senderImpact(before.entry, after.entry);
  return { from, to, before, after, impact };
};

describe("edits in memory", () => {
  it.each([
    { id: "weekly-v2", locale: "en" },
    { id: "weekly", locale: "fr" },
  ])(
    "reports a sender identity change to $id ($locale) at the same revision",
    async ({ id, locale }) => {
      const files = walkingClub();
      const identity: IdentifiedEntry = {
        path: WEEK,
        family: "week",
        channel: "email",
        pinned: true,
        id: "weekly",
        locale: "en",
      };
      const from = await snapshot(files, identity);
      const to = await snapshot(files, { ...identity, id, locale });
      const before = emailOf(from);
      const after = emailOf(to);
      expect(after.trace!.revision).toBe(before.trace!.revision);
      const sender = await senderImpact(before, after);
      expect(sender).toMatchObject({
        status: "changed",
        changes: [
          { change: "entry-removed", entry: "weekly", locale: "en", breaking: true },
          { change: "entry-added", entry: id, locale, breaking: false },
        ],
      });
      const report = await describeEdit(from, to, false, assetBase);
      expect(report.unaffected).toEqual(["week-sms"]);
      expect(report.templates).toMatchObject([{ id, locale, sender, examples: [] }]);
    },
  );

  it("reports an added sender channel even when the first channel stays the same", async () => {
    const from = await snapshot(walkingClub());
    const email = emailOf(from);
    const notice = from.project.templates.find((entry) => entry.entryPath === NOTICE)!;
    const compiled = { ...email.compiled, sms: notice.compiled.sms! };
    const combined = { ...email, compiled, channels: channelsOf(compiled) };
    const to = { ...from, project: { ...from.project, templates: [combined, notice] } };
    const report = await describeEdit(from, to, false, assetBase);
    expect(report.unaffected).toEqual([notice.id]);
    expect(report.templates).toMatchObject([
      {
        id: email.id,
        sender: { status: "changed", changes: [{ change: "entry-added", channel: "sms" }] },
      },
    ]);
  });

  it("leaves independently compiled entries with the same identity and revision unaffected", async () => {
    const from = await snapshot(walkingClub());
    const to = await snapshot(walkingClub());
    expect(await describeEdit(from, to, false, assetBase)).toMatchObject({
      unaffected: ["week-email", "week-sms"],
      templates: [],
      warnings: [],
    });
  });

  it("uses the destination compiler for both entry and project warnings", async () => {
    const { from, to, before, after, impact } = await change();
    const tried: string[] = [];
    const compile: CompileChanged = async (path, source) => {
      expect(path).toBe(WEEK);
      tried.push(source);
      const { templates } = await compileProject({
        ...to.input,
        entries: [path],
        files: { ...to.input.files, [path]: source },
      });
      return templates[0];
    };
    const warnings = await senderWarnings(before, { ...after, compile }, impact);
    expect(warnings).toMatchObject([{ path: "meeting", repair: { kind: "restore" } }]);
    expect(tried).toEqual([before.source]);

    const original = { ...from, compile: () => Promise.reject(new Error("wrong snapshot")) };
    const report = await describeEdit(original, { ...to, compile }, true, assetBase);
    expect(tried).toEqual([before.source, before.source]);
    expect(report).toEqual(await describeEdit(from, to, true, assetBase));
    expect(report.warnings).toMatchObject([
      { ...warnings[0], patch: { revision: after.entry.trace!.revision, file: WEEK } },
    ]);
    // Restoring the original value would leave the unsaved source unchanged.
    const planned = await describeEdit(from, to, false, assetBase);
    expect(planned.warnings).toEqual(warnings);
    expect(to.input.files[WEEK]).toBe(before.source.replace(PREPARED, RAW));
  });

  it("offers a dry-run patch only when the other files have the same contents", async () => {
    const files = { ...walkingClub(), "logo.png": new Uint8Array([1, 2]) };
    const from = await snapshot(files);
    const changed = String(from.input.files[WEEK])
      .replace(PREPARED, RAW)
      .replace("All walks", "Route map");
    const proposed = { ...files, [WEEK]: changed };
    const warning = async (next: ProjectFiles, written = false) => {
      const report = await describeEdit(from, await snapshot(next), written, assetBase);
      expect(report.warnings).toMatchObject([{ repair: { kind: "restore" } }]);
      return report.warnings[0]!;
    };
    const shared = await warning(proposed);
    expect(shared.patch).toMatchObject({
      file: WEEK,
      replacements: [{ before: "All walks", after: "Route map" }],
    });
    expect((await warning(structuredClone(proposed))).patch).toEqual(shared.patch);
    const { "logo.png": _, ...deleted } = proposed;
    expect((await warning(deleted)).patch).toBeUndefined();
    expect((await warning({ ...proposed, "added.txt": "extra" })).patch).toBeUndefined();
    expect(
      (await warning({ ...proposed, "logo.png": new Uint8Array([1, 3]) })).patch,
    ).toBeUndefined();
    expect((await warning(deleted, true)).patch).toMatchObject({ file: WEEK });
  });

  it("keeps the advice but never substitutes a local compilation for a refusal", async () => {
    const { from, to, before, after, impact } = await change();
    const compile: CompileChanged = async () => undefined;
    const direct = await senderWarnings(before, { ...after, compile }, impact);
    expect(direct).toMatchObject([{ path: "meeting", fix: expect.stringContaining("sender") }]);
    expect(direct[0]).not.toHaveProperty("repair");
    const report = await describeEdit(from, { ...to, compile }, true, assetBase);
    expect(report.warnings).toEqual(direct);
    expect(report.warnings[0]).not.toHaveProperty("patch");
  });

  it("propagates cancellation without retrying", async () => {
    const { from, to, before, after, impact } = await change();
    const stop = new DOMException("Cancelled", "AbortError");
    const compile: CompileChanged = () => Promise.reject(stop);
    await expect(senderWarnings(before, { ...after, compile }, impact)).rejects.toBe(stop);
    await expect(describeEdit(from, { ...to, compile }, false, assetBase)).rejects.toBe(stop);
  });

  it("checks the compiled repair before offering it", async () => {
    const { before, after, impact } = await change();
    const compile: CompileChanged = async () => after.entry;
    const warnings = await senderWarnings(before, { ...after, compile }, impact);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toHaveProperty("repair");
  });

  it("plans a case as a shared example without creating or replacing files", async () => {
    const from = await snapshot(walkingClub());
    const { templates } = from.project;
    const email = emailOf(from);
    const family = familyOf(email, templates);
    expect(family.map((entry) => entry.entryPath).sort()).toEqual([WEEK, NOTICE]);
    const runner = new CaseRunner(email, factsOf(email), rowKeysOf(family));
    const { results } = runner.cover({ limit: CASE_LIMITS.entry });
    const item: CaseResult = results.find((result) => result.outcome === "rendered")!;
    const made = caseFromId(email, item.id, undefined, family);
    expect(made.ok).toBe(true);
    const plan = (name: string) =>
      newExample({ case: item.id, name }, email, from.project, from.input.files);
    expect(plan("Standard")).toMatchObject({ ok: false, kind: "refused" });
    const added = plan("trial");
    expect(added).toMatchObject({ file: "templates/week/examples/trial.json" });
    if (!("file" in added) || !made.ok) return;
    expect(from.input.files[added.file]).toBeUndefined();
    expect(JSON.parse(added.next)).toEqual(made.input);
    const to = await snapshot({ ...from.input.files, [added.file]: added.next });
    expect(errorsIn(to.project).filter(({ severity }) => severity === "error")).toEqual([]);
    expect(introducedInExamples(from.project, to.project)).toEqual([]);
    const report = await describeEdit(from, to, false, assetBase);
    expect(report.templates.map((entry) => entry.entryPath)).toEqual([WEEK, NOTICE]);
    for (const entry of report.templates) expect(entry.examples).toMatchObject([{ name: "trial" }]);
  });
});
