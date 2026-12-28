import { WHATSAPP_LIMITS as LIMITS } from "../channel-specs";
import type {
  CompiledNode,
  CompiledValue,
  RenderedWhatsApp,
  RenderedWhatsAppButton,
} from "../compiled-template";
import { isObject } from "../internal/guards";
import type {
  CompiledWhatsAppMessage,
  RenderedWhatsAppAuthenticationMessage,
  RenderedWhatsAppCard,
  RenderedWhatsAppHeader,
  RenderedWhatsAppMessage,
  RenderedWhatsAppMessageButton,
  RenderedWhatsAppSection,
  RenderedWhatsAppTemplateMessage,
  RenderedWhatsAppText,
  WhatsAppOtpType,
} from "./message";
import {
  AUTHENTICATION_PRESETS,
  characterCount,
  FULL_PRESET,
  URL_LITERAL,
  URL_PREFIX,
  WHATSAPP_DEFAULT_LABELS,
  WHATSAPP_FIXED_LABELS,
  WHATSAPP_FORM_LIMITS as FORM,
  ZONED_DATE_TIME,
} from "./rules";

// Reads a `message` form against one input. The compiled JSON may come from anywhere, so every
// shape is checked where it is read, and what Meta would refuse is refused here with the reason.

/** How a message form reads the input. The renderer owns escaping, limits and refusals. */
export interface WhatsAppValues {
  readonly text: (nodes: readonly CompiledNode[]) => string;
  readonly value: (value: CompiledValue) => unknown;
  /** Record why the message cannot be sent; rendering goes on, and then fails with all of them. */
  readonly refuse: (message: string, code?: string) => void;
  readonly safeUrl: (url: string) => boolean;
  /** Whether a value is empty because of an input field already reported as missing. */
  readonly missing?: (value: unknown) => boolean;
}

type Fields = Readonly<Record<string, unknown>>;

const VARIABLE = /^[a-z0-9_]+$/;
const LOOP_VARIABLE = /^[A-Za-z_]\w*$/;
const COORDINATE = /^-?\d{1,3}(?:\.\d+)?$/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** What Meta keeps out of an authentication message. */
const RICH = /https?:|www\.|\p{Extended_Pictographic}/iu;
const MAX_DEPTH = 32;

/** A compiled item with its row's loop variable replaced by the row's place in the input. */
const placed = (node: unknown, variable: string, place: string, depth = 0): unknown => {
  if (depth > MAX_DEPTH) return undefined;
  if (Array.isArray(node))
    return node.map((item: unknown) => placed(item, variable, place, depth + 1));
  if (!isObject(node)) return node;
  const { bind } = node;
  if (typeof bind === "string" && (bind === variable || bind.startsWith(`${variable}.`)))
    return { bind: `${place}${bind.slice(variable.length)}` };
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, placed(value, variable, place, depth + 1)]),
  );
};

