import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import type { ContractChange as Change } from "@samva/markup/compiler";

import { runCli, USAGE } from "../src/cli";
import { cleanupProjects, htmlProject, LEGACY_TEMPLATE, tempProject } from "./support/project";

afterEach(cleanupProjects);

const run = async (root: string, ...argv: readonly string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, root, {
    out: (text) => void out.push(text),
    err: (text) => void err.push(text),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
};

/** One JSON document is the whole of stdout, and nothing is said beside it. */
const answered = async (root: string, ...argv: readonly string[]) => {
  const { code, out, err } = await run(root, ...argv, "--json");
  expect(err).toBe("");
  return { code, ...JSON.parse(out) };
};

const codes = (findings: readonly { readonly code: string }[]) => findings.map((item) => item.code);

const ids = (templates: readonly { readonly id: string }[]) => templates.map((item) => item.id);

interface Named {
  readonly id: string;
  readonly locale?: string;
}

const EMAIL = "templates/parcel/email.html";
const BROKEN = { "templates/notice/email.html": "<title>Notice</title>\n<shel></shel>\n" };

const fieldwork = async () => {
  const root = await tempProject({});
  const source = resolve(import.meta.dirname, "../../../examples/fieldwork");
  await cp(source, root, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|dist)(?:\/|$)/.test(path.slice(source.length)),
  });
  return root;
};

const UNLINKED = {
  "templates/parcel/examples/unlinked.json": JSON.stringify({ parcel: { code: "P-2", lines: [] } }),
};

/** A newsletter issue and the email that lays it out. */
const ISSUE = {
  "layout.html": "<title>Layout</title>\n<issue-content></issue-content>\n",
  "issues/first.md": "---\ntitle: First news\nslug: first\ntopic: product\n---\nHello.\n",
};

describe("sml check", () => {
  it("carries the migration recipe of a form an older release took, once for the project", async () => {
    const root = await tempProject({
      "templates/a.tsx": LEGACY_TEMPLATE,
      "templates/b.tsx": LEGACY_TEMPLATE,
    });
    const { code, findings, templates, upgrades } = await answered(root, "check");
    expect(code).toBe(1);
    expect(templates).toEqual([]);
    expect(codes(findings)).toEqual(["legacy-tsx-template", "legacy-tsx-template"]);
    expect(Object.keys(upgrades)).toEqual(["legacy-tsx-template"]);
    expect(upgrades["legacy-tsx-template"]).toContain("Convert every file this code names");
    const text = await run(root, "check");
    expect(text.out).toContain("past legacy-tsx-template.");
    expect((await answered(await tempProject(htmlProject()), "check")).upgrades).toBeUndefined();
  });

  it("names each message, renders its examples and exits 0", async () => {
    const root = await tempProject(htmlProject());
    const result = await run(root, "check", "parcel", "--examples");
    expect(result).toMatchObject({ code: 0, err: "" });
    expect(result.out).toContain("✓ parcel-email  templates/parcel/email.html  1 example");
    expect(result.out).toContain("Hello, Ada.");
    expect(result.out).toContain("Parcel P-1 moved.");
    expect(result.out).not.toContain("notice-email");
  });

  it("locates what blocks an example, with its fix, in text and in JSON", async () => {
    const root = await tempProject(htmlProject(UNLINKED));
    const text = await run(root, "check", "parcel/email");
    expect(text.code).toBe(1);
    expect(text.out).toContain("✗ unlinked");
    expect(text.out).toContain("templates/parcel/email.html:5:6");
    expect(text.out).toContain("Fix: Add it to templates/parcel/examples/unlinked.json");

    const json = await run(root, "check", "parcel/email", "--json");
    expect(json.code).toBe(1);
    const report = JSON.parse(json.out);
    expect(report).toMatchObject({
      ok: false,
      assetBase: null,
      templates: [{ id: "parcel-email", family: "parcel", ok: false }],
    });
    expect(report.templates[0].revision).toMatch(/^[0-9a-f]{64}$/);
    const [finding] = report.templates[0].examples[0].findings;
    expect(finding).toMatchObject({
      severity: "error",
      code: "fixture-invalid",
      file: "templates/parcel/email.html",
      line: 5,
      column: 6,
      examples: ["unlinked"],
    });
    const source = await readFile(join(root, finding.file), "utf8");
    expect(source.slice(finding.start, finding.end)).toBe('data-bind-href="parcel.url"');
  });

  it("reports a broken file beside the messages that still compile", async () => {
    const root = await tempProject(
      htmlProject({ "templates/notice/email.html": "<title>Notice</title>\n<shel></shel>\n" }),
    );
    const report = JSON.parse((await run(root, "check", "--json")).out);
    expect(
      Object.fromEntries(
        report.templates.map((item: { id: string; ok: boolean }) => [item.id, item.ok]),
      ),
    ).toEqual({
      "notice-email": false,
      "parcel-email": true,
      "parcel-sms": true,
      "parcel-whatsapp": true,
    });
  });

  it("says what a project needs before it has a message", async () => {
    const empty = await run(await tempProject({}), "check");
    expect(empty).toMatchObject({ code: 2, out: "" });
    expect(empty.err).toContain("templates/<message>/email.html");
    expect(empty.err).not.toContain("sml.json");
    const configured = await run(
      await tempProject({ "sml.json": '{ "profile": "html" }' }),
      "check",
    );
    expect(configured).toMatchObject({ code: 2, out: "" });
    expect(configured.err).toContain("templates/<message>/email.html");
  });
});

