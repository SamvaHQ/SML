import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { checkInput } from "@samva/markup/compiler";

import { renderInput } from "../src/case-run";
import { runCli } from "../src/cli";
import { compileProject } from "../src/compile";
import { EditorFileStore } from "../src/editor-store";
import { readProject } from "../src/load";
import {
  editProject,
  loadProject,
  redoProjectEdit,
  undoProjectEdit,
  type EditedTemplate,
  type ProjectEdit,
  type ProjectEditResult,
} from "../src/project";
import { senderImpact, senderWarnings } from "../src/sender-impact";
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
        label: "Without meeting",
        edits: [{ do: "omit", at: ["meeting"] }],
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
          regression: { edits: [{ do: "omit", at: ["walks", 0, "distance"] }] },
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

describe("a repair of an edit that asks more", () => {
  const warned = (result: ProjectEditResult) => {
    expect(result).toMatchObject({ ok: true });
    return result.ok ? result.warnings : [];
  };

  it("shows the prepared value again, as an edit of the file the warning is about", async () => {
    const { root, replace, text } = await started();
    const source = await text(WEEK);
    const edit = await replace(WEEK, PREPARED, RAW);
    const [planned] = warned(await editProject({ root }, edit, { dryRun: true }));
    expect(planned!.repair).toMatchObject({ kind: "restore", remaining: [] });
    // Before the edit is made, repairing it is leaving it out.
    expect(planned!.patch).toBeUndefined();

    const [saved] = warned(await editProject({ root }, edit));
    const repaired = await editProject({ root }, saved!.patch!);
    expect(warned(repaired)).toEqual([]);
    expect(await text(WEEK)).toBe(source);
    // The patch was for one revision.
    expect(await editProject({ root }, saved!.patch!)).toMatchObject({ ok: false, kind: "stale" });
  });

  it("guards a new place, and a dry run gives the edit with the guard in it", async () => {
    // No walk is of no distance, so a guard hides nothing a sender gives.
    const { root, replace, text, entry } = await started({
      "templates/week/inputs.json":
        '{ "walks": { "items": { "properties": { "distance": { "type": "number", "minimum": 1 } } } } }',
    });
    const edit = await replace(
      WEEK,
      "{{ walk.trail }}",
      "{{ walk.trail }} <em>{{ walk.distance }} km</em>",
    );
    const [planned] = warned(await editProject({ root }, edit, { dryRun: true }));
    expect(planned!.repair).toMatchObject({ kind: "guard" });
    // Any walk may be sent without a distance again. One that has it still has to give a number, so
    // what the repair leaves is what the repaired message warns of.
    const left = warned(await editProject({ root }, planned!.patch!));
    // A field with several of them has one warning, which says each.
    const { remaining } = planned!.repair!;
    expect(left.map(({ message }) => message).join(" ")).toBe(
      remaining.map(({ message }) => message).join(" "),
    );
    for (const { path, message } of remaining) {
      expect(path).toBe("walks.*.distance");
      expect(message).not.toMatch(/must now include|can’t be null/);
      expect(planned!.fix).toContain(message);
    }
    expect(await text(WEEK)).toContain(
      '{{ walk.trail }} <em data-if="walk.distance">{{ walk.distance }} km</em>',
    );
    const { compiled, trace } = await entry();
    const walks = [{ id: "a", trail: "Heron Loop" }];
    expect(checkInput(compiled, trace!, { ...EXAMPLES["standard"], walks })).toEqual([]);
  });

  it("says what a guard leaves for senders to do about the same field", async () => {
    const message = String(walkingClub()[WEEK]);
    const version = async (most: string, shown: string) => {
      const { root } = await started({
        "templates/week/inputs.json": `{ "walks": { "items": { "properties": { "distance": { "type": "number", "minimum": 1${most} } } } } }`,
        [WEEK]: message.replace("{{ walk.trail }}", `{{ walk.trail }} ${shown}`),
      });
      const { input } = await readProject({ root }, [WEEK]);
      const project = await compileProject(input);
      const entry = project.templates.find(({ id }) => id === "week-email")!;
      return { entry, input, source: String(input.files[WEEK]) };
    };
    const before = await version("", '<em data-if="walk.distance">{{ walk.distance }} km</em>');
    const after = await version(', "maximum": 40', "<em>{{ walk.distance }} km</em>");
    const [found, ...others] = await senderWarnings(
      before,
      after,
      await senderImpact(before.entry, after.entry),
    );
    expect(others).toEqual([]);
    const tighter = "`walks.*.distance` has a tighter `maximum`.";
    expect(found!.message).toContain("Senders must now include `walks.*.distance`.");
    expect(found!.repair).toMatchObject({
      kind: "guard",
      remaining: [{ path: "walks.*.distance", message: tighter }],
    });
    expect(found!.fix).toBe(
      `${found!.repair!.message} Senders still have to act on this: ${tighter}`,
    );
  });

  it("does not bring back a value that came from another field", async () => {
    const examples = Object.fromEntries(
      Object.entries(EXAMPLES).map(([name, input]) => [
        `templates/week/examples/${name}.json`,
        JSON.stringify({ ...input, place: "The mill" }),
      ]),
    );
    const { root, replace } = await started(examples);
    const edit = await replace(WEEK, PREPARED, "{{ place }}");
    const [found] = warned(await editProject({ root }, edit, { dryRun: true }));
    expect(found).toMatchObject({ path: "place", repair: { kind: "guard" } });
    // Its paragraph is empty without it, so hiding a blank one takes nothing away.
    expect(found!.fix).toContain("It is hidden when `place` is blank too");
  });

  const spots = (value: unknown, says?: string) =>
    started({
      ...Object.fromEntries(
        Object.entries(EXAMPLES).map(([name, input]) => [
          `templates/week/examples/${name}.json`,
          JSON.stringify({ ...input, spots: value }),
        ]),
      ),
      ...(says === undefined ? {} : { "templates/week/inputs.json": `{ "spots": { ${says} } }` }),
    });

  it.each([
    ["0", 4, "<p>Spots left: {{ spots }}</p>", '"type": "number"', '"minimum": 1'],
    ["blank text", "Lane", "<p>Meet at {{ spots }}</p>", undefined, '"minLength": 1'],
  ])(
    "is no guard where the place says something of %s",
    async (named, value, shown, says, never) => {
      const edit = async (
        root: string,
        replace: Awaited<ReturnType<typeof started>>["replace"],
      ) => {
        const [found] = warned(
          await editProject({ root }, await replace(WEEK, "<ul>", `${shown}\n<ul>`), {
            dryRun: true,
          }),
        );
        return found!;
      };
      const open = await spots(value, says);
      const unsafe = await edit(open.root, open.replace);
      expect(unsafe).toMatchObject({ path: "spots" });
      expect(unsafe.repair).toBeUndefined();
      expect(unsafe.patch).toBeUndefined();
      expect(unsafe.fix).toContain(`only if hiding this element for ${named} is intentional`);
      expect(unsafe.fix).toContain("`spots != null`");
      expect(unsafe.fix).toContain(never);
      // What the fix says to declare is enough for the guard to be safe.
      const closed = await spots(value, [...(says === undefined ? [] : [says]), never].join(", "));
      const safe = await edit(closed.root, closed.replace);
      expect(safe.repair).toMatchObject({ kind: "guard" });
      expect(safe.fix).not.toContain("hidden when");
    },
  );

  /** What an edit that shows `shown` in place of `Details` is offered. */
  const offered = async ({
    body,
    shown,
    example,
    says,
    files,
  }: {
    readonly body: string;
    readonly shown: string;
    readonly example: unknown;
    readonly says?: string;
    readonly files?: Readonly<Record<string, string | Uint8Array>>;
  }) => {
    const file = "templates/tour/email.html";
    const root = await tempProject({
      "sml.json": '{ "profile": "html" }',
      [file]: `<title>Tour</title>\n${body}\n`,
      "templates/tour/examples/standard.json": JSON.stringify(example),
      ...(says === undefined ? {} : { "templates/tour/inputs.json": says }),
      ...files,
    });
    const source = await readFile(join(root, file), "utf8");
    const { catalog } = await loadProject({ root, assetBase: "https://a.example.com" });
    expect(catalog.failures.flatMap(({ diagnostics }) => diagnostics)).toEqual([]);
    const start = source.indexOf("Details");
    const [found] = warned(
      await editProject(
        { root },
        {
          template: "tour-email",
          revision: catalog.templates[0]!.trace!.revision,
          file,
          replacements: [{ start, end: start + 7, before: "Details", after: shown }],
        },
        { dryRun: true },
      ),
    );
    return found!;
  };
  const PIXEL = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const SPOTS = "Spots left: {{ spots }}";
  const least = (stated: string) => `{ "spots": { "type": "number", ${stated} } }`;

  it("is no guard for a place no example shows, in a row or under a condition", async () => {
    const hidden = { body: '<div data-if="open"><p>Details</p></div>', shown: SPOTS };
    const example = { open: false, spots: 4 };
    const unseen = await offered({ ...hidden, example });
    const row = await offered({
      body: '<div data-each="row in walks" data-key="row.id"><div data-if="row.open"><p>Details</p></div></div>',
      shown: "Spots left: {{ row.spots }}",
      example: {
        walks: [
          { id: "a", open: false, spots: 4 },
          { id: "b", open: true, spots: 2 },
        ],
      },
    });
    for (const found of [unseen, row]) {
      expect(found.repair).toBeUndefined();
      expect(found.fix).toContain("only if hiding this element for 0 is intentional");
      expect(found.fix).toContain('If every value is 1 or more, say so with "minimum": 1');
    }
    expect(unseen.fix).toContain("`spots != null`");
    // A row has no name of its own in prepare.js to write the flag with.
    expect(row.fix).not.toContain("!= null");
    const closed = await offered({ ...hidden, example, says: least('"minimum": 1') });
    expect(closed.repair).toMatchObject({ kind: "guard" });
  });

  it.each([
    ["a least value above it", '"minimum": 0.5', true],
    ["values without it", '"enum": [2, 4]', true],
    ["values with it", '"enum": [0, 4]', false],
    ["a range around it", '"minimum": -5', false],
    ["the least it can be", '"minimum": 0', false],
  ])("counts 0 out only where the contract does: %s", async (_, stated, safe) => {
    const found = await offered({
      body: "<p>Details</p>",
      shown: SPOTS,
      example: { spots: 4 },
      says: least(stated),
    });
    expect(found.repair !== undefined).toBe(safe);
  });

  it.each([
    ["text it already had", "<p>Call the leader. Details</p>", SPOTS],
    ["a link beside it", '<p><a href="https://example.com/map">Map</a> Details</p>', SPOTS],
    ["the link it is in", '<p><a href="https://example.com/map">Details</a></p>', SPOTS],
    ["a new link", "<p>Details</p>", `${SPOTS} <a href="https://example.com/map">Map</a>`],
    [
      "an image beside it",
      "<div>Details</div>",
      `${SPOTS} <img src="./map.png" alt="Map" width="9" height="9">`,
    ],
    ["another field", "<p>{{ club }} Details</p>", SPOTS],
    [
      "an image behind it",
      '<style>.map { background-image: url("https://example.com/map.png") }</style><p class="map">Details</p>',
      SPOTS,
    ],
  ])("is no guard that would hide %s with the field", async (_, body, shown) => {
    const found = await offered({
      body,
      shown,
      example: { spots: 4, club: "Alder" },
      says: least('"minimum": 1'),
      files: { "templates/tour/map.png": PIXEL },
    });
    expect(found.repair).toBeUndefined();
    expect(found.fix).toContain("only if hiding everything in this element is intentional");
    expect(found.fix).not.toContain("minimum");
  });

  it("names a way out that keeps 0 and lets the field be left out", async () => {
    const { root, entry, text } = await spots(4, '"type": "number"');
    const shown = '<p data-if="view.hasSpots">Spots left: {{ view.spots }}</p>';
    await writeFile(join(root, WEEK), (await text(WEEK)).replace("<ul>", `${shown}\n<ul>`));
    await writeFile(
      join(root, PREPARE),
      (await text(PREPARE))
        .replace("{ meeting }", "{ meeting, spots }")
        .replace("return {", "return { hasSpots: spots != null, spots: spots ?? 0,"),
    );
    const now = await entry();
    const said = (given: Readonly<Record<string, unknown>>) => {
      const input = { ...EXAMPLES["standard"], ...given };
      expect(checkInput(now.compiled, now.trace!, input)).toEqual([]);
      const rendered = renderInput(now, "case", input);
      return rendered.ok && rendered.text.includes("Spots left: 0");
    };
    expect(said({ spots: 0 })).toBe(true);
    expect(said({})).toBe(false);
  });

  it("is no guard when an example already has the value it would hide", async () => {
    const { root, replace } = await spots(0);
    const edit = await replace(WEEK, "<ul>", "<p>Spots left: {{ spots }}</p>\n<ul>");
    const [found] = warned(await editProject({ root }, edit, { dryRun: true }));
    expect(found!.repair).toBeUndefined();
    expect(found!.fix).toContain("To display 0, return a presence flag and the value");
  });

  it("is not offered when it would change what an example shows, or a file others read", async () => {
    const { root, replace } = await started();
    // One example has a blank meeting point, which a guard would hide.
    const blank = await replace(WEEK, "{{ leader }}", "{{ leader }} <em>{{ meeting }}</em>");
    const [shown] = warned(await editProject({ root }, blank, { dryRun: true }));
    expect(shown).toMatchObject({ path: "meeting" });
    expect(shown!.repair).toBeUndefined();
    const shared = await replace(PREPARE, 'meeting ?? ""', "meeting.trim()");
    const found = warned(await editProject({ root }, shared, { dryRun: true }));
    expect(found.length).toBeGreaterThan(0);
    for (const item of found) expect(item.repair).toBeUndefined();
  });

  it("names the message, when one file is part of several", async () => {
    const { root, replace } = await started({
      "templates/week/sms.txt": "{{ club }}{{ view.meeting }}\n",
    });
    const edit = await replace(PREPARE, 'meeting ?? ""', "meeting.trim()");
    const found = warned(await editProject({ root }, edit, { dryRun: true }));
    expect(found.map(({ template, path }) => [template, path])).toEqual([
      ["week-email", "meeting"],
      ["week-sms", "meeting"],
    ]);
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
    expect(out).toContain("Senders must now include `meeting`.");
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
