import type { CompiledValue, CompiledWhatsApp } from "../compiled-template";
import { isObject } from "../internal/guards";
import type {
  CompiledWhatsAppHeader,
  CompiledWhatsAppItems,
  CompiledWhatsAppMessage,
  CompiledWhatsAppMessageButton,
  CompiledWhatsAppText,
} from "./message";
import { messageOf } from "./normalize";

// Which input path fills which provider parameter. It is read from the compiled template alone, so
// two compiled templates can be compared: a placeholder that reads another field changes a binding
// and leaves the registration as it was.

/** Where a parameter goes in a send, counting cards and buttons from 0. */
export interface WhatsAppParameterPlace {
  readonly component: "header" | "body" | "limited_time_offer" | "button";
  readonly card?: number;
  readonly button?: number;
  /** Meta's name: `1`, `first_name`, `coupon_code`, `payload`, `latitude`. */
  readonly parameter: string;
}

export interface WhatsAppBinding extends WhatsAppParameterPlace {
  /** The input paths the value reads, with `*` for any row; empty when the value is fixed. */
  readonly inputs: readonly string[];
}

/** One value a send supplies, before it is reduced to the paths it reads. */
interface PlacedValue {
  readonly place: WhatsAppParameterPlace;
  readonly value: CompiledValue;
  /** The list each enclosing row's variable stands for. */
  readonly rows: ReadonlyMap<string, string>;
}

const NO_ROWS: ReadonlyMap<string, string> = new Map();

const absolute = (path: string, rows: ReadonlyMap<string, string>): string => {
  const [head = "", ...rest] = path.split(".");
  const list = rows.get(head);
  return list === undefined ? path : [list, "*", ...rest].join(".");
};

/** Every path under a value, in the order it reads them. */
export const inputPaths = (
  value: CompiledValue,
  rows: ReadonlyMap<string, string> = NO_ROWS,
): readonly string[] => {
  const found = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) for (const item of node) visit(item);
    else if (isObject(node)) {
      if (typeof node.bind === "string") found.add(absolute(node.bind, rows));
      else if (typeof node.present === "string") found.add(absolute(node.present, rows));
      else for (const item of Object.values(node)) visit(item);
    }
  };
  visit(value);
  return [...found];
};

const placedItems = <Item>(
  items: CompiledWhatsAppItems<Item>,
  rows: ReadonlyMap<string, string>,
  read: (item: Item, rows: ReadonlyMap<string, string>) => readonly PlacedValue[],
): readonly PlacedValue[] =>
  items.flatMap((item) => {
    if (!isObject(item) || !("each" in item)) return read(item as Item, rows);
    const { each, as, item: row } = item as Extract<typeof item, { readonly each: unknown }>;
    const [list = ""] = inputPaths(each as CompiledValue, rows);
    return read(row as Item, new Map(rows).set(`$${String(as)}`, list));
  });

type Outer = Pick<WhatsAppParameterPlace, "card">;

const textValues = (
  text: CompiledWhatsAppText,
  place: Omit<WhatsAppParameterPlace, "parameter">,
): readonly PlacedValue[] => {
  const seen = new Set<string>();
  return text.flatMap((piece) => {
    if (typeof piece === "string" || seen.has(piece.variable)) return [];
    seen.add(piece.variable);
    return [{ place: { ...place, parameter: piece.variable }, value: piece.value, rows: NO_ROWS }];
  });
};

/** The named values of one component that the template sets, in the order given. */
const named = (
  place: Omit<WhatsAppParameterPlace, "parameter">,
  values: Readonly<Record<string, CompiledValue | undefined>>,
  rows = NO_ROWS,
): readonly PlacedValue[] =>
  Object.entries(values).flatMap(([parameter, value]) =>
    value === undefined ? [] : [{ place: { ...place, parameter }, value, rows }],
  );

