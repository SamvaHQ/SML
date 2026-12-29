import type { CompiledNode, CompiledSource } from "../compiled-template";
import { isValueNode } from "./nodes";

// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.

/** A node that can carry a source reference. */
type SourcedNode = Extract<CompiledNode, { readonly src?: CompiledSource }>;

/**
 * Replace the source reference of every node that has one, in document (preorder) order. The
 * development trace lists its nodes in the same order, so the nth reference is the nth trace node.
 */
export const mapSources = <Context>(
  root: CompiledNode,
  replace: (
    source: CompiledSource,
    node: SourcedNode,
    context: Context,
  ) => { readonly src: CompiledSource; readonly inner: Context },
  context: Context,
): CompiledNode => {
  const walk = (node: CompiledNode, outer: Context): CompiledNode => {
    if (isValueNode(node) || "preheader" in node) return node;
    const replaced = node.src === undefined ? undefined : replace(node.src, node, outer);
    const inner = replaced === undefined ? outer : replaced.inner;
    const src = replaced === undefined ? {} : { src: replaced.src };
    const list = (nodes: readonly CompiledNode[]) => nodes.map((item) => walk(item, inner));
    if ("if" in node)
      return {
        ...node,
        ...src,
        then: list(node.then),
        ...(node.else === undefined ? {} : { else: list(node.else) }),
      };
    if ("raw" in node) return { ...node, ...src };
    return {
      ...node,
      ...src,
      ...(node.children === undefined ? {} : { children: list(node.children) }),
    } as CompiledNode;
  };
  return walk(root, context);
};