describe("sml check selectors", () => {
  it("checks what matches and reports each name that does not", async () => {
    const root = await fieldwork();
    const result = await answered(root, "check", "shipped/email", "typo", "shiped", "--examples");
    expect(result).toMatchObject({ code: 2, ok: false, assetBase: null });
    expect(ids(result.templates)).toEqual(["shipped-email"]);
    expect(result.templates[0].ok).toBe(true);
    expect(result.templates[0].examples.length).toBeGreaterThan(0);
    expect(codes(result.findings)).toEqual(["unknown-template", "unknown-template"]);
    const [typo, shiped] = result.findings;
    expect(typo).toMatchObject({ severity: "error", message: "No template matches typo." });
    expect(typo.fix).toContain("shipped-email");
    expect(typo.fix).toContain("reset-email");
    expect(typo.fix).not.toContain("Did you mean");
    expect(shiped.fix).toContain("Did you mean shipped? ");

    const text = await run(root, "check", "shipped/email", "typo");
    expect(text.code).toBe(2);
    expect(text.out).toContain("✓ shipped-email");
    expect(text.err).toContain("unknown-template");
    expect(text.err).toContain("No template matches typo.");
  });

  it("reports names when none of them matches", async () => {
    const root = await fieldwork();
    const result = await answered(root, "check", "shipped/emial", "nobody");
    expect(result).toMatchObject({ code: 2, ok: false, templates: [] });
    expect(result.findings.map((item: { message: string }) => item.message)).toEqual([
      "No template matches shipped/emial.",
      "No template matches nobody.",
    ]);
    expect(result.findings[0].fix).toContain("Did you mean shipped/email? ");
    const text = await run(root, "check", "nobody");
    expect(text).toMatchObject({ code: 2, out: "" });
    expect(text.err).toContain("shipped-sms");
  });

  it("takes a message as a group and a repeated name once", async () => {
    const root = await fieldwork();
    const group = await answered(root, "check", "shipped", "shipped", "shipped-email");
    expect(group).toMatchObject({ code: 0, ok: true, findings: [] });
    expect(ids(group.templates).toSorted()).toEqual([
      "shipped-email",
      "shipped-sms",
      "shipped-whatsapp",
    ]);
    const unknown = await answered(root, "check", "typo", "typo");
    expect(codes(unknown.findings)).toEqual(["unknown-template"]);
  });

  it("points at a file whose id is unknown because it does not compile", async () => {
    const root = await tempProject({ ...ISSUE, "issues/torn.md": "---\ntitle: Torn\n" });
    const result = await answered(root, "check", "torn");
    expect(result.code).toBe(2);
    expect(result.findings[0].fix).toContain("issues/torn.md did not compile");
  });
});

