import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";

import { CaseRunner, renderInput } from "../src/case-run";
import type { CompiledEntry } from "../src/compile";
import { caseFromId, factsOf, planCases, type CasePlan } from "../src/input-cases";
import { editProject, loadProject } from "../src/project";
import { familyOf, repeatedKey, rowKeysOf, type RowKeys } from "../src/row-keys";
import { cleanupProjects, tempProject } from "./support/project";

afterEach(cleanupProjects);

const EMAIL = "templates/note/email.html";

/** One message, whose examples are inputs with a list of `lines`. */
const project = (
  body: string,
  examples: Readonly<Record<string, unknown>>,
  files: Readonly<Record<string, string>> = {},
): Promise<string> =>
  tempProject({
    "sml.json": '{ "profile": "html" }',
    [EMAIL]: `<title>Note</title>\n${body}\n`,
    ...Object.fromEntries(
      Object.entries(examples).map(([name, input]) => [
        `templates/note/examples/${name}.json`,
        JSON.stringify(input),
      ]),
    ),
    ...files,
  });

const familyIn = async (root: string): Promise<readonly CompiledEntry[]> => {
  const { catalog } = await loadProject({ root });
  expect(catalog.failures.flatMap(({ diagnostics }) => diagnostics)).toEqual([]);
  return catalog.templates;
};

interface Planned extends CasePlan {
  readonly entry: CompiledEntry;
  readonly keys: RowKeys;
}

const planOf = async (root: string, id = "note-email", seed?: number): Promise<Planned> => {
  const templates = await familyIn(root);
  const entry = templates.find((item) => item.id === id)!;
  const keys = rowKeysOf(familyOf(entry, templates));
  return { entry, keys, ...planCases(entry, factsOf(entry), keys, seed) };
};

const loop = (key: string, shown = "{{ line.label }}"): string =>
  `<p data-each="line in lines" data-key="${key}">${shown}</p>`;

const linesOf = (input: unknown): readonly unknown[] =>
  (input as { readonly lines: readonly unknown[] }).lines;

/** The list of the example with one row more, and the id of the case that has it. */
const larger = ({ singles }: CasePlan, at = "lines") => {
  const found = singles.find(
    ({ case: item }) =>
      item.edits[0]!.at.join(".") === at && /^rows\.[1-9]\d*\../.test(item.edits[0]!.do),
  );
  return found === undefined ? undefined : { id: found.case.id, input: found.input };
};

describe("a row a case adds", () => {
  const label = "Coat";
  it.each([
    ["text", "line.sku", ["XL", "S"], "XL-2", "1:"],
    ["text another row has", "line.sku", ["XL", "XL-2"], "XL-3", "2:"],
    ["a number", "line.sku", [1, 2], 2001, "1:"],
    ["a number another row has", "line.sku", [1, 2001], 3001, "2:"],
    ["a day", "line.sku", ["2026-05-03", "2026-05-05"], "2026-05-06", "2:"],
    ["the last day of a year", "line.sku", ["2026-12-31T09:00"], "2027-01-01T09:00", "2:"],
  ])("has a key of its own, from %s", async (_, key, skus, added, version) => {
    const plan = await planOf(
      await project(loop(key), { standard: { lines: skus.map((sku) => ({ sku, label })) } }),
    );
    const { id, input } = larger(plan)!;
    expect(linesOf(input)).toEqual([...skus, added].map((sku) => ({ sku, label })));
    expect(id.startsWith(version)).toBe(true);
    expect(id).toMatch(/:rows\.\d+\.sku@lines$/);
    expect(caseFromId(plan.entry, id)).toMatchObject({ ok: true, case: { id }, input });
  });

  it("has one below a field of the row, or is the key itself", async () => {
    const below = await planOf(
      await project(loop("line.info.sku"), {
        standard: { lines: [{ info: { sku: "XL", size: 4 }, label }] },
      }),
    );
    expect(linesOf(larger(below)!.input)[1]).toEqual({ info: { sku: "XL-1", size: 4 }, label });
    expect(larger(below)!.id).toMatch(/^2:.*:rows\.2\.info\.sku@lines$/);

    const itself = await planOf(
      await project(loop("line", "{{ line }}"), { standard: { lines: ["Blue", "Green"] } }),
    );
    const { id, input } = larger(itself)!;
    expect(linesOf(input)).toEqual(["Blue", "Green", "Blue-2"]);
    expect(caseFromId(itself.entry, id)).toMatchObject({ ok: true, input });
    // The same row twice is no input of a list whose rows are told apart.
    expect(itself.singles.map(({ case: item }) => item.edits[0]!.do)).not.toContain("twice");
  });

  it("has every key any channel or language of the message tells it by", async () => {
    const lines = [
      { id: "a", sku: "XL", label },
      { id: "b", sku: "S", label },
    ];
    const root = await project(
      loop("line.sku"),
      { standard: { lines } },
      {
        "templates/note/email.hi.html": `<title>Note</title>\n${loop("line.id")}\n`,
        "templates/note/prepare.js":
          "export function prepare({ lines }) {\n  return { count: lines.length };\n}\n",
        "templates/note/sms.txt": "{{ view.count }} lines\n",
      },
    );
    const templates = await familyIn(root);
    const ids = templates.flatMap((entry) => {
      const keys = rowKeysOf(familyOf(entry, templates));
      const found = larger(planCases(entry, factsOf(entry), keys));
      return found === undefined ? [] : [{ entry: entry.id, ...found }];
    });
    expect(ids.map(({ entry }) => entry)).toContain("note-sms");
    for (const { id, input } of ids) {
      expect(id).toMatch(/:rows\.3\.id%2Csku@lines$/);
      expect(linesOf(input)[2]).toEqual({ id: "a-2", sku: "XL-2", label });
    }
  });

  it("keeps the ids of rows nobody gave a key", async () => {
    const plan = async (rows: readonly unknown[], shown: string) =>
      planOf(
        await project(`<p data-each="line in lines">${shown}</p>`, { standard: { lines: rows } }),
      );
    expect(larger(await plan([{ id: "a", label }], "{{ line.label }}"))!.id).toMatch(
      /^1:.*:rows\.2\.id@lines$/,
    );
    const plain = (await plan(["Blue"], "{{ line }}")).singles.map(({ case: item }) => item.id);
    expect(plain.some((id) => /^1:.*:rows\.2@lines$/.test(id))).toBe(true);
    expect(plain.some((id) => /^1:.*:twice@lines$/.test(id))).toBe(true);
  });
});

