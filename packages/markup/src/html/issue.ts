// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { CompiledNode } from "../compiled-template";
import { isValueNode } from "../ir/nodes";
import type {
  FrontmatterField,
  IssueFrontmatter,
  MarkdownSourceNode,
  MarkdownSourceRange,
} from "../markdown/types";

/** A parsed Markdown issue, as an HTML layout places it. */
export interface IssueInput {
  readonly file: string;
  readonly source: string;
  readonly nodes: readonly CompiledNode[];
  readonly sourceNodes: readonly MarkdownSourceNode[];
  readonly frontmatter: IssueFrontmatter;
  /** Where the frontmatter writes each field a layout can show. */
  readonly fields: Readonly<Partial<Record<FrontmatterField, MarkdownSourceRange>>>;
}

/** The tags an issue layout places the issue with. */
export const ISSUE_TAGS = ["issue-content", "issue-title", "issue-date"] as const;
export type IssueTag = (typeof ISSUE_TAGS)[number];
export const isIssueTag = (tag: string): tag is IssueTag =>
  (ISSUE_TAGS as readonly string[]).includes(tag);

const visit = (nodes: readonly CompiledNode[], seen: (node: CompiledNode) => void): void => {
  for (const node of nodes) {
    seen(node);
    if (!isValueNode(node) && "children" in node) visit(node.children ?? [], seen);
  }
};

/** The classes an issue writes on its components, for the utilities they name to be compiled. */
export const issueClasses = (nodes: readonly CompiledNode[]): readonly string[] => {
  const classes: string[] = [];
  visit(nodes, (node) => {
    const name =
      !isValueNode(node) && "type" in node && node.type === "component"
        ? node.props?.className
        : undefined;
    if (typeof name === "string") classes.push(...name.split(/\s+/).filter(Boolean));
  });
  return classes;
};

/** Whether an issue shows the brand itself. */
export const showsBrand = (nodes: readonly CompiledNode[]): boolean => {
  let found = false;
  visit(nodes, (node) => {
    found ||=
      !isValueNode(node) &&
      "type" in node &&
      node.type === "component" &&
      (node.name === "BrandLogo" || node.name === "BrandFooter");
  });
  return found;
};

/** What a layout is checked with while no issue is at hand. */
export const SAMPLE_ISSUE: IssueInput = {
  file: "issue.md",
  source: "",
  nodes: ["The issue"],
  sourceNodes: [],
  frontmatter: { title: "The title", date: "2026-01-01", slug: "issue", topic: "issue" },
  fields: {},
};
