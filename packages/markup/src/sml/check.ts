import type { CompiledElement, CompiledNode, CompiledSource } from "../compiled-template";
// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { DiagnosticCode } from "../diagnostic-codes";
import { emailElement } from "../email/elements";
import { isValueNode } from "../ir/nodes";

export interface CheckFinding {
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly fix?: string;
  readonly src: CompiledSource | undefined;
}

/** The element content rules the serializer enforces, checked before any send. */
export const checkStructure = (
  roots: readonly CompiledNode[],
  report: (finding: CheckFinding) => void,
): void => {
  const flat = (nodes: readonly CompiledNode[]): readonly CompiledNode[] =>
    nodes.flatMap((node) => {
      if (isValueNode(node)) return [node];
      if ("if" in node) return [...flat(node.then), ...flat(node.else ?? [])];
      if ("each" in node) return flat(node.children);
      return [node];
    });
  const visit = (nodes: readonly CompiledNode[]): void => {
    for (const node of nodes) {
      if (isValueNode(node)) continue;
      if ("el" in node) checkElement(node);
      else if ("if" in node) {
        visit(node.then);
        visit(node.else ?? []);
      } else if ("each" in node) visit(node.children);
    }
  };
  const checkElement = (element: CompiledElement): void => {
    const spec = emailElement(element.el);
    const kids = flat(element.children ?? []);
    if (spec === undefined) return;
    if (spec.content === "void" && kids.length > 0)
      report({
        code: "void-element-children",
        message: `<${element.el}> cannot have children.`,
        src: element.src,
      });
    else if (spec.content === "text" || spec.content === "raw") {
      for (const kid of kids)
        if (!isValueNode(kid) && !("raw" in kid))
          report({
            code: "invalid-content",
            message: `<${element.el}> accepts text only.`,
            src: element.src,
          });
    } else if (spec.childElements !== undefined) {
      for (const kid of kids) {
        if (isValueNode(kid)) {
          if (typeof kid === "string" && kid.trim() === "") continue;
          report({
            code: "invalid-content",
            message: `<${element.el}> cannot contain text directly; put it inside <${spec.childElements[0]}>.`,
            src: element.src,
          });
        } else if ("el" in kid && !spec.childElements.includes(kid.el))
          report({
            code: "invalid-content",
            message: `<${element.el}> accepts only ${spec.childElements.map((name) => `<${name}>`).join(", ")}; found <${kid.el}>.`,
            src: kid.src ?? element.src,
          });
      }
    }
    visit(element.children ?? []);
  };
  visit(roots);
};
