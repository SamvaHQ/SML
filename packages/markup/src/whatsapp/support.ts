import type { WhatsAppCategory } from "../channel-specs";

// What SML writes for WhatsApp, one row per part or button of a family. The generated contract and
// reference list it, and `tests/whatsapp-provider.test.ts` compiles every example, so a row cannot
// claim a form the compiler refuses.
//
// The columns are independent. A form can be checked and projected here and still be refused by an
// account or a host: `host` is always `unknown`, because only the host knows.

export type WhatsAppFamily = "copy" | "media" | "authentication" | "interactive" | "commerce";

export interface WhatsAppSupport {
  readonly family: WhatsAppFamily;
  readonly feature: string;
  readonly categories: readonly WhatsAppCategory[];
  /** Meta's component, or the `buttons` component's type. */
  readonly component: string;
  /** What a tap does; absent for a part nobody taps. */
  readonly action?: string;
  /** A whole `whatsapp.html`. */
  readonly example: string;
  /** Whether the entry is checked against Meta's documented rules, with located findings. */
  readonly validation: "checked";
  /** What Meta's review payload still needs from the account that submits it. */
  readonly review: "whole" | "needs an upload handle" | "needs a flow id";
  /** What a send carries for the part: its values, or nothing when all of it is registered. */
  readonly send: "values" | "nothing";
  /** What a local preview can show of the part. */
  readonly preview:
    | "all of it"
    | "ids, not the catalog's names and prices"
    | "Meta's printed wording, in en_US where it prints no other";
  readonly host: "unknown";
  /** What Meta's documentation leaves open; the compiler warns or stays silent about it. */
  readonly open?: string;
  /** The pages the row was checked against. */
  readonly sources: readonly string[];
}

const PAGES = "https://developers.facebook.com/documentation/business-messaging/whatsapp";
const COMPONENTS = `${PAGES}/templates/components`;
const BOTH = ["utility", "marketing"] as const;
const MARKETING = ["marketing"] as const;

type Row = Omit<WhatsAppSupport, "validation" | "host" | "review" | "send" | "preview"> &
  Partial<Pick<WhatsAppSupport, "review" | "send" | "preview">>;

const row = (input: Row): WhatsAppSupport => ({
  validation: "checked",
  review: "whole",
  send: "values",
  preview: "all of it",
  host: "unknown",
  ...input,
});

const template = (category: "utility" | "marketing", parts: string, more = ""): string =>
  `<wa-template language="en_US" category="${category}"${more}>\n${parts
    .trim()
    .split("\n")
    .map((line) => `  ${line.trimEnd()}`)
    .join("\n")}\n</wa-template>\n`;

const SHIPPED =
  "<wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>";
const OFFER = "<wa-body>Our winter sale is on.</wa-body>";

