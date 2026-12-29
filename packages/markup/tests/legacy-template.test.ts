import { describe, expect, it } from "@effect/vitest";

import { compileTemplate, legacyTemplates } from "../src/compiler";
import { DIAGNOSTIC_CODES } from "../src/diagnostic-codes";
import { compileIssue } from "../src/issue";
import { GLOBALS, REPLACED } from "../src/prepare/language";
import { render } from "../src/render";

const found = (source: string, path = "templates/welcome.tsx") =>
  legacyTemplates({ [path]: source });

describe("TSX templates among a project's files", () => {
  it.each([
    ["a named import", 'import { defineTemplate } from "@samva/markup";', "defineTemplate"],
    [
      "an alias",
      'import { defineTemplate as template } from "@samva/markup";',
      "defineTemplate as template",
    ],
    [
      "a string-named import",
      'import { "defineTemplate" as template } from "@samva/markup";',
      '"defineTemplate" as template',
    ],
    [
      "a namespace",
      'import * as sml from "@samva/markup";\nexport default sml.defineTemplate({});',
      "sml.defineTemplate",
    ],
    [
      "a namespace taken apart",
      'import * as sml from "@samva/markup";\nconst { defineTemplate: make } = sml;',
      "defineTemplate: make",
    ],
    [
      "a namespace in markup",
      'import * as Mail from "@samva/markup/email";\nexport default () => <Mail.IssueContent />;',
      "Mail.IssueContent",
    ],
    ["a re-export", 'export { defineTemplate } from "@samva/markup";', "defineTemplate"],
    [
      "an issue layout",
      'import { Email, IssueContent as Content } from "@samva/markup/email";',
      "IssueContent as Content",
    ],
    ["an older entry", 'import { defineEmail } from "@samva/markup/template";', "defineEmail"],
  ])("finds %s, where it is written", (_name, source, written) => {
    const [finding, ...others] = found(source);
    expect(others).toEqual([]);
    expect(finding).toMatchObject({
      code: "legacy-tsx-template",
      severity: "error",
      message: expect.stringContaining("templates/welcome.tsx"),
      upgrade: expect.stringContaining("issue-content"),
    });
    expect(source.slice(finding!.span!.start, finding!.span!.end)).toBe(written);
    const line = source.slice(0, finding!.span!.start).split("\n");
    expect(finding!.origins).toEqual([
      {
        fileName: "templates/welcome.tsx",
        lineNumber: line.length,
        columnNumber: line.at(-1)!.length + 1,
      },
    ]);
  });

  it("finds one that does not parse", () => {
    expect(
      found('import { defineTemplate } from "@samva/markup";\nexport default defineTemplate({').map(
        ({ code }) => code,
      ),
    ).toEqual(["legacy-tsx-template"]);
  });

  it.each([
    ["an app's component", "export const App = () => <main>Hi</main>;"],
    ["a function of the same name", "const defineTemplate = () => null; defineTemplate();"],
    ["another package's", 'import { defineTemplate } from "some-cms";'],
    ["a package beside it", 'import { defineTemplate } from "@samva/markup-extras";'],
    ["a type", 'import type { defineTemplate } from "@samva/markup";'],
    ["a type among values", 'import { type defineTemplate } from "@samva/markup";'],
    [
      "the renderer in a page",
      'import * as sml from "@samva/markup/render";\nexport const Page = () => <p>{sml.render(t, {}, { target: "sms" }).text}</p>;',
    ],
    [
      "a member of something else",
      'import * as sml from "@samva/markup/render";\ncms.defineTemplate({}); sml.render(t, {}, {});',
    ],
    ["the name in a string", "const text = \"import { defineTemplate } from '@samva/markup'\";"],
    [
      "a file that does not parse and says nothing",
      'import x from "@samva/markup/render"; const = <',
    ],
  ])("leaves %s alone", (_name, source) => {
    expect(found(source)).toEqual([]);
    expect(found(source, "src/App.jsx")).toEqual([]);
  });

  it("reads scripts alone, and lists every template by path", () => {
    const source = 'import { defineTemplate } from "@samva/markup";';
    expect(
      legacyTemplates({
        "templates/b.jsx": source,
        "emails/a.tsx": source,
        "notes.md": source,
        "templates/logo.tsx": new Uint8Array([1]),
        "templates/shipped/email.html": source,
      }).map(({ origins }) => origins[0]?.fileName),
    ).toEqual(["emails/a.tsx", "templates/b.jsx"]);
  });

  it("refuses one as an entry, beside HTML entries that still compile", async () => {
    const files = {
      "templates/welcome.tsx":
        'import * as sml from "@samva/markup";\nexport default sml.defineTemplate({});',
      "templates/shipped/sms.txt": "Your order has shipped.",
    };
    const old = await compileTemplate({ files, entry: "templates/welcome.tsx", assetBase: "" });
    expect(old.template).toBeUndefined();
    expect(old.diagnostics).toEqual(legacyTemplates(files));
    const sms = await compileTemplate({ files, entry: "templates/shipped/sms.txt", assetBase: "" });
    expect(sms.diagnostics).toEqual([]);
    expect(sms.template).toBeDefined();
  });
});

