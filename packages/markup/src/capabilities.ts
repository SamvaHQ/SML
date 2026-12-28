// oxlint-disable samva/no-hand-rolled-object-guard, samva/no-unsafe-type-assertion -- The renderer runs this over untrusted JSON; each guard is the validation of the shape read next.
import {
  COMPILED_TEMPLATE_VERSION,
  EXTENDED_TEMPLATE_VERSION,
  type CompiledTemplate,
  type TemplateCapability,
} from "./compiled-template";

// Which version a template is, decided from what it uses. The compiler stamps it and the renderer
// checks it against the same list, so a template cannot use something it does not declare.

type Content = Omit<CompiledTemplate, "sml" | "requires">;

/** Whether an email element of the body carries a layout only email draws. */
const hasEmailLayout = (value: unknown): boolean => {
  const queue: unknown[] = [value];
  for (const item of queue) {
    if (typeof item !== "object" || item === null) continue;
    if (Array.isArray(item)) {
      for (const child of item as readonly unknown[]) queue.push(child);
      continue;
    }
    const node = item as Readonly<Record<string, unknown>>;
    if ((node.type === "block" || node.type === "inline") && node.emailLayout !== undefined)
      return true;
    for (const child of Object.values(node))
      if (typeof child === "object" && child !== null) queue.push(child);
  }
  return false;
};

/** Whether the text alternative of an email leaves out something its styles hide. */
const hasHiddenText = (presentation: unknown): boolean => {
  const nodes = (presentation as { readonly nodes?: unknown } | undefined)?.nodes;
  return (
    typeof nodes === "object" &&
    nodes !== null &&
    Object.values(nodes).some(
      (node: unknown) =>
        (node as { readonly silent?: unknown } | null | undefined)?.silent !== undefined,
    )
  );
};

/** What a reader has to support to show this template as it was compiled. */
export const capabilitiesOf = (template: Content): readonly TemplateCapability[] => [
  ...(template.prepare === undefined ? [] : (["preparation"] as const)),
  ...(hasEmailLayout(template.email?.body) ? (["email-layout"] as const) : []),
  ...(hasHiddenText(template.email?.presentation) ? (["hidden-text"] as const) : []),
  ...(template.timeZone === undefined ? [] : (["time-zone"] as const)),
  ...(template.whatsapp?.message === undefined ? [] : (["whatsapp-message"] as const)),
];

/** Stamp a template with the lowest version that can hold it. */
export const versioned = (template: Content): CompiledTemplate => {
  const requires = capabilitiesOf(template);
  return requires.length === 0
    ? { sml: COMPILED_TEMPLATE_VERSION, ...template }
    : { sml: EXTENDED_TEMPLATE_VERSION, requires, ...template };
};
