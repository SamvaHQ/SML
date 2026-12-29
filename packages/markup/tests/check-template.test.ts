import { describe, expect, it } from "@effect/vitest";

import { checkTemplate, compileTemplate, introducedErrors } from "../src/compiler";
import { DIAGNOSTIC_CODES } from "../src/diagnostic-codes";
import { formatEmailDiagnostic } from "../src/email/diagnostics";

const ENTRY = "templates/shipped/email.html";
const EXAMPLE = "templates/shipped/examples/standard.json";
const INPUTS = "templates/shipped/inputs.json";
const CARD = "components/order-card.html";

type Files = Record<string, string>;

/** A project whose one email shows `body`. */
const project = (body: string, extra: Files = {}): Files => ({
  [ENTRY]: `<title>Hi {{ name }}</title>\n${body}\n`,
  [EXAMPLE]: JSON.stringify({ name: "Ada", note: "Gift", rows: [{ sku: "a", note: "n" }] }),
  [INPUTS]: JSON.stringify({
    note: { optional: true },
    rows: { items: { properties: { note: { optional: true } } } },
  }),
  ...extra,
});

const errors = (files: Files, entry = ENTRY) =>
  checkTemplate(files, { entry }).filter((item) => item.severity === "error");
const codes = (files: Files, entry = ENTRY) => errors(files, entry).map((item) => item.code);