const messageReader = (values: WhatsAppValues) => {
  const { refuse } = values;

  const fields = (value: unknown, what: string): Fields => {
    if (isObject(value)) return value;
    refuse(`The ${what} of this WhatsApp message is malformed.`, "invalid-ir");
    return {};
  };
  const items = (value: unknown, what: string): readonly unknown[] => {
    if (Array.isArray(value)) return value;
    refuse(`The ${what} of this WhatsApp message are malformed.`, "invalid-ir");
    return [];
  };
  const literal = (value: unknown, what: string): string => {
    if (typeof value === "string" && value !== "") return value;
    refuse(`The ${what} of this WhatsApp message is malformed.`, "invalid-ir");
    return "";
  };
  const within = (text: string, limit: number, what: string): string => {
    const length = characterCount(text);
    if (length > limit) refuse(`${what} is ${length} characters, and Meta allows ${limit}.`);
    return text;
  };

  /** One value as text. A code or an id must arrive as text: a number has lost its zeros. */
  const show = (
    value: unknown,
    what: string,
    options: { readonly limit?: number; readonly numbers?: true } = {},
  ): string => {
    const read = values.value(value as CompiledValue);
    if (options.numbers && typeof read === "number" && Number.isFinite(read)) return String(read);
    if (typeof read !== "string" || read.trim() === "") {
      if (values.missing?.(read) !== true)
        refuse(
          typeof read === "string"
            ? `${what} is blank.`
            : `${what} must be text${typeof read === "number" ? ", so that it keeps every digit" : ""}.`,
        );
      return "";
    }
    return options.limit === undefined ? read : within(read, options.limit, what);
  };
  const maybe = (
    value: unknown,
    what: string,
    options?: Parameters<typeof show>[2],
  ): string | undefined => (value === undefined ? undefined : show(value, what, options));

  const text = (value: unknown, what: string, limit: number): RenderedWhatsAppText => {
    const parameters = new Map<string, string>();
    let whole = "";
    for (const piece of items(value, what)) {
      if (typeof piece === "string") {
        whole += piece;
        continue;
      }
      const { variable, value: read } = fields(piece, what);
      if (typeof variable !== "string" || !VARIABLE.test(variable)) {
        refuse(`The ${what} of this WhatsApp message is malformed.`, "invalid-ir");
        continue;
      }
      const filled = values.text([read as CompiledValue]);
      const earlier = parameters.get(variable);
      if (earlier !== undefined && earlier !== filled)
        refuse(`Two values claim the variable {{${variable}}} of the ${what}.`, "invalid-ir");
      parameters.set(variable, filled);
      whole += filled;
    }
    return {
      text: within(whole, limit, `The ${what}`),
      parameters: [...parameters].map(([variable, filled]) => ({ variable, text: filled })),
    };
  };

  const address = (
    value: Fields,
    what: string,
  ): { readonly url: string; readonly suffix?: string } => {
    const site = literal(value.url, what);
    if (value.suffix === undefined) {
      if (!URL_LITERAL.test(site) || !values.safeUrl(site))
        refuse(`${what} must be an absolute https URL.`);
      return { url: within(site, FORM.url, what) };
    }
    if (!URL_PREFIX.test(site))
      refuse(`${what} must name its whole https site before the value a send appends.`);
    const appended = show(value.suffix, `The value at the end of ${what}`, { numbers: true });
    if (LONE_SURROGATE.test(appended)) {
      refuse(`The value at the end of ${what} is not well-formed text.`);
      return { url: site, suffix: "" };
    }
    const suffix = encodeURIComponent(appended);
    return { url: within(`${site}${suffix}`, FORM.url, what), suffix };
  };

  /** A media asset is fetched by Meta, from an https address. */
  const asset = (value: unknown, what: string): string => {
    const url = show(value, what);
    if (url !== "" && (!URL_LITERAL.test(url) || !values.safeUrl(url)))
      refuse(`${what} must be an absolute https URL.`);
    return url;
  };

  const coordinate = (value: unknown, name: string, limit: number): string => {
    const shown = show(value, `The ${name}`, { numbers: true });
    if (shown !== "" && (!COORDINATE.test(shown) || Math.abs(Number(shown)) > limit))
      refuse(`The ${name} must be a number of degrees between -${limit} and ${limit}.`);
    return shown;
  };

  const header = (value: unknown, card: boolean): RenderedWhatsAppHeader | undefined => {
    const raw = fields(value, "header");
    switch (raw.type) {
      case "text":
        if (card) break;
        return { type: "text", ...text(raw.text, "header", LIMITS.header) };
      case "document":
        if (card) break;
        return { type: raw.type, url: asset(raw.url, "The header document") };
      case "image":
      case "video":
        return { type: raw.type, url: asset(raw.url, `The header ${raw.type}`) };
      case "location": {
        if (card) break;
        const name = maybe(raw.name, "The location's name");
        const place = maybe(raw.address, "The location's address");
        return {
          type: "location",
          latitude: coordinate(raw.latitude, "latitude", 90),
          longitude: coordinate(raw.longitude, "longitude", 180),
          ...(name === undefined ? {} : { name }),
          ...(place === undefined ? {} : { address: place }),
        };
      }
      case "product":
        return {
          type: "product",
          sku: show(raw.sku, "The product's id"),
          catalog: show(raw.catalog, "The catalog's id"),
        };
      default:
        break;
    }
    refuse("Unknown WhatsApp header.", "invalid-ir");
    return undefined;
  };

  /** The items of a list, with every repeated one written out, up to what Meta allows. */
  const expanded = (value: unknown, what: string, limit: number): readonly unknown[] => {
    const out: unknown[] = [];
    let count = 0;
    for (const item of items(value, what)) {
      if (!isObject(item) || !("each" in item)) {
        count += 1;
        if (count <= limit) out.push(item);
        continue;
      }
      const { each, as } = item;
      const list = values.value(each as CompiledValue);
      if (
        !isObject(each) ||
        typeof each.bind !== "string" ||
        typeof as !== "string" ||
        !LOOP_VARIABLE.test(as)
      ) {
        refuse(`The ${what} of this WhatsApp message are malformed.`, "invalid-ir");
        continue;
      }
      if (!Array.isArray(list)) {
        if (values.missing?.(list) !== true) refuse(`\`${each.bind}\` must be a list.`);
        continue;
      }
      count += list.length;
      for (let index = 0; index < list.length && out.length < limit; index += 1)
        out.push(placed(item.item, `$${as}`, `${each.bind}.${index}`));
    }
    if (count > limit) refuse(`The message has ${count} ${what}, and Meta allows ${limit}.`);
    return out;
  };

  const sections = (value: unknown): readonly RenderedWhatsAppSection[] => {
    let total = 0;
    const read = expanded(value, "sections", FORM.sections).map((item) => {
      const raw = fields(item, "section");
      const title = show(raw.title, "A section's title", { limit: FORM.sectionTitle });
      const products = expanded(raw.products, "products", FORM.products).map((product) =>
        show(product, "A product's id"),
      );
      if (products.length === 0) refuse(`The section "${title}" has no product.`);
      total += products.length;
      return { title, products };
    });
    if (read.length === 0) refuse("The message lists no product.");
    if (total > FORM.products)
      refuse(`The message lists ${total} products, and Meta allows ${FORM.products}.`);
    return read;
  };

  const button = (value: unknown, codeLimit: number): RenderedWhatsAppMessageButton | undefined => {
    const raw = fields(value, "button");
    const label = (): string => show(raw.text, "A button's label");
    const payload = maybe(raw.payload, "A button's payload", {
      ...(raw.type === "voice-call" ? { limit: FORM.callPayload } : {}),
      numbers: true,
    });
    const carried = payload === undefined ? {} : { payload };
    switch (raw.type) {
      case "quick-reply":
        return { type: raw.type, text: label(), ...carried };
      case "voice-call":
        return { type: raw.type, text: label(), ...carried };
      case "url": {
        const tapTarget = maybe(raw.tapTarget, "The tap target's title");
        return {
          type: raw.type,
          text: label(),
          ...address(raw, "a button's URL"),
          ...(tapTarget === undefined ? {} : { tapTarget }),
        };
      }
      case "phone":
        return { type: raw.type, text: label(), phone: show(raw.phone, "A button's number") };
      case "copy-code":
        return { type: raw.type, code: show(raw.code, "The code to copy", { limit: codeLimit }) };
      case "flow": {
        const token = maybe(raw.token, "The flow's token", { numbers: true });
        const data =
          raw.data === undefined
            ? undefined
            : Object.fromEntries(
                Object.entries(fields(raw.data, "flow data")).map(([name, item]) => {
                  const read = values.value(item as CompiledValue);
                  if ((read === undefined || read === null) && values.missing?.(read) !== true)
                    refuse(`The flow's \`${name}\` has no value.`);
                  return [name, read];
                }),
              );
        return {
          type: raw.type,
          text: label(),
          flow: literal(raw.flow, "flow"),
          action: raw.action === "data_exchange" ? "data_exchange" : "navigate",
          ...(raw.screen === undefined ? {} : { screen: literal(raw.screen, "flow's screen") }),
          ...(token === undefined ? {} : { token }),
          ...(data === undefined ? {} : { data }),
        };
      }
      case "contact-request":
      case "product":
        return { type: raw.type, text: WHATSAPP_FIXED_LABELS[raw.type] };
      case "catalog": {
        const thumbnail = maybe(raw.thumbnail, "The thumbnail product's id");
        return {
          type: raw.type,
          text: WHATSAPP_FIXED_LABELS.catalog,
          ...(thumbnail === undefined ? {} : { thumbnail }),
        };
      }
      case "products": {
        const listed = sections(raw.sections);
        return {
          type: raw.type,
          text: WHATSAPP_FIXED_LABELS.products,
          thumbnail:
            maybe(raw.thumbnail, "The thumbnail product's id") ?? listed[0]?.products[0] ?? "",
          sections: listed,
        };
      }
      case "booking":
        return booking(raw);
      default:
        refuse("Unknown WhatsApp button.", "invalid-ir");
        return undefined;
    }
  };

  const booking = (raw: Fields): RenderedWhatsAppMessageButton => {
    const start = show(raw.start, "The booking's start");
    if (start !== "" && (!ZONED_DATE_TIME.test(start) || Number.isNaN(Date.parse(start))))
      refuse("The booking's start must be an ISO 8601 date and time with its zone.");
    const location = maybe(raw.location, "The booking's location", {
      limit: FORM.bookingLocation,
    });
    const phone = maybe(raw.phone, "The booking's phone number");
    const email = maybe(raw.email, "The booking's email address", { limit: FORM.bookingEmail });
    const bookingUrl =
      raw.bookingUrl === undefined
        ? undefined
        : address(fields(raw.bookingUrl, "booking URL"), "the booking's URL");
    const manageUrl =
      raw.manageUrl === undefined
        ? undefined
        : address({ url: raw.manageUrl }, "the booking's management URL").url;
    const notes =
      raw.notes === undefined ? undefined : text(raw.notes, "booking notes", FORM.bookingNotes);
    if (location === undefined && phone === undefined && bookingUrl?.suffix === undefined)
      refuse("A booking needs a location, a phone number or a URL with its value.");
    return {
      type: "booking",
      text: WHATSAPP_FIXED_LABELS.booking,
      start,
      ...(location === undefined ? {} : { location }),
      ...(phone === undefined ? {} : { phone }),
      ...(email === undefined ? {} : { email }),
      ...(bookingUrl === undefined ? {} : { bookingUrl }),
      ...(manageUrl === undefined ? {} : { manageUrl }),
      ...(notes === undefined ? {} : { notes }),
    };
  };

  const buttons = (
    value: unknown,
    limit: number,
    codeLimit: number = FORM.couponCode,
  ): readonly RenderedWhatsAppMessageButton[] => {
    if (value === undefined) return [];
    const listed = items(value, "buttons");
    if (listed.length > limit)
      refuse(`The message has ${listed.length} buttons, and Meta allows ${limit}.`);
    return listed.slice(0, limit).flatMap((item) => button(item, codeLimit) ?? []);
  };

  const cards = (value: unknown): readonly RenderedWhatsAppCard[] => {
    const raw = fields(value, "carousel");
    let read: readonly RenderedWhatsAppCard[] = [];
    if (raw.type === "product") {
      const shared = buttons([raw.button], FORM.cardButtons);
      read = expanded(raw.cards, "cards", FORM.cardsMax).flatMap((item) => {
        const shown = header({ ...fields(item, "card"), type: "product" }, true);
        return shown === undefined ? [] : [{ header: shown, buttons: shared }];
      });
    } else if (raw.type === "media")
      read = expanded(raw.cards, "cards", FORM.cardsMax).flatMap((item) => {
        const card = fields(item, "card");
        const shown = header(card.header, true);
        if (shown === undefined) return [];
        return [
          {
            header: shown,
            ...(card.body === undefined
              ? {}
              : { body: text(card.body, "card body", FORM.cardBody) }),
            buttons: buttons(card.buttons, FORM.cardButtons),
          },
        ];
      });
    else refuse("Unknown WhatsApp carousel.", "invalid-ir");
    if (read.length < FORM.cardsMin)
      refuse(`A carousel needs at least ${FORM.cardsMin} cards, and this one has ${read.length}.`);
    return read;
  };

  const offer = (value: unknown): NonNullable<RenderedWhatsAppTemplateMessage["offer"]> => {
    const raw = fields(value, "offer");
    const named = within(literal(raw.text, "offer"), FORM.offerText, "The offer's text");
    if (raw.expires === undefined) return { text: named };
    const read = values.value(raw.expires as CompiledValue);
    const instant =
      typeof read === "string" && ZONED_DATE_TIME.test(read) ? Date.parse(read) : read;
    // A whole number below this is a time in seconds, which Meta would read as 1970.
    if (typeof instant === "number" && Number.isInteger(instant) && instant >= 100_000_000_000)
      return { text: named, expiresAt: instant };
    if (values.missing?.(read) !== true)
      refuse(
        "An offer's end must be milliseconds since 1970, or an ISO 8601 date and time with its zone.",
      );
    return { text: named };
  };

  const template = (raw: Fields): RenderedWhatsAppTemplateMessage => {
    if (raw.parameters !== "positional" && raw.parameters !== "named")
      refuse("Unknown WhatsApp parameter format.", "invalid-ir");
    const shownHeader = raw.header === undefined ? undefined : header(raw.header, false);
    const only = Object.keys(raw).every((key) => ["type", "parameters", "body"].includes(key));
    const limit = only
      ? FORM.bodyOnlySent
      : raw.offer !== undefined
        ? FORM.offerBody
        : shownHeader?.type === "product"
          ? FORM.productBody
          : LIMITS.body;
    const body = text(raw.body, "body", limit);
    if (body.text.trim() === "") refuse("The WhatsApp body is empty.");
    return {
      type: "template",
      parameters: raw.parameters === "named" ? "named" : "positional",
      ...(shownHeader === undefined ? {} : { header: shownHeader }),
      ...(raw.offer === undefined ? {} : { offer: offer(raw.offer) }),
      body,
      ...(raw.footer === undefined ? {} : { footer: literal(raw.footer, "footer") }),
      buttons: buttons(
        raw.buttons,
        LIMITS.buttons,
        raw.offer === undefined ? FORM.couponCode : FORM.offerCode,
      ),
      ...(raw.carousel === undefined ? {} : { cards: cards(raw.carousel) }),
      ...(raw.callPermission === true ? { callPermission: true } : {}),
    };
  };

  const authentication = (raw: Fields): RenderedWhatsAppAuthenticationMessage => {
    const code = show(raw.code, "The code", { limit: FORM.authenticationCode });
    if (RICH.test(code)) refuse("An authentication code cannot hold a URL or an emoji.");
    const { type, text: label, autofillText } = fields(raw.otp, "one-time code button");
    if (type !== "copy-code" && type !== "one-tap" && type !== "zero-tap")
      refuse("Unknown one-time code button.", "invalid-ir");
    const language =
      typeof raw.preview === "string" && Object.hasOwn(AUTHENTICATION_PRESETS, raw.preview)
        ? raw.preview
        : FULL_PRESET;
    const { body, security = "", expiration } = AUTHENTICATION_PRESETS[language]!;
    const minutes = raw.expirationMinutes;
    return {
      type: "authentication",
      code,
      preset: {
        language,
        body: `${body(code)}${raw.securityRecommendation === true ? security : ""}`,
        ...(typeof minutes === "number" && expiration !== undefined
          ? { footer: expiration(minutes) }
          : {}),
      },
      otp: {
        type: type as WhatsAppOtpType,
        text: label === undefined ? WHATSAPP_DEFAULT_LABELS.otp : literal(label, "button label"),
        ...(type === "copy-code"
          ? {}
          : {
              autofillText:
                autofillText === undefined
                  ? WHATSAPP_DEFAULT_LABELS.autofill
                  : literal(autofillText, "autofill label"),
            }),
      },
    };
  };

  return (value: unknown): RenderedWhatsAppMessage | undefined => {
    const raw = fields(value, "form");
    if (raw.type === "template") return template(raw);
    if (raw.type === "authentication") return authentication(raw);
    refuse("Unknown WhatsApp message.", "invalid-ir");
    return undefined;
  };
};

