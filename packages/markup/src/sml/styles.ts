import type {
  CompiledElement,
  CompiledNode,
  CompiledRawPart,
  CompiledSource,
  CompiledStyle,
  CompiledValue,
} from "../compiled-template";
// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes and Babel nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import { applyStylesheet, DARK_CLASS_PREFIX, renderDarkRules } from "../email/cascade";
import { CONDITIONAL_CLASS_PREFIX, type ConditionalRules } from "../email/conditional";
import type { Stylesheet } from "../email/css";
import type { TemplateDiagnostic } from "../email/diagnostics";
import { serializeStyle } from "../email/html";
import { EmailNode } from "../email/jsx-runtime";
import type { EmailElementNode } from "../email/selectors";
import { isValueNode } from "../ir/nodes";
import { Tokens, rawParts } from "../ir/tokens";
import type { SourceLocation } from "../source-locations";

// Tailwind and the project's stylesheets are resolved against the lowered tree, once, at compile
// time. The cascade the email pipeline already runs works on a tree of elements, so the IR is
// projected into one (a "shadow": tags, classes, attributes and authored declarations), the
// cascade runs, and the winning declarations are written back as each element's inline style.

/** An element's class with the classes the cascade gave it. */
const withGenerated = (value: CompiledValue | undefined, generated: string): CompiledValue => {
  if (value === undefined) return generated;
  if (typeof value === "string") return value.trim() === "" ? generated : `${value} ${generated}`;
  return { concat: [value, ` ${generated}`] };
};

/** What the cascade gave each element and raw part, in tree order. */
interface Resolved {
  readonly styles: (Readonly<Record<string, string>> | undefined)[];
  readonly bgcolors: (string | undefined)[];
  /** The generated classes the cascade gave each element, if any. */
  readonly generated: (string | undefined)[];
  readonly raws: string[];
}

export interface StyleOptions {
  readonly locate: (source: CompiledSource | undefined) => SourceLocation | undefined;
  readonly report: (diagnostic: TemplateDiagnostic) => void;
}

export interface StyledTree {
  readonly root: CompiledNode;
  readonly headCss: string;
  /** The conditional styles of the elements, by generated class, for the head after `headCss`. */
  readonly conditional: ConditionalRules;
  /** The rules about an element's place among others that the client still has to apply. */
  readonly positional: ReadonlyMap<CompiledElement, readonly string[]>;
  readonly fontFaceCss: string;
}

const elementsIn = (nodes: readonly EmailNode[]): readonly EmailElementNode[] =>
  nodes.flatMap((node) =>
    node.type === "Element"
      ? [node, ...elementsIn(node.children)]
      : node.type === "Fragment"
        ? elementsIn(node.children)
        : [],
  );

const rawHtml = (tokens: Tokens, parts: readonly CompiledRawPart[]): string =>
  parts
    .map((part) =>
      typeof part === "string" ? part : tokens.value("attr" in part ? part.attr : part.text),
    )
    .join("");