describe("checkTemplate", () => {
  it("accepts an entry that reads its input", () => {
    expect(
      checkTemplate(project('<p class="text-sm">Hi {{ name }}</p>'), { entry: ENTRY }),
    ).toEqual([]);
  });

  it("needs no brand, Tailwind or the files the entry names", () => {
    const body = [
      '<link rel="stylesheet" href="./gone.css">',
      "<brand-logo></brand-logo>",
      '<order-card title="{{ name }}"></order-card>',
      '<img src="./gone.png" alt="">',
      '<p class="bg-brand text-sm">x</p>',
      "<brand-footer></brand-footer>",
    ].join("\n");
    expect(codes(project(body))).toEqual([]);
  });

  it("reads a component the project holds", () => {
    const body = '<order-card title="{{ name }}"></order-card>';
    expect(codes(project(body, { [CARD]: "<h1>{{ props.title }}</h1>" }))).toEqual([]);
    expect(codes(project(body, { [CARD]: "<h1>{{ name }}</h1>" }))).toContain("component-scope");
  });

  it.each([
    ["an expression in a placeholder", "<p>{{ name + 1 }}</p>", "binding-syntax"],
    ["an event handler", '<p onclick="track()">x</p>', "event-handler"],
    ["a misspelled field", "<p>{{ nmae }}</p>", "unknown-field"],
    ["an unguarded optional field", "<p>{{ note }}</p>", "unguarded-optional"],
    [
      "an unguarded optional field of a row",
      '<p data-each="row in rows">{{ row.note }}</p>',
      "unguarded-optional",
    ],
    ["a class that reads the input", '<p class="text-{{ name }}">x</p>', "dynamic-class"],
  ])("finds %s", (_, body, code) => {
    expect(codes(project(body))).toEqual([code]);
  });

  it("accepts an optional field behind its own condition, in a row too", () => {
    const body = [
      '<p data-if="note">{{ note }}</p>',
      '<div data-each="row in rows"><p data-if="row.note">{{ row.note }}</p></div>',
    ].join("\n");
    expect(codes(project(body))).toEqual([]);
  });

  it.each([
    ["templates/shipped/sms.txt", (text: string) => text],
    [
      "templates/shipped/whatsapp.html",
      (text: string) =>
        `<wa-template language="en_US" category="utility"><wa-body>${text}.</wa-body></wa-template>`,
    ],
  ])("checks the fields %s reads", (entry, message) => {
    const read = (text: string) => codes({ ...project(""), [entry]: message(text) }, entry);
    expect(read("Hi {{ name }}")).toEqual([]);
    expect(read("Hi {{ nmae }}")).toEqual(["unknown-field"]);
    expect(read("Note {{ note }}")).toEqual(["unguarded-optional"]);
  });

  it("checks the field at the end of a WhatsApp button's address", () => {
    const entry = "templates/shipped/whatsapp.html";
    const read = (path: string) => {
      const source = `<wa-template language="en_US" category="utility"><wa-body>Hi.</wa-body><wa-url href="https://example.com/{{ ${path} }}">Open</wa-url></wa-template>`;
      return codes({ ...project(""), [entry]: source }, entry);
    };
    expect(read("name")).toEqual([]);
    expect(read("nmae")).toEqual(["unknown-field"]);
    expect(read("note")).toEqual(["unguarded-optional"]);
  });

  it("reports the same findings as the full compile for the structure", async () => {
    const files = project('<p>{{ nmae }}</p>\n<p onclick="track()">{{ note }}</p>');
    const compiled = await compileTemplate({
      files,
      entry: ENTRY,
      assetBase: "https://assets.example",
      tailwind: false,
    });
    const found = (items: typeof compiled.diagnostics) =>
      items
        .filter((item) => item.severity === "error")
        .map((item) => [item.code, item.message, item.origins]);
    expect(found(compiled.diagnostics).length).toBeGreaterThan(0);
    expect(found(checkTemplate(files, { entry: ENTRY }))).toEqual(found(compiled.diagnostics));
  });

  it("reports a TSX entry with its upgrade recipe", () => {
    const entry = "templates/shipped.tsx";
    const files = {
      [entry]:
        'import { defineTemplate } from "@samva/markup";\nexport default defineTemplate({});',
    };
    const [finding, ...others] = checkTemplate(files, { entry });
    expect(others).toEqual([]);
    expect(finding!.code).toBe("legacy-tsx-template");
    expect(finding!.upgrade).toBe(DIAGNOSTIC_CODES["legacy-tsx-template"].upgrade);
    expect(formatEmailDiagnostic(finding!)).toBe(
      `${entry}:1:10 legacy-tsx-template: ${finding!.message}\n  Fix: ${finding!.fix}\n  Upgrade: ${finding!.upgrade}`,
    );
  });

  it("omits an upgrade recipe and a fix a finding does not have", () => {
    const [finding] = errors(project("<p>{{ name + 1 }}</p>"));
    expect(finding).not.toHaveProperty("upgrade");
    expect(formatEmailDiagnostic(finding!)).toBe(
      `${ENTRY}:2:4 binding-syntax: ${finding!.message}\n  Fix: ${finding!.fix}`,
    );
    expect(formatEmailDiagnostic({ ...finding!, fix: undefined })).toBe(
      `${ENTRY}:2:4 binding-syntax: ${finding!.message}`,
    );
  });

  it("returns damaged files as findings rather than throwing", () => {
    expect(codes(project('<p class="a>x</p>'))).toContain("html-structure");
    expect(codes(project("<p>x</p>", { [EXAMPLE]: "{" }))).toContain("invalid-example");
    expect(codes(project("<p>x</p>", { [INPUTS]: "{" }))).toContain("invalid-inputs");
    expect(
      codes(project("<p>{{ view.a }}</p>", { "templates/shipped/prepare.js": "export {" })),
    ).toContain("syntax-error");
  });

  it("refuses to compile a file that is no entry", async () => {
    const compiled = await compileTemplate({
      files: { "templates/notes.md": "# x" },
      entry: "templates/notes.md",
      assetBase: "https://assets.example",
    });
    expect(compiled.template).toBeUndefined();
    expect(compiled.diagnostics.map((item) => item.code)).toEqual(["no-template"]);
  });

  it("calls an app's React file no template, and never one to convert", async () => {
    const entry = "src/App.tsx";
    const files = { [entry]: "export const App = () => <main>Hello</main>;" };
    const checked = checkTemplate(files, { entry });
    expect(checked.map((item) => item.code)).toEqual(["no-template"]);
    expect(checked[0]).not.toHaveProperty("upgrade");
    const compiled = await compileTemplate({ files, entry, assetBase: "" });
    expect(compiled.diagnostics).toEqual(checked);
    expect(checkTemplate({}, { entry })).toEqual(checked);
  });
});

describe("introducedErrors", () => {
  it("counts only errors the file did not already have", () => {
    const found = (body: string) => checkTemplate(project(body), { entry: ENTRY });
    const before = found("<p>{{ nmae }}</p>");
    const moved = found("<p>x</p>\n<p>{{ nmae }}</p>");
    const worse = found('<p>{{ nmae }}</p><p onclick="track()">x</p>');
    expect(introducedErrors(before, moved)).toEqual([]);
    expect(introducedErrors(before, worse).map((item) => item.code)).toEqual(["event-handler"]);
    expect(introducedErrors(worse, before)).toEqual([]);
    expect(introducedErrors(before, found("<p>{{ nmae }}</p><p>{{ nmae }}</p>"))).toHaveLength(1);
  });
});