const headerValues = (
  header: CompiledWhatsAppHeader | undefined,
  outer: Outer = {},
): readonly PlacedValue[] => {
  const place = { component: "header", ...outer } as const;
  if (header === undefined) return [];
  switch (header.type) {
    case "text":
      return textValues(header.text, place);
    case "location": {
      const { latitude, longitude, name, address } = header;
      return named(place, { latitude, longitude, name, address });
    }
    case "product":
      return named(place, { product_retailer_id: header.sku, catalog_id: header.catalog });
    default:
      return named(place, { [header.type]: header.url });
  }
};

const buttonValues = (
  button: CompiledWhatsAppMessageButton,
  index: number,
  outer: Outer = {},
): readonly PlacedValue[] => {
  const place = { component: "button", ...outer, button: index } as const;
  switch (button.type) {
    case "quick-reply":
    case "voice-call":
      return named(place, { payload: button.payload });
    case "url":
      return named(place, { text: button.suffix, tap_target_title: button.tapTarget });
    case "copy-code":
      return named(place, { coupon_code: button.code });
    case "flow":
      return [
        ...named(place, { flow_token: button.token }),
        ...named(
          place,
          Object.fromEntries(
            Object.entries(button.data ?? {}).map(([name, value]) => [
              `flow_action_data.${name}`,
              value,
            ]),
          ),
        ),
      ];
    case "catalog":
      return named(place, { thumbnail_product_retailer_id: button.thumbnail });
    case "products":
      return [
        ...named(place, { thumbnail_product_retailer_id: button.thumbnail }),
        ...placedItems(button.sections, NO_ROWS, (section, rows) => [
          ...named(place, { "sections.title": section.title }, rows),
          ...placedItems(section.products, rows, (sku, inner) =>
            named(place, { "sections.product_retailer_id": sku }, inner),
          ),
        ]),
      ];
    case "booking":
      return [
        ...named(place, {
          start_datetime: button.start,
          location: button.location,
          phone_number: button.phone,
          email: button.email,
          booking_url: button.bookingUrl?.suffix,
        }),
        ...textValues(button.notes ?? [], place).map((item) => ({
          ...item,
          place: { ...item.place, parameter: `notes.${item.place.parameter}` },
        })),
      ];
    case "phone":
    case "contact-request":
    case "product":
      return [];
  }
};

const messageValues = (message: CompiledWhatsAppMessage): readonly PlacedValue[] => {
  if (message.type === "authentication")
    return [
      ...named({ component: "body" }, { "1": message.code }),
      ...named({ component: "button", button: 0 }, { text: message.code }),
    ];
  const { carousel } = message;
  return [
    ...headerValues(message.header),
    ...textValues(message.body, { component: "body" }),
    ...named({ component: "limited_time_offer" }, { expiration_time_ms: message.offer?.expires }),
    ...(message.buttons ?? []).flatMap((button, index) => buttonValues(button, index)),
    ...(carousel?.type === "media"
      ? carousel.cards.flatMap((card, index) => [
          ...headerValues(card.header, { card: index }),
          ...textValues(card.body ?? [], { component: "body", card: index }),
          ...card.buttons.flatMap((button, position) =>
            buttonValues(button, position, { card: index }),
          ),
        ])
      : []),
    ...(carousel?.type === "product"
      ? carousel.cards.flatMap((card, index) =>
          placedItems([card], NO_ROWS, ({ sku, catalog }, rows) =>
            named(
              { component: "header", card: index },
              { product_retailer_id: sku, catalog_id: catalog },
              rows,
            ),
          ),
        )
      : []),
  ];
};

/**
 * Every parameter a send of this template fills, and the input paths it reads. A repeated card or
 * product is listed once, with `*` in its paths. A template Meta could not have registered has none.
 */
export const whatsappBindings = (whatsapp: CompiledWhatsApp): readonly WhatsAppBinding[] => {
  const message = messageOf(whatsapp);
  return "problem" in message
    ? []
    : messageValues(message).map(({ place, value, rows }) => ({
        ...place,
        inputs: inputPaths(value, rows),
      }));
};