describe("sml --json failures", () => {
  it("reports a project with no templates, and the names asked of it", async () => {
    const root = await tempProject({ "sml.json": '{ "profile": "html" }' });
    const all = await answered(root, "check");
    expect(all).toMatchObject({ code: 2, ok: false, assetBase: null, templates: [] });
    expect(codes(all.findings)).toEqual(["no-template"]);
    expect(all.findings[0].fix).toContain("templates/<message>/email.html");
    expect(codes((await answered(root, "check", "typo")).findings)).toEqual([
      "no-template",
      "unknown-template",
    ]);
    const inspected = await answered(root, "inspect", "typo");
    expect(inspected).toMatchObject({ code: 2, ok: false, templates: [] });
    expect(codes(inspected.findings)).toEqual(["no-template", "unknown-template"]);
  });

  it("reports the configuration rather than the names when it cannot be read", async () => {
    const root = await tempProject(htmlProject({ "sml.json": "{" }));
    for (const argv of [
      ["check", "parcel"],
      ["inspect", "parcel"],
    ]) {
      const result = await answered(root, ...argv);
      expect(result).toMatchObject({ code: 1, ok: false, templates: [] });
      expect(codes(result.findings)).toEqual(["invalid-project-config"]);
    }
  });

  it.each(["check", "inspect"])("reports a project %s cannot read", async (command) => {
    const root = await tempProject(htmlProject());
    await rm(join(root, "theme.css"));
    await mkdir(join(root, "theme.css"));
    const result = await answered(root, command, "parcel");
    expect(result).toMatchObject({ code: 1, ok: false, templates: [] });
    expect(codes(result.findings)).toEqual(["project-unreadable"]);
    const text = await run(root, command, "parcel");
    expect(text).toMatchObject({ code: 1, out: "" });
    expect(text.err).toContain("project-unreadable");
  });

  it.each(["check", "inspect"])("reports a --root %s cannot find", async (command) => {
    const root = await tempProject({});
    const result = await answered(root, command, "parcel", "--root", "elsewhere");
    expect(result).toMatchObject({ code: 2, ok: false, templates: [] });
    expect(result.findings[0]).toMatchObject({ code: "project-unreadable" });
    expect(result.findings[0].message).toContain(join(root, "elsewhere"));
  });

  it.each([
    [["check", "--fast"], "invalid-arguments", "--fast"],
    [["check", "--port", "1"], "invalid-arguments", "--port"],
    [["check", "--root"], "invalid-arguments", "--root"],
    [["build"], "invalid-arguments", "--json"],
    [["inspect"], "invalid-arguments", "Name one template"],
    [["inspect", "parcel/email", "typo"], "invalid-arguments", "parcel/email, typo"],
    [["publish"], "unknown-command", "publish"],
    [[], "unknown-command", "Name a command"],
  ] as const)("answers %j with one document", async (argv, code, said) => {
    const root = await tempProject(htmlProject());
    const result = await answered(root, ...argv);
    expect(result).toMatchObject({ code: 2, ok: false, templates: [] });
    expect(codes(result.findings)).toEqual([code]);
    expect(result.findings[0].message).toContain(said);
    expect(result.findings[0].fix).toEqual(expect.any(String));
  });
});

