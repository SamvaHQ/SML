import type { CompiledValue } from "../compiled-template";
import type { TraceSource } from "../html/trace";
import { isObject } from "../internal/guards";
import { inputPaths, type WhatsAppParameterPlace } from "./bindings";
import type {
  CompiledWhatsAppCard,
  CompiledWhatsAppHeader,
  CompiledWhatsAppMessage,
  CompiledWhatsAppMessageButton,
  CompiledWhatsAppText,
  CompiledWhatsAppUrl,
  WhatsAppParameterMode,
} from "./message";
import {
  encodedSuffix,
  WHATSAPP_FIXED_LABELS,
  WHATSAPP_RULES_SNAPSHOT,
  type WhatsAppMediaType,
} from "./rules";

// What Meta reviews: the fixed text, the parameter mode and the submitted examples of one template
// in one language. It is written beside a compiled template and never inside it, because a send
// needs none of it and an example must never reach a recipient.

type Json = Readonly<Record<string, unknown>>;

/** A variable Meta reviews that the family submits no example of. */
export interface WhatsAppMissingExample extends WhatsAppParameterPlace {
  readonly inputs: readonly string[];
  /** The placeholder in the entry. */
  readonly source?: TraceSource | undefined;
}

/** A review asset the host uploads to Meta, which answers with the handle a registration names. */
export interface WhatsAppReviewAsset {
  readonly card?: number;
  readonly type: WhatsAppMediaType;
  /** A project path or an https URL; `undefined` when the entry names none. */
  readonly sample: string | undefined;
}

export interface WhatsAppRegistration {
  /** The day Meta's documentation was read for the rules this was checked against. */
  readonly rules: string;
  readonly language: string;
  readonly category: string;
  readonly parameterFormat: WhatsAppParameterMode;
  /** Meta's `message_send_ttl_seconds`. */
  readonly ttlSeconds?: number;
  /**
   * Meta's `components`. A media header's `header_handle` holds its sample, and a flow button's
   * `flow_name` the flow's handle; `whatsappRegistrationRequest` exchanges both for Meta's.
   */
  readonly components: readonly Json[];
  readonly assets: readonly WhatsAppReviewAsset[];
  /** The handle of every flow a button opens. */
  readonly flows: readonly string[];
  readonly missing: readonly WhatsAppMissingExample[];
  /** Whether Meta has everything it asks for: an example per variable and a sample per header. */
  readonly complete: boolean;
}

export interface RegistrationInput {
  readonly language: string;
  readonly category: string;
  readonly ttlSeconds?: number | undefined;
  readonly message: CompiledWhatsAppMessage;
  /** The text the family submits for a value, or `undefined` when it submits none. */
  readonly example: (value: CompiledValue) => string | undefined;
  /** Where a value is written in the entry. */
  readonly source?: ((value: CompiledValue) => TraceSource | undefined) | undefined;
  /** The review sample of a media header, by the header. */
  readonly samples: ReadonlyMap<object, string>;
  /** What Meta stores of a button and no send reads, by the button or the authentication message. */
  readonly extras: ReadonlyMap<object, Json>;
}

