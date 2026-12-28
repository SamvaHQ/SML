import type {
  CompiledNode,
  CompiledPredicate,
  CompiledValue,
  RenderedWhatsApp,
} from "../compiled-template";
import type { CompiledWhatsAppMessage } from "./message";

/** How a message form reads the input. The renderer owns escaping, limits and refusals. */
export interface WhatsAppValues {
  readonly text: (nodes: readonly CompiledNode[]) => string;
  readonly value: (value: CompiledValue) => unknown;
  readonly holds: (predicate: CompiledPredicate) => boolean;
  /** Record why the message cannot be sent; rendering goes on, and then fails with all of them. */
  readonly refuse: (message: string, code?: string) => void;
  readonly safeUrl: (url: string) => boolean;
}

export const renderWhatsAppMessage = (
  message: CompiledWhatsAppMessage,
  values: WhatsAppValues,
): Omit<RenderedWhatsApp, "language" | "category"> => ({
  body: values.text(message.body),
  buttons: [],
  message: { form: message.form },
});
