// The closed value sets of the SMS and WhatsApp components. `Sms` and `WhatsApp` derive their prop
// types from them, and the static compiler reads the same tables, so an attribute the type accepts
// is one the compiler accepts.

export const SMS_CATEGORIES = ["transactional", "promotional", "service_implicit"] as const;
export const WHATSAPP_CATEGORIES = ["marketing", "utility", "authentication"] as const;
export const WHATSAPP_HEADER_TYPES = ["text", "image", "video", "document"] as const;

/** The attributes `<Sms>` accepts. */
export const SMS_ATTRIBUTES = ["category"] as const;
/** The attributes `<WhatsApp>` accepts. */
export const WHATSAPP_ATTRIBUTES = ["language", "category"] as const;

/** The SMS categories `<Sms category>` accepts. */
export type SmsCategory = (typeof SMS_CATEGORIES)[number];
/** The Meta template categories `<WhatsApp category>` accepts. */
export type WhatsAppCategory = (typeof WHATSAPP_CATEGORIES)[number];
/** The header kinds `<WhatsApp.Header type>` accepts. */
export type WhatsAppHeaderType = (typeof WHATSAPP_HEADER_TYPES)[number];

/** Meta's published limits for a WhatsApp template. Narrower ones for one form are in `whatsapp/rules`. */
export const WHATSAPP_LIMITS = {
  header: 60,
  body: 1024,
  footer: 60,
  buttonText: 40,
  urlButtons: 2,
  phoneButtons: 1,
  quickReplies: 10,
  flowButtons: 1,
  buttons: 10,
} as const;
