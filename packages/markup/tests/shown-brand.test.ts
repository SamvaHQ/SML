import { describe, expect, it } from "@effect/vitest";

import { projectBrandSpecifier } from "../src/email/transform";
import { parseIssue } from "../src/markdown";
import { showsBrand } from "../src/markdown/shown-brand";

const FRONTMATTER = "---\ntitle: News\nslug: news\ntopic: product\n---\n\n";
const FENCE = "```";

const parserShowsBrand = (source: string): boolean =>
  parseIssue(source, "issues/news.md").sourceNodes.some(
    ({ kind, tag }) => kind === "component" && (tag === "BrandLogo" || tag === "BrandFooter"),
  );

describe("the brand an issue shows", () => {
  it.each([
    ["a tag", "<BrandLogo />", true],
    ["a tag with attributes", '<BrandLogo\n  width="96"\n/>', true],
    ["a tag inside a component", "<Section>\n<BrandFooter />\n</Section>", true],
    ["a tag in a list", "- <BrandLogo />", true],
    ["a code span", "Try `<BrandLogo />`.", false],
    ["a code span with a longer delimiter", "Try `` ` <BrandLogo /> ``.", false],
    ["a code span over two lines", "Try `a\n<BrandLogo />`.", false],
    ["a tag between two code spans", "`a` <BrandLogo /> `b`", true],
    ["a tag after a backtick that opens nothing", "A ` here\n\n<BrandLogo />\n\nand ` there", true],
    ["the same with CRLF", "A ` here\r\n\r\n<BrandLogo />\r\n\r\nand ` there", true],
    ["a tag between escaped backticks", "\\` <BrandLogo /> \\`", true],
    ["a code span after an escaped backtick", "\\`` <BrandLogo /> `", false],
    ["an escaped tag", "\\<BrandLogo />", false],
    ["a fence", `${FENCE}html\n<BrandLogo />\n${FENCE}`, false],
    ["a fence with CRLF", `${FENCE}html\r\n<BrandLogo />\r\n${FENCE}\r\n`, false],
    ["a tilde fence around backticks", `~~~\n${FENCE}\n<BrandLogo />\n${FENCE}\n~~~`, false],
    ["a longer fence", `${FENCE}\`\n${FENCE}\n<BrandLogo />\n${FENCE}\``, false],
    ["a fence nothing closes", `${FENCE}\n<BrandLogo />`, false],
    ["a fence in a quote", `> ${FENCE}\n> <BrandLogo />\n> ${FENCE}`, false],
    ["a fence in a list", `1. ${FENCE}\n   <BrandLogo />\n   ${FENCE}`, false],
    ["a tag after a fence", `${FENCE}\n<BrandLogo />\n${FENCE}\n\n<BrandLogo />`, true],
    ["a tag after inline triple backticks", `${FENCE}a${FENCE}\n\n<BrandLogo />`, true],
  ])("agrees with the parser about %s", (_, body, shown) => {
    expect(parserShowsBrand(FRONTMATTER + body)).toBe(shown);
    expect(showsBrand(FRONTMATTER + body)).toBe(shown);
  });

  it("does not read the frontmatter", () => {
    const source = FRONTMATTER.replace("News", '"Using <BrandLogo /> and `"');
    expect(showsBrand(`${source}Hello`)).toBe(false);
    expect(showsBrand(`${source}<BrandLogo /> and \``)).toBe(true);
  });

  it("leaves an indented example to a caller that has the parser", () => {
    const source = `${FRONTMATTER}Try:\n\n    <BrandLogo />\n`;
    expect(parserShowsBrand(source)).toBe(false);
    const files = { "issues/news.md": source };
    expect(projectBrandSpecifier(files)).toBe("samva:brand");
    expect(projectBrandSpecifier(files, { issueShowsBrand: parserShowsBrand })).toBeUndefined();
  });

  it("reads a long issue of unmatched delimiters in linear time", () => {
    const source = `${"`a ``b ".repeat(20_000)}\n${"> ".repeat(20_000)}\n${"\\`".repeat(20_000)}`;
    const started = performance.now();
    expect(showsBrand(source)).toBe(false);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