/** The buttons a reader that knows only the plain fields can show. */
const plainButtons = (
  buttons: readonly RenderedWhatsAppMessageButton[],
): readonly RenderedWhatsAppButton[] =>
  buttons.flatMap((button): readonly RenderedWhatsAppButton[] => {
    switch (button.type) {
      case "quick-reply":
        return [{ type: button.type, text: button.text }];
      case "url":
        return [{ type: button.type, text: button.text, url: button.url }];
      case "flow": {
        const { type, text, flow, action, screen } = button;
        return [{ type, text, flow, action, ...(screen === undefined ? {} : { screen }) }];
      }
      case "phone":
      case "copy-code":
        return [button];
      default:
        return [];
    }
  });

/**
 * Render a `message` form. `message` in the result holds all of it; the plain fields beside it hold
 * what they can, so a surface that reads only those still shows the words.
 */
export const renderWhatsAppMessage = (
  message: CompiledWhatsAppMessage,
  values: WhatsAppValues,
): Omit<RenderedWhatsApp, "language" | "category"> => {
  const rendered = messageReader(values)(message);
  if (rendered === undefined) return { body: "", buttons: [] };
  if (rendered.type === "authentication")
    return {
      body: rendered.preset.body,
      ...(rendered.preset.footer === undefined ? {} : { footer: rendered.preset.footer }),
      buttons: [{ type: "copy-code", code: rendered.code }],
      message: rendered,
    };
  const { header } = rendered;
  return {
    ...(header === undefined || header.type === "location" || header.type === "product"
      ? {}
      : { header: { type: header.type, text: header.type === "text" ? header.text : header.url } }),
    body: rendered.body.text,
    ...(rendered.footer === undefined ? {} : { footer: rendered.footer }),
    buttons: plainButtons(rendered.buttons),
    message: rendered,
  };
};
