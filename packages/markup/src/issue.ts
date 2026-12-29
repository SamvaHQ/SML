import { samvaBrandPlugin } from "./email/samva-brand-plugin";
import { compileHtmlEntry } from "./html/compile";
import { readHtmlEntry } from "./html/entry";
import { isLegacyPath, legacyTemplateFinding } from "./legacy-template";
import { parseIssue, type IssueFrontmatter } from "./markdown/index";
import type { CompileTemplateOptions } from "./sml/compile";
import { refusedCompile, type CompileResult } from "./sml/compile-result";
import { Findings } from "./sml/diagnostics";

/** Where an issue's layout is, unless a host says otherwise. */
export const DEFAULT_ISSUE_LAYOUT = "layout.html";

/** An issue's Markdown path and the HTML email that lays it out. */
export interface CompileIssueOptions extends CompileTemplateOptions {
  /** `layout.html` when absent. */
  readonly layout?: string | undefined;
}

export interface IssueCompileResult extends CompileResult {
  readonly frontmatter: IssueFrontmatter | undefined;
}

/**
 * Compile a Markdown issue inside the project's layout, without evaluating either file. The slug
 * identifies the issue, the title is its email subject, and the preheader is its inbox preview. The
 * layout is a whole HTML email that writes `<issue-content></issue-content>` once; its brand, theme
 * and components are the project's, and an input it reads has its examples in `examples/` beside
 * it.
 */
export const compileIssue = async (options: CompileIssueOptions): Promise<IssueCompileResult> => {
  const { layout = DEFAULT_ISSUE_LAYOUT, entry, ...project } = options;
  const source = options.files[entry];
  const findings = new Findings();
  const missing = (code: "markdown-syntax" | "issue-layout", file: string, message: string) => {
    findings.report({
      code,
      severity: "error",
      message,
      origins: [{ fileName: file, lineNumber: 1, columnNumber: 1 }],
    });
    return refusedCompile(findings.items);
  };
  if (typeof source !== "string")
    return {
      ...missing("markdown-syntax", entry, `Issue ${entry} is missing or is not text.`),
      frontmatter: undefined,
    };
  const parsed = parseIssue(source, entry);
  const { frontmatter } = parsed;
  if (frontmatter === undefined || parsed.diagnostics.some((item) => item.severity === "error"))
    return { ...refusedCompile(parsed.diagnostics), frontmatter };
  const written = options.files[layout];
  if (typeof written !== "string" || isLegacyPath(layout)) {
    // The layout an issue had while layouts were TSX says more than that the new one is missing.
    const former = layout.replace(/\.html$/, ".tsx");
    const legacy = legacyTemplateFinding(former, options.files[former]);
    const problem =
      typeof written === "string" ? "is not an HTML email" : "is missing or is not text";
    return {
      ...(legacy === undefined
        ? missing("issue-layout", layout, `Issue layout ${layout} ${problem}.`)
        : refusedCompile([legacy])),
      frontmatter,
    };
  }
  const channel = readHtmlEntry(layout)?.channel;
  if (channel !== undefined && channel !== "email")
    return {
      ...missing("issue-layout", layout, `Issue layout ${layout} must be an HTML email.`),
      frontmatter,
    };
  const compiled = await compileHtmlEntry({
    ...project,
    brandPlugin: options.brandPlugin ?? samvaBrandPlugin,
    entry: layout,
    issue: {
      file: entry,
      source,
      nodes: parsed.nodes,
      sourceNodes: parsed.sourceNodes,
      frontmatter,
      fields: parsed.frontmatterFields,
    },
  });
  return {
    ...compiled,
    diagnostics: [...parsed.diagnostics, ...compiled.diagnostics],
    frontmatter,
  };
};
