import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { checkInput } from "@samva/markup/compiler";

import { CaseRunner, shares, type CaseResult } from "../src/case-run";
import { runCli } from "../src/cli";
import { caseReport, caseText } from "../src/cli-cases";
import type { CompiledEntry } from "../src/compile";
import { caseFromId, factsOf, madeCase, planCases, type CasePlan } from "../src/input-cases";
import { exportProject, loadProject } from "../src/project";
import { rowKeysOf } from "../src/row-keys";
import { cleanupProjects, tempProject } from "./support/project";
import { EXAMPLES, NOTICE, PREPARED, RAW, walkingClub, WEEK } from "./support/walking-club";

afterEach(cleanupProjects);

const project = (files: Readonly<Record<string, string>> = {}) => tempProject(walkingClub(files));

const entryOf = async (root: string, id = "week-email"): Promise<CompiledEntry> =>
  (await loadProject({ root })).catalog.templates.find((item) => item.id === id)!;

/** One email in a project of its own. */
const message = async (
  source: string,
  examples: Readonly<Record<string, unknown>>,
  files: Readonly<Record<string, string>> = {},
): Promise<CompiledEntry> => {
  const root = await tempProject({
    "sml.json": '{ "profile": "html" }',
    "templates/note/email.html": `<title>Note</title>\n${source}\n`,
    ...Object.fromEntries(
      Object.entries(examples).map(([name, input]) => [
        `templates/note/examples/${name}.json`,
        JSON.stringify(input),
      ]),
    ),
    ...files,
  });
  const { catalog } = await loadProject({ root });
  expect(catalog.failures.flatMap(({ diagnostics }) => diagnostics)).toEqual([]);
  return catalog.templates[0]!;
};

const covered = (entry: CompiledEntry, limit = 500) => new CaseRunner(entry).cover({ limit });

const labelled = (results: readonly CaseResult[], label: string): CaseResult => {
  const found = results.find((item) => item.label === label);
  expect(found, `${label} in ${results.map((item) => item.label).join("; ")}`).toBeDefined();
  return found!;
};

const planOf = (entry: CompiledEntry, seed?: number): CasePlan =>
  planCases(entry, factsOf(entry), rowKeysOf([entry]), seed);

const planned = (entry: CompiledEntry) => planOf(entry).singles;

