// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { CompiledElement, CompiledNode } from "../compiled-template";
import { isValueNode } from "../ir/nodes";

// What a container lays out: its children, through the conditions and loops that place them.

export interface Leaf {
  /** `undefined` for text between elements. */
  readonly element: CompiledElement | undefined;
  readonly text: boolean;
  /** It always shows, exactly once. */
  readonly certain: boolean;
  readonly looped: boolean;
}

/** What stays in a line of text, so a cell cannot be put around it. */
export const PHRASES: ReadonlySet<string> = new Set([
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "small",
  "code",
  "img",
  "a",
]);

export const leavesOf = (
  nodes: readonly CompiledNode[],
  certain = true,
  looped = false,
): readonly Leaf[] =>
  nodes.flatMap((node): readonly Leaf[] => {
    if (isValueNode(node))
      return typeof node === "string" && node.trim() === ""
        ? []
        : [{ element: undefined, text: true, certain, looped }];
    if ("if" in node)
      return [...leavesOf(node.then, false, looped), ...leavesOf(node.else ?? [], false, looped)];
    if ("each" in node) return leavesOf(node.children, false, true);
    return "el" in node ? [{ element: node, text: false, certain, looped }] : [];
  });

/** The words an element shows, or `undefined` when some of them come from the input. */
export const staticText = (nodes: readonly CompiledNode[]): string | undefined => {
  let text = "";
  for (const node of nodes) {
    if (typeof node === "string") text += node;
    else if (isValueNode(node) || !("el" in node)) return undefined;
    else {
      const inner = staticText(node.children ?? []);
      if (inner === undefined) return undefined;
      text += inner;
    }
  }
  return text;
};

/** Whether these stay in a line of text. */
export const isPhrase = (nodes: readonly CompiledNode[]): boolean =>
  nodes.every(
    (node) =>
      isValueNode(node) ||
      ("el" in node && PHRASES.has(node.el) && isPhrase(node.children ?? [])) ||
      ("if" in node && isPhrase(node.then) && isPhrase(node.else ?? [])),
  );

/** Whether a container holds one repeated element and nothing else. */
export const holdsOneList = (element: CompiledElement): boolean => {
  const shown = (element.children ?? []).filter(
    (child) => !(typeof child === "string" && child.trim() === ""),
  );
  const [only] = shown;
  if (shown.length !== 1 || only === undefined || isValueNode(only) || !("each" in only))
    return false;
  const [item] = only.children;
  return only.children.length === 1 && item !== undefined && !isValueNode(item) && "el" in item;
};

export interface Placed {
  /** The children that take a cell. */
  readonly leaves: readonly Leaf[];
  /** One value per child from one per cell; a child that shares a cell gets `joined`. */
  readonly spread: <Value>(values: readonly Value[], joined: Value) => readonly Value[];
}

/**
 * The children of a container by the cell they take. One that is hidden here, such as the mark a
 * dark theme swaps in, is no item of its container, so it shares the cell of its neighbour.
 */
export const placedOf = (
  leaves: readonly Leaf[],
  isHidden: (element: CompiledElement) => boolean,
): Placed => {
  const hidden = ({ element, certain }: Leaf): boolean =>
    certain && element !== undefined && isHidden(element);
  const groups: { readonly first: number; shown: number }[] = [];
  for (const [index, leaf] of leaves.entries()) {
    const group = groups.at(-1);
    if (group === undefined || leaves[index - 1]?.certain !== true || !leaf.certain) {
      groups.push({ first: index, shown: index });
      continue;
    }
    const empty = hidden(leaves[group.shown]!);
    if (!hidden(leaf) && !empty) groups.push({ first: index, shown: index });
    else if (empty) group.shown = index;
  }
  return {
    leaves: groups.map(({ shown }) => leaves[shown]!),
    spread: (values, joined) =>
      leaves.map((_, index) => {
        const group = groups.findIndex(({ first }) => first === index);
        return group < 0 ? joined : values[group]!;
      }),
  };
};
