import {
  EXTENDED_TEMPLATE_VERSION,
  TEMPLATE_CAPABILITIES,
  type CompiledTemplate,
} from "../compiled-template";
import { render, RenderError } from "../render-template";
import type {
  RenderedWhatsAppCard,
  RenderedWhatsAppHeader,
  RenderedWhatsAppMessage,
  RenderedWhatsAppMessageButton,
  RenderedWhatsAppText,
  WhatsAppParameterMode,
} from "./message";
import { messageOf } from "./normalize";

// The send side of Meta's message templates API: the values of one message, in the places the
// registered template has for them.

type Json = Readonly<Record<string, unknown>>;

/** The render error of a message no registered template could carry. */
const REFUSED = "invalid-value";

/** What a formatter of a compiled template reads besides the input, as `render` takes it. */
export interface WhatsAppSendOptions {
  readonly locale?: string | undefined;
  readonly timeZone?: string | undefined;
}

/** The `template` object of a send, without the name, which the host derives from the handle. */
export interface WhatsAppSend {
  readonly language: { readonly code: string };
  /** Empty for a template with nothing to fill. */
  readonly components: readonly Json[];
}

const textParameters = (
  { parameters }: RenderedWhatsAppText,
  mode: WhatsAppParameterMode,
): readonly Json[] =>
  parameters.map(({ variable, text }) => ({
    type: "text",
    ...(mode === "named" ? { parameter_name: variable } : {}),
    text,
  }));

const filled = (type: string, parameters: readonly Json[]): readonly Json[] =>
  parameters.length === 0 ? [] : [{ type, parameters }];

const headerComponents = (
  header: RenderedWhatsAppHeader | undefined,
  mode: WhatsAppParameterMode,
): readonly Json[] => {
  switch (header?.type) {
    case undefined:
      return [];
    case "text":
      return filled("header", textParameters(header, mode));
    case "image":
    case "video":
    case "document":
      return filled("header", [{ type: header.type, [header.type]: { link: header.url } }]);
    case "location": {
      const { type: _, ...location } = header;
      return filled("header", [{ type: "location", location }]);
    }
    case "product":
      return filled("header", [
        {
          type: "product",
          product: { product_retailer_id: header.sku, catalog_id: header.catalog },
        },
      ]);
  }
};

const action = (value: Json): readonly Json[] => [{ type: "action", action: value }];

const buttonComponents = (
  button: RenderedWhatsAppMessageButton,
  index: number,
  mode: WhatsAppParameterMode,
): readonly Json[] => {
  const component = (subType: string, parameters: readonly Json[]): readonly Json[] => [
    { type: "button", sub_type: subType, index: String(index), parameters },
  ];
  switch (button.type) {
    case "quick-reply":
      return button.payload === undefined
        ? []
        : component("quick_reply", [{ type: "payload", payload: button.payload }]);
    case "url":
      return button.suffix === undefined
        ? []
        : component("url", [{ type: "text", text: button.suffix }]);
    case "copy-code":
      return component("copy_code", [{ type: "coupon_code", coupon_code: button.code }]);
    case "flow":
      return component(
        "flow",
        action({
          // Meta's own default for a flow that names none.
          flow_token: button.token ?? "unused",
          ...(button.data === undefined ? {} : { flow_action_data: button.data }),
        }),
      );
    case "voice-call":
      // Meta's one example of this component carries no index.
      return button.payload === undefined
        ? []
        : [
            {
              type: "button",
              sub_type: "voice_call",
              parameters: [{ type: "payload", payload: button.payload }],
            },
          ];
    case "catalog":
      return button.thumbnail === undefined
        ? []
        : component("CATALOG", action({ thumbnail_product_retailer_id: button.thumbnail }));
    case "products":
      return component(
        "mpm",
        action({
          thumbnail_product_retailer_id: button.thumbnail,
          sections: button.sections.map(({ title, products }) => ({
            title,
            product_items: products.map((sku) => ({ product_retailer_id: sku })),
          })),
        }),
      );
    case "booking": {
      const { start, location, phone, email, bookingUrl, notes } = button;
      return component(
        "booking_status",
        action({
          booking_status: {
            start_datetime: start,
            ...(location === undefined ? {} : { location }),
            ...(phone === undefined ? {} : { phone_number: phone }),
            ...(email === undefined ? {} : { email }),
            ...(bookingUrl?.suffix === undefined ? {} : { booking_url: bookingUrl.suffix }),
            ...(notes === undefined || notes.parameters.length === 0
              ? {}
              : { notes: { parameters: textParameters(notes, mode) } }),
          },
        }),
      );
    }
    case "phone":
    case "contact-request":
    case "product":
      return [];
  }
};

