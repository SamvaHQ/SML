import { describe, expect, it } from "@effect/vitest";

import { render } from "../src/render";
import { whatsappSend } from "../src/whatsapp/provider";
import { compiled, template } from "./support/whatsapp";

// One positive case per documented form: what Meta reviews, what a send carries, and what a preview
// shows. The payloads are the shapes Meta's pages print, with invented values.

const BODY = "<wa-body>Hi {{ name }}, thanks.</wa-body>";
const BODY_REVIEWED = {
  type: "body",
  text: "Hi {{1}}, thanks.",
  example: { body_text: [["Ada"]] },
};
const BODY_SENT = { type: "body", parameters: [{ type: "text", text: "Ada" }] };
const action = (subType: string, value: unknown, index = "0") => ({
  type: "button",
  sub_type: subType,
  index,
  parameters: [{ type: "action", action: value }],
});

interface Form {
  readonly name: string;
  readonly source: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly files?: readonly string[];
  readonly version: 2 | 3;
  readonly components: readonly unknown[];
  readonly send: readonly unknown[];
  readonly shows?: Readonly<Record<string, unknown>>;
}

const FORMS: readonly Form[] = [
  {
    name: "a plain message, which stays a version 2 template",
    source: template(
      "utility",
      `<wa-header>Order {{ order.id }}</wa-header>${BODY}<wa-footer>Reply STOP to opt out</wa-footer><wa-url href="https://example.com/a%20b">Help</wa-url><wa-phone number="+15550100123">Call</wa-phone><wa-reply>Stop</wa-reply>`,
    ),
    input: { name: "Ada", order: { id: "A 7:1" } },
    version: 2,
    components: [
      {
        type: "header",
        format: "text",
        text: "Order {{1}}",
        example: { header_text: ["A 7:1"] },
      },
      BODY_REVIEWED,
      { type: "footer", text: "Reply STOP to opt out" },
      {
        type: "buttons",
        buttons: [
          { type: "URL", text: "Help", url: "https://example.com/a%20b" },
          { type: "PHONE_NUMBER", text: "Call", phone_number: "+15550100123" },
          { type: "QUICK_REPLY", text: "Stop" },
        ],
      },
    ],
    send: [{ type: "header", parameters: [{ type: "text", text: "A 7:1" }] }, BODY_SENT],
  },
  {
    name: "a link that ends in a value, which a version 2 reader would leave unencoded",
    source: template(
      "utility",
      `${BODY}<wa-url href="https://example.com/a%20b/{{ order.id }}">Track</wa-url>`,
    ),
    input: { name: "Ada", order: { id: "A 7:1" } },
    version: 3,
    components: [
      BODY_REVIEWED,
      {
        type: "buttons",
        buttons: [
          {
            type: "URL",
            text: "Track",
            url: "https://example.com/a%20b/{{1}}",
            example: ["A%207%3A1"],
          },
        ],
      },
    ],
    send: [
      BODY_SENT,
      {
        type: "button",
        sub_type: "url",
        index: "0",
        parameters: [{ type: "text", text: "A%207%3A1" }],
      },
    ],
    shows: { buttons: [{ url: "https://example.com/a%20b/A%207%3A1" }] },
  },
  {
    name: "named variables, by path or by their own name",
    source: template(
      "utility",
      '<wa-header>Order {{ order.id }}</wa-header><wa-body>Hi <wa-var name="first_name">{{ customer.givenName }}</wa-var>, order {{ order.id }} is in, {{ customer.givenName }}.</wa-body>',
      ' parameters="named"',
    ).replace(", {{ customer.givenName }}.", "."),
    input: { customer: { givenName: "Ada" }, order: { id: "7" } },
    version: 3,
    components: [
      {
        type: "header",
        format: "text",
        text: "Order {{order_id}}",
        example: { header_text_named_params: [{ param_name: "order_id", example: "7" }] },
      },
      {
        type: "body",
        text: "Hi {{first_name}}, order {{order_id}} is in.",
        example: {
          body_text_named_params: [
            { param_name: "first_name", example: "Ada" },
            { param_name: "order_id", example: "7" },
          ],
        },
      },
    ],
    send: [
      { type: "header", parameters: [{ type: "text", parameter_name: "order_id", text: "7" }] },
      {
        type: "body",
        parameters: [
          { type: "text", parameter_name: "first_name", text: "Ada" },
          { type: "text", parameter_name: "order_id", text: "7" },
        ],
      },
    ],
    shows: { body: { text: "Hi Ada, order 7 is in." } },
  },
  {
    name: "a quick reply with a payload",
    source: template("utility", `${BODY}<wa-reply payload="late-{{ id }}">Late</wa-reply>`),
    input: { name: "Ada", id: "7" },
    version: 3,
    components: [
      BODY_REVIEWED,
      { type: "buttons", buttons: [{ type: "QUICK_REPLY", text: "Late" }] },
    ],
    send: [
      BODY_SENT,
      {
        type: "button",
        sub_type: "quick_reply",
        index: "0",
        parameters: [{ type: "payload", payload: "late-7" }],
      },
    ],
    shows: { buttons: [{ type: "quick-reply", text: "Late", payload: "late-7" }] },
  },
  {
    name: "a coupon code with leading zeros",
    source: template("marketing", `${BODY}<wa-copy-code>{{ code }}</wa-copy-code>`),
    input: { name: "Ada", code: "0048291" },
    version: 2,
    components: [
      BODY_REVIEWED,
      { type: "buttons", buttons: [{ type: "COPY_CODE", example: "0048291" }] },
    ],
    send: [
      BODY_SENT,
      {
        type: "button",
        sub_type: "copy_code",
        index: "0",
        parameters: [{ type: "coupon_code", coupon_code: "0048291" }],
      },
    ],
  },
  {
    name: "an app deep link, which only the registration knows",
    source: template(
      "marketing",
      `${BODY}<wa-url href="https://example.com/deals" meta-app-id="634974688087057" android-href="example://deals" android-store-href="https://play.google.com/store/apps/details?id=com.example">Deals</wa-url>`,
    ),
    input: { name: "Ada" },
    version: 2,
    components: [
      BODY_REVIEWED,
      {
        type: "buttons",
        buttons: [
          {
            type: "URL",
            text: "Deals",
            url: "https://example.com/deals",
            app_deep_link: {
              meta_app_id: 634974688087057,
              android_deep_link: "example://deals",
              android_fallback_playstore_url:
                "https://play.google.com/store/apps/details?id=com.example",
            },
          },
        ],
      },
    ],
    send: [BODY_SENT],
  },
  {
    name: "a tap target",
    source: template(
      "marketing",
      `${BODY}<wa-url href="https://example.com/s/{{ id }}" tap-target="Offer details">Shop</wa-url>`,
    ),
    input: { name: "Ada", id: "7" },
    version: 3,
    components: [
      BODY_REVIEWED,
      {
        type: "buttons",
        buttons: [
          { type: "URL", text: "Shop", url: "https://example.com/s/{{1}}", example: ["7"] },
        ],
      },
    ],
    send: [
      BODY_SENT,
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "7" }] },
      {
        type: "tap_target_configuration",
        parameters: [
          {
            type: "tap_target_configuration",
            tap_target_configuration: [{ url: "https://example.com/s/7", title: "Offer details" }],
          },
        ],
      },
    ],
  },
  ...(
    [
      ["image", "jpg"],
      ["video", "mp4"],
      ["document", "pdf"],
    ] as const
  ).map(([type, extension]): Form => ({
    name: `a ${type} header, reviewed from a sample and delivered from the input`,
    source: template(
      "utility",
      `<wa-header type="${type}" src="{{ asset }}" sample="./assets/sample.${extension}"></wa-header>${BODY}`,
    ),
    input: { name: "Ada", asset: `https://example.com/live.${extension}` },
    files: [`templates/note/assets/sample.${extension}`],
    version: 2,
    components: [
      {
        type: "header",
        format: type,
        example: { header_handle: [`templates/note/assets/sample.${extension}`] },
      },
      BODY_REVIEWED,
    ],
    send: [
      {
        type: "header",
        parameters: [{ type, [type]: { link: `https://example.com/live.${extension}` } }],
      },
      BODY_SENT,
    ],
  })),
  {
    name: "a location header",
    source: template(
      "utility",
      `<wa-header type="location" latitude="{{ depot.lat }}" longitude="{{ depot.lng }}" name="{{ depot.name }}" address="1 Example Street"></wa-header>${BODY}`,
    ),
    input: { name: "Ada", depot: { lat: 37.44, lng: "-122.16", name: "Depot" } },
    version: 3,
    components: [{ type: "header", format: "location" }, BODY_REVIEWED],
    send: [
      {
        type: "header",
        parameters: [
          {
            type: "location",
            location: {
              latitude: "37.44",
              longitude: "-122.16",
              name: "Depot",
              address: "1 Example Street",
            },
          },
        ],
      },
      BODY_SENT,
    ],
    shows: { header: { type: "location", latitude: "37.44" } },
  },
  {
    name: "a flow",
    source: template(
      "marketing",
      `${BODY}<wa-flow flow="book-visit" screen="WELCOME" token="{{ token }}">Book<wa-data name="visit" value="{{ id }}"></wa-data></wa-flow>`,
    ),
    input: { name: "Ada", token: "t-1", id: "7" },
    version: 3,
    components: [
      BODY_REVIEWED,
      {
        type: "buttons",
        buttons: [
          {
            type: "FLOW",
            text: "Book",
            flow_name: "book-visit",
            flow_action: "navigate",
            navigate_screen: "WELCOME",
          },
        ],
      },
    ],
    send: [BODY_SENT, action("flow", { flow_token: "t-1", flow_action_data: { visit: "7" } })],
  },
  {
    name: "a flow whose endpoint chooses the screen",
    source: template(
      "marketing",
      `${BODY}<wa-flow flow="book-visit" action="data-exchange">Book</wa-flow>`,
    ),
    input: { name: "Ada" },
    version: 2,
    components: [
      BODY_REVIEWED,
      {
        type: "buttons",
        buttons: [
          {
            type: "FLOW",
            text: "Book",
            flow_name: "book-visit",
            flow_action: "data_exchange",
          },
        ],
      },
    ],
    send: [BODY_SENT, action("flow", { flow_token: "unused" })],
  },
  {
    name: "a voice call beside an address",
    source: template(
      "utility",
      `${BODY}<wa-call ttl-minutes="1440" payload="{{ id }}"></wa-call><wa-url href="https://example.com/help">Help</wa-url>`,
    ),
    input: { name: "Ada", id: "7" },
    version: 3,
    components: [
      BODY_REVIEWED,
      {
        type: "buttons",
        buttons: [
          { type: "voice_call", text: "Call Now", ttl_minutes: 1440 },
          { type: "URL", text: "Help", url: "https://example.com/help" },
        ],
      },
    ],
    send: [
      BODY_SENT,
      {
        type: "button",
        sub_type: "voice_call",
        parameters: [{ type: "payload", payload: "7" }],
      },
    ],
  },
  {
    name: "a contact request",
    source: template("utility", `${BODY}<wa-contact-request></wa-contact-request>`),
    input: { name: "Ada" },
    version: 3,
    components: [BODY_REVIEWED, { type: "buttons", buttons: [{ type: "REQUEST_CONTACT_INFO" }] }],
    send: [BODY_SENT],
    shows: { buttons: [{ type: "contact-request", text: "Share Contact Info" }] },
  },
  {
    name: "a call permission request",
    source: template("marketing", `${BODY}<wa-call-permission></wa-call-permission>`),
    input: { name: "Ada" },
    version: 3,
    components: [BODY_REVIEWED, { type: "call_permission_request" }],
    send: [BODY_SENT],
    shows: { callPermission: true },
  },
  {
    name: "a booking",
    source: template(
      "utility",
      '<wa-header>Walking tour</wa-header><wa-body>Hi {{ name }}, you are booked.</wa-body><wa-booking start="{{ start }}" email="help@example.com" href="https://example.com/j/{{ room }}" manage-href="https://example.com/bookings">See you soon, {{ name }}.</wa-booking>',
      ' parameters="named"',
    ),
    input: { name: "Ada", start: "2027-01-15T09:00:00-07:00", room: "r 1" },
    version: 3,
    components: [
      { type: "header", format: "text", text: "Walking tour" },
      {
        type: "body",
        text: "Hi {{name}}, you are booked.",
        example: { body_text_named_params: [{ param_name: "name", example: "Ada" }] },
      },
      {
        type: "buttons",
        buttons: [
          {
            type: "booking_status",
            booking_url: { url: "https://example.com/j/{{1}}", example: ["r%201"] },
            booking_management_url: { url: "https://example.com/bookings" },
            notes: {
              text: "See you soon, {{name}}.",
              example: { notes_named_params: [{ param_name: "name", example: "Ada" }] },
            },
          },
        ],
      },
    ],
    send: [
      { type: "header" },
      { type: "body", parameters: [{ type: "text", parameter_name: "name", text: "Ada" }] },
      action("booking_status", {
        booking_status: {
          start_datetime: "2027-01-15T09:00:00-07:00",
          email: "help@example.com",
          booking_url: "r%201",
          notes: { parameters: [{ type: "text", parameter_name: "name", text: "Ada" }] },
        },
      }),
    ],
  },
  {
    name: "a media carousel, with values bound by card and button",
    source: template(
      "marketing",
      `${BODY}<wa-carousel>${["a", "b"]
        .map(
          (card) =>
            `<wa-card><wa-header type="image" src="{{ ${card}.photo }}" sample="https://example.com/${card}.png"></wa-header><wa-body>From {{ ${card}.price }} today</wa-body><wa-reply payload="more-{{ ${card}.slug }}">More</wa-reply><wa-url href="https://example.com/p/{{ ${card}.slug }}">Shop</wa-url></wa-card>`,
        )
        .join("")}</wa-carousel>`,
    ),
    input: {
      name: "Ada",
      a: { photo: "https://example.com/1.jpg", price: "£4", slug: "fern" },
      b: { photo: "https://example.com/2.jpg", price: "£5", slug: "moss" },
    },
    version: 3,
    components: [
      BODY_REVIEWED,
      {
        type: "carousel",
        cards: (
          [
            ["a", "£4", "fern"],
            ["b", "£5", "moss"],
          ] as const
        ).map(([card, price, slug]) => ({
          components: [
            {
              type: "header",
              format: "image",
              example: { header_handle: [`https://example.com/${card}.png`] },
            },
            { type: "body", text: "From {{1}} today", example: { body_text: [[price]] } },
            {
              type: "buttons",
              buttons: [
                { type: "quick_reply", text: "More" },
                { type: "url", text: "Shop", url: "https://example.com/p/{{1}}", example: [slug] },
              ],
            },
          ],
        })),
      },
    ],
    send: [
      BODY_SENT,
      {
        type: "carousel",
        cards: (
          [
            ["1", "£4", "fern"],
            ["2", "£5", "moss"],
          ] as const
        ).map(([photo, price, slug], index) => ({
          card_index: index,
          components: [
            {
              type: "header",
              parameters: [{ type: "image", image: { link: `https://example.com/${photo}.jpg` } }],
            },
            { type: "body", parameters: [{ type: "text", text: price }] },
            {
              type: "button",
              sub_type: "quick_reply",
              index: "0",
              parameters: [{ type: "payload", payload: `more-${slug}` }],
            },
            {
              type: "button",
              sub_type: "url",
              index: "1",
              parameters: [{ type: "text", text: slug }],
            },
          ],
        })),
      },
    ],
  },
  {
    name: "a product carousel: two cards reviewed, one sent for each row",
    source: template(
      "marketing",
      `${BODY}<wa-carousel><wa-card data-each="item in picks"><wa-product sku="{{ item.sku }}" catalog="{{ catalog }}"></wa-product></wa-card></wa-carousel>`,
    ),
    input: {
      name: "Ada",
      catalog: "900100",
      picks: [{ sku: "007" }, { sku: "008" }, { sku: "009" }],
    },
    version: 3,
    components: [
      BODY_REVIEWED,
      {
        type: "carousel",
        cards: [0, 1].map(() => ({
          components: [
            { type: "header", format: "product" },
            { type: "buttons", buttons: [{ type: "spm", text: "View" }] },
          ],
        })),
      },
    ],
    send: [
      BODY_SENT,
      {
        type: "carousel",
        cards: ["007", "008", "009"].map((sku, index) => ({
          card_index: index,
          components: [
            {
              type: "header",
              parameters: [
                {
                  type: "product",
                  product: { product_retailer_id: sku, catalog_id: "900100" },
                },
              ],
            },
          ],
        })),
      },
    ],
  },
  {
    name: "a catalog",
    source: template("marketing", `${BODY}<wa-catalog thumbnail="{{ sku }}"></wa-catalog>`),
    input: { name: "Ada", sku: "007" },
    version: 3,
    components: [
      BODY_REVIEWED,
      { type: "buttons", buttons: [{ type: "CATALOG", text: "View catalog" }] },
    ],
    send: [BODY_SENT, action("CATALOG", { thumbnail_product_retailer_id: "007" })],
  },
  {
    name: "a multi-product list with nested rows",
    source: template(
      "marketing",
      `<wa-header>Still interested?</wa-header>${BODY}<wa-products><wa-section title="Best"><wa-product sku="001"></wa-product></wa-section><wa-section data-each="group in groups" title="{{ group.title }}"><wa-product data-each="item in group.items" sku="{{ item.sku }}"></wa-product></wa-section></wa-products>`,
    ),
    input: {
      name: "Ada",
      groups: [
        { title: "Cart", items: [{ sku: "002" }, { sku: "003" }] },
        { title: "Viewed", items: [{ sku: "004" }] },
      ],
    },
    version: 3,
    components: [
      { type: "header", format: "text", text: "Still interested?" },
      BODY_REVIEWED,
      { type: "buttons", buttons: [{ type: "MPM", text: "View items" }] },
    ],
    send: [
      BODY_SENT,
      action("mpm", {
        thumbnail_product_retailer_id: "001",
        sections: [
          { title: "Best", product_items: [{ product_retailer_id: "001" }] },
          {
            title: "Cart",
            product_items: [{ product_retailer_id: "002" }, { product_retailer_id: "003" }],
          },
          { title: "Viewed", product_items: [{ product_retailer_id: "004" }] },
        ],
      }),
    ],
  },
  {
    name: "a single product",
    source: template(
      "marketing",
      `${BODY}<wa-footer>Ends soon</wa-footer><wa-product sku="{{ sku }}" catalog="{{ catalog }}"></wa-product>`,
    ),
    input: { name: "Ada", sku: "007", catalog: "900100" },
    version: 3,
    components: [
      { type: "header", format: "product" },
      BODY_REVIEWED,
      { type: "footer", text: "Ends soon" },
      { type: "buttons", buttons: [{ type: "spm", text: "View" }] },
    ],
    send: [
      {
        type: "header",
        parameters: [
          { type: "product", product: { product_retailer_id: "007", catalog_id: "900100" } },
        ],
      },
      BODY_SENT,
    ],
  },
  {
    name: "a limited-time offer",
    source: template(
      "marketing",
      `<wa-offer expires="{{ ends }}">Expiring offer!</wa-offer>${BODY}<wa-copy-code>{{ code }}</wa-copy-code><wa-url href="https://example.com/o?c={{ code }}">Book now</wa-url>`,
    ),
    input: { name: "Ada", ends: "2027-01-01T00:00:00Z", code: "CARIBE25" },
    version: 3,
    components: [
      {
        type: "limited_time_offer",
        limited_time_offer: { text: "Expiring offer!", has_expiration: true },
      },
      BODY_REVIEWED,
      {
        type: "buttons",
        buttons: [
          { type: "copy_code", example: "CARIBE25" },
          {
            type: "url",
            text: "Book now",
            url: "https://example.com/o?c={{1}}",
            example: ["https://example.com/o?c=CARIBE25"],
          },
        ],
      },
    ],
    send: [
      BODY_SENT,
      {
        type: "limited_time_offer",
        parameters: [
          {
            type: "limited_time_offer",
            limited_time_offer: { expiration_time_ms: 1798761600000 },
          },
        ],
      },
      {
        type: "button",
        sub_type: "copy_code",
        index: "0",
        parameters: [{ type: "coupon_code", coupon_code: "CARIBE25" }],
      },
      {
        type: "button",
        sub_type: "url",
        index: "1",
        parameters: [{ type: "text", text: "CARIBE25" }],
      },
    ],
  },
];

