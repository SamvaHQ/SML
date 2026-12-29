import type {
  CompiledElement,
  CompiledEmail,
  CompiledNode,
  CompiledRaw,
  CompiledSource,
  CompiledValue,
} from "../compiled-template";
// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { BrandPlugin } from "../email/brand-plugin";
import { conditionalClass, joinBlocks, renderConditional } from "../email/conditional";
import type { Stylesheet } from "../email/css";
import { mergeStylesheets } from "../email/stylesheets";
import { hiddenOnDesktop } from "../email/viewport";
import { emailPresentationOverrides } from "../ir/email-presentation";
import { isValueNode } from "../ir/nodes";
import { webPresentation } from "../ir/web-presentation";
import { lowerEmailNodes } from "../lower/email";
import { checkBindings, checkStructure, type CheckFinding } from "./check";
import type { Findings } from "./diagnostics";
import { applyStyles } from "./styles";

// The half of an email compile that does not depend on the authoring language: a lowered body in,
// styled and checked email IR out. The TSX and HTML front ends both end here, so a body means the
// same thing whichever language wrote it.

/** Rebuild a tree with `edit` applied to the first element it matches. */
const editFirst = (
  nodes: readonly CompiledNode[],
  matches: (element: CompiledElement) => boolean,
  edit: (element: CompiledElement) => CompiledElement,
): { readonly nodes: CompiledNode[]; readonly done: boolean } => {
  let done = false;
  const walk = (list: readonly CompiledNode[]): CompiledNode[] =>
    list.map((node): CompiledNode => {
      if (done || isValueNode(node)) return node;
      if ("el" in node) {
        if (matches(node)) {
          done = true;
          return edit(node);
        }
        return {
          ...node,
          ...(node.children === undefined ? {} : { children: walk(node.children) }),
        };
      }
      if ("if" in node) {
        const then = walk(node.then);
        const otherwise = walk(node.else ?? []);
        return { ...node, then, ...(node.else === undefined ? {} : { else: otherwise }) };
      }
      if ("each" in node) return { ...node, children: walk(node.children) };
      return node;
    });
  const result = walk(nodes);
  return { nodes: result, done };
};

const HEAD_COMMENT_OPEN: CompiledRaw = { raw: ["<!--[if !mso]><!-->"] };
const HEAD_COMMENT_CLOSE: CompiledRaw = { raw: ["<!--<![endif]-->"] };

interface ExternalImage {
  readonly url: string;
  readonly host: string;
  readonly src: CompiledSource | undefined;
}