describe("a list prepare.js returns", () => {
  const body = `<p data-each="line in view.lines" data-key="line.sku">{{ line.label }}</p>`;
  const standard = {
    lines: [
      { sku: "XL", label: "Coat", sent: true },
      { sku: "XL-2", label: "Scarf", sent: true },
      { sku: "S", label: "Hat", sent: false },
    ],
  };
  const prepared = (value: string) => ({
    "templates/note/prepare.js": `export function prepare({ lines }) {\n  return { lines: ${value} };\n}\n`,
  });

  it("has the key of the input rows it shows", async () => {
    const plan = await planOf(
      await project(body, { standard }, prepared("lines.filter((line) => line.sent)")),
    );
    expect([...plan.keys]).toEqual([
      ["lines", { prepared: false, keys: [{ path: ["sku"], across: false }] }],
    ]);
    expect(linesOf(larger(plan)!.input).at(-1)).toMatchObject({ sku: "XL-3" });
  });

  it("gets no more rows when prepare.js works its key out, and that is said", async () => {
    const plan = await planOf(
      await project(
        body,
        { standard },
        // oxlint-disable-next-line no-template-curly-in-string -- It is the text of a file.
        prepared("lines.map((line) => ({ ...line, sku: `${line.label} ${line.sku}` }))"),
      ),
    );
    expect(larger(plan)).toBeUndefined();
    expect(plan.gaps).toContainEqual({
      path: "lines",
      reason: expect.stringContaining("prepare.js works out what tells its rows apart"),
    });
    expect(plan.singles.map(({ case: item }) => item.label)).toContain("No lines");
  });

  it("is told apart by one key when it shows the rows of several lists", async () => {
    const boxes = [
      { id: "one", lines: [{ sku: "XL", label: "Coat" }] },
      { id: "two", lines: [{ sku: "S", label: "Hat" }] },
    ];
    const root = await project(
      body,
      { standard: { boxes } },
      {
        "templates/note/prepare.js":
          "export function prepare({ boxes }) {\n  return { lines: boxes.flatMap((box) => box.lines) };\n}\n",
      },
    );
    const plan = await planOf(root, undefined, 3);
    expect(plan.keys.get("boxes.*.lines")?.keys).toEqual([{ path: ["sku"], across: true }]);
    // A third box would have the lines of the first.
    expect(plan.gaps.map(({ path }) => path)).toContain("boxes");
    for (const { input } of [...plan.singles, ...plan.combined])
      expect(repeatedKey(plan.keys, { boxes }, input)).toBeUndefined();
  });
});

describe("a key with no room", () => {
  const constrained = (says: string, skus: readonly unknown[]) =>
    project(
      loop("line.sku"),
      { standard: { lines: skus.map((sku) => ({ sku, label: "Coat" })) } },
      {
        "templates/note/inputs.json": `{ "lines": { "items": { "properties": { "sku": { ${says} } } } } }`,
      },
    );

  it.each([
    ["values", '"enum": ["XL", "S", "M"]', ["XL", "S"]],
    ["a length", '"maxLength": 2', ["XL", "S"]],
    ["a size", '"maximum": 40', [1, 2]],
  ])("is a gap and no refused case, for %s", async (_, says, skus) => {
    const plan = await planOf(await constrained(says, skus));
    expect(larger(plan)).toBeUndefined();
    expect(plan.gaps).toContainEqual({
      path: "lines",
      reason: expect.stringContaining("lines.*.sku"),
    });
    // Fewer rows need no new key.
    expect(plan.singles.map(({ case: item }) => item.label)).toContain("1 row in lines");
  });

  it("is not given the value of another row", async () => {
    const plan = await planOf(await constrained('"type": "number"', [4, 0]));
    const labels = plan.singles.map(({ case: item }) => item.label);
    expect(labels).not.toContain("lines.0.sku is 0");
    expect(plan.gaps).toContainEqual({
      path: "lines.*.sku",
      reason: "“lines.0.sku is 0” was not tried, because two rows would have the same lines.*.sku.",
    });
  });
});