describe("sml inspect", () => {
  it("shows an action's label and address with the characters written there", async () => {
    const root = await tempProject(htmlProject());
    const result = await run(root, "inspect", "parcel/email", "--target", "action", "--json");
    expect(result.code).toBe(0);
    const [template] = JSON.parse(result.out).templates;
    expect(template).toMatchObject({ id: "parcel-email", channel: "email" });
    expect(
      template.values.map((value: { source: { written: string } }) => value.source.written),
    ).toEqual(['data-bind-href="parcel.url"', "Open parcel"]);
    expect(template.values.map((value: { action: number }) => value.action)).toEqual([0, 0]);
  });

  it("narrows to an input path, and to every channel of a message", async () => {
    const root = await tempProject(htmlProject());
    const result = await run(root, "inspect", "parcel", "--target", "parcel.code");
    expect(result.code).toBe(0);
    for (const id of ["parcel-email", "parcel-sms", "parcel-whatsapp"])
      expect(result.out).toContain(`${id}  revision `);
    expect(result.out).not.toContain("parcel.lines");
  });

  it("reports an unknown name with the ids to choose from", async () => {
    const root = await fieldwork();
    const result = await answered(root, "inspect", "shiped/email");
    expect(result).toMatchObject({ code: 2, ok: false, templates: [] });
    expect(codes(result.findings)).toEqual(["unknown-template"]);
    expect(result.findings[0].message).toBe("No template matches shiped/email.");
    expect(result.findings[0].fix).toContain("Did you mean shipped/email? ");
    expect(result.findings[0].fix).toContain("reset-email");
  });

  it("reports why a template does not compile, beside the channels that do", async () => {
    const alone = await answered(await tempProject(htmlProject(BROKEN)), "inspect", "notice");
    expect(alone).toMatchObject({ code: 1, ok: false, templates: [] });
    expect(alone.findings.length).toBeGreaterThan(0);
    expect(alone.findings[0]).toMatchObject({
      severity: "error",
      file: "templates/notice/email.html",
    });

    const root = await tempProject(
      htmlProject({ "templates/parcel/whatsapp.html": "<shel></shel>\n" }),
    );
    const mixed = await answered(root, "inspect", "parcel");
    expect(mixed).toMatchObject({ code: 1, ok: false });
    expect(ids(mixed.templates)).toEqual(["parcel-email", "parcel-sms"]);
    expect(mixed.findings[0].file).toBe("templates/parcel/whatsapp.html");
    const text = await run(root, "inspect", "parcel");
    expect(text.out).toContain("parcel-sms  revision ");
    expect(text.err).toContain("templates/parcel/whatsapp.html");
  });

  it("reports a Markdown message it does not trace", async () => {
    const root = await tempProject(ISSUE);
    const result = await answered(root, "inspect", "first");
    expect(result).toMatchObject({ code: 2, ok: false, templates: [] });
    expect(codes(result.findings)).toEqual(["untraced-template"]);
    expect(result.findings[0].message).toContain("first is written in Markdown");
  });

  it("reports a --target that matches nothing", async () => {
    const root = await tempProject(htmlProject());
    const result = await answered(root, "inspect", "parcel", "--target", "parcel.cod");
    expect(result).toMatchObject({ code: 2, ok: false });
    expect(codes(result.findings)).toEqual(["unknown-target"]);
    expect(result.findings[0].fix).toContain("Did you mean parcel.code? ");
    expect(result.templates).toHaveLength(3);
    const partly = await answered(root, "inspect", "parcel", "--target", "action");
    expect(partly).toMatchObject({ code: 0, ok: true, findings: [] });
  });

  it("explains a message it cannot trace", async () => {
    const root = await tempProject(
      htmlProject({ "templates/notice/email.html": "<title>Notice</title>\n<shel></shel>\n" }),
    );
    expect(await run(root, "inspect", "notice/email")).toMatchObject({ code: 1, out: "" });
    const unknown = await run(root, "inspect", "nobody");
    expect(unknown).toMatchObject({ code: 2, out: "" });
    expect(unknown.err).toContain("parcel-email");
    const issue = await tempProject(ISSUE);
    expect((await run(issue, "inspect", "first")).err).toContain("written in Markdown");
  });
});

