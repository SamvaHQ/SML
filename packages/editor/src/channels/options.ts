import type { WhatsAppButtonKind, WhatsAppCategory } from "@samva/markup/edit";

export const WHATSAPP_CATEGORY_OPTIONS = [
  { value: "marketing", label: "Marketing" },
  { value: "utility", label: "Utility" },
  { value: "authentication", label: "Authentication" },
] as const satisfies ReadonlyArray<{
  readonly value: WhatsAppCategory;
  readonly label: string;
}>;

export const WHATSAPP_BUTTON_TYPE_OPTIONS = [
  { value: "quick-reply", label: "Quick reply" },
  { value: "url", label: "URL" },
  { value: "phone", label: "Phone number" },
  { value: "copy-code", label: "Copy code" },
] as const satisfies ReadonlyArray<{ readonly value: WhatsAppButtonKind; readonly label: string }>;
