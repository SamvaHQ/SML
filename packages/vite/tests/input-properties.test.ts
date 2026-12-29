import { gen, property, type PropertyReport } from "@anomaly/tear/pbt";
import { describe, expect, it } from "@effect/vitest";

import { accepts, CaseRunner, renderInput } from "../src/case-run";
import { compileProject, type CompiledEntry } from "../src/compile";
import { caseFromId } from "../src/input-cases";
import { senderImpact } from "../src/sender-impact";

// The examples of a message show single inputs. These properties make messages and inputs of them at
// random and hold the answers against a model that says what each way to read a field asks of a
// sender. A planted fault has to be found, made small and found again, and its repair has to hold.

const OPTIONS = { failureDir: "none", seed: 31_415n } as const;

/** How a message reads one field, and whether a send can leave it out or give null. */
const READS = {
  /** Shown as it is. */
  direct: { body: (name: string) => `<p>{{ ${name} }}</p>`, prepare: () => "", optional: false },
  /** Shown only where it is there. */
  guarded: {
    body: (name: string) => `<p data-if="${name}">{{ ${name} }}</p>`,
    prepare: () => "",
    optional: true,
  },
  /** Given a value where it is missing. */
  defaulted: {
    body: (name: string) => `<p>{{ view.${name} }}</p>`,
    prepare: (name: string) => `${name}: input.${name} ?? "none"`,
    optional: true,
  },
  /** Shown as it is, where a computed value says so: the mistake the sender hears about. */
  computed: {
    body: (name: string) => `<p data-if="view.has_${name}">{{ ${name} }}</p>`,
    prepare: (name: string) => `has_${name}: (input.${name} ?? "") !== ""`,
    optional: false,
  },
} as const;

type Read = keyof typeof READS;
type Given = "text" | "blank" | "null" | "absent";

const FIELDS = ["club", "leader", "meeting"] as const;
type Field = (typeof FIELDS)[number];
type Message = Readonly<Record<Field, Read>>;

const EXAMPLE: Readonly<Record<string, unknown>> = {
  club: "Alder",
  leader: "Noor",
  meeting: "Mill Lane",
};

const ENTRY = "templates/note/email.html";

const compiled = async (body: string, prepare = ""): Promise<CompiledEntry> => {
  const project = await compileProject({
    files: {
      "sml.json": '{ "profile": "html" }',
      [ENTRY]: body,
      "templates/note/examples/standard.json": JSON.stringify(EXAMPLE),
      ...(prepare === "" ? {} : { "templates/note/prepare.js": prepare }),
    },
    entries: [ENTRY],
    assetBase: "https://assets.example",
  });
  expect(project.failures.flatMap(({ diagnostics }) => diagnostics)).toEqual([]);
  return project.templates[0]!;
};

const built = new Map<string, Promise<CompiledEntry>>();

/** One message, compiled once however often it is drawn. */
const messageOf = (message: Message): Promise<CompiledEntry> => {
  const key = JSON.stringify(message);
  const known = built.get(key);
  if (known !== undefined) return known;
  const prepared = FIELDS.flatMap((name) => READS[message[name]].prepare(name) || []);
  const made = compiled(
    `<title>Note</title>\n${FIELDS.map((name) => READS[message[name]].body(name)).join("\n")}\n`,
    prepared.length === 0
      ? ""
      : `export function prepare(input) {\n  return { ${prepared.join(", ")} };\n}\n`,
  );
  built.set(key, made);
  return made;
};

const inputOf = (given: Readonly<Record<Field, Given>>): Record<string, unknown> =>
  Object.fromEntries(
    FIELDS.flatMap((name) => {
      const how = given[name];
      if (how === "absent") return [];
      return [[name, how === "null" ? null : how === "blank" ? "" : EXAMPLE[name]]];
    }),
  );

/** What the model says of an input: every field a message cannot do without is there. */
const allowed = (message: Message, given: Readonly<Record<Field, Given>>): boolean =>
  FIELDS.every(
    (name) => READS[message[name]].optional || (given[name] !== "absent" && given[name] !== "null"),
  );

const reads = gen.constantFrom<Read>("guarded", "direct", "defaulted", "computed");
const givens = gen.constantFrom<Given>("text", "blank", "null", "absent");
const messages = gen.record({ club: reads, leader: reads, meeting: reads });
const inputs = gen.record({ club: givens, leader: givens, meeting: givens });