/** The registration of a message, with the examples the family submits. */
export const registrationOf = (input: RegistrationInput): WhatsAppRegistration => {
  const { message, samples, extras } = input;
  const missing: WhatsAppMissingExample[] = [];
  const assets: WhatsAppReviewAsset[] = [];
  const flows = new Set<string>();
  const parameters = message.type === "template" ? message.parameters : "positional";

  const example = (
    value: CompiledValue,
    place: WhatsAppParameterPlace,
    sent: (text: string) => string | undefined = (text) => text,
  ): string | undefined => {
    const given = input.example(value);
    const text = given === undefined ? undefined : sent(given);
    if (text === undefined) {
      const source = input.source?.(value);
      missing.push({
        ...place,
        inputs: inputPaths(value),
        ...(source === undefined ? {} : { source }),
      });
    }
    return text;
  };

  /** A text part, with its examples under the key Meta files them by, or none unless all exist. */
  const text = (
    part: CompiledWhatsAppText,
    key: "header_text" | "body_text" | "notes",
    place: Omit<WhatsAppParameterPlace, "parameter">,
    prefix = "",
  ): Json => {
    const examples = new Map<string, string | undefined>();
    const written = part
      .map((piece) => {
        if (typeof piece === "string") return piece;
        const { variable, value } = piece;
        if (!examples.has(variable))
          examples.set(variable, example(value, { ...place, parameter: `${prefix}${variable}` }));
        return `{{${variable}}}`;
      })
      .join("");
    const given = [...examples].flatMap(([name, shown]) =>
      shown === undefined ? [] : [{ param_name: name, example: shown }],
    );
    if (examples.size === 0 || given.length < examples.size) return { text: written };
    const values = given.map((item) => item.example);
    return {
      text: written,
      example:
        parameters === "named"
          ? { [`${key}_named_params`]: given }
          : { [key]: key === "body_text" ? [values] : values },
    };
  };

  /**
   * An address with its `{{1}}`, and an example of it. Meta's pages disagree on whether the example
   * is the value alone or the whole address, so each form follows the example printed for it: `whole`
   * for an offer, the value for the others. They do not say whether the value is encoded; it is
   * written here as a send must write it, so that what is reviewed is what is sent.
   */
  const url = (
    { url: site, suffix }: CompiledWhatsAppUrl,
    place: WhatsAppParameterPlace,
    whole: boolean,
  ): Json => {
    if (suffix === undefined) return { url: site };
    const shown = example(suffix, place, encodedSuffix);
    return {
      url: `${site}{{1}}`,
      ...(shown === undefined ? {} : { example: [whole ? `${site}${shown}` : shown] }),
    };
  };

  const header = (value: CompiledWhatsAppHeader, card?: number): Json => {
    const at = card === undefined ? {} : { card };
    if (value.type === "text")
      return {
        type: "header",
        format: "text",
        ...text(value.text, "header_text", { component: "header", ...at }),
      };
    if (value.type === "location" || value.type === "product")
      return { type: "header", format: value.type };
    const sample = samples.get(value);
    assets.push({ ...at, type: value.type, sample });
    return {
      type: "header",
      format: value.type,
      ...(sample === undefined ? {} : { example: { header_handle: [sample] } }),
    };
  };

  const button = (value: CompiledWhatsAppMessageButton, index: number, card?: number): Json => {
    const place = {
      component: "button",
      ...(card === undefined ? {} : { card }),
      button: index,
    } as const;
    // Meta's carousel and offer examples spell these types in lowercase, and the others do not.
    const offered = message.type === "template" && message.offer !== undefined;
    const spelled = (type: string): string =>
      card !== undefined || offered ? type.toLowerCase() : type;
    const extra = extras.get(value) ?? {};
    switch (value.type) {
      case "quick-reply":
        return { type: spelled("QUICK_REPLY"), text: value.text };
      case "url":
        return {
          type: spelled("URL"),
          text: value.text,
          ...url(value, { ...place, parameter: "text" }, offered),
          ...extra,
        };
      case "phone":
        return { type: spelled("PHONE_NUMBER"), text: value.text, phone_number: value.phone };
      case "copy-code": {
        const shown = example(value.code, { ...place, parameter: "coupon_code" });
        return { type: spelled("COPY_CODE"), ...(shown === undefined ? {} : { example: shown }) };
      }
      case "flow":
        flows.add(value.flow);
        return {
          type: "FLOW",
          text: value.text,
          flow_name: value.flow,
          flow_action: value.action,
          ...(value.screen === undefined ? {} : { navigate_screen: value.screen }),
        };
      case "voice-call":
        return { type: "voice_call", text: value.text, ...extra };
      case "contact-request":
        return { type: "REQUEST_CONTACT_INFO" };
      case "catalog":
        return { type: "CATALOG", text: WHATSAPP_FIXED_LABELS.catalog };
      case "products":
        return { type: "MPM", text: WHATSAPP_FIXED_LABELS.products };
      case "product":
        return { type: "spm", text: WHATSAPP_FIXED_LABELS.product };
      case "booking":
        return {
          type: "booking_status",
          ...(value.bookingUrl === undefined
            ? {}
            : {
                booking_url: url(value.bookingUrl, { ...place, parameter: "booking_url" }, false),
              }),
          ...(value.manageUrl === undefined
            ? {}
            : { booking_management_url: { url: value.manageUrl } }),
          ...(value.notes === undefined
            ? {}
            : { notes: text(value.notes, "notes", place, "notes.") }),
        };
    }
  };

  const buttons = (values: readonly CompiledWhatsAppMessageButton[], card?: number): Json[] =>
    values.length === 0
      ? []
      : [
          {
            type: "buttons",
            buttons: values.map((value, index) => button(value, index, card)),
          },
        ];

  const mediaCard = (card: CompiledWhatsAppCard, index: number): Json => ({
    components: [
      header(card.header, index),
      ...(card.body === undefined
        ? []
        : [{ type: "body", ...text(card.body, "body_text", { component: "body", card: index }) }]),
      ...buttons(card.buttons, index),
    ],
  });

  const components = (): readonly Json[] => {
    if (message.type === "authentication") {
      const { securityRecommendation, expirationMinutes, otp } = message;
      return [
        { type: "body", add_security_recommendation: securityRecommendation },
        ...(expirationMinutes === undefined
          ? []
          : [{ type: "footer", code_expiration_minutes: expirationMinutes }]),
        {
          type: "buttons",
          buttons: [
            {
              type: "otp",
              otp_type: otp.type.replace("-", "_"),
              ...(otp.text === undefined ? {} : { text: otp.text }),
              ...(otp.autofillText === undefined ? {} : { autofill_text: otp.autofillText }),
              ...extras.get(message),
            },
          ],
        },
      ];
    }
    const { carousel } = message;
    return [
      ...(message.header === undefined ? [] : [header(message.header)]),
      ...(message.offer === undefined
        ? []
        : [
            {
              type: "limited_time_offer",
              limited_time_offer: {
                text: message.offer.text,
                has_expiration: message.offer.expires !== undefined,
              },
            },
          ]),
      { type: "body", ...text(message.body, "body_text", { component: "body" }) },
      ...(message.footer === undefined ? [] : [{ type: "footer", text: message.footer }]),
      ...buttons(message.buttons ?? []),
      ...(carousel === undefined
        ? []
        : [
            {
              type: "carousel",
              cards:
                carousel.type === "media"
                  ? carousel.cards.map(mediaCard)
                  : // Meta reviews two product cards, however many a send shows.
                    [0, 1].map((index) => ({
                      components: [
                        { type: "header", format: "product" },
                        ...buttons([carousel.button], index),
                      ],
                    })),
            },
          ]),
      ...(message.callPermission === undefined ? [] : [{ type: "call_permission_request" }]),
    ];
  };

  const reviewed = components();
  return {
    rules: WHATSAPP_RULES_SNAPSHOT,
    language: input.language,
    category: input.category,
    parameterFormat: parameters,
    ...(input.ttlSeconds === undefined ? {} : { ttlSeconds: input.ttlSeconds }),
    components: reviewed,
    assets,
    flows: [...flows],
    missing,
    complete: missing.length === 0 && assets.every((asset) => asset.sample !== undefined),
  };
};

