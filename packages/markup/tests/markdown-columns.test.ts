import { describe, expect, it } from "vitest";

import type { CompiledNode } from "../src/compiled-template";
import { isValueNode, type SemanticComponent } from "../src/ir/nodes";
import { compileIssue } from "../src/issue";
import { parseIssue } from "../src/markdown/index";
import { render } from "../src/render";

const metadata = "---\ntitle: Column news\nslug: column-news\ntopic: product\n---\n";
const layout = "<!doctype html><html><body><issue-content></issue-content></body></html>";

// The row a `<Columns>` draws, and its cells with and without the class that stacks them.
const row = (cells: string): string =>
  `<table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" width="100%"><tbody><tr style="width:100%">${cells}</tr></tbody></table>`;
const stacked = (content: string): string => `<td class="sml-stack">${content}</td>`;
const kept = (content: string): string => `<td>${content}</td>`;

const columnNodes = (nodes: readonly CompiledNode[]): SemanticComponent[] =>
  nodes.flatMap((node): SemanticComponent[] => {
    if (isValueNode(node)) return [];
    return [
      ...("type" in node && node.type === "component" && node.name === "Column" ? [node] : []),
      ...("children" in node && node.children !== undefined ? columnNodes(node.children) : []),
    ];
  });

const cases = [
  {
    name: "bare stack",
    markdown: "<Columns stack><Column>A</Column><Column>B</Column></Columns>",
    stacks: [true, true],
    content: row(stacked("A") + stacked("B")),
  },
  {
    name: "default stack",
    markdown: "<Columns><Column>A</Column><Column>B</Column></Columns>",
    stacks: [true, true],
    content: row(stacked("A") + stacked("B")),
  },
  {
    name: "explicit true",
    markdown: '<Columns stack="true"><Column>A</Column><Column>B</Column></Columns>',
    stacks: [true, true],
    content: row(stacked("A") + stacked("B")),
  },
  {
    name: "explicit false",
    markdown: '<Columns stack="false"><Column>A</Column><Column>B</Column></Columns>',
    stacks: [false, false],
    content: row(kept("A") + kept("B")),
  },
  {
    name: "nested false overrides true and preserves the outer sibling",
    markdown:
      '<Columns><Column><Columns stack="false"><Column>A</Column><Column>B</Column></Columns></Column><Column>C</Column></Columns>',
    stacks: [true, false, false, true],
    content: row(stacked(row(kept("A") + kept("B"))) + stacked("C")),
  },
  {
    name: "nested default resets false",
    markdown:
      '<Columns stack="false"><Column><Columns><Column>A</Column><Column>B</Column></Columns></Column><Column>C</Column></Columns>',
    stacks: [false, true, true, false],
    content: row(kept(row(stacked("A") + stacked("B"))) + kept("C")),
  },
  {
    name: "nested explicit true overrides false",
    markdown:
      '<Columns stack="false"><Column><Columns stack><Column>A</Column></Columns></Column></Columns>',
    stacks: [false, true],
    content: row(kept(row(stacked("A")))),
  },
  {
    name: "nested Markdown content",
    markdown: "<Columns><Column>**A**</Column><Column>*B*</Column></Columns>",
    stacks: [true, true],
    content: row(stacked("<strong>A</strong>") + stacked("<em>B</em>")),
  },
  {
    name: "standalone column has no inherited policy",
    markdown: "<Column>A</Column>",
    stacks: [false],
    content: kept("A"),
  },
];

describe("Markdown column stacking", () => {
  it.each(cases)("draws the email columns for $name", async ({ markdown, stacks, content }) => {
    const source = metadata + markdown;
    const parsed = parseIssue(source, "issues/columns.md");
    expect(parsed.diagnostics).toEqual([]);
    expect(
      columnNodes(parsed.nodes).map((node) => "emailColumn" in node && node.emailColumn),
    ).toEqual(stacks.map((stack) => ({ stack })));

    const compiled = await compileIssue({
      entry: "issues/columns.md",
      files: { "issues/columns.md": source, "layout.html": layout },
      assetBase: "",
      tailwind: false,
    });
    expect(compiled.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
    const email = render(compiled.template!, {}, { target: "email" });
    expect(
      /<td class="sml-email[^>]*>(.*)<\/td><\/tr><\/tbody><\/table><\/body>/.exec(email.html)?.[1],
    ).toBe(`<p>${content}</p>`);
    expect(email.html.match(/<td\b[^>]*class="[^"]*\bsml-stack\b/g) ?? []).toHaveLength(
      stacks.filter(Boolean).length,
    );
  });

  it.each([
    {
      name: "component children reset inherited policy",
      markdown:
        "<Columns><Section><Column>A</Column></Section><Column><Column>B</Column></Column><Column>C</Column></Columns>",
      stacks: [false, true, false, true],
    },
    {
      name: "Markdown inline markup carries policy",
      markdown: "<Columns>**<Column>A</Column>**<Column>B</Column></Columns>",
      stacks: [true, true],
    },
    {
      name: "Markdown blocks carry policy",
      markdown: "<Columns>\n\n> <Column>A</Column>\n\n</Columns>",
      stacks: [true],
    },
  ])("resolves metadata when $name", ({ markdown, stacks }) => {
    const parsed = parseIssue(metadata + markdown, "issues/columns.md");
    expect(parsed.diagnostics).toEqual([]);
    expect(
      columnNodes(parsed.nodes).map((node) => "emailColumn" in node && node.emailColumn),
    ).toEqual(stacks.map((stack) => ({ stack })));
  });

  it("retains exact nested column and attribute positions with CRLF and Unicode", () => {
    const source =
      metadata.replaceAll("\n", "\r\n") +
      '<Columns stack="false">\r\n<Column>\r\nCafé 🦊\r\n\r\n<Columns stack>\r\n<Column>A</Column>\r\n</Columns>\r\n</Column>\r\n</Columns>';
    const parsed = parseIssue(source, "issues/columns.md");
    expect(parsed.diagnostics).toEqual([]);
    expect(columnNodes(parsed.nodes)).toMatchObject([
      { emailColumn: { stack: false }, src: [7, 1, 0] },
      { emailColumn: { stack: true }, src: [11, 1, 0] },
    ]);
    const columns = parsed.sourceNodes.filter((node) => node.tag === "Column");
    expect(columns.map((node) => [node.start, node.end])).toEqual([
      [source.indexOf("<Column>"), source.lastIndexOf("</Column>") + "</Column>".length],
      [source.indexOf("<Column>A"), source.indexOf("<Column>A") + "<Column>A</Column>".length],
    ]);
    expect(source.slice(columns[0]!.contentStart, columns[0]!.contentEnd)).toBe(
      "\r\nCafé 🦊\r\n\r\n<Columns stack>\r\n<Column>A</Column>\r\n</Columns>\r\n",
    );
    const rows = parsed.sourceNodes.filter((node) => node.tag === "Columns");
    expect(
      rows.map((node) => node.properties.map((prop) => source.slice(prop.start, prop.end))),
    ).toEqual([['"false"'], ["stack"]]);
  });
});