const run = async (root: string, ...argv: readonly string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, root, {
    out: (line) => void out.push(line),
    err: (line) => void err.push(line),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
};

describe("generated cases", () => {
  it("are the same every time, and each is one change of one example", async () => {
    const entry = await entryOf(await project());
    const [first, second] = [planned(entry), planned(entry)];
    expect(first).toEqual(second);
    expect(new Set(first.map((item) => item.case.id)).size).toBe(first.length);
    for (const { case: item, input } of first) {
      expect(item.edits).toHaveLength(1);
      expect(input).not.toEqual(entry.fixtures[item.example]);
      expect(caseFromId(entry, item.id)).toEqual({ ok: true, case: item, input });
    }
  });

  it("tell a missing field, null, blank text and zero apart", async () => {
    const entry = await message('<p data-if="note">{{ note }}</p><p>{{ count }}</p>', {
      standard: { note: "Bring boots", count: 4 },
    });
    const { results } = covered(entry);
    const inputs = Object.fromEntries(
      planned(entry).map(({ case: item, input }) => [item.label, input]),
    );
    expect(inputs["Without note"]).toEqual({ count: 4 });
    expect(inputs["note is null"]).toEqual({ note: null, count: 4 });
    expect(inputs["note is blank"]).toEqual({ note: "", count: 4 });
    expect(inputs["count is 0"]).toEqual({ note: "Bring boots", count: 0 });
    expect(labelled(results, "Without note").outcome).toBe("rendered");
    expect(labelled(results, "note is blank").look).toBeUndefined();
    expect(labelled(results, "count is 0").outcome).toBe("rendered");
    expect(labelled(results, "Without count")).toMatchObject({
      outcome: "refused",
      diagnostics: [{ code: "missing-input" }],
    });
  });

  it("cover a list with no row, one, and either side of the number a preparation compares with", async () => {
    const entry = await message(
      '<p data-each="walk in view.shown" data-key="walk.id">{{ walk.name }}</p>',
      {
        standard: {
          walks: [
            { id: "a", name: "Heron" },
            { id: "b", name: "Quarry" },
          ],
        },
      },
      {
        "templates/note/prepare.js":
          "export function prepare({ walks }) {\n  return { shown: walks.slice(0, 3) };\n}\n",
      },
    );
    const made = planned(entry);
    const rows = made.flatMap(({ case: item, input }) =>
      item.edits[0]!.do.startsWith("rows.") ? [(input as { walks: { id: string }[] }).walks] : [],
    );
    expect(rows.map((list) => list.length).toSorted()).toEqual([0, 1, 3, 4]);
    // A key names one row, so an added row never repeats one.
    for (const list of rows) expect(new Set(list.map(({ id }) => id)).size).toBe(list.length);
    for (const result of covered(entry).results) expect(result.outcome).not.toBe("failed");
  });

  it("leave alone what a field's own form rules out, and try the values an enum allows", async () => {
    const entry = await message(
      '<p>{{ status }} {{ view.day }} <a data-bind-href="url">Open</a></p>',
      { standard: { status: "planned", at: "2026-05-03", url: "https://example.com/a?b=1" } },
      {
        "templates/note/prepare.js":
          'import { fmt } from "@samva/markup/fmt";\n\nexport function prepare({ at }) {\n  return { day: fmt.date(at, { style: "long" }) };\n}\n',
        "templates/note/inputs.json": '{ "status": { "enum": ["planned", "confirmed"] } }',
      },
    );
    const { results } = covered(entry);
    const labels = results.map(({ label }) => label);
    expect(labels).toContain("Another value of status");
    expect(labels).toContain("More in the address of url");
    expect(labels.filter((label) => /^(Long|Other scripts|Markup)/.test(label))).toEqual([]);
    // The contract allows blank text there, and the message cannot show it.
    expect(labelled(results, "at is blank")).toMatchObject({ outcome: "failed", textual: true });
  });

  it("say what nothing was tried for", async () => {
    const empty = await message(
      '<p data-each="walk in walks">{{ walk.name }}</p><p data-if="note">{{ note }}</p>',
      { standard: { walks: [], note: null } },
    );
    const { gaps, results } = covered(empty);
    expect(gaps.map(({ path }) => path)).toEqual(
      expect.arrayContaining(["walks", "walks.*.name", "note"]),
    );
    expect(results.map(({ label }) => label)).not.toContain("1 row in walks");
  });

  it("find an input the message takes and cannot show, and keep only the change that does it", async () => {
    const entry = await message(
      "<p>{{ view.each }}</p><p>{{ title }}</p>",
      { standard: { total: 12, people: 3, title: "Costs" } },
      {
        "templates/note/prepare.js":
          'import { fmt } from "@samva/markup/fmt";\n\n' +
          "export function prepare({ total, people }) {\n  return { each: fmt.number(total / people) };\n}\n",
      },
    );
    const { results } = covered(entry);
    expect(labelled(results, "people is 0").outcome).toBe("failed");
    const stressed = new CaseRunner(entry).cover({ limit: 200, seed: 42 });
    const failures = stressed.results.filter(({ outcome }) => outcome === "failed");
    expect(failures.map(({ label }) => label)).toEqual(["people is 0"]);
  });

  it("stop at the limit and say how many were left", async () => {
    const entry = await entryOf(await project());
    const all = covered(entry);
    const some = covered(entry, 5);
    expect(all.omitted).toBe(0);
    expect(some.results).toEqual(all.results.slice(0, 5));
    expect(some.omitted).toBeGreaterThan(0);
  });

  it("depend on the seed and on nothing else under stress", async () => {
    const entry = await entryOf(await project());
    const ids = (seed: number) => {
      const { singles, combined } = planOf(entry, seed);
      return [...singles, ...combined].slice(0, 300).map((item) => item.case.id);
    };
    expect(ids(42)).toEqual(ids(42));
    expect(ids(42)).not.toEqual(ids(43));
    expect(ids(42).some((id) => id.includes("+"))).toBe(true);
  });

  it("say how many single changes a limit left out, whether or not a seed adds more", async () => {
    const entry = await entryOf(await project());
    const { length } = planned(entry);
    for (const seed of [undefined, 42])
      for (const limit of [0, 1, 12]) {
        const { results, omitted } = new CaseRunner(entry).cover({ limit, seed });
        expect(results.length, `${seed} ${limit}`).toBe(limit);
        expect(omitted, `${seed} ${limit}`).toBe(length - limit);
      }
    const none = caseReport(entry, new CaseRunner(entry).cover({ limit: 0, seed: 42 }), false);
    expect(none).toMatchObject({ tried: 0, notTried: length });
    expect(caseText(none)).toEqual([`  0 generated cases with seed 42: ${length} not tried`]);
    // Past the single changes there is no end to count to.
    const { omitted } = new CaseRunner(entry).cover({ limit: length + 5, seed: 42 });
    expect(omitted).toBe(0);
  });

  it("share one limit between every message", () => {
    const limits = { entry: 12, command: 96 };
    expect(shares(3, limits)).toEqual([12, 12, 12]);
    expect(shares(10, limits)).toEqual([10, 10, 10, 10, 10, 10, 9, 9, 9, 9]);
    expect(shares(200, limits).reduce((sum, share) => sum + share, 0)).toBe(96);
    expect(shares(0, limits)).toEqual([]);
  });

  it("keep a blank WhatsApp value out, as Meta does, and an email's fields out of an SMS", async () => {
    const root = await project();
    const parcel = covered(await entryOf(root, "parcel-whatsapp")).results;
    for (const result of parcel.filter(({ edits }) => edits[0]!.do === "blank"))
      expect(result.outcome).not.toBe("failed");
    const sms = covered(await entryOf(root, "week-sms")).results;
    expect(new Set(sms.map(({ path }) => path))).toEqual(new Set(["club", "week"]));
  });
});

describe("a case id", () => {
  const omitted = async (entry: CompiledEntry) =>
    madeCase(entry, "standard", [{ do: "omit", at: ["meeting"] }], factsOf(entry))!;

  it("holds nothing the example says", async () => {
    const entry = await entryOf(await project());
    const said = planned(entry).map((item) => JSON.stringify(item.case));
    for (const value of ["Alder", "Noor", "Mill Lane", "Heron", "01632", "example.com"])
      expect(said.filter((text) => text.includes(value))).toEqual([]);
  });

  it("outlives a change of the message, and not one of its example", async () => {
    const root = await project();
    const { id } = (await omitted(await entryOf(root))).case;
    const raw = (await readFile(join(root, WEEK), "utf8")).replace(PREPARED, RAW);
    const changed = await entryOf(await project({ [WEEK]: raw }));
    const again = caseFromId(changed, id);
    expect(again.ok && checkInput(changed.compiled, changed.trace!, again.input)).toMatchObject([
      { code: "missing-input" },
    ]);

    const other = await entryOf(
      await project({
        "templates/week/examples/standard.json": JSON.stringify({
          ...EXAMPLES["standard"],
          leader: "Ines",
        }),
      }),
    );
    expect(caseFromId(other, id)).toMatchObject({ ok: false, kind: "stale", changed: true });
    expect(caseFromId(other, id.replace(":standard:", ":gone:"))).toMatchObject({ kind: "stale" });
    expect(caseFromId(other, id.replace(/^1:/, "7:"))).toMatchObject({ kind: "stale" });
  });

  it.for([
    "",
    "standard",
    "1:standard:0123456789",
    "1:standard:0123456789:omit",
    "1:standard:0123456789:omit@%zz",
    "1:standard:xyz:omit@meeting",
    "1:standard:0123456789:omit@meeting:more",
  ])("refuses %j", async (id) => {
    const entry = await entryOf(await project());
    expect(caseFromId(entry, id)).toMatchObject({ ok: false, kind: "invalid" });
  });

  it("cannot ask for more rows than a message has any use for", async () => {
    const entry = await entryOf(await project());
    const { id } = (await omitted(entry)).case;
    expect(caseFromId(entry, id.replace("omit@meeting", "rows.100000@walks"))).toMatchObject({
      kind: "stale",
    });
    expect(caseFromId(entry, id.replace("omit@meeting", "toString@walks"))).toMatchObject({
      kind: "stale",
    });
    expect(caseFromId(entry, id.replace("omit@meeting", "omit@__proto__"))).toMatchObject({
      kind: "stale",
    });
  });

  it("spells a field whose name has any character", async () => {
    const entry = await entryOf(await project());
    const odd = { ...entry, fixtures: { standard: { "a.b+c@d:e*1'": { "0": "x" } } } };
    const made = madeCase(
      odd,
      "standard",
      [{ do: "blank", at: ["a.b+c@d:e*1'", "0"] }],
      factsOf(entry),
    )!;
    expect(caseFromId(odd, made.case.id)).toEqual({ ok: true, ...made });
  });
});

describe("sml check", () => {
  const written = async (root: string) => {
    const paths = (await readdir(root, { recursive: true, withFileTypes: true }))
      .filter((file) => file.isFile())
      .map((file) => join(file.parentPath, file.name))
      .toSorted();
    return Promise.all(paths.map(async (path) => [path, await readFile(path, "base64")]));
  };

  it("tries cases and changes nothing: no file, schema, revision, example or export", async () => {
    const root = await project();
    const files = await written(root);
    const before = await entryOf(root);
    const { code, out } = await run(root, "check", "--stress", "--seed", "42", "--json");
    expect(code).toBe(0);
    expect(await written(root)).toEqual(files);
    const after = await entryOf(root);
    expect(after.compiled).toEqual(before.compiled);
    expect(after.trace!.revision).toBe(before.trace!.revision);
    const week = JSON.parse(out).templates.find((item: { id: string }) => item.id === "week-email");
    expect(week.examples).toHaveLength(Object.keys(EXAMPLES).length);
    expect(week.cases).toMatchObject({ version: 2, seed: 42 });
    const receipt = await exportProject({ root, out: join(root, "dist") });
    expect(
      receipt.templates
        .find(({ id }) => id === "week-email")!
        .fixtures.map(({ fixture }) => fixture),
    ).toHaveLength(7);
  });

  it("locates a rejected style and suggests a color constraint for generated cases", async () => {
    const file = "templates/note/email.html";
    const source =
      '<title>Sample</title>\n<p style="background-color:#fff;color:#222" data-bind-style-color="order.ink">Ready</p>';
    const root = await tempProject({
      [file]: source,
      "templates/note/examples/standard.json": '{"order":{"ink":"#523284"}}',
    });
    const checked = await run(root, "check", "--examples");
    expect(checked.code).toBe(0);
    expect(checked.out).toMatch(/order\.ink.*hex color/);
    expect(checked.out).not.toContain("minLength");
    const json = await run(root, "check", "--examples", "--json");
    expect(json.out).not.toContain("minLength");
    expect(json.out).toContain("hex color");

    await writeFile(join(root, "templates/note/examples/bad.json"), '{"order":{"ink":"red"}}');
    const rejected = await run(root, "check", "--examples");
    expect(rejected.code).toBe(1);
    expect(rejected.out + rejected.err).toContain(file + ":2:");
    expect(rejected.out + rejected.err).toContain("order.ink");
    const report = JSON.parse((await run(root, "check", "--examples", "--json")).out);
    expect(
      report.templates[0].examples.find((item: { name: string }) => item.name === "bad").findings,
    ).toContainEqual(
      expect.objectContaining({
        code: "invalid-style-value",
        file,
        line: 2,
        path: "order.ink",
        start: source.indexOf("data-bind-style-color"),
        examples: ["bad"],
      }),
    );
  });

  it("locates the component call that supplied the rejected color, including in a loop", async () => {
    const file = "templates/note/email.html";
    const component = "components/item-label.html";
    for (const row of [false, true]) {
      const root = await tempProject({
        [file]: [
          "<title>Sample</title>",
          '<item-label data-bind-ink="first"></item-label>',
          row
            ? '<item-label data-each="row in rows" data-bind-ink="row.ink"></item-label>'
            : '<item-label data-bind-ink="second"></item-label>',
        ].join("\n"),
        [component]: '<p style="background-color:#fff" data-bind-style-color="props.ink">Item</p>',
        "templates/note/examples/standard.json": JSON.stringify({
          first: "#215487",
          ...(row ? { rows: [{ ink: "red" }] } : { second: "red" }),
        }),
      });
      const checked = await run(root, "check", "--examples", "--json");
      expect(checked.code).toBe(1);
      expect(JSON.parse(checked.out).templates[0].examples[0].findings).toContainEqual(
        expect.objectContaining({
          code: "invalid-style-value",
          file: component,
          path: row ? "rows.0.ink" : "second",
          callers: [expect.objectContaining({ file, line: 3 })],
        }),
      );
    }
  });

  it("sums the cases up, and lists them with --examples", async () => {
    const root = await project();
    const brief = await run(root, "check", "week/email");
    expect(brief).toMatchObject({ code: 0, err: "" });
    expect(brief.out).toMatch(/12 generated cases: 10 rendered, 2 refused, \d+ not tried/);
    expect(brief.out).not.toContain("Without meeting");
    const full = await run(root, "check", "week/email", "--examples");
    expect(full.out).toMatch(/Without meeting, from standard {2}renders\n\s+1:standard:\w+:omit/);
  });

  it("replays a case against the message as it is now", async () => {
    const root = await project();
    const listed = JSON.parse((await run(root, "check", "week/email", "--examples", "--json")).out);
    const { id } = listed.templates[0].cases.results.find(
      (item: { label: string }) => item.label === "Without meeting",
    );
    expect(await run(root, "check", "week/email", "--replay", id)).toMatchObject({ code: 0 });

    const edited = await run(
      root,
      "edit",
      "week/email",
      "--replace",
      PREPARED,
      "--with",
      RAW,
      "--json",
    );
    const [warning] = JSON.parse(edited.out).findings;
    expect(warning.case.id).toBe(id);
    const { code, out } = await run(root, "check", "week/email", "--replay", id, "--json");
    expect(code).toBe(1);
    expect(JSON.parse(out)).toMatchObject({
      ok: false,
      templates: [
        {
          id: "week-email",
          replay: { id, outcome: "refused" },
          findings: [{ severity: "error", code: "missing-input", file: WEEK, line: 4 }],
        },
      ],
    });
    // The repair the warning came with is a patch, and the case passes once it is made.
    expect(await patched(root, warning.repair.patch)).toMatchObject({ code: 0 });
    expect(await run(root, "check", "week/email", "--replay", id)).toMatchObject({ code: 0 });
  });

  const patched = async (root: string, patch: unknown) => {
    await writeFile(join(root, "patch.json"), JSON.stringify(patch));
    return run(root, "edit", "--patch", "patch.json", "--json");
  };

  it("tells a stale case from a mistyped one", async () => {
    const root = await project();
    const stale = await run(
      root,
      "check",
      "week/email",
      "--replay",
      "1:standard:0123456789:omit@meeting",
    );
    expect(stale).toMatchObject({ code: 1, err: expect.stringContaining("stale-case") });
    const wrong = await run(root, "check", "week/email", "--replay", "meeting", "--json");
    expect(wrong.code).toBe(2);
    expect(JSON.parse(wrong.out).findings).toMatchObject([{ code: "invalid-case" }]);
  });

  it.for([
    [["--seed", "4"], "--stress"],
    [["--stress", "--seed", "x"], "whole number"],
    [["--stress", "--replay", "1:a:b:c"], "neither"],
  ] as const)("refuses %j", async ([flags, reason]) => {
    const { code, err } = await run(await project(), "check", ...flags);
    expect(code).toBe(2);
    expect(err).toContain(reason);
  });

  /** Only the SMS reads `status`, and only the email reads the walks. */
  const parted = (files: Readonly<Record<string, string>> = {}) =>
    project({
      [NOTICE]: "{{ club }}: this week is {{ status }}.\n",
      "templates/week/inputs.json": '{ "status": { "enum": ["planned", "changed"] } }',
      ...Object.fromEntries(
        Object.entries(EXAMPLES).map(([name, input]) => [
          `templates/week/examples/${name}.json`,
          JSON.stringify({ ...input, status: "planned" }),
        ]),
      ),
      ...files,
    });

  const caseIn = async (root: string, template: string, label: string): Promise<string> => {
    const { out } = await run(root, "check", template, "--examples", "--json");
    return JSON.parse(out).templates[0].cases.results.find(
      (item: { label: string }) => item.label === label,
    ).id;
  };

  it("gives a case of one channel to every channel that shares its example", async () => {
    const root = await parted();
    const id = await caseIn(root, "week/sms", "Another value of status");
    expect(id).toMatch(/:enum\.\w+@status$/);
    const both = await run(root, "check", "week", "--replay", id, "--json");
    expect(both.code).toBe(0);
    const { templates, skipped } = JSON.parse(both.out);
    expect(skipped).toBeUndefined();
    expect(
      templates.map(({ id: name, replay }: { id: string; replay: { outcome: string } }) => [
        name,
        replay.outcome,
      ]),
    ).toEqual([
      ["week-email", "rendered"],
      ["week-sms", "rendered"],
    ]);
    // The email alone can be given it too, though nothing in it reads the field.
    expect(await run(root, "check", "week/email", "--replay", id)).toMatchObject({ code: 0 });
    const kept = await run(root, "edit", "week", "--keep", id, "--as", "changed", "--json");
    expect(kept.code).toBe(0);
    expect(
      JSON.parse(await readFile(join(root, "templates/week/examples/changed.json"), "utf8")),
    ).toMatchObject({ status: "changed" });
  });

  it("still finds such a case stale for another message, a gone example or a changed one", async () => {
    const root = await parted();
    const id = await caseIn(root, "week/sms", "Another value of status");
    expect(await run(root, "check", "parcel/whatsapp", "--replay", id)).toMatchObject({
      code: 1,
      err: expect.stringContaining("stale-case"),
    });
    const [, example = ""] = id.split(":");
    const file = join(root, `templates/week/examples/${example}.json`);
    const source = await readFile(file, "utf8");
    await writeFile(file, source.replace("Noor", "Ines"));
    for (const argv of [
      ["check", "week", "--replay", id],
      ["edit", "week", "--keep", id, "--as", "changed"],
    ])
      // oxlint-disable-next-line no-await-in-loop -- Two commands over one project.
      expect(await run(root, ...argv), argv[0]).toMatchObject({ code: 1 });
  });

  it("fails a replay while a selected message or the project is broken", async () => {
    const root = await parted();
    const id = await caseIn(root, "week/sms", "Another value of status");
    await writeFile(join(root, WEEK), "<title>Week</title>\n<p>{{ club }</p><p data-each>\n");
    const { code, out } = await run(root, "check", "week", "--replay", id, "--json");
    expect(code).toBe(1);
    const report = JSON.parse(out);
    expect(report.ok).toBe(false);
    const [email, sms] = report.templates;
    expect(email).toMatchObject({ entry: WEEK, ok: false });
    expect(email.replay).toBeUndefined();
    expect(email.findings.some((item: { severity: string }) => item.severity === "error")).toBe(
      true,
    );
    expect(sms).toMatchObject({ id: "week-sms", ok: true, replay: { outcome: "rendered" } });
    const text = await run(root, "check", "week", "--replay", id);
    expect(text.code).toBe(1);
    expect(text.out).toMatch(/✗ .*email\.html/);
    expect(text.out).toMatch(/✓ week-sms .*renders/);
    // The one that works passes by itself.
    expect(await run(root, "check", "week/sms", "--replay", id)).toMatchObject({ code: 0 });
  });

  it("fails a replay of a message with an example it refuses", async () => {
    const root = await parted();
    const id = await caseIn(root, "week/sms", "Another value of status");
    await writeFile(join(root, "templates/week/examples/late.json"), '{ "status": "late" }');
    const { code, out } = await run(root, "check", "week/sms", "--replay", id, "--json");
    expect(code).toBe(1);
    expect(JSON.parse(out)).toMatchObject({
      ok: false,
      templates: [{ id: "week-sms", ok: false, replay: { outcome: "rendered" } }],
    });
  });

  it("names a selected message that a replayed case is not for", async () => {
    const root = await parted();
    const id = await caseIn(root, "week/sms", "Another value of status");
    const { code, out } = await run(root, "check", "--replay", id, "--json");
    expect(code).toBe(0);
    const { templates, skipped } = JSON.parse(out);
    expect(templates).toHaveLength(2);
    expect(skipped).toContainEqual({
      entry: "templates/parcel/whatsapp.html",
      id: "parcel-whatsapp",
      reason: "parcel-whatsapp has no example standard now.",
    });
    const text = await run(root, "check", "--replay", id);
    expect(text.out).toMatch(/parcel-whatsapp {2}not given the case: /);
  });

  it("does not repeat what an input holds when it cannot be shown", async () => {
    const root = await project({
      [WEEK]: '<title>Week</title>\n<p>{{ view.day }}</p><p data-if="secret">{{ secret }}</p>\n',
      "templates/week/prepare.js":
        'import { fmt } from "@samva/markup/fmt";\n\nexport function prepare({ day }) {\n  return { day: fmt.date(day, { style: "long" }) };\n}\n',
      "templates/week/examples/standard.json":
        '{ "day": "2026-05-03", "secret": "a very private word" }',
    });
    const { out } = await run(root, "check", "week/email", "--stress", "--json");
    const [template] = JSON.parse(out).templates;
    expect(template.cases.failed).toBeGreaterThan(0);
    expect(JSON.stringify(template)).not.toContain("a very private word");
  });
});

describe("sml inspect --inputs", () => {
  it("says what each field asks for, and what in the project says so", async () => {
    const root = await project({
      "templates/week/inputs.json": '{ "leader": { "minLength": 2 } }',
    });
    const { code, out } = await run(root, "inspect", "week/email", "--inputs", "--json");
    expect(code).toBe(0);
    const [{ inputs }] = JSON.parse(out).templates;
    const about = (path: string) => inputs.find((item: { path: string }) => item.path === path);
    expect(about("meeting")).toMatchObject({ presence: "optional", nullable: true, uses: [] });
    expect(about("leader")).toMatchObject({
      presence: "required",
      limits: { minLength: 2 },
      declared: { file: "templates/week/inputs.json" },
    });
    expect(out).not.toContain("Noor");
    const text = await run(root, "inspect", "week/email", "--inputs", "--target", "meeting");
    expect(text.out).toContain("meeting  string, optional, or null");
    expect(text.out).not.toContain("leader");
    expect(
      await run(root, "inspect", "week/email", "--inputs", "--target", "metting"),
    ).toMatchObject({ code: 2, err: expect.stringContaining("meeting") });
  });
});
