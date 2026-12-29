import { describe, expect, it } from "@effect/vitest";

import { compileTemplate, legacyTemplates } from "../src/compiler";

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
