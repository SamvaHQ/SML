// What Meta reviews: the fixed text, the parameter mode and the submitted examples of one template
// in one language. It is written beside a compiled template and never inside it, because a send
// needs none of it and an example must never reach a recipient.

export interface WhatsAppRegistration {
  readonly language: string;
  readonly category: string;
}
