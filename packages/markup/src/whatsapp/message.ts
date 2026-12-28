import type { CompiledValue } from "../compiled-template";

// The WhatsApp forms version 2 of the compiled template has no place for.

/** What a send needs to show and address one message. */
export interface CompiledWhatsAppMessage {
  readonly form: string;
  readonly body: readonly CompiledValue[];
}

/** The same message with every value read. */
export interface RenderedWhatsAppMessage {
  readonly form: string;
}
