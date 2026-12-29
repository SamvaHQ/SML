// The elements of `whatsapp.html` and their attributes. The lowering accepts exactly these, and the
// generated contract and reference list them, so neither can name one the other does not have.

export interface WhatsAppAttribute {
  /**
   * `fixed` is settled when Meta registers the template; `value` may read the input; `flag` is on
   * when it is written.
   */
  readonly kind: "fixed" | "value" | "flag";
  readonly required?: true;
  /** An example of the whole attribute. */
  readonly example: string;
  readonly summary: string;
}

export interface WhatsAppElement {
  readonly summary: string;
  readonly content: string;
  readonly attributes: Readonly<Record<string, WhatsAppAttribute>>;
}

const elements = <const Table extends Readonly<Record<string, WhatsAppElement>>>(
  table: Table,
): Table => table;

const ttl: WhatsAppAttribute = {
  kind: "fixed",
  example: 'ttl-seconds="600"',
  summary: "How long Meta tries to deliver a send, within the range of its category.",
};
const language: WhatsAppAttribute = {
  kind: "fixed",
  required: true,
  example: 'language="en_US"',
  summary: "Meta's language code.",
};
const sku: WhatsAppAttribute = {
  kind: "value",
  required: true,
  example: 'sku="{{ product.sku }}"',
  summary: "The product's content id in the catalog, as text.",
};
const each: WhatsAppAttribute = {
  kind: "value",
  example: 'data-each="item in cart.items"',
  summary: "Repeat for every row of an input list. Meta registers none of it.",
};
const payload: WhatsAppAttribute = {
  kind: "value",
  example: 'payload="stop-{{ order.id }}"',
  summary: "What the webhook of a tap carries back.",
};

