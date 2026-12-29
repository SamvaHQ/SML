// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { CompiledElement, CompiledNode } from "../compiled-template";
import { DARK_CLASS_PREFIX } from "../email/cascade";
import { PRIMITIVE_CLASSES } from "../email/primitive-css";
import { mapEmailPresentation } from "../ir/email-presentation";
import { isValueNode } from "../ir/nodes";
import { readDeclarations } from "./declarations";
import { classesOf, readRaw } from "./layout-edits";

// The document around a message, whose one content cell holds what the author wrote.

const isContentCell = (element: CompiledElement): boolean =>
  element.el === "td" && classesOf(element).includes(PRIMITIVE_CLASSES.email);

export const contentCell = (nodes: readonly CompiledNode[]): CompiledElement | undefined => {
  for (const node of nodes) {
    if (isValueNode(node) || !("el" in node)) continue;
    const found = isContentCell(node) ? node : contentCell(node.children ?? []);
    if (found !== undefined) return found;
  }
  return undefined;
};

/** Give the page around the content cell the background the content cell came out with. */
export const paintPage = (root: CompiledNode, cell: CompiledElement): CompiledNode => {
  const style = readDeclarations(cell.style);
  const plain = style.get("background");
  const color =
    style.get("background-color") ??
    (plain !== undefined && /^(?:[^\s(]+|(?:rgb|hsl)a?\([^()]*\))$/.test(plain)
      ? plain
      : undefined);
  if (color === undefined) return root;
  const dark = classesOf(cell).filter((name) => name.startsWith(DARK_CLASS_PREFIX));
  let inside = false;
  return mapEmailPresentation([root], (node) => {
    const element = node as CompiledElement;
    if (inside || (element.el !== "body" && element.el !== "table")) return node;
    inside = element.el === "table";
    const kept = [
      ...classesOf(element).filter((name) => !name.startsWith(DARK_CLASS_PREFIX)),
      ...dark,
    ];
    const { class: _class, ...attrs } = element.attrs ?? {};
    void _class;
    return {
      ...element,
      attrs: {
        ...attrs,
        ...(attrs.bgcolor === undefined ? {} : { bgcolor: color }),
        ...(kept.length === 0 ? {} : { class: kept.join(" ") }),
      },
      style: [...readRaw(element.style).entries()]
        .map(
          ([property, value]) => `${property}:${property === "background-color" ? color : value}`,
        )
        .join(";"),
    };
  })[0]!;
};
