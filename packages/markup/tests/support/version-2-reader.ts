import type { CompiledTemplate } from "../../src/compiled-template";

// What a renderer that knows version 2 alone does with a WhatsApp button's address, frozen: it
// refuses any other version, reads the buttons it knows, and joins the parts of an address with each
// value as it stands. It shares no code with `src`, so a change to today's renderer cannot move it.

export type Version2Reading =
  | { readonly refused: "unsupported-version" }
  | { readonly urls: readonly string[] };

const joined = (node: unknown, input: Readonly<Record<string, unknown>>): string => {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map((part) => joined(part, input)).join("");
  const { bind, concat } = node as { readonly bind?: string; readonly concat?: readonly unknown[] };
  if (concat !== undefined) return joined(concat, input);
  if (bind === undefined) throw new Error(`Not an address: ${JSON.stringify(node)}`);
  return String(
    bind.split(".").reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], input),
  );
};

/** Reads the published JSON of a template. */
export const version2Urls = (
  template: CompiledTemplate,
  input: Readonly<Record<string, unknown>>,
): Version2Reading => {
  const published = JSON.parse(JSON.stringify(template)) as {
    readonly sml: number;
    readonly whatsapp: {
      readonly buttons?: readonly { readonly type: string; readonly url?: unknown }[];
    };
  };
  if (published.sml !== 2) return { refused: "unsupported-version" };
  return {
    urls: (published.whatsapp.buttons ?? [])
      .filter((button) => button.type === "url")
      .map((button) => joined(button.url, input)),
  };
};