export const WHATSAPP_ELEMENTS = elements({
  "wa-template": {
    summary: "A message you word yourself.",
    content: "The parts below. <wa-body> is required.",
    attributes: {
      language,
      category: {
        kind: "fixed",
        required: true,
        example: 'category="utility"',
        summary: "utility or marketing. A one-time code is a <wa-authentication>.",
      },
      parameters: {
        kind: "fixed",
        example: 'parameters="named"',
        summary: "positional (default) registers {{1}}; named registers {{first_name}}.",
      },
      "ttl-seconds": ttl,
    },
  },
  "wa-header": {
    summary: "One line of text, a media asset or a place, above the body.",
    content: "Text with at most one placeholder, or nothing for another `type`.",
    attributes: {
      type: {
        kind: "fixed",
        example: 'type="image"',
        summary: "text (default), image, video, document or location.",
      },
      src: {
        kind: "value",
        example: 'src="{{ order.photoUrl }}"',
        summary: "The https address of the asset a send delivers. Media only.",
      },
      sample: {
        kind: "fixed",
        example: 'sample="./assets/parcel.jpg"',
        summary: "The asset Meta reviews: a project file or an https address. Media only.",
      },
      latitude: {
        kind: "value",
        example: 'latitude="{{ depot.latitude }}"',
        summary: "Degrees. Location only.",
      },
      longitude: {
        kind: "value",
        example: 'longitude="{{ depot.longitude }}"',
        summary: "Degrees. Location only.",
      },
      name: {
        kind: "value",
        example: 'name="{{ depot.name }}"',
        summary: "The place's name. Location only.",
      },
      address: {
        kind: "value",
        example: 'address="{{ depot.address }}"',
        summary: "The place's address. Location only.",
      },
    },
  },
  "wa-body": {
    summary: "The message. Line breaks are kept; it cannot start or end with a placeholder.",
    content:
      "Text with placeholders. Formatting is WhatsApp's own: `*bold*`, `_italic_`, `~struck~`.",
    attributes: {},
  },
  "wa-var": {
    summary: 'Names the variable a placeholder registers, in a parameters="named" template.',
    content: "One placeholder.",
    attributes: {
      name: {
        kind: "fixed",
        required: true,
        example: 'name="first_name"',
        summary: "Lowercase letters and underscores. Without a <wa-var> the input path names it.",
      },
    },
  },
  "wa-footer": {
    summary: "One line of fixed text under the body.",
    content: "Text without placeholders.",
    attributes: {},
  },
  "wa-offer": {
    summary: "A limited-time offer.",
    content: "The offer in at most 16 fixed characters.",
    attributes: {
      expires: {
        kind: "value",
        example: 'expires="{{ offer.endsAt }}"',
        summary: "When it ends: ISO 8601 with a zone, or milliseconds since 1970.",
      },
    },
  },
  "wa-reply": {
    summary: "A quick reply button.",
    content: "The label.",
    attributes: { payload },
  },
  "wa-url": {
    summary: "A button that opens an https address.",
    content: "The label.",
    attributes: {
      href: {
        kind: "value",
        required: true,
        example: 'href="https://example.com/t/{{ order.trackingId }}"',
        summary:
          "A literal https site, which may end in one placeholder. The value there is percent-encoded in a preview, a send and the example Meta reviews. Write the rest of the address as it should be sent.",
      },
      "tap-target": {
        kind: "value",
        example: 'tap-target="Offer details"',
        summary: "Tapping the message opens the address too, under this title. First URL only.",
      },
      "meta-app-id": {
        kind: "fixed",
        example: 'meta-app-id="634974688087057"',
        summary: "The Meta app of a deep link. Marketing only.",
      },
      "android-href": {
        kind: "fixed",
        example: 'android-href="example://deals"',
        summary: "The deep link Android opens instead.",
      },
      "android-store-href": {
        kind: "fixed",
        example: 'android-store-href="https://play.google.com/store/apps/details?id=com.example"',
        summary: "Where Android goes without the app.",
      },
    },
  },
  "wa-phone": {
    summary: "A button that calls a number.",
    content: "The label.",
    attributes: {
      number: {
        kind: "fixed",
        required: true,
        example: 'number="+15550100123"',
        summary: "The number, with its country code and no spaces.",
      },
    },
  },
  "wa-copy-code": {
    summary: "A button that copies a coupon code. WhatsApp writes its label.",
    content: "The code.",
    attributes: {},
  },
  "wa-flow": {
    summary: "A button that opens a WhatsApp Flow.",
    content: "The label, and a <wa-data> for each value the first screen receives.",
    attributes: {
      flow: {
        kind: "fixed",
        required: true,
        example: 'flow="book-visit"',
        summary: "The flow's handle. The host resolves it to each account's flow id.",
      },
      action: {
        kind: "fixed",
        example: 'action="data-exchange"',
        summary: "navigate (default) opens `screen`; data-exchange lets the endpoint choose.",
      },
      screen: {
        kind: "fixed",
        example: 'screen="WELCOME"',
        summary: "The screen a navigate flow opens on. Required for navigate.",
      },
      token: {
        kind: "value",
        example: 'token="{{ visit.token }}"',
        summary: "Your own reference to this send of the flow.",
      },
    },
  },
  "wa-data": {
    summary: "A value the first screen of a flow receives.",
    content: "Nothing.",
    attributes: {
      name: {
        kind: "fixed",
        required: true,
        example: 'name="visit_id"',
        summary: "The name the screen reads.",
      },
      value: {
        kind: "value",
        required: true,
        example: 'value="{{ visit.id }}"',
        summary: "The value.",
      },
    },
  },
  "wa-call": {
    summary: "A button that starts a WhatsApp call to the business.",
    content: 'The label, or nothing for "Call Now".',
    attributes: {
      "ttl-minutes": {
        kind: "fixed",
        example: 'ttl-minutes="1440"',
        summary: "How long the button works: 1440 to 43200.",
      },
      payload,
    },
  },
  "wa-call-permission": {
    summary: "Asks whether the business may call. It takes no buttons beside it.",
    content: "Nothing.",
    attributes: {},
  },
  "wa-contact-request": {
    summary: 'A button that shares the contact\'s number. WhatsApp labels it "Share Contact Info".',
    content: "Nothing.",
    attributes: {},
  },
  "wa-booking": {
    summary: "The booking card of an appointment. It is the only button of its message.",
    content: "Notes shown in the card, with placeholders, or nothing.",
    attributes: {
      start: {
        kind: "value",
        required: true,
        example: 'start="{{ visit.startsAt }}"',
        summary: "ISO 8601 with a zone.",
      },
      location: {
        kind: "value",
        example: 'location="{{ visit.place }}"',
        summary: "Where, in at most 100 characters.",
      },
      phone: {
        kind: "value",
        example: 'phone="{{ visit.phone }}"',
        summary: "A number to call about it.",
      },
      email: {
        kind: "value",
        example: 'email="{{ visit.email }}"',
        summary: "An address to write to about it.",
      },
      href: {
        kind: "value",
        example: 'href="https://example.com/j/{{ visit.room }}"',
        summary: "Where it takes place online. It may end in one placeholder.",
      },
      "manage-href": {
        kind: "fixed",
        example: 'manage-href="https://example.com/bookings"',
        summary: "Where to change it.",
      },
    },
  },
  "wa-catalog": {
    summary: 'A "View catalog" button.',
    content: "Nothing.",
    attributes: {
      thumbnail: {
        kind: "value",
        example: 'thumbnail="{{ hero.sku }}"',
        summary: "The product whose image is shown. Without it, the first in the catalog.",
      },
    },
  },
  "wa-products": {
    summary: 'A "View items" button that lists up to 30 products in up to 10 sections.',
    content: "<wa-section>.",
    attributes: {
      thumbnail: {
        kind: "value",
        example: 'thumbnail="{{ hero.sku }}"',
        summary: "The product whose image is shown. Without it, the first listed.",
      },
    },
  },
  "wa-section": {
    summary: "A titled group in <wa-products>.",
    content: "<wa-product>.",
    attributes: {
      title: {
        kind: "value",
        required: true,
        example: 'title="Left in your cart"',
        summary: "At most 24 characters.",
      },
      "data-each": each,
    },
  },
  "wa-product": {
    summary: "One product: the message's own, a card's or a section's.",
    content: "Nothing.",
    attributes: {
      sku,
      catalog: {
        kind: "value",
        example: 'catalog="{{ store.catalogId }}"',
        summary: "The catalog's id. Required except in a <wa-section>.",
      },
      "data-each": each,
    },
  },
  "wa-carousel": {
    summary: "Two to ten cards the reader swipes through.",
    content: "<wa-card>.",
    attributes: {},
  },
  "wa-card": {
    summary: "A card. Every card of a carousel has the same parts.",
    content:
      "A media <wa-header>, a <wa-body> of 160 characters or none, and one or two buttons; or a <wa-product> and at most one static <wa-url>.",
    attributes: { "data-each": each },
  },
  "wa-authentication": {
    summary: "A one-time code. Meta writes the text.",
    content: "One <wa-otp>.",
    attributes: {
      language,
      code: {
        kind: "value",
        required: true,
        example: 'code="{{ code }}"',
        summary: "One placeholder. The code is text of at most 15 characters.",
      },
      "security-recommendation": {
        kind: "flag",
        example: "security-recommendation",
        summary: "Adds Meta's advice not to share the code.",
      },
      "expiration-minutes": {
        kind: "fixed",
        example: 'expiration-minutes="10"',
        summary: "Adds Meta's line about when the code expires: 1 to 90.",
      },
      "ttl-seconds": ttl,
    },
  },
  "wa-otp": {
    summary: "The button that copies or fills the code.",
    content: "The copy label, or nothing for Meta's own, and the <wa-app> it can fill.",
    attributes: {
      type: {
        kind: "fixed",
        required: true,
        example: 'type="copy-code"',
        summary: "copy-code, one-tap or zero-tap.",
      },
      "autofill-label": {
        kind: "fixed",
        example: 'autofill-label="Autofill"',
        summary: "The label where an app can be filled. one-tap and zero-tap.",
      },
      "terms-accepted": {
        kind: "flag",
        example: "terms-accepted",
        summary: "You accept Meta's zero-tap terms. Required for zero-tap.",
      },
    },
  },
  "wa-app": {
    summary: "An Android app the code can be handed to. One to five, for one-tap and zero-tap.",
    content: "Nothing.",
    attributes: {
      package: {
        kind: "fixed",
        required: true,
        example: 'package="com.example.app"',
        summary: "The app's package name.",
      },
      signature: {
        kind: "fixed",
        required: true,
        example: 'signature="K8a/AINcGX7"',
        summary: "The 11 character hash of its signing key.",
      },
    },
  },
});

export type WhatsAppTag = keyof typeof WHATSAPP_ELEMENTS;

export const isWhatsAppTag = (tag: string): tag is WhatsAppTag =>
  Object.hasOwn(WHATSAPP_ELEMENTS, tag);