describe("whatsapp.html forms", () => {
  for (const form of FORMS)
    it(`registers and sends ${form.name}`, () => {
      const { template: result, registration } = compiled(form.source, {
        example: form.input,
        ...(form.files === undefined ? {} : { files: form.files }),
      });
      expect(result.sml).toBe(form.version);
      expect(result.requires).toEqual(form.version === 2 ? undefined : ["whatsapp-message"]);
      expect(registration.components).toEqual(form.components);
      expect(registration.missing).toEqual([]);
      expect(registration.complete).toBe(true);
      expect(whatsappSend(result, form.input)).toEqual({
        language: { code: "en_US" },
        components: form.send,
      });
      const shown = render(result, form.input, { target: "whatsapp" });
      expect(shown.message === undefined).toBe(form.version === 2);
      if (form.shows !== undefined) expect(shown.message).toMatchObject(form.shows);
      // A published template is JSON, and reads back as itself.
      const published = JSON.parse(JSON.stringify(result)) as typeof result;
      expect(whatsappSend(published, form.input).components).toEqual(form.send);
    });
});

describe("whatsapp.html authentication", () => {
  const authentication = (attributes: string, otp: string) =>
    `<wa-authentication language="en_US" code="{{ code }}"${attributes}>${otp}</wa-authentication>`;
  const APP = '<wa-app package="com.example.app" signature="K8a/AINcGX7"></wa-app>';
  const APPS = [{ package_name: "com.example.app", signature_hash: "K8a/AINcGX7" }];
  const input = { code: "048291" };
  const parameters = [{ type: "text", text: "048291" }];

  for (const [name, otp, button] of [
    ["copy-code", '<wa-otp type="copy-code"></wa-otp>', { type: "otp", otp_type: "copy_code" }],
    [
      "one-tap",
      `<wa-otp type="one-tap" autofill-label="Fill it">Copy${APP}</wa-otp>`,
      {
        type: "otp",
        otp_type: "one_tap",
        text: "Copy",
        autofill_text: "Fill it",
        supported_apps: APPS,
      },
    ],
    [
      "zero-tap",
      `<wa-otp type="zero-tap" terms-accepted>${APP}</wa-otp>`,
      {
        type: "otp",
        otp_type: "zero_tap",
        supported_apps: APPS,
        zero_tap_terms_accepted: true,
      },
    ],
  ] as const)
    it(`registers a ${name} code and sends it twice, zeros included`, () => {
      const { template: result, registration } = compiled(
        authentication(' security-recommendation expiration-minutes="10" ttl-seconds="60"', otp),
      );
      expect(registration).toMatchObject({
        category: "authentication",
        ttlSeconds: 60,
        complete: true,
        components: [
          { type: "body", add_security_recommendation: true },
          { type: "footer", code_expiration_minutes: 10 },
          { type: "buttons", buttons: [button] },
        ],
      });
      expect(whatsappSend(result, input).components).toEqual([
        { type: "body", parameters },
        { type: "button", sub_type: "url", index: "0", parameters },
      ]);
      expect(render(result, input, { target: "whatsapp" })).toMatchObject({
        category: "authentication",
        body: "*048291* is your verification code. For your security, do not share this code.",
        footer: "This code expires in 10 minutes.",
        message: { type: "authentication", code: "048291", preset: { language: "en_US" } },
      });
    });

  it("previews a language whose wording Meta does not print in English, and says so", () => {
    const shown = (language: string, attributes = "") =>
      render(
        compiled(
          authentication(attributes, '<wa-otp type="copy-code"></wa-otp>').replace(
            "en_US",
            language,
          ),
        ).template,
        input,
        { target: "whatsapp" },
      );
    expect(shown("de")).toMatchObject({
      language: "de",
      message: { preset: { language: "en_US" } },
    });
    expect(shown("es_ES")).toMatchObject({
      body: "Tu código de verificación es *048291*.",
      message: { preset: { language: "es_ES" } },
    });
    expect(shown("es_ES", ' expiration-minutes="5"')).toMatchObject({
      message: { preset: { language: "en_US" } },
    });
  });
});
