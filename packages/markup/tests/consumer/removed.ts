// What a TSX template imported, and the JSX plumbing behind it. An install must not offer either:
// each import below has to stay an error against the built declarations.

// @ts-expect-error The package has no root entry.
export type Root = typeof import("@samva/markup");
// @ts-expect-error
export type Email = typeof import("@samva/markup/email");
// @ts-expect-error
export type JsxRuntime = typeof import("@samva/markup/email/jsx-runtime");
// @ts-expect-error
export type Sms = typeof import("@samva/markup/sms");
// @ts-expect-error
export type WhatsApp = typeof import("@samva/markup/whatsapp");
// @ts-expect-error
export type { JsxSource } from "@samva/markup/edit";
// @ts-expect-error
export { JSX_SOURCE_LOCATION_PROP } from "@samva/markup/edit";
// @ts-expect-error
export { completeJsxSourceLocation } from "@samva/markup/edit";
// @ts-expect-error
export type { JsxSourceLocation } from "@samva/markup/edit";
// @ts-expect-error
export { brandComponents } from "@samva/markup/brand";
// @ts-expect-error
export type { EmailIntrinsicElements } from "@samva/markup/render";
// @ts-expect-error
export { defineTemplate } from "@samva/markup/compiler";