export const WHATSAPP_SUPPORT: readonly WhatsAppSupport[] = [
  row({
    family: "copy",
    feature: "Body with numbered variables",
    categories: BOTH,
    component: "body",
    example: template("utility", SHIPPED),
    open: "How many variables a text of a given length may hold; Meta rejects too many and names no ratio.",
    sources: [COMPONENTS, `${PAGES}/templates/overview`, `${PAGES}/templates/template-review`],
  }),
  row({
    family: "copy",
    feature: "Body with named variables",
    categories: BOTH,
    component: "body",
    example: template(
      "utility",
      '<wa-body>Hi <wa-var name="first_name">{{ customer.firstName }}</wa-var>, order {{ order.number }} has shipped.</wa-body>',
      ' parameters="named"',
    ),
    open: "Whether a name may hold a digit.",
    sources: [`${PAGES}/templates/overview`],
  }),
  row({
    family: "copy",
    feature: "Text header",
    categories: BOTH,
    component: "header",
    example: template("utility", `<wa-header>Order {{ order.number }}</wa-header>\n${SHIPPED}`),
    sources: [COMPONENTS],
  }),
  row({
    family: "copy",
    feature: "Footer",
    categories: BOTH,
    component: "footer",
    example: template("utility", `${SHIPPED}\n<wa-footer>Reply STOP to opt out</wa-footer>`),
    send: "nothing",
    sources: [COMPONENTS],
  }),
  row({
    family: "copy",
    feature: "Quick reply",
    categories: BOTH,
    component: "QUICK_REPLY",
    action: "replies, with a payload for the webhook",
    example: template(
      "utility",
      `${SHIPPED}\n<wa-reply payload="late-{{ order.number }}">It is late</wa-reply>\n<wa-reply>Thanks</wa-reply>`,
    ),
    sources: [COMPONENTS],
  }),
  row({
    family: "copy",
    feature: "URL button",
    categories: BOTH,
    component: "URL",
    action: "opens an address",
    example: template(
      "utility",
      `${SHIPPED}\n<wa-url href="https://example.com/t/{{ order.trackingId }}">Track order</wa-url>`,
    ),
    sources: [COMPONENTS],
  }),
  row({
    family: "copy",
    feature: "URL button with an Android deep link",
    categories: MARKETING,
    component: "URL",
    action: "opens an app, or the address without it",
    example: template(
      "marketing",
      `${OFFER}\n<wa-url href="https://example.com/deals" meta-app-id="634974688087057" android-href="example://deals">View deals</wa-url>`,
    ),
    send: "nothing",
    sources: [`${PAGES}/marketing-messages/deep-links`],
  }),
  row({
    family: "copy",
    feature: "Phone button",
    categories: BOTH,
    component: "PHONE_NUMBER",
    action: "calls a number",
    example: template("utility", `${SHIPPED}\n<wa-phone number="+15550100123">Call us</wa-phone>`),
    send: "nothing",
    sources: [COMPONENTS],
  }),
  row({
    family: "copy",
    feature: "Coupon code",
    categories: BOTH,
    component: "COPY_CODE",
    action: "copies a code",
    example: template("marketing", `${OFFER}\n<wa-copy-code>{{ offer.code }}</wa-copy-code>`),
    open: "Whether a utility template keeps its category with one; the compiler warns.",
    sources: [`${PAGES}/templates/marketing-templates/coupon-templates`],
  }),
  row({
    family: "media",
    feature: "Image, video or document header",
    categories: BOTH,
    component: "header",
    example: template(
      "utility",
      `<wa-header type="document" src="{{ order.invoiceUrl }}" sample="https://example.com/sample.pdf"></wa-header>\n${SHIPPED}`,
    ),
    review: "needs an upload handle",
    open: "Whether a WebP file can be the review sample; the compiler warns.",
    sources: [COMPONENTS, `${PAGES}/templates/template-media`],
  }),
  row({
    family: "media",
    feature: "Location header",
    categories: BOTH,
    component: "header",
    example: template(
      "utility",
      `<wa-header type="location" latitude="{{ depot.latitude }}" longitude="{{ depot.longitude }}" name="{{ depot.name }}"></wa-header>\n${SHIPPED}`,
    ),
    sources: [`${PAGES}/templates/utility-templates/location-templates`],
  }),
  ...(
    [
      ["copy-code", "copies the code", '<wa-otp type="copy-code"></wa-otp>'],
      [
        "one-tap",
        "fills the code in an Android app, or copies it",
        '<wa-otp type="one-tap"><wa-app package="com.example.app" signature="K8a/AINcGX7"></wa-app></wa-otp>',
      ],
      [
        "zero-tap",
        "hands the code to an Android app without a tap, or fills or copies it",
        '<wa-otp type="zero-tap" terms-accepted><wa-app package="com.example.app" signature="K8a/AINcGX7"></wa-app></wa-otp>',
      ],
    ] as const
  ).map(([type, action, otp]) =>
    row({
      family: "authentication",
      feature: `One-time code, ${type}`,
      categories: ["authentication"],
      component: "otp",
      action,
      example: `<wa-authentication language="en_US" code="{{ code }}" security-recommendation expiration-minutes="10">\n  ${otp}\n</wa-authentication>\n`,
      preview: "Meta's printed wording, in en_US where it prints no other",
      sources: [
        `${PAGES}/templates/authentication-templates/authentication-templates`,
        `${PAGES}/templates/authentication-templates/${{ "copy-code": "copy-code-button", "one-tap": "autofill-button", "zero-tap": "zero-tap" }[type]}-authentication-templates`,
      ],
    }),
  ),
  row({
    family: "interactive",
    feature: "Flow",
    categories: BOTH,
    component: "FLOW",
    action: "opens a flow",
    example: template(
      "marketing",
      `${OFFER}\n<wa-flow flow="book-visit" screen="WELCOME" token="{{ visit.token }}">\nBook a visit\n<wa-data name="visit_id" value="{{ visit.id }}"></wa-data>\n</wa-flow>`,
    ),
    review: "needs a flow id",
    open: "Whether a utility template may have one, how many, and beside which buttons.",
    sources: [`${PAGES}/flows/guides/sendingaflow`, `${PAGES}/flows/guides/flows-templates`],
  }),
  row({
    family: "interactive",
    feature: "Voice call",
    categories: BOTH,
    component: "voice_call",
    action: "calls the business on WhatsApp",
    example: template(
      "utility",
      `${SHIPPED}\n<wa-call ttl-minutes="1440" payload="{{ order.number }}">Call now</wa-call>`,
    ),
    open: "Its category and count. The number must have Calling enabled.",
    sources: [`${PAGES}/calling/call-button-messages-deep-links`],
  }),
  row({
    family: "interactive",
    feature: "Contact request",
    categories: BOTH,
    component: "REQUEST_CONTACT_INFO",
    action: "shares the contact's number",
    example: template("utility", `${SHIPPED}\n<wa-contact-request></wa-contact-request>`),
    send: "nothing",
    open: "How many, and beside which buttons.",
    sources: [`${PAGES}/business-scoped-user-ids`],
  }),
  row({
    family: "interactive",
    feature: "Call permission request",
    categories: BOTH,
    component: "call_permission_request",
    action: "lets the business call",
    example: template(
      "utility",
      "<wa-body>Hi {{ customer.firstName }}, may we call you about your order?</wa-body>\n<wa-call-permission></wa-call-permission>",
    ),
    send: "nothing",
    open: "Whether a header or a footer may sit beside it; the compiler warns.",
    sources: [
      `${PAGES}/templates/marketing-templates/call-permission-request-message-template`,
      `${PAGES}/templates/utility-templates/utility-call-permission-request-templates`,
    ],
  }),
  row({
    family: "interactive",
    feature: "Booking",
    categories: ["utility"],
    component: "booking_status",
    action: "shows the booking",
    example: template(
      "utility",
      '<wa-header>Walking tour</wa-header>\n<wa-body>Hi {{ customer.firstName }}, your tour is confirmed.</wa-body>\n<wa-booking start="{{ visit.startsAt }}" location="{{ visit.place }}" href="https://example.com/j/{{ visit.room }}">\nBring water, {{ customer.firstName }}.\n</wa-booking>',
      ' parameters="named"',
    ),
    sources: [`${PAGES}/templates/utility-templates/booking-appointment-templates`],
  }),
  row({
    family: "interactive",
    feature: "Tap target",
    categories: BOTH,
    component: "tap_target_configuration",
    action: "opens the first URL from a tap anywhere on the message",
    example: template(
      "marketing",
      `${OFFER}\n<wa-url href="https://example.com/sale" tap-target="Offer details">Shop now</wa-url>`,
    ),
    open: "How long its title may be. Meta enables it for verified, high-quality senders.",
    sources: [`${PAGES}/templates/tap-target-url-title-override`],
  }),
  row({
    family: "commerce",
    feature: "Media card carousel",
    categories: MARKETING,
    component: "carousel",
    action: "replies, opens an address or calls, per card",
    example: template(
      "marketing",
      `${OFFER}\n<wa-carousel>\n${["fern", "moss"]
        .map(
          (item) =>
            `  <wa-card>\n    <wa-header type="image" src="{{ ${item}.photoUrl }}" sample="https://example.com/${item}.jpg"></wa-header>\n    <wa-body>From {{ ${item}.price }} today.</wa-body>\n    <wa-url href="https://example.com/p/{{ ${item}.slug }}">Shop</wa-url>\n  </wa-card>`,
        )
        .join("\n")}\n</wa-carousel>`,
    ),
    review: "needs an upload handle",
    open: "Whether a header, a footer or buttons may sit outside the cards; the compiler warns.",
    sources: [`${PAGES}/templates/marketing-templates/media-card-carousel-templates`],
  }),
  row({
    family: "commerce",
    feature: "Product card carousel",
    categories: MARKETING,
    component: "carousel",
    action: "opens a product",
    example: template(
      "marketing",
      `${OFFER}\n<wa-carousel>\n  <wa-card data-each="item in picks">\n    <wa-product sku="{{ item.sku }}" catalog="{{ store.catalogId }}"></wa-product>\n  </wa-card>\n</wa-carousel>`,
    ),
    preview: "ids, not the catalog's names and prices",
    open: "How a send fills a variable address on a card, which is refused.",
    sources: [`${PAGES}/catalogs/product-card-carousel-template-messages`],
  }),
  row({
    family: "commerce",
    feature: "Catalog",
    categories: MARKETING,
    component: "CATALOG",
    action: "opens the catalog",
    example: template(
      "marketing",
      `${OFFER}\n<wa-catalog thumbnail="{{ hero.sku }}"></wa-catalog>`,
    ),
    preview: "ids, not the catalog's names and prices",
    sources: [`${PAGES}/catalogs/catalog-template-messages`],
  }),
  row({
    family: "commerce",
    feature: "Multi-product list",
    categories: MARKETING,
    component: "MPM",
    action: "opens a list of products",
    example: template(
      "marketing",
      '<wa-header>Still interested?</wa-header>\n<wa-body>These are waiting in your cart.</wa-body>\n<wa-products>\n  <wa-section title="In your cart">\n    <wa-product data-each="item in cart.items" sku="{{ item.sku }}"></wa-product>\n  </wa-section>\n</wa-products>',
    ),
    preview: "ids, not the catalog's names and prices",
    sources: [`${PAGES}/catalogs/mpm-template-messages`],
  }),
  row({
    family: "commerce",
    feature: "Single product",
    categories: MARKETING,
    component: "spm",
    action: "opens the product in the header",
    example: template(
      "marketing",
      `${OFFER}\n<wa-product sku="{{ hero.sku }}" catalog="{{ store.catalogId }}"></wa-product>`,
    ),
    preview: "ids, not the catalog's names and prices",
    sources: [`${PAGES}/catalogs/spm-template-messages`],
  }),
  row({
    family: "commerce",
    feature: "Limited-time offer",
    categories: MARKETING,
    component: "limited_time_offer",
    action: "copies a code and opens an address",
    example: template(
      "marketing",
      `<wa-offer expires="{{ offer.endsAt }}">Expiring offer!</wa-offer>\n${OFFER}\n<wa-copy-code>{{ offer.code }}</wa-copy-code>\n<wa-url href="https://example.com/sale?code={{ offer.code }}">Shop now</wa-url>`,
    ),
    sources: [`${PAGES}/templates/marketing-templates/limited-time-offer-templates`],
  }),
];
