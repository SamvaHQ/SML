import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";

import { runCli, USAGE } from "../src/cli";
import { cleanupProjects, emailTemplate, htmlProject, tempProject } from "./support/project";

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

const UNLINKED = {
  "templates/parcel/examples/unlinked.json": JSON.stringify({ parcel: { code: "P-2", lines: [] } }),
};

describe("sml check", () => {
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
    expect(empty.err).toContain('{ "profile": "html" }');
    const configured = await run(
      await tempProject({ "sml.json": '{ "profile": "html" }' }),
      "check",
    );
    expect(configured).toMatchObject({ code: 2, out: "" });
    expect(configured.err).toContain("templates/<message>/email.html");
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

  it("explains a message it cannot trace", async () => {
    const root = await tempProject(
      htmlProject({ "templates/notice/email.html": "<title>Notice</title>\n<shel></shel>\n" }),
    );
    expect(await run(root, "inspect", "notice/email")).toMatchObject({ code: 1, out: "" });
    const unknown = await run(root, "inspect", "nobody");
    expect(unknown).toMatchObject({ code: 2, out: "" });
    expect(unknown.err).toContain("parcel-email");
    const tsx = await tempProject({ "templates/old.tsx": emailTemplate("old") });
    expect((await run(tsx, "inspect", "old")).err).toContain("written in TSX");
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