/** Literal absolute http(s) image sources outside the project's asset base. */
const externalImages = (
  root: CompiledNode,
  assetBase: string | undefined,
): readonly ExternalImage[] => {
  const found: ExternalImage[] = [];
  const base = assetBase === undefined ? undefined : assetBase.replace(/\/+$/, "") + "/";
  const visit = (node: CompiledNode): void => {
    if (typeof node !== "object" || node === null) return;
    if ("el" in node) {
      const url = node.el === "img" ? node.attrs?.src : undefined;
      if (typeof url === "string" && /^https?:\/\//i.test(url)) {
        const host = /^https?:\/\/([^/?#]+)/i.exec(url)?.[1] ?? url;
        if (base === undefined || !url.toLowerCase().startsWith(base.toLowerCase()))
          found.push({ url, host, src: node.src });
      }
    }
    const nested = "el" in node || "each" in node ? node.children : undefined;
    for (const item of nested ?? []) visit(item);
    if ("if" in node && "then" in node && Array.isArray(node.then)) {
      for (const item of node.then) visit(item);
      if (Array.isArray(node.else)) for (const item of node.else) visit(item);
    }
  };
  visit(root);
  return found;
};

/** A body with its styles resolved, before email's own markup is final. */
export interface StyledBody {
  readonly body: CompiledNode;
  readonly styled: CompiledNode;
  readonly sheet: Stylesheet;
  /** The same elements, resolved against another stylesheet. */
  readonly resolve: (sheet: Stylesheet) => CompiledNode;
  /** The generated conditional class without the properties a pattern names, if any is left. */
  readonly narrow: (className: string, without: RegExp) => string | undefined;
  /** The rules about an element's place among others that the client still has to apply. */
  readonly positional: ReadonlyMap<CompiledElement, readonly string[]>;
}
export type ArrangedBody = Pick<StyledBody, "body" | "styled">;

export interface EmailAssembly {
  readonly subject: CompiledValue;
  readonly preheader: CompiledValue | undefined;
  /** The authored semantic body. */
  readonly body: CompiledNode;
  /** The same body with its components expanded to email elements. */
  readonly expanded: CompiledNode;
  /** The project's stylesheets, in cascade order. */
  readonly sheets: readonly Stylesheet[];
  readonly tailwindSheet: Stylesheet | undefined;
  /** Project paths a `CompiledSource` file index names; index 0 is the entry. */
  readonly sources: readonly string[];
  readonly schema: Readonly<Record<string, unknown>> | undefined;
  readonly assetBase: string | undefined;
  readonly brandPlugin: BrandPlugin;
  readonly findings: Findings;
  readonly checks: CheckFinding[];
  readonly preheaderWithoutShell: () => void;
  /** Settle conditional styles per element while compiling, instead of leaving them to the client. */
  readonly settle?: boolean | undefined;
  /** Decides, from the resolved styles, how email draws a layout this language leaves to CSS. */
  readonly arrange?: ((styled: StyledBody) => ArrangedBody) | undefined;
  /** How this authoring language brings an image into the project. */
  readonly externalImageFix: string;
}

/** Style, check and package one lowered email body. */
export const assembleEmail = (input: EmailAssembly): CompiledEmail => {
  const { subject, preheader, findings, checks, sources } = input;
  // Tailwind first, then the project's stylesheets in the order the front end resolved.
  const sheets = [
    ...(input.tailwindSheet === undefined ? [] : [input.tailwindSheet]),
    ...input.sheets,
  ];
  const locate = (source: CompiledSource | undefined) => {
    if (source === undefined) return undefined;
    return {
      fileName: sources[source[2] ?? 0] ?? sources[0] ?? "",
      lineNumber: source[0],
      columnNumber: source[1],
    };
  };
  const sheet = mergeStylesheets(sheets);
  const { settle } = input;
  const styled = applyStyles(input.expanded, sheet, {
    settle,
    locate,
    report: (diagnostic) => {
      findings.items.push(diagnostic);
    },
  });
  const conditional = new Map(styled.conditional);
  const arranged = input.arrange?.({
    body: input.body,
    styled: styled.root,
    sheet,
    resolve: (other) =>
      applyStyles(input.expanded, other, { settle, locate, report: () => undefined }).root,
    narrow: (className, without) => {
      const blocks = conditional.get(className);
      if (blocks === undefined) return className;
      const kept = joinBlocks(
        blocks.map(({ conditions, declarations }) => ({
          conditions,
          declarations: declarations.filter(([property]) => !without.test(property)),
        })),
      );
      if (kept.length === 0) return undefined;
      const name = conditionalClass(kept);
      conditional.set(name, kept);
      return name;
    },
    positional: styled.positional,
  }) ?? { body: input.body, styled: styled.root };
  const { body } = arranged;
  const expanded =
    body === input.body ? input.expanded : lowerEmailNodes([body], input.brandPlugin)[0]!;
  let root: CompiledNode = arranged.styled;
  const drawn = conditional.size === 0 ? "" : JSON.stringify(root);
  const headCss = `${styled.headCss}${renderConditional(
    new Map([...conditional].filter(([name]) => drawn.includes(name))),
  )}`;
  if (headCss !== "" || styled.fontFaceCss !== "") {
    const additions: CompiledNode[] = [
      ...(headCss === "" ? [] : [{ el: "style", children: [headCss] } satisfies CompiledElement]),
      ...(styled.fontFaceCss === ""
        ? []
        : [
            HEAD_COMMENT_OPEN,
            { el: "style", children: [styled.fontFaceCss] } satisfies CompiledElement,
            HEAD_COMMENT_CLOSE,
          ]),
    ];
    const edited = editFirst(
      [root],
      (element) => element.el === "head",
      (head) => ({
        ...head,
        children: [...(head.children ?? []), ...additions],
      }),
    );
    if (!edited.done)
      findings.report({
        code: "missing-head",
        severity: "error",
        message:
          "Styles that cannot be inlined — media queries, dark-scheme rules and pseudo-selectors — need a <head> to live in.",
        fix: "Wrap the message in <Email>, or write those declarations as inline styles.",
        origins: [],
      });
    else root = edited.nodes[0] ?? root;
  }
  if (preheader !== undefined) {
    const edited = editFirst(
      [root],
      (element) => element.el === "body",
      (bodyElement) => ({
        ...bodyElement,
        children: [{ preheader: true as const }, ...(bodyElement.children ?? [])],
      }),
    );
    if (!edited.done) input.preheaderWithoutShell();
    else root = edited.nodes[0] ?? root;
  }
  checkStructure([root], (finding) => checks.push(finding));
  for (const external of externalImages(root, input.assetBase)) {
    const where = locate(external.src);
    findings.report({
      code: "email-external-asset",
      severity: "warning",
      message: `The image ${JSON.stringify(external.url)} is hosted on ${external.host}, outside the project. A hotlinked image can disappear, be blocked by the client, track recipients or slow the message.`,
      fix: input.externalImageFix,
      origins: where === undefined ? [] : [where],
    });
  }
  if (input.schema !== undefined)
    checks.push(
      ...checkBindings(
        input.schema,
        [root],
        [subject, ...(preheader === undefined ? [] : [preheader])],
      ),
    );
  const hidden = ({ attrs, style }: CompiledElement): boolean => {
    const classes = typeof attrs?.class === "string" ? attrs.class.split(/\s+/) : [];
    return hiddenOnDesktop(
      style,
      classes.flatMap((name) => conditional.get(name) ?? []),
    );
  };
  return {
    subject,
    ...(preheader === undefined ? {} : { preheader }),
    body,
    web: webPresentation(sheets, input.tailwindSheet, body),
    presentation: {
      nodes: emailPresentationOverrides(
        expanded,
        arranged.styled,
        settle === true ? hidden : undefined,
      ),
      headCss,
      fontFaceCss: styled.fontFaceCss,
      brandPlugin: input.brandPlugin,
    },
  };
};

/** Report the structural and binding findings a channel collected, at the source each names. */
export const reportChecks = (
  findings: Findings,
  checks: readonly CheckFinding[],
  sources: readonly string[],
): void => {
  const entry = sources[0] ?? "";
  for (const finding of checks) {
    const source = finding.src;
    const file = sources[source?.[2] ?? 0] ?? entry;
    findings.report({
      code: finding.code,
      severity: "error",
      message: finding.message,
      ...(finding.fix === undefined ? {} : { fix: finding.fix }),
      origins:
        source === undefined
          ? [{ fileName: entry, lineNumber: 1, columnNumber: 1 }]
          : [{ fileName: file, lineNumber: source[0], columnNumber: source[1] }],
    });
  }
};