/** What one messaging account calls the things a registration names portably. */
export interface WhatsAppAccountReferences {
  /** The template's handle, or Meta's name for it. */
  readonly name: string;
  /** Meta's upload handle, by the sample it was uploaded from. */
  readonly assets?: Readonly<Record<string, string>>;
  /** Meta's flow id, by the flow's handle. A flow without one is named by its handle. */
  readonly flows?: Readonly<Record<string, string>>;
}

export interface WhatsAppRegistrationRequest {
  /** The body of Meta's template creation request. */
  readonly request: Json;
  /** The samples that still need an upload handle. The request cannot be submitted before. */
  readonly unresolved: readonly string[];
}

/** The template creation request of one account. It makes no call. */
export const whatsappRegistrationRequest = (
  registration: WhatsAppRegistration,
  { name, assets = {}, flows = {} }: WhatsAppAccountReferences,
): WhatsAppRegistrationRequest => {
  const unresolved = new Set<string>();
  const known = (table: Readonly<Record<string, string>>, key: string): string | undefined =>
    Object.hasOwn(table, key) ? table[key] : undefined;
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (!isObject(node)) return node;
    const { header_handle: samples, flow_name: flow } = node;
    if (Array.isArray(samples))
      return {
        header_handle: samples.map((sample: unknown) => {
          const handle = known(assets, String(sample));
          if (handle === undefined) unresolved.add(String(sample));
          return handle ?? sample;
        }),
      };
    const id = typeof flow === "string" ? known(flows, flow) : undefined;
    return Object.fromEntries(
      Object.entries(node).map(([key, value]) =>
        key === "flow_name" && id !== undefined ? ["flow_id", id] : [key, visit(value)],
      ),
    );
  };
  const { language, category, parameterFormat, ttlSeconds, components } = registration;
  return {
    request: {
      name: name.replaceAll("-", "_"),
      language,
      category,
      ...(parameterFormat === "named" ? { parameter_format: "named" } : {}),
      ...(ttlSeconds === undefined ? {} : { message_send_ttl_seconds: ttlSeconds }),
      components: visit(components),
    },
    unresolved: [...unresolved],
  };
};