describe("a message in two languages", () => {
  const LOCALES = {
    "locales/en.json": JSON.stringify({ default: true, strings: { moved: "Your parcel moved." } }),
    "locales/hi.json": JSON.stringify({ strings: { moved: "आपका पार्सल चल पड़ा।" } }),
    "templates/news/email.en.html": "<title>{{ strings.moved }}</title><p>{{ code }}</p>\n",
    "templates/news/email.hi.html": "<title>{{ strings.moved }}</title><p>{{ code }}</p>\n",
    "templates/news/examples/standard.json": JSON.stringify({ code: "P-1" }),
  };

  it("is named by its message, its channel or its language", async () => {
    const root = await tempProject(htmlProject(LOCALES));
    const both = await answered(root, "check", "news/email");
    expect(both.templates.map(({ id, locale }: Named) => [id, locale])).toEqual([
      ["news-email-en", "en"],
      ["news-email-hi", "hi"],
    ]);
    const one = await answered(root, "check", "news/email.hi", "--examples");
    expect(ids(one.templates)).toEqual(["news-email-hi"]);
    expect(one.templates[0].examples[0].email.subject).toBe("आपका पार्सल चल पड़ा।");
    const typo = await answered(root, "check", "news/email.ta");
    expect(typo.findings[0].fix).toContain("Did you mean news/email.");
  });

  it("shows where a translated string is used and what it says", async () => {
    const root = await tempProject(htmlProject(LOCALES));
    const result = await answered(root, "inspect", "news/email.hi", "--target", "strings.moved");
    expect(result.templates[0]).toMatchObject({ locale: "hi" });
    expect(result.templates[0].values[0]).toMatchObject({
      field: "subject",
      translation: "strings.moved",
      translationFile: "locales/hi.json",
      text: "आपका पार्सल चल पड़ा।",
      source: { written: "{{ strings.moved }}" },
    });
    expect(result.templates[0].files).toContain("locales/hi.json");
  });

  it("names the fallback file to edit beside the use of a translated string", async () => {
    const root = await tempProject(
      htmlProject({
        ...LOCALES,
        "locales/hi.json": JSON.stringify({ fallback: "en", strings: {} }),
      }),
    );
    const args = ["inspect", "news/email.hi", "--target", "strings.moved"];
    const result = await answered(root, ...args);
    expect(result.templates[0].values[0]).toMatchObject({
      translationFile: "locales/en.json",
      source: { file: "templates/news/email.hi.html" },
    });
    expect((await run(root, ...args)).out).toContain("from locales/en.json");
  });
});

describe("sml inspect of a prepared message", () => {
  it("shows which input a prepared value came from", async () => {
    const root = await tempProject(
      htmlProject({
        "templates/count/prepare.js":
          "export function prepare(input) {\n  return { total: input.lines.length };\n}\n",
        "templates/count/email.html": "<title>Count</title><p>{{ view.total }} lines</p>\n",
        "templates/count/examples/standard.json": JSON.stringify({ lines: ["a", "b"] }),
      }),
    );
    const checked = await answered(root, "check", "count", "--examples");
    expect(checked).toMatchObject({ code: 0, ok: true });
    expect(checked.templates[0].examples[0].email.text).toContain("2 lines");
    const { templates } = await answered(root, "inspect", "count", "--target", "lines");
    expect(templates[0].preparation).toMatchObject({ file: "templates/count/prepare.js" });
    expect(templates[0].values[0]).toMatchObject({
      view: "view.total",
      computed: { from: ["lines"], source: { written: "input.lines.length" } },
    });
  });
});

