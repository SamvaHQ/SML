import { DIAGNOSTIC_CODES } from "./diagnostic-codes";
import type { TemplateDiagnostic } from "./email/diagnostics";
import { isObject } from "./internal/guards";
import {
  child,
  children,
  isNode,
  keyName,
  parseSource,
  SourceSyntaxError,
  text,
  type Node,
} from "./sml/ast";

// Templates were once TSX files that called `defineTemplate`. Nothing compiles them now, and a
// project that still holds one has to hear so rather than lose the message quietly. The files are
// parsed and never evaluated, and an app's own React files are left alone: what tells a template
// from them is the entry point it takes from @samva/markup, under whatever name.

/** What a TSX template or issue layout took from @samva/markup, whichever of its entries held it. */
const ENTRY_POINTS = ["defineTemplate", "defineEmail", "IssueContent", "IssueTitle", "IssueDate"];
const MARKUP_ENTRY = /^@samva\/markup(?:\/|$)/;

/** Whether a file is written in the language TSX templates were. */
export const isLegacyPath = (path: string): boolean => /\.[jt]sx$/.test(path);

const visit = (value: unknown, seen: (node: Node) => void): void => {
  if (Array.isArray(value)) {
    for (const item of value) visit(item, seen);
    return;
  }
  if (!isObject(value)) return;
  if (isNode(value)) seen(value);
  for (const [name, nested] of Object.entries(value))
    if (name !== "loc" && name !== "extra" && !name.endsWith("omments")) visit(nested, seen);
};

/** Where a file takes a template entry point from @samva/markup, or `undefined` when it does not. */
const entryPointAt = (program: Node): Node | undefined => {
  /** The local names of whole modules. */
  const modules = new Set<string>();
  for (const statement of children(program, "body")) {
    if (statement.type !== "ImportDeclaration" && statement.type !== "ExportNamedDeclaration")
      continue;
    if (text(statement, "importKind") === "type" || text(statement, "exportKind") === "type")
      continue;
    const source = child(statement, "source");
    if (source === undefined || !MARKUP_ENTRY.test(text(source, "value") ?? "")) continue;
    for (const specifier of children(statement, "specifiers")) {
      const imported = keyName(child(specifier, "imported") ?? child(specifier, "local"));
      if (specifier.type === "ImportNamespaceSpecifier") {
        if (imported !== undefined) modules.add(imported);
      } else if (
        text(specifier, "importKind") !== "type" &&
        text(specifier, "exportKind") !== "type" &&
        imported !== undefined &&
        ENTRY_POINTS.includes(imported)
      )
        return specifier;
    }
  }
  if (modules.size === 0) return undefined;
  let found: Node | undefined;
  const isModule = (node: Node | undefined): boolean =>
    (node?.type === "Identifier" || node?.type === "JSXIdentifier") &&
    modules.has(text(node, "name") ?? "");
  visit(program, (node) => {
    if (found !== undefined) return;
    if (/^(?:Optional)?MemberExpression$|^JSXMemberExpression$/.test(node.type)) {
      const property = child(node, "property");
      const name = property?.type === "JSXIdentifier" ? text(property, "name") : keyName(property);
      if (name !== undefined && ENTRY_POINTS.includes(name) && isModule(child(node, "object")))
        found = node;
    } else if (node.type === "VariableDeclarator") {
      const pattern = child(node, "id");
      if (pattern !== undefined && isModule(child(node, "init")))
        found = children(pattern, "properties").find((property) =>
          ENTRY_POINTS.includes(keyName(child(property, "key")) ?? ""),
        );
    }
  });
  return found;
};

const STATED = /["']@samva\/markup(?:\/[^"']*)?["']/;

/** The range that makes a file a TSX template, or `undefined` for any other file. */
const legacySite = (
  path: string,
  source: string,
):
  | { readonly start: number; readonly end: number; readonly line: number; readonly column: number }
  | undefined => {
  // Most files of an app name no such module, and those are not worth parsing.
  if (!isLegacyPath(path) || !STATED.test(source)) return undefined;
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- Babel refuses an unparseable file; what it says is then the only evidence there is.
  try {
    const parsed = parseSource(path, source);
    const site = entryPointAt(parsed.program);
    return site && { start: site.start, end: site.end, ...parsed.position(site.start) };
  } catch (error) {
    // oxlint-disable-next-line samva/no-try-catch-or-throw -- Anything else is a defect of the reader.
    if (!(error instanceof SourceSyntaxError)) throw error;
    return /\bdefine(?:Template|Email)\b/.test(source)
      ? { start: 0, end: 0, line: 1, column: 1 }
      : undefined;
  }
};

/**
 * Say that a file is a TSX template, and how to convert it. `undefined` for a file that is absent or
 * is no such template: the recipe ends in deleting the file, so it is never given for another one.
 */
export const legacyTemplateFinding = (
  path: string,
  source: string | Uint8Array | undefined,
): TemplateDiagnostic | undefined => {
  const site = typeof source === "string" ? legacySite(path, source) : undefined;
  if (site === undefined) return undefined;
  const { start, end, line, column } = site;
  const { fix, upgrade } = DIAGNOSTIC_CODES["legacy-tsx-template"];
  return {
    code: "legacy-tsx-template",
    severity: "error",
    message: `${path} is a TSX template, and SML reads templates written in HTML and text.`,
    fix,
    upgrade,
    origins: [{ fileName: path, lineNumber: line, columnNumber: column }],
    span: { start, end },
  };
};

/**
 * The TSX templates and issue layouts among a project's files, each as an error that says how to
 * convert it. A React file that takes no template entry point from @samva/markup is not one.
 */
export const legacyTemplates = (
  files: Readonly<Record<string, string | Uint8Array>>,
): readonly TemplateDiagnostic[] =>
  Object.keys(files)
    .toSorted()
    .flatMap((path) => legacyTemplateFinding(path, files[path]) ?? []);
