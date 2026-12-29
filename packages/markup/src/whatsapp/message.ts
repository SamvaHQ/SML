import type { CompiledValue } from "../compiled-template";
import type { WhatsAppMediaType } from "./rules";

// The WhatsApp message as Meta structures it, for the forms version 2 of the compiled template has
// no place for. It is data: every value is a literal or a read of the input.
//
// The compiled message holds what a send and a preview need. What only Meta's review needs (the
// submitted examples, a review asset, the apps an OTP button opens) is in the registration.

/** How Meta names a template's variables: `{{1}}`, or `{{first_name}}`. */
export type WhatsAppParameterMode = "positional" | "named";

/** A place in a text part the input fills, by the name Meta knows it under. */
export interface CompiledWhatsAppVariable {
  /** `"1"` in positional mode, `"first_name"` in named mode. Each part numbers its own. */
  readonly variable: string;
  readonly value: CompiledValue;
}
export type CompiledWhatsAppText = readonly (string | CompiledWhatsAppVariable)[];

/** An item a send repeats for each entry of an input list, bound as `$as` while it does. */
export interface CompiledWhatsAppRows<Item> {
  readonly each: CompiledValue;
  readonly as: string;
  readonly item: Item;
}
export type CompiledWhatsAppItems<Item> = readonly (Item | CompiledWhatsAppRows<Item>)[];

export type CompiledWhatsAppMediaHeader = {
  readonly type: WhatsAppMediaType;
  /** The https address of the asset a send delivers. */
  readonly url: CompiledValue;
};

export type CompiledWhatsAppHeader =
  | { readonly type: "text"; readonly text: CompiledWhatsAppText }
  | CompiledWhatsAppMediaHeader
  | {
      readonly type: "location";
      readonly latitude: CompiledValue;
      readonly longitude: CompiledValue;
      readonly name?: CompiledValue;
      readonly address?: CompiledValue;
    }
  | { readonly type: "product"; readonly sku: CompiledValue; readonly catalog: CompiledValue };

/** An address Meta registers, and the one value a send may append to it, percent-encoded. */
export interface CompiledWhatsAppUrl {
  readonly url: string;
  readonly suffix?: CompiledValue;
}

export interface CompiledWhatsAppSection {
  readonly title: CompiledValue;
  /** The catalog's own id of each product. */
  readonly products: CompiledWhatsAppItems<CompiledValue>;
}

export type CompiledWhatsAppMessageButton =
  | {
      readonly type: "quick-reply";
      readonly text: CompiledValue;
      /** What the reply's webhook carries back. */
      readonly payload?: CompiledValue;
    }
  | ({
      readonly type: "url";
      readonly text: CompiledValue;
      /** Tapping the message opens the address too, under this title. */
      readonly tapTarget?: CompiledValue;
    } & CompiledWhatsAppUrl)
  | { readonly type: "phone"; readonly text: CompiledValue; readonly phone: CompiledValue }
  | { readonly type: "copy-code"; readonly code: CompiledValue }
  | {
      readonly type: "flow";
      readonly text: CompiledValue;
      /** The flow's handle, resolved to Meta's flow id when the template is registered. */
      readonly flow: string;
      readonly action: "navigate" | "data_exchange";
      readonly screen?: string;
      /** Meta's `flow_token`: the host's own reference to this send of the flow. */
      readonly token?: CompiledValue;
      /** What the first screen receives. */
      readonly data?: Readonly<Record<string, CompiledValue>>;
    }
  | { readonly type: "voice-call"; readonly text: CompiledValue; readonly payload?: CompiledValue }
  | { readonly type: "contact-request" }
  | { readonly type: "catalog"; readonly thumbnail?: CompiledValue }
  | {
      readonly type: "products";
      readonly thumbnail?: CompiledValue;
      readonly sections: CompiledWhatsAppItems<CompiledWhatsAppSection>;
    }
  /** Opens the product in the header. */
  | { readonly type: "product" }
  | {
      readonly type: "booking";
      /** ISO 8601 with a zone. */
      readonly start: CompiledValue;
      readonly location?: CompiledValue;
      readonly phone?: CompiledValue;
      readonly email?: CompiledValue;
      readonly bookingUrl?: CompiledWhatsAppUrl;
      readonly manageUrl?: string;
      readonly notes?: CompiledWhatsAppText;
    };

export interface CompiledWhatsAppCard {
  readonly header: CompiledWhatsAppMediaHeader;
  readonly body?: CompiledWhatsAppText;
  readonly buttons: readonly CompiledWhatsAppMessageButton[];
}

export interface CompiledWhatsAppProduct {
  readonly sku: CompiledValue;
  readonly catalog: CompiledValue;
}

export type CompiledWhatsAppCarousel =
  | { readonly type: "media"; readonly cards: readonly CompiledWhatsAppCard[] }
  | {
      /** Every card shows one product and the same button, so the cards are the products. */
      readonly type: "product";
      readonly button: CompiledWhatsAppMessageButton;
      readonly cards: CompiledWhatsAppItems<CompiledWhatsAppProduct>;
    };