const cardComponents = (
  card: RenderedWhatsAppCard,
  mode: WhatsAppParameterMode,
): readonly Json[] => [
  ...headerComponents(card.header, mode),
  ...(card.body === undefined ? [] : filled("body", textParameters(card.body, mode))),
  ...card.buttons.flatMap((button, index) => buttonComponents(button, index, mode)),
];

/** The `components` of a send, from a message whose values are already read. */
export const sendComponents = (message: RenderedWhatsAppMessage): readonly Json[] => {
  if (message.type === "authentication") {
    // Meta takes the code twice: in its text, and on the button that copies or fills it.
    const parameters = [{ type: "text", text: message.code }];
    return [
      { type: "body", parameters },
      { type: "button", sub_type: "url", index: "0", parameters },
    ];
  }
  const { parameters: mode, header, offer, body, buttons, cards } = message;
  const target = buttons.find((button) => button.type === "url" && button.tapTarget !== undefined);
  const booked = buttons.some((button) => button.type === "booking");
  const headers = headerComponents(header, mode);
  return [
    // A booking send names its header even when nothing in it varies.
    ...(headers.length === 0 && booked ? [{ type: "header" }] : headers),
    ...filled("body", textParameters(body, mode)),
    ...(offer?.expiresAt === undefined
      ? []
      : filled("limited_time_offer", [
          {
            type: "limited_time_offer",
            limited_time_offer: { expiration_time_ms: offer.expiresAt },
          },
        ])),
    ...buttons.flatMap((button, index) => buttonComponents(button, index, mode)),
    ...(cards === undefined
      ? []
      : [
          {
            type: "carousel",
            cards: cards.map((card, index) => ({
              card_index: index,
              components: cardComponents(card, mode),
            })),
          },
        ]),
    ...(target?.type === "url"
      ? filled("tap_target_configuration", [
          {
            type: "tap_target_configuration",
            tap_target_configuration: [{ url: target.url, title: target.tapTarget }],
          },
        ])
      : []),
  ];
};

/**
 * The whole message a compiled WhatsApp template and one input make, plain templates included. It
 * throws only `RenderError`, for the input `render` would refuse and for a template Meta could not
 * have registered.
 */
export const renderedWhatsAppMessage = (
  template: CompiledTemplate,
  input: unknown,
  options: WhatsAppSendOptions = {},
): RenderedWhatsAppMessage => {
  // The render checks the version and the shape of every plain field before they are read here.
  const plain = render(template, input, { ...options, target: "whatsapp" });
  if (plain.message !== undefined) return plain.message;
  const message = messageOf(template.whatsapp!);
  if ("problem" in message)
    // oxlint-disable-next-line samva/no-try-catch-or-throw -- The send path reads one typed error, the same one `render` throws.
    throw new RenderError({ diagnostics: [{ code: REFUSED, message: message.problem }] });
  const { language, category } = template.whatsapp!;
  const requires = new Set([...(template.requires ?? []), "whatsapp-message" as const]);
  const extended: CompiledTemplate = {
    ...template,
    sml: EXTENDED_TEMPLATE_VERSION,
    requires: TEMPLATE_CAPABILITIES.filter((capability) => requires.has(capability)),
    whatsapp: { language, category, body: [], message },
  };
  return render(extended, input, { ...options, target: "whatsapp" }).message!;
};

/** What a send of a compiled WhatsApp template carries for one input. */
export const whatsappSend = (
  template: CompiledTemplate,
  input: unknown,
  options: WhatsAppSendOptions = {},
): WhatsAppSend => {
  const components = sendComponents(renderedWhatsAppMessage(template, input, options));
  return { language: { code: template.whatsapp?.language ?? "" }, components };
};