describe("what a message asks of its sender", () => {
  it("is what every way it reads a field asks, for any fields at once", async () => {
    const report = await property(messages, inputs, async (message, given) => {
      const entry = await messageOf(message);
      const input = inputOf(given);
      expect(accepts(entry, input)).toBe(allowed(message, given));
      // Whatever a contract takes can be shown.
      if (allowed(message, given)) expect(renderInput(entry, "case", input).ok).toBe(true);
    }).check({ ...OPTIONS, maxRuns: 200 });
    expect(report.status).toBe("passed");
  });

  it("is told by the generated cases, each of which its id makes again", async () => {
    await property(messages, async (message) => {
      const entry = await messageOf(message);
      const before = JSON.stringify(entry.fixtures);
      const { results } = new CaseRunner(entry).cover({ limit: 12 });
      expect(results.length).toBeLessThanOrEqual(12);
      for (const name of FIELDS) {
        const without = results.find(({ label }) => label === `Without ${name}`);
        expect(without?.outcome).toBe(READS[message[name]].optional ? "rendered" : "refused");
      }
      for (const { id, edits } of results)
        expect(caseFromId(entry, id)).toMatchObject({ ok: true, case: { id, edits } });
      expect(JSON.stringify(entry.fixtures)).toBe(before);
    }).check({ ...OPTIONS, maxRuns: 60 });
  });

  it("is compared field by field, with an input that shows each new demand", async () => {
    await property(messages, messages, async (was, is) => {
      const [before, after] = await Promise.all([messageOf(was), messageOf(is)]);
      const impact = await senderImpact(before, after);
      const changes = "changes" in impact ? impact.changes : [];
      const asked = changes.flatMap(({ change, path }) =>
        change === "required-added" ? path : [],
      );
      expect(asked.toSorted()).toEqual(
        FIELDS.filter((name) => READS[was[name]].optional && !READS[is[name]].optional),
      );
      for (const { regression, path } of changes) {
        if (!asked.includes(path)) continue;
        const made = caseFromId(after, regression!.id);
        const input = made.ok ? made.input : undefined;
        expect([accepts(before, input), accepts(after, input)]).toEqual([true, false]);
      }
    }).check({ ...OPTIONS, maxRuns: 60 });
  });
});

interface Found {
  /** The smallest input that still fails. */
  readonly given: Readonly<Record<Field, Given>>;
  readonly replay: string;
}

/** The failure a search ends with, or nothing when the property holds. */
const searched = async (
  run: () => PropertyReport | Promise<PropertyReport>,
): Promise<Found | undefined> =>
  Promise.resolve()
    .then(run)
    .then(
      () => undefined,
      (cause: { readonly propertyReport?: PropertyReport }) => {
        const failure = cause.propertyReport?.failure;
        if (!failure?.args || !failure.token) throw cause;
        return { given: failure.args[0] as Found["given"], replay: failure.token };
      },
    );

describe("a planted fault", () => {
  // The club sends weeks without a meeting point. The mistake reads the field where a computed
  // value says there is one, which no example shows.
  const accepting = (entry: CompiledEntry, replay?: string) =>
    searched(() =>
      property(inputs, (given) => {
        if (given.club !== "text" || given.leader !== "text") return;
        expect(accepts(entry, inputOf(given))).toBe(true);
      }).check({ ...OPTIONS, maxRuns: 400, ...(replay === undefined ? {} : { replay }) }),
    );

  it("in what is asked is found, made small and gone with its repair", async () => {
    const wanted = { club: "direct", leader: "direct" } as const;
    const faulty = await messageOf({ ...wanted, meeting: "computed" });
    const failure = await accepting(faulty);
    expect(failure?.given).toMatchObject({ club: "text", leader: "text" });
    expect(["null", "absent"]).toContain(failure!.given.meeting);
    expect((await accepting(faulty, failure!.replay))?.given).toEqual(failure!.given);
    // Either repair takes the same input, and any other the search comes up with.
    for (const meeting of ["guarded", "defaulted"] as const) {
      // oxlint-disable-next-line no-await-in-loop -- Two repairs of one fault, told apart by name.
      const repaired = await messageOf({ ...wanted, meeting });
      // oxlint-disable-next-line no-await-in-loop -- As above.
      expect(await accepting(repaired, failure!.replay), meeting).toBeUndefined();
      // oxlint-disable-next-line no-await-in-loop -- As above.
      expect(await accepting(repaired), meeting).toBeUndefined();
    }
  });

  // The link has no address when both names are blank, and either of them alone is enough for one.
  const linked = (address: string) =>
    compiled(
      '<title>Note</title>\n<p>{{ club }} {{ leader }}</p>\n<a data-bind-href="view.url">Open</a>\n',
      `export function prepare({ club, leader }) {
  return { url: club === "" && leader === "" ? ${address} : "https://example.com/walks" };
}
`,
    );
  const showing = (entry: CompiledEntry, replay?: string) =>
    searched(() =>
      property(inputs, (given) => {
        const input = inputOf(given);
        if (accepts(entry, input)) expect(renderInput(entry, "case", input).ok).toBe(true);
      }).check({ ...OPTIONS, maxRuns: 400, ...(replay === undefined ? {} : { replay }) }),
    );

  it("that takes two fields at once is found by --stress as the same two", async () => {
    const faulty = await linked('""');
    const failure = await showing(faulty);
    expect(failure?.given).toMatchObject({ club: "blank", leader: "blank" });
    expect((await showing(faulty, failure!.replay))?.given).toEqual(failure!.given);

    const failed = (entry: CompiledEntry, seed?: number) =>
      new CaseRunner(entry)
        .cover({ limit: 200, seed })
        .results.filter(({ outcome }) => outcome === "failed");
    expect(failed(faulty)).toEqual([]);
    const [found, ...others] = failed(faulty, 42);
    expect(found?.edits.map(({ do: how, at }) => `${how} ${at.join(".")}`).toSorted()).toEqual([
      "blank club",
      "blank leader",
    ]);
    // Every other way to the same failure was shrunk to it.
    for (const other of others) expect(other.edits).toHaveLength(2);
    expect(failed(faulty, 42)).toEqual(failed(faulty, 42));

    const repaired = await linked('"https://example.com"');
    expect(await showing(repaired, failure!.replay)).toBeUndefined();
    expect(await showing(repaired)).toBeUndefined();
    expect(failed(repaired, 42)).toEqual([]);
  });
});
