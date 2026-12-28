// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { CompiledNode, CompiledValue } from "./compiled-template";
import type { CompiledWhatsAppText } from "./whatsapp/message";

// Meta registers a template with placeholders (`{{1}}`) and a send supplies one parameter per
// placeholder. This derives both from the IR of a text part.

export interface WhatsAppTemplateText {
  /** The registration text: literal pieces with `{{n}}` where a value is read at send time. */
  readonly template: string;
  /** The value behind each placeholder; `params[n - 1]` is `{{n}}`. */
  readonly params: readonly CompiledValue[];
}

/**
 * The literal text and the variables of a header, body or footer, or `undefined` for a part that
 * holds structure Meta cannot register. Variables are numbered in order of first appearance; a
 * value that appears twice (by JSON identity) keeps its number.
 */
export const whatsappText = (part: readonly CompiledNode[]): CompiledWhatsAppText | undefined => {
  const pieces: CompiledWhatsAppText[number][] = [];
  const keys: string[] = [];
  const visit = (node: CompiledNode): boolean => {
    if (node === null || typeof node === "boolean") return true;
    if (typeof node === "string" || typeof node === "number") {
      pieces.push(String(node));
      return true;
    }
    if ("concat" in node) return node.concat.every(visit);
    if ("el" in node || "each" in node || "raw" in node || "type" in node || "preheader" in node)
      return false;
    if ("if" in node && Array.isArray(node.then)) return false;
    const key = JSON.stringify(node);
    let index = keys.indexOf(key);
    if (index < 0) index = keys.push(key) - 1;
    pieces.push({ variable: String(index + 1), value: node as CompiledValue });
    return true;
  };
  return part.every(visit) ? pieces : undefined;
};

/** The placeholder text of a part Meta can register, and the value behind each placeholder. */
export const whatsappTemplate = (part: readonly CompiledNode[]): WhatsAppTemplateText => {
  const pieces = whatsappText(part);
  if (pieces === undefined)
    // oxlint-disable-next-line samva/no-try-catch-or-throw, samva/no-error-constructor -- The compiler refuses structure in a text part before this runs; reaching it is a caller bug.
    throw new TypeError("A WhatsApp text part holds text and values only, and cannot branch.");
  const params = new Map<string, CompiledValue>();
  const template = pieces
    .map((piece) => {
      if (typeof piece === "string") return piece;
      params.set(piece.variable, piece.value);
      return `{{${piece.variable}}}`;
    })
    .join("");
  return { template, params: [...params.values()] };
};
