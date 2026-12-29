// What a host needs of a compiled WhatsApp template besides its render: the parameters of a send,
// the input path behind each of them, and the request that registers it with Meta. Everything here
// is a pure function of data and calls nothing. It imports none of the compiler's libraries.
export { sendComponents, renderedWhatsAppMessage, whatsappSend } from "./send";
export type { WhatsAppSend, WhatsAppSendOptions } from "./send";
export { whatsappBindings, type WhatsAppBinding, type WhatsAppParameterPlace } from "./bindings";
export {
  whatsappRegistrationRequest,
  type WhatsAppAccountReferences,
  type WhatsAppMissingExample,
  type WhatsAppRegistration,
  type WhatsAppRegistrationRequest,
  type WhatsAppReviewAsset,
} from "./registration";
export { WHATSAPP_RULES_SNAPSHOT } from "./rules";
export type * from "./message";