/** A message whose wording the author owns. */
export interface CompiledWhatsAppTemplateMessage {
  readonly type: "template";
  readonly parameters: WhatsAppParameterMode;
  readonly header?: CompiledWhatsAppHeader;
  /** A limited-time offer; `expires` is an instant, in milliseconds or ISO 8601. */
  readonly offer?: { readonly text: string; readonly expires?: CompiledValue };
  readonly body: CompiledWhatsAppText;
  readonly footer?: string;
  readonly buttons?: readonly CompiledWhatsAppMessageButton[];
  readonly carousel?: CompiledWhatsAppCarousel;
  /** Asks whether the business may call. It is a part of its own, not a button. */
  readonly callPermission?: true;
}

export type WhatsAppOtpType = "copy-code" | "one-tap" | "zero-tap";

/** A one-time code. Meta writes the text; the template chooses what goes with it. */
export interface CompiledWhatsAppAuthenticationMessage {
  readonly type: "authentication";
  readonly code: CompiledValue;
  readonly securityRecommendation: boolean;
  readonly expirationMinutes?: number;
  /** The language a preview writes Meta's text in, which is English where only that is known. */
  readonly preview: string;
  readonly otp: {
    readonly type: WhatsAppOtpType;
    readonly text?: string;
    readonly autofillText?: string;
  };
}

export type CompiledWhatsAppMessage =
  | CompiledWhatsAppTemplateMessage
  | CompiledWhatsAppAuthenticationMessage;

// ── Rendered ─────────────────────────────────────────────────────────────────

/** A text part as the recipient reads it, and the parameters a send fills it with, in order. */
export interface RenderedWhatsAppText {
  readonly text: string;
  readonly parameters: readonly { readonly variable: string; readonly text: string }[];
}

export type RenderedWhatsAppMediaHeader = {
  readonly type: WhatsAppMediaType;
  readonly url: string;
};

export type RenderedWhatsAppHeader =
  | ({ readonly type: "text" } & RenderedWhatsAppText)
  | RenderedWhatsAppMediaHeader
  | {
      readonly type: "location";
      readonly latitude: string;
      readonly longitude: string;
      readonly name?: string;
      readonly address?: string;
    }
  | { readonly type: "product"; readonly sku: string; readonly catalog: string };

export interface RenderedWhatsAppSection {
  readonly title: string;
  readonly products: readonly string[];
}

export type RenderedWhatsAppMessageButton =
  | { readonly type: "quick-reply"; readonly text: string; readonly payload?: string }
  | {
      readonly type: "url";
      readonly text: string;
      /** The whole address, as it opens. */
      readonly url: string;
      /** The percent-encoded value a send appends to the registered address. */
      readonly suffix?: string;
      readonly tapTarget?: string;
    }
  | { readonly type: "phone"; readonly text: string; readonly phone: string }
  | { readonly type: "copy-code"; readonly code: string }
  | {
      readonly type: "flow";
      readonly text: string;
      readonly flow: string;
      readonly action: "navigate" | "data_exchange";
      readonly screen?: string;
      readonly token?: string;
      readonly data?: Readonly<Record<string, unknown>>;
    }
  | { readonly type: "voice-call"; readonly text: string; readonly payload?: string }
  | { readonly type: "contact-request"; readonly text: string }
  | { readonly type: "catalog"; readonly text: string; readonly thumbnail?: string }
  | {
      readonly type: "products";
      readonly text: string;
      readonly thumbnail: string;
      readonly sections: readonly RenderedWhatsAppSection[];
    }
  | { readonly type: "product"; readonly text: string }
  | {
      readonly type: "booking";
      readonly text: string;
      readonly start: string;
      readonly location?: string;
      readonly phone?: string;
      readonly email?: string;
      readonly bookingUrl?: { readonly url: string; readonly suffix?: string };
      readonly manageUrl?: string;
      readonly notes?: RenderedWhatsAppText;
    };

export interface RenderedWhatsAppCard {
  readonly header: RenderedWhatsAppHeader;
  readonly body?: RenderedWhatsAppText;
  readonly buttons: readonly RenderedWhatsAppMessageButton[];
}

export interface RenderedWhatsAppTemplateMessage {
  readonly type: "template";
  readonly parameters: WhatsAppParameterMode;
  readonly header?: RenderedWhatsAppHeader;
  /** `expiresAt` is a Unix timestamp in milliseconds. */
  readonly offer?: { readonly text: string; readonly expiresAt?: number };
  readonly body: RenderedWhatsAppText;
  readonly footer?: string;
  readonly buttons: readonly RenderedWhatsAppMessageButton[];
  readonly cards?: readonly RenderedWhatsAppCard[];
  readonly callPermission?: true;
}

export interface RenderedWhatsAppAuthenticationMessage {
  readonly type: "authentication";
  readonly code: string;
  /** The text Meta writes, in the `language` its wording is known in. */
  readonly preset: {
    readonly language: string;
    readonly body: string;
    readonly footer?: string;
  };
  readonly otp: {
    readonly type: WhatsAppOtpType;
    readonly text: string;
    readonly autofillText?: string;
  };
}

/** The same message with every value read. A preview shows it and a send is projected from it. */
export type RenderedWhatsAppMessage =
  | RenderedWhatsAppTemplateMessage
  | RenderedWhatsAppAuthenticationMessage;
