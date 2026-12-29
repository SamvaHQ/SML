// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { CompiledNode } from "../compiled-template";
import { emailElement } from "../email/elements";
import { isValueNode } from "../ir/nodes";

/** A text piece whose edges depend on what follows it. */
interface Cell {
  text: string;
}

type Pending = CompiledNode | { readonly cell: Cell } | PendingGroup;
interface PendingGroup {
  readonly group: (children: readonly CompiledNode[][]) => CompiledNode;
  readonly lists: readonly Pending[][];
}

const INLINE = new Set(["inline", "link"]);
/** The components a Markdown issue writes inside a line of text. */
const INLINE_COMPONENTS: ReadonlySet<string> = new Set(["Button", "Image", "Link"]);

/**
 * Collapse authored indentation the way a browser lays the text out: runs of whitespace become one
 * space, and none is kept at the edges of a block. `<pre>` keeps its text.
 */
export const collapseWhitespace = (nodes: readonly CompiledNode[]): CompiledNode[] => {
  let atStart = true;
  /** The last text before this point, when nothing after it has rendered for certain. */
  let last: Cell | undefined;
  const boundary = (): void => {
    if (last !== undefined) last.text = last.text.replace(/ $/, "");
    last = undefined;
    atStart = true;
  };
  const inlineContent = (): void => {
    atStart = false;
    last = undefined;
  };
  /**
   * Content that may not render, or may render again. A space is dropped only when it is
   * redundant whether or not the content is there: the space before it separates it from the text
   * it follows, and the space at the end of a row separates it from the next row.
   */
  const optional = (list: readonly CompiledNode[], repeats: boolean): Pending[] => {
    const startedAt = atStart;
    if (repeats) atStart = false;
    last = undefined;
    const pending = walk(list);
    atStart = atStart && startedAt;
    if (repeats) last = undefined;
    return pending;
  };
  const walk = (list: readonly CompiledNode[]): Pending[] =>
    list.map((node): Pending => {
      if (isValueNode(node)) {
        if (typeof node !== "string") {
          inlineContent();
          return node;
        }
        let text = node.replace(/[ \t\n\f\r]+/g, " ");
        if (atStart && text.startsWith(" ")) text = text.slice(1);
        const cell = { text };
        if (text !== "") {
          atStart = text.endsWith(" ");
          last = cell;
        }
        return { cell };
      }
      if ("if" in node) {
        const then = optional(node.then, false);
        return {
          lists: [then],
          group: ([children = []]) => ({ ...node, then: children }),
        };
      }
      if ("each" in node) {
        const children = optional(node.children, true);
        return {
          lists: [children],
          group: ([rows = []]) => ({ ...node, children: rows }),
        };
      }
      if (!("type" in node)) return node;
      if (node.type === "component") {
        if (INLINE_COMPONENTS.has(node.name)) inlineContent();
        else boundary();
        return node;
      }
      const spec = emailElement(node.tag);
      if (spec?.layout === "preformatted") {
        boundary();
        return node;
      }
      if (spec?.layout === "break" || spec?.layout === "rule") {
        boundary();
        return node;
      }
      if (spec?.content === "void") {
        inlineContent();
        return node;
      }
      const inline = spec !== undefined && INLINE.has(spec.layout);
      if (!inline) boundary();
      const children = walk(node.children ?? []);
      if (!inline) boundary();
      return {
        lists: [children],
        group: ([content = []]) => {
          const { children: _children, ...rest } = node;
          void _children;
          return { ...rest, ...(content.length === 0 ? {} : { children: content }) };
        },
      };
    });
  const pending = walk(nodes);
  boundary();
  const settle = (list: readonly Pending[]): CompiledNode[] =>
    list.flatMap((item): CompiledNode[] => {
      if (typeof item !== "object" || item === null) return [item];
      if ("cell" in item) return item.cell.text === "" ? [] : [item.cell.text];
      if ("lists" in item) return [item.group(item.lists.map(settle))];
      return [item];
    });
  return settle(pending);
};