/** Resolve the sheet against a lowered tree and write each element's inline style. */
export const applyStyles = (
  root: CompiledNode,
  sheet: Stylesheet,
  options: StyleOptions,
): StyledTree => {
  const tokens = new Tokens();
  const shadow = (nodes: readonly CompiledNode[]): EmailNode[] =>
    nodes.flatMap((node): EmailNode[] => {
      if (isValueNode(node)) return [];
      if ("el" in node) {
        const props: Record<string, unknown> = {};
        for (const [name, value] of Object.entries(node.attrs ?? {})) {
          if (typeof value === "string" || typeof value === "number") props[name] = value;
          else if (typeof value === "object" && value !== null) props[name] = tokens.value(value);
        }
        const style = node.style;
        if (Array.isArray(style)) {
          const declared: Record<string, string | number> = {};
          for (const [property, value] of style as readonly (readonly [string, CompiledValue])[]) {
            if (value === null || typeof value === "boolean") continue;
            declared[property] = typeof value === "number" ? value : tokens.value(value);
          }
          props.style = declared;
        } else if (typeof style === "string" && style !== "") {
          const declared: Record<string, string> = {};
          for (const part of style.split(";")) {
            const at = part.indexOf(":");
            if (at > 0) declared[part.slice(0, at)] = part.slice(at + 1);
          }
          props.style = declared;
        }
        const at = options.locate(node.src);
        return [
          EmailNode.Element({
            tag: node.el,
            props,
            children: shadow(node.children ?? []),
            origins: at === undefined ? [] : [at],
            authored: true,
          }),
        ];
      }
      if ("if" in node)
        return [
          EmailNode.Fragment({
            varies: "choice",
            children: [...shadow(node.then), ...shadow(node.else ?? [])],
          }),
        ];
      if ("each" in node)
        return [EmailNode.Fragment({ varies: "repeat", children: shadow(node.children) })];
      if ("raw" in node) {
        return [EmailNode.Raw({ html: rawHtml(tokens, node.raw), text: "", origins: [] })];
      }
      return [];
    });

  const read = (nodes: readonly EmailNode[], into: Resolved): void => {
    for (const node of nodes) {
      if (node.type === "Fragment") read(node.children, into);
      else if (node.type === "Raw") into.raws.push(node.html);
      else if (node.type === "Element") {
        const classes = typeof node.props.class === "string" ? node.props.class.split(" ") : [];
        const names = classes.filter(
          (name) => name.startsWith(DARK_CLASS_PREFIX) || name.startsWith(CONDITIONAL_CLASS_PREFIX),
        );
        into.generated.push(names.length === 0 ? undefined : names.join(" "));
        into.styles.push(
          node.props.style === undefined
            ? undefined
            : (node.props.style as Readonly<Record<string, string>>),
        );
        into.bgcolors.push(typeof node.props.bgcolor === "string" ? node.props.bgcolor : undefined);
        read(node.children, into);
      }
    }
  };

  const base = shadow([root])[0] ?? EmailNode.Fragment({ children: [] });
  const applied = applyStylesheet(base, sheet, { settle: true });
  const elements = elementsIn([base]);
  const seen = new Set<string>();
  for (const diagnostic of applied.diagnostics) {
    const key = `${diagnostic.code}\0${diagnostic.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    options.report(diagnostic);
  }
  const resolved: Resolved = { styles: [], bgcolors: [], generated: [], raws: [] };
  read([applied.tree], resolved);

  const styleOf = (
    declarations: Readonly<Record<string, string>> | undefined,
    element: CompiledElement,
  ): CompiledStyle => {
    if (declarations === undefined) return "";
    const entries = Object.entries(declarations);
    if (entries.length === 0) return "";
    const at = options.locate(element.src);
    const dynamic = entries.some(([, value]) => value.includes(""));
    const staticOnly = Object.fromEntries(entries.filter(([, value]) => !value.includes("")));
    const checked = serializeStyle(staticOnly, at === undefined ? [] : [at]);
    for (const diagnostic of checked.diagnostics) options.report(diagnostic);
    if (!dynamic) return checked.css;
    return entries.map(([property, value]) => {
      return [property, tokens.toValue(value) ?? value] as const;
    });
  };

  let elementCursor = 0;
  let rawCursor = 0;
  const positional = new Map<CompiledElement, readonly string[]>();
  const rebuild = (nodes: readonly CompiledNode[]): CompiledNode[] =>
    nodes.map((node): CompiledNode => {
      if (isValueNode(node)) return node;
      if ("el" in node) {
        const ordinal = elementCursor++;
        const style = styleOf(resolved.styles[ordinal], node);
        const bgcolor = resolved.bgcolors[ordinal];
        const painted =
          typeof node.attrs?.bgcolor === "string" &&
          bgcolor !== undefined &&
          bgcolor !== node.attrs.bgcolor
            ? { ...node.attrs, bgcolor: tokens.toValue(bgcolor) ?? bgcolor }
            : node.attrs;
        const generated = resolved.generated[ordinal];
        const attrs =
          generated === undefined
            ? painted
            : { ...painted, class: withGenerated(node.attrs?.class, generated) };
        const kids = rebuild(node.children ?? []);
        const { style: _authored, children: _children, attrs: _attrs, ...rest } = node;
        void _authored;
        void _children;
        void _attrs;
        const styled: CompiledElement = {
          ...rest,
          ...(attrs === undefined ? {} : { attrs }),
          ...(style === "" ? {} : { style }),
          ...(kids.length === 0 ? {} : { children: kids }),
        };
        const element = elements[ordinal];
        const selectors = element && applied.positional.get(element);
        if (selectors !== undefined) positional.set(styled, selectors);
        return styled;
      }
      if ("if" in node) {
        const then = rebuild(node.then);
        const otherwise = rebuild(node.else ?? []);
        return { ...node, then, ...(node.else === undefined ? {} : { else: otherwise }) };
      }
      if ("each" in node) return { ...node, children: rebuild(node.children) };
      if ("raw" in node) {
        const html = resolved.raws[rawCursor++];
        return html === undefined ? node : { ...node, raw: rawParts(tokens, html) };
      }
      return node;
    });

  return {
    root: rebuild([root])[0] ?? root,
    headCss: `${renderDarkRules(applied.darkRules)}${applied.headCss}`,
    conditional: applied.conditional,
    positional,
    fontFaceCss: applied.fontFaceCss,
  };
};