describe("a kept or replayed case", () => {
  const standard = {
    lines: [
      { sku: "XL", label: "Coat" },
      { sku: "XL-2", label: "Scarf" },
    ],
  };

  it("is the same input after the message changed, and the example it becomes has it", async () => {
    const root = await project(loop("line.sku"), { standard });
    const { id, input } = larger(await planOf(root))!;
    const source = await readFile(join(root, EMAIL), "utf8");
    await writeFile(
      join(root, EMAIL),
      source.replace("{{ line.label }}", "<b>{{ line.label }}</b>"),
    );
    const { entry } = await planOf(root);
    expect(caseFromId(entry, id)).toMatchObject({ ok: true, input });
    const edit = { template: entry.id, revision: entry.trace!.revision, case: id, name: "larger" };
    expect(await editProject({ root }, edit)).toMatchObject({ ok: true, written: true });
    const kept = await readFile(join(root, "templates/note/examples/larger.json"), "utf8");
    expect(JSON.parse(kept)).toEqual(input);
    const after = await planOf(root);
    expect(renderInput(after.entry, "larger", after.entry.fixtures["larger"]).ok).toBe(true);
  });

  it("is stale when its id is from before new keys were told from those there", async () => {
    const { entry, ...plan } = await planOf(await project(loop("line.sku"), { standard }));
    const { id } = larger(plan)!;
    expect(id.startsWith("2:")).toBe(true);
    for (const other of [id.replace(/^2:/, "1:"), id.replace(/^2:/, "3:")])
      expect(caseFromId(entry, other)).toMatchObject({ ok: false, kind: "stale", changed: false });
    const [first] = plan.singles.filter(({ case: item }) => item.id.startsWith("1:"));
    expect(caseFromId(entry, first!.case.id)).toMatchObject({ ok: true });
    expect(caseFromId(entry, first!.case.id.replace(/^1:/, "2:"))).toMatchObject({ kind: "stale" });
  });

  it("does not become an example that has a row's key twice", async () => {
    const root = await project(loop("line.sku"), { standard });
    const { entry, singles } = await planOf(root);
    // As a check made it before the loop had a key.
    const id = singles[0]!.case.id.replace(/[^:]+$/, "rows.3@lines");
    expect(caseFromId(entry, id)).toMatchObject({ ok: true });
    const edit = { template: entry.id, revision: entry.trace!.revision, case: id, name: "larger" };
    const result = await editProject({ root }, edit);
    expect(result).toMatchObject({ ok: false, kind: "stale" });
    expect(JSON.stringify(result)).toContain("lines.*.sku");
  });
});

it("no case a seed chooses has a row's key twice, whatever the keys are", async () => {
  const parts = [{ code: "a" }, { code: "a-2" }, { code: "b" }];
  const order = {
    lines: [
      { sku: 1, label: "Coat", parts },
      { sku: 2001, label: "Hat", parts: parts.slice(0, 1) },
      { sku: 0, label: "Scarf", parts: [] },
    ],
    tags: ["new", "new-2"],
  };
  const root = await project(
    `<div data-each="line in lines" data-key="line.sku">{{ line.label }}<i data-each="part in line.parts" data-key="part.code">{{ part.code }}</i></div>
<p data-each="tag in tags" data-key="tag">{{ tag }}</p>`,
    { standard: order, short: { ...order, lines: order.lines.slice(0, 2) } },
  );
  for (const seed of [1, 7, 42]) {
    // oxlint-disable-next-line no-await-in-loop -- One seed after another over one project.
    const plan = await planOf(root, undefined, seed);
    const all = [...plan.singles, ...[...plan.combined].slice(0, 600)];
    expect(all.some(({ case: item }) => item.edits.length > 1)).toBe(true);
    for (const { case: item, input } of all) {
      expect(repeatedKey(plan.keys, plan.entry.fixtures[item.example], input), item.id).toBe(
        undefined,
      );
      expect(caseFromId(plan.entry, item.id)).toMatchObject({ ok: true, input });
    }
  }
  const { entry, keys } = await planOf(root);
  const { results } = new CaseRunner(entry, factsOf(entry), keys).cover({ limit: 200, seed: 7 });
  expect(results.filter(({ outcome }) => outcome === "failed")).toEqual([]);
});
