/** Meta's template categories. */
export const WHATSAPP_CATEGORIES = ["marketing", "utility", "authentication"] as const;
export type WhatsAppCategory = (typeof WHATSAPP_CATEGORIES)[number];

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