describe("sml types", () => {
  it("prints an interface for each template asked for", async () => {
    const root = await tempProject(htmlProject());
    const result = await run(root, "types", "parcel/email");
    expect(result).toMatchObject({ code: 0, err: "" });
    expect(result.out).toContain("What templates/parcel/email.html reads.");
    expect(result.out).toMatch(/export (?:interface|type) ParcelEmail/);
    expect(result.out).not.toContain("ParcelSms");
  });

  it("prints nothing when a template it needs does not compile", async () => {
    const root = await tempProject(htmlProject(BROKEN));
    const result = await run(root, "types");
    expect(result).toMatchObject({ code: 1, out: "" });
    expect(result.err).toContain("templates/notice/email.html");
    expect(await run(root, "types", "nobody")).toMatchObject({ code: 2, out: "" });
  });
});

describe("sml contract", () => {
  const saved = async (root: string): Promise<void> => {
    const { out } = await run(root, "contract", "--json");
    await writeFile(join(root, "contracts.json"), out);
  };

  it("answers with no change for the project it was saved from", async () => {
    const root = await tempProject(htmlProject());
    await saved(root);
    const result = await answered(root, "contract", "--against", "contracts.json");
    expect(result).toMatchObject({ code: 0, ok: true, changes: [] });
    expect((await run(root, "contract")).out).toContain("parcel-whatsapp\n  validation ");
  });

  it("names a new required input, on the channel that needs it and no other", async () => {
    const root = await tempProject(htmlProject());
    await saved(root);
    const email = join(root, EMAIL);
    await writeFile(email, `${await readFile(email, "utf8")}<p>{{ parcel.depot }}</p>\n`);
    const example = join(root, "templates/parcel/examples/usual.json");
    const input = JSON.parse(await readFile(example, "utf8"));
    await writeFile(
      example,
      JSON.stringify({ ...input, parcel: { ...input.parcel, depot: "North" } }),
    );
    const result = await answered(root, "contract", "--against", "contracts.json");
    expect(result).toMatchObject({ code: 1, ok: false });
    expect(
      result.changes.map(({ entry, review, breaking }: Change) => [entry, review, breaking]),
    ).toEqual([["parcel-email", "validation", true]]);
    const text = await run(root, "contract", "parcel", "--against", "contracts.json");
    expect(text.out).toContain("What a send must hold\n  breaking parcel-email");
  });

  it("refuses a file that holds no contracts", async () => {
    const root = await tempProject(htmlProject({ "torn.json": "{", "other.json": "{}" }));
    for (const file of ["torn.json", "other.json", "absent.json"]) {
      const result = await answered(root, "contract", "--against", file);
      expect(result).toMatchObject({ code: 2, ok: false });
      expect(codes(result.findings)).toEqual(["invalid-arguments"]);
    }
  });
});

describe("sml build", () => {
  it("writes every example and fails when one is blocked", async () => {
    const clean = await tempProject(htmlProject());
    expect((await run(clean, "build")).code).toBe(0);
    expect(await readFile(join(clean, "dist/templates/parcel-email/usual.txt"), "utf8")).toContain(
      "Hello, Ada.",
    );
    const blocked = await tempProject(htmlProject(UNLINKED));
    const result = await run(blocked, "build", "--out", "pages");
    expect(result.code).toBe(1);
    expect(result.err).toContain("parcel.url");
    expect(
      await readFile(join(blocked, "pages/templates/parcel-email/usual.txt"), "utf8"),
    ).toContain("Hello, Ada.");
  });
});

describe("sml", () => {
  it.each([
    [["--help"], 0],
    [[], 2],
    [["publish"], 2],
    [["check", "--port", "1"], 2],
    [["check", "--fast"], 2],
    [["inspect"], 2],
    [["dev", "--port", "many"], 2],
  ] as const)("answers %j with exit code %i", async (argv, code) => {
    const root = await tempProject(htmlProject());
    const result = await run(root, ...argv);
    expect(result.code).toBe(code);
    if (code === 2) expect(result.out).toBe("");
    else expect(result.out).toBe(USAGE);
  });
});
