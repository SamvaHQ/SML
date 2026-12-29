import { describe, expect, it } from "@effect/vitest";

import { compileIssue } from "../src/issue";
import { INSTANCE_PATH_ATTRIBUTE, previewEmail } from "../src/preview";
import { render } from "../src/render-template";
import { compileTemplate } from "../src/sml/compile";

const ENTRY = "templates/preview/email.html";
const ROW = "components/preview-row.html";

const SOURCE = `<title>Hi {{ name }}</title>
<div>
  <h1 class="text-lg">Hello {{ name }}</h1>
  <p data-if="vip">Thanks for being a member</p>
  <ul>
    <preview-row data-each="item in items" label="{{ item }}"></preview-row>
  </ul>
  <div class="flex gap-2"><p>One</p><p>Two</p></div>
</div>
`;

const compile = async () => {
  const compiled = await compileTemplate({
    files: {
      [ENTRY]: SOURCE,
      [ROW]: "<li>{{ props.label }}</li>\n",
      "templates/preview/examples/standard.json": JSON.stringify({
        name: "Ada",
        items: ["a", "b"],
        vip: true,
      }),
      "templates/preview/examples/plain.json": JSON.stringify({
        name: "Bo",
        items: [],
        vip: false,
      }),
    },
    entry: ENTRY,
    assetBase: "https://assets.example",
  });
  expect(compiled.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  return compiled;
};

describe("previewEmail", () => {
  it("delivers the same document as render, plus an instance path on every element", async () => {
    const { template, fixtures } = await compile();
    const input = fixtures.standard;
    const plain = render(template!, input, { target: "email" });
    const preview = previewEmail(template!, input);
    expect(preview.subject).toBe(plain.subject);
    expect(preview.text).toBe(plain.text);
    const stripped = preview.html.replaceAll(
      new RegExp(` ${INSTANCE_PATH_ATTRIBUTE}="[^"]*"`, "g"),
      "",
    );
    expect(stripped).toBe(plain.html);
  });

  it("resolves each stamped element to a selection at its rendered range", async () => {
    const { template, fixtures } = await compile();
    const preview = previewEmail(template!, fixtures.standard);
    const paths = [
      ...preview.html.matchAll(new RegExp(`${INSTANCE_PATH_ATTRIBUTE}="([^"]*)"`, "g")),
    ].map((match) => match[1]);
    expect(preview.selections.map((selection) => selection.instancePath).toSorted()).toEqual(
      paths.toSorted(),
    );
    for (const selection of preview.selections) {
      const slice = preview.html.slice(selection.start, selection.end);
      expect(slice.startsWith(`<${selection.tag}`)).toBe(true);
      expect(slice).toContain(`${INSTANCE_PATH_ATTRIBUTE}="${selection.instancePath}"`);
    }
  });

  it("points the heading at its span in the entry and a component's element at its own file", async () => {
    const { template, fixtures } = await compile();
    const preview = previewEmail(template!, fixtures.standard);
    const heading = preview.selections.find((selection) => selection.tag === "h1");
    const lines = SOURCE.split("\n");
    expect(heading?.origins).toEqual([
      {
        fileName: ENTRY,
        lineNumber: lines.findIndex((l) => l.includes("<h1")) + 1,
        columnNumber: lines.find((l) => l.includes("<h1"))!.indexOf("<h1") + 1,
      },
    ]);
    expect(heading?.authored).toBe(true);
    const rows = preview.selections.filter((selection) => selection.tag === "li");
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.origins[0]?.fileName)).toEqual([ROW, ROW]);
    expect(rows.map((row) => [row.occurrence, row.occurrences])).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });

  it("selects only what the fixture renders", async () => {
    const { template, fixtures } = await compile();
    const vip = previewEmail(template!, fixtures.standard);
    const plain = previewEmail(template!, fixtures.plain);
    const membership = (selections: typeof vip.selections) =>
      selections.filter((selection) => selection.tag === "p").length;
    expect(membership(vip.selections)).toBeGreaterThan(membership(plain.selections));
    expect(plain.selections.some((selection) => selection.tag === "li")).toBe(false);
  });

  it("marks the tables the compiler lays a row out with as generated, with no authoring behind them", async () => {
    const { template, fixtures } = await compile();
    const preview = previewEmail(template!, fixtures.standard);
    const cells = preview.selections.filter(
      (selection) => selection.tag === "td" && selection.origins.length === 0,
    );
    expect(cells.length).toBeGreaterThan(1);
    expect(cells.every((cell) => !cell.authored)).toBe(true);
  });

  it("marks the elements a primitive generates as generated, and the one the author wrote as authored", async () => {
    const compiled = await compileIssue({
      entry: "issue.md",
      files: {
        "issue.md":
          '---\ntitle: News\nslug: news\ntopic: product\n---\n<Button href="https://example.com" height="44">Go</Button>\n',
        "layout.html": "<!doctype html><html><body><issue-content></issue-content></body></html>",
      },
      assetBase: "",
    });
    const preview = previewEmail(compiled.template!, {});
    const anchor = preview.selections.find((selection) => selection.tag === "a")!;
    const button = preview.selections.filter(
      (selection) => JSON.stringify(selection.origins) === JSON.stringify(anchor.origins),
    );
    expect(anchor.origins[0]?.fileName).toBe("issue.md");
    expect(button.length).toBeGreaterThan(1);
    expect(button.filter((selection) => selection.authored)).toHaveLength(1);
  });
});