describe("the recipe that moves one", () => {
  const recipe = DIAGNOSTIC_CODES["legacy-tsx-template"].upgrade;

  it("sends no work to prepare.js that prepare.js refuses", () => {
    const refused = [...Object.keys(GLOBALS), ...Object.keys(REPLACED)];
    expect(refused).toEqual(expect.arrayContaining(["Intl", "toLocaleString"]));
    const step = recipe.split("\n\n").find((part) => part.includes("prepare.js"));
    expect(step).toBeDefined();
    for (const name of refused) expect(step).not.toMatch(new RegExp(`\\b${name}\\b`));
  });

  it("compiles what it says to write", async () => {
    const forms = [
      "{{ order.number }}",
      'data-bind-href="order.trackingUrl"',
      '<p data-if="note">',
      'data-each="item in order.items"',
      'data-key="item.id"',
      'import { fmt } from "@samva/markup/fmt"',
    ];
    for (const form of forms) expect(recipe).toContain(form);
    const compiled = await compileTemplate({
      files: {
        "templates/order/email.html":
          '<title>{{ order.number }}</title><p data-if="note">{{ note }}</p>' +
          '<ul><li data-each="item in order.items" data-key="item.id">{{ item.name }}</li></ul>' +
          '<p>{{ view.total }}</p><a data-bind-href="order.trackingUrl">Track</a>',
        "templates/order/prepare.js":
          'import { fmt } from "@samva/markup/fmt";\n\n' +
          'export function prepare({ order }) {\n  return { total: fmt.money(order.total, "EUR") };\n}\n',
        "templates/order/examples/standard.json": JSON.stringify({
          order: {
            number: "A-1",
            total: 12.5,
            trackingUrl: "https://example.com/a-1",
            items: [{ id: "1", name: "Tea" }],
          },
          note: "By the door",
        }),
      },
      entry: "templates/order/email.html",
      assetBase: "",
    });
    expect(compiled.diagnostics).toEqual([]);
    const { text } = render(compiled.template!, compiled.fixtures["standard"], { target: "email" });
    for (const shown of ["By the door", "Tea", "€12.50"]) expect(text).toContain(shown);

    const issue = await compileIssue({
      files: {
        "issues/may.md":
          "---\ntitle: May\nslug: may\ntopic: news\ndate: 2026-05-01\n---\n\nHello.\n",
        "layout.html":
          "<!doctype html><html><body><h1><issue-title></issue-title></h1>" +
          '<issue-date format="long"></issue-date><issue-content></issue-content></body></html>',
      },
      entry: "issues/may.md",
      assetBase: "",
    });
    expect(issue.diagnostics).toEqual([]);
    expect(render(issue.template!, {}, { target: "email" }).text).toContain("May 1, 2026");
  });
});
