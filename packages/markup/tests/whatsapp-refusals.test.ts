import { describe, expect, it } from "@effect/vitest";

import { DIAGNOSTIC_CODES, type DiagnosticCode } from "../src/diagnostic-codes";
import { WHATSAPP_DEFERRALS } from "../src/whatsapp/deferrals";
import { lower, REVIEW, template, type WhatsAppProjectInput } from "./support/whatsapp";

// What each rule refuses, as the whole list of findings: the severity, the code, and the exact
// characters. A case that finds anything else, or finds it elsewhere, fails.

type Finding = readonly [code: DiagnosticCode, at: string, severity?: "warning"];
type Case = readonly [name: string, source: string, ...findings: Finding[]];

const BODY = "<wa-body>Hello there.</wa-body>";
const utility = (parts: string, attributes?: string) => template("utility", parts, attributes);
const marketing = (parts: string, attributes?: string) => template("marketing", parts, attributes);
const inUtility = (parts: string) => utility(`${BODY}${parts}`);
const inMarketing = (parts: string) => marketing(`${BODY}${parts}`);
const booked = (booking: string) => utility(`<wa-header>Tour</wa-header>${BODY}${booking}`);
const times = (count: number, part: string) =>
  Array.from({ length: count }, (_, index) => part.replaceAll("#", String(index + 1))).join("");
const authentication = (otp: string, attributes = "") =>
  `<wa-authentication language="en_US" code="{{ code }}"${attributes}>${otp}</wa-authentication>`;
const OPEN_UTILITY = '<wa-template language="en_US" category="utility">';
const OPEN_AUTHENTICATION = '<wa-authentication language="en_US" code="{{ code }}">';
const APP = '<wa-app package="com.example.app" signature="K8a/AINcGX7"></wa-app>';
const COPY = '<wa-otp type="copy-code"></wa-otp>';
const URL = '<wa-url href="https://example.com/a">Open</wa-url>';
const REPLY = "<wa-reply>Yes</wa-reply>";
const OFFER = '<wa-offer expires="{{ ends }}">Ends soon</wa-offer>';
const CATALOG = "<wa-catalog></wa-catalog>";
const PRODUCT = '<wa-product sku="7" catalog="9"></wa-product>';
const IMAGE =
  '<wa-header type="image" src="{{ photo }}" sample="https://example.com/a.jpg"></wa-header>';
const CARD = `<wa-card>${IMAGE}${REPLY}</wa-card>`;
const BOOKING = '<wa-booking start="{{ start }}" location="Pier 1"></wa-booking>';
const PERMISSION = "<wa-call-permission></wa-call-permission>";
const header = (attributes: string) => utility(`<wa-header ${attributes}></wa-header>${BODY}`);
const carousel = (cards: string) => inMarketing(`<wa-carousel>${cards}</wa-carousel>`);
const list = (sections: string) =>
  marketing(`<wa-header>Picks</wa-header>${BODY}<wa-products>${sections}</wa-products>`);
const section = (products: string, title = "Best") =>
  `<wa-section title="${title}">${products}</wa-section>`;
const long = (length: number) => "x".repeat(length);

const FAMILIES: Readonly<Record<string, readonly Case[]>> = {
  "the template and its settings": [
    ["an empty file", "\n", ["whatsapp-body-required", "\n"]],
    ["a second template", `${inUtility("")}${inUtility("")}`, ["whatsapp-structure", OPEN_UTILITY]],
    ["no body", utility("<wa-footer>Bye</wa-footer>"), ["whatsapp-body-required", OPEN_UTILITY]],
    [
      "authentication as a category",
      template("authentication" as "utility", BODY),
      ["invalid-attribute", 'category="authentication"'],
    ],
    [
      "a language Meta does not list",
      inUtility("").replace("en_US", "tlh"),
      ["invalid-attribute", 'language="tlh"', "warning"],
    ],
    [
      "a utility lifetime below its range",
      utility(BODY, ' ttl-seconds="29"'),
      ["invalid-attribute", 'ttl-seconds="29"'],
    ],
    [
      "a utility lifetime above its range",
      utility(BODY, ' ttl-seconds="43201"'),
      ["invalid-attribute", 'ttl-seconds="43201"'],
    ],
    [
      "a marketing lifetime below its range",
      marketing(BODY, ' ttl-seconds="43199"'),
      ["invalid-attribute", 'ttl-seconds="43199"'],
    ],
    [
      "a lifetime from the input",
      utility(BODY, ' ttl-seconds="{{ ttl }}"'),
      ["invalid-attribute", 'ttl-seconds="{{ ttl }}"'],
    ],
    [
      "named variables with none to name",
      utility(BODY, ' parameters="named"'),
      ["whatsapp-variable-name", `${OPEN_UTILITY.slice(0, -1)} parameters="named">`, "warning"],
    ],
    [
      "a condition on a part",
      utility(`${BODY}<wa-reply data-if="late">Late</wa-reply>`),
      ["whatsapp-conditional", 'data-if="late"'],
    ],
  ],
  "text and variables": [
    [
      "fixed words past a header's limit",
      utility(`<wa-header>${long(61)}</wa-header>${BODY}`),
      ["whatsapp-length", long(61)],
    ],
    [
      "fixed words past a footer's limit",
      inUtility(`<wa-footer>${long(61)}</wa-footer>`),
      ["whatsapp-length", long(61)],
    ],
    [
      "fixed words past a body's limit around a variable",
      utility(`<wa-body>${long(1025)} {{ name }}.</wa-body>`),
      ["whatsapp-length", `${long(1025)} {{ name }}.`],
    ],
    [
      "a body that starts with a variable",
      utility("<wa-body>{{ name }}, hello.</wa-body>"),
      ["whatsapp-variable-edge", "{{ name }}"],
    ],
    [
      "a body that ends with a variable",
      utility("<wa-body>Hi {{ name }}\n</wa-body>"),
      ["whatsapp-variable-edge", "{{ name }}"],
    ],
    [
      "formatting in a text header",
      utility(`<wa-header>Order *late*</wa-header>${BODY}`),
      ["whatsapp-header-markdown", "*"],
    ],
    [
      "two variables in a header",
      utility(`<wa-header>{{ a }} and {{ b }}</wa-header>${BODY}`),
      ["whatsapp-header-variables", "<wa-header>{{ a }} and {{ b }}</wa-header>"],
    ],
    [
      "a variable in a footer",
      utility(`${BODY}<wa-footer>By {{ team }}</wa-footer>`),
      ["whatsapp-structure", "<wa-footer>By {{ team }}</wa-footer>"],
    ],
    [
      "a named placeholder in a numbered template",
      utility('<wa-body>Hi <wa-var name="who">{{ name }}</wa-var>.</wa-body>'),
      ["whatsapp-variable-name", 'name="who"'],
    ],
    [
      "two fields under one name",
      utility(
        "<wa-body>Hi {{ first.name }} and {{ first_name }}.</wa-body>",
        ' parameters="named"',
      ),
      ["whatsapp-variable-name", "{{ first_name }}"],
    ],
    [
      "a name around words",
      utility(
        '<wa-body>Hi <wa-var name="who">you</wa-var>, {{ name }}.</wa-body>',
        ' parameters="named"',
      ),
      ["whatsapp-variable-name", '<wa-var name="who">you</wa-var>'],
    ],
    [
      "a name Meta refuses",
      utility(
        '<wa-body>Hi <wa-var name="Who">{{ name }}</wa-var>.</wa-body>',
        ' parameters="named"',
      ),
      ["invalid-attribute", 'name="Who"'],
    ],
    [
      "a name with a digit",
      utility("<wa-body>Hi {{ line1 }}.</wa-body>", ' parameters="named"'),
      ["whatsapp-unverified", "{{ line1 }}", "warning"],
    ],
  ],
  "buttons and their mix": [
    [
      "quick replies split by another button",
      inUtility(`<wa-reply>No</wa-reply>${URL}${REPLY}`),
      ["whatsapp-button-order", REPLY],
    ],
    [
      "a variable in a label",
      inUtility("<wa-reply>Ask {{ name }}</wa-reply>"),
      ["whatsapp-button-variable", "{{ name }}"],
    ],
    [
      "no label",
      inUtility("<wa-reply></wa-reply>"),
      ["whatsapp-button-text", "<wa-reply></wa-reply>"],
    ],
    [
      "a third address",
      inUtility(times(3, '<wa-url href="https://example.com/#">Open #</wa-url>')),
      ["whatsapp-button-limit", '<wa-url href="https://example.com/3">Open 3</wa-url>'],
    ],
    [
      "a second phone number",
      inUtility(times(2, '<wa-phone number="+1555010012#">Call #</wa-phone>')),
      ["whatsapp-button-limit", '<wa-phone number="+15550100122">Call 2</wa-phone>'],
    ],
    [
      "a second code",
      inMarketing(times(2, "<wa-copy-code>SAVE#</wa-copy-code>")),
      ["whatsapp-button-limit", "<wa-copy-code>SAVE2</wa-copy-code>"],
    ],
    [
      "an eleventh button",
      inUtility(times(11, "<wa-reply>Pick #</wa-reply>")),
      ["whatsapp-button-limit", "<wa-reply>Pick 11</wa-reply>"],
    ],
    [
      "a code past its limit",
      inMarketing(`<wa-copy-code>${long(21)}</wa-copy-code>`),
      ["whatsapp-length", long(21)],
    ],
    [
      "a code in a utility template",
      inUtility("<wa-copy-code>SAVE</wa-copy-code>"),
      ["whatsapp-unverified", "<wa-copy-code>", "warning"],
    ],
    [
      "a variable in the middle of an address",
      inUtility('<wa-url href="https://example.com/{{ id }}/x">Open</wa-url>'),
      ["whatsapp-url-variable", 'href="https://example.com/{{ id }}/x"'],
    ],
    [
      "a deep link in a utility template",
      inUtility(
        '<wa-url href="https://example.com/a" meta-app-id="12" android-href="example://a">Open</wa-url>',
      ),
      ["whatsapp-category", 'meta-app-id="12"'],
    ],
    [
      "half a deep link",
      inMarketing('<wa-url href="https://example.com/a" meta-app-id="12">Open</wa-url>'),
      ["missing-attribute", '<wa-url href="https://example.com/a" meta-app-id="12">'],
    ],
    [
      "a tap target on the second address",
      inUtility(`${URL}<wa-url href="https://example.com/b" tap-target="More">More</wa-url>`),
      ["whatsapp-combination", 'tap-target="More"'],
    ],
    [
      "a tap target under a document",
      utility(
        `<wa-header type="document" src="{{ file }}" sample="https://example.com/a.pdf"></wa-header>${BODY}<wa-url href="https://example.com/b" tap-target="More">More</wa-url>`,
      ),
      ["whatsapp-combination", 'tap-target="More"'],
    ],
  ],
  "media and location headers": [
    [
      "no asset",
      header('type="image" sample="https://example.com/a.jpg"'),
      ["missing-attribute", '<wa-header type="image" sample="https://example.com/a.jpg">'],
    ],
    [
      "no sample",
      header('type="image" src="{{ photo }}"'),
      ["whatsapp-review-asset", '<wa-header type="image" src="{{ photo }}">', "warning"],
    ],
    [
      "a sample of another kind",
      header('type="video" src="{{ clip }}" sample="https://example.com/a.jpg"'),
      ["whatsapp-review-asset", 'sample="https://example.com/a.jpg"'],
    ],
    [
      "a sample that may not be accepted",
      header('type="image" src="{{ photo }}" sample="https://example.com/a.webp"'),
      ["whatsapp-review-asset", 'sample="https://example.com/a.webp"', "warning"],
    ],
    [
      "a delivered file of another kind",
      header('type="document" src="https://example.com/a.mp4" sample="https://example.com/a.pdf"'),
      ["whatsapp-header-media", 'src="https://example.com/a.mp4"'],
    ],
    [
      "an asset off https",
      header('type="image" src="http://example.com/a.png" sample="https://example.com/a.png"'),
      ["whatsapp-header-media", 'src="http://example.com/a.png"'],
    ],
    ["a GIF", header('type="gif" src="{{ clip }}"'), ["whatsapp-unsupported", 'type="gif"']],
    [
      "an unknown kind",
      header('type="sticker" src="{{ clip }}"'),
      ["invalid-attribute", 'type="sticker"'],
    ],
    [
      "half a location",
      header('type="location" latitude="{{ lat }}"'),
      ["missing-attribute", '<wa-header type="location" latitude="{{ lat }}">'],
    ],
    [
      "an asset on a location",
      header('type="location" latitude="1" longitude="2" src="{{ map }}"'),
      ["unknown-attribute", 'src="{{ map }}"'],
    ],
  ],
  authentication: [
    [
      "wording of its own",
      authentication(`Your code is {{ code }}${COPY}`),
      ["whatsapp-authentication-content", "Your code is {{ code }}"],
    ],
    ["a body", authentication(`${BODY}${COPY}`), ["whatsapp-authentication-content", "<wa-body>"]],
    ["no button", authentication(""), ["whatsapp-authentication-content", OPEN_AUTHENTICATION]],
    [
      "a second button",
      authentication(`${COPY}${COPY}`),
      ["whatsapp-authentication-content", '<wa-otp type="copy-code">'],
    ],
    [
      "a code with words around it",
      authentication(COPY).replace("{{ code }}", "G-{{ code }}"),
      ["whatsapp-authentication-code", 'code="G-{{ code }}"'],
    ],
    [
      "a literal code",
      authentication(COPY).replace("{{ code }}", "048291"),
      ["whatsapp-authentication-code", 'code="048291"'],
    ],
    [
      "an expiry past its range",
      authentication(COPY, ' expiration-minutes="91"'),
      ["invalid-attribute", 'expiration-minutes="91"'],
    ],
    [
      "a lifetime past its range",
      authentication(COPY, ' ttl-seconds="901"'),
      ["invalid-attribute", 'ttl-seconds="901"'],
    ],
    [
      "a category",
      authentication(COPY, ' category="utility"'),
      ["unknown-attribute", 'category="utility"'],
    ],
    [
      "one-tap without an app",
      authentication('<wa-otp type="one-tap"></wa-otp>'),
      ["whatsapp-otp-app", '<wa-otp type="one-tap">'],
    ],
    [
      "copy-code with an app",
      authentication(`<wa-otp type="copy-code">${APP}</wa-otp>`),
      ["whatsapp-otp-app", '<wa-app package="com.example.app" signature="K8a/AINcGX7">'],
    ],
    [
      "a sixth app",
      authentication(
        `<wa-otp type="one-tap">${times(6, '<wa-app package="com.example.a#" signature="K8a/AINcGX7"></wa-app>')}</wa-otp>`,
      ),
      ["whatsapp-otp-app", '<wa-app package="com.example.a6" signature="K8a/AINcGX7">'],
    ],
    [
      "a signature of the wrong length",
      authentication(
        '<wa-otp type="one-tap"><wa-app package="com.example.app" signature="K8a"></wa-app></wa-otp>',
      ),
      ["invalid-attribute", 'signature="K8a"'],
    ],
    [
      "zero-tap without its terms",
      authentication(`<wa-otp type="zero-tap">${APP}</wa-otp>`),
      ["whatsapp-otp-app", '<wa-otp type="zero-tap">'],
    ],
    [
      "terms on another type",
      authentication(`<wa-otp type="one-tap" terms-accepted>${APP}</wa-otp>`),
      ["whatsapp-otp-app", "terms-accepted"],
    ],
    [
      "a label Meta's pages disagree on",
      authentication(`<wa-otp type="copy-code">${long(26)}</wa-otp>`),
      ["whatsapp-length", long(26), "warning"],
    ],
  ],
  "flows, calls and contact requests": [
    [
      "a navigate flow without a screen",
      inMarketing('<wa-flow flow="visit">Book</wa-flow>'),
      ["whatsapp-flow", '<wa-flow flow="visit">'],
    ],
    [
      "a data-exchange flow with a screen",
      inMarketing('<wa-flow flow="visit" action="data-exchange" screen="START">Book</wa-flow>'),
      ["whatsapp-flow", 'screen="START"'],
    ],
    [
      "a flow id where a handle belongs",
      inMarketing('<wa-flow flow="Visit 1" screen="START">Book</wa-flow>'),
      ["invalid-attribute", 'flow="Visit 1"'],
    ],
    [
      "a flow label past its limit",
      inMarketing(`<wa-flow flow="visit" screen="START">${long(26)}</wa-flow>`),
      ["whatsapp-length", long(26)],
    ],
    [
      "two flow values under one name",
      inMarketing(
        '<wa-flow flow="visit" screen="START">Book<wa-data name="a" value="1"></wa-data><wa-data name="a" value="2"></wa-data></wa-flow>',
      ),
      ["invalid-attribute", 'name="a"'],
    ],
    [
      "two flows",
      inMarketing(times(2, '<wa-flow flow="visit" screen="START">Book #</wa-flow>')),
      ["whatsapp-unverified", '<wa-flow flow="visit" screen="START">Book 2</wa-flow>', "warning"],
    ],
    [
      "a call that is open too briefly",
      inUtility('<wa-call ttl-minutes="1439"></wa-call>'),
      ["invalid-attribute", 'ttl-minutes="1439"'],
    ],
    [
      "a contact request with its own label",
      inUtility("<wa-contact-request>Send it</wa-contact-request>"),
      ["whatsapp-button-text", "Send it"],
    ],
    [
      "a button beside a call permission request",
      inUtility(`${PERMISSION}${REPLY}`),
      ["whatsapp-combination", "<wa-reply>"],
    ],
    [
      "a footer beside a call permission request",
      inUtility(`<wa-footer>Bye</wa-footer>${PERMISSION}`),
      ["whatsapp-unverified", "<wa-footer>", "warning"],
    ],
  ],
  bookings: [
    [
      "a marketing booking",
      marketing(`<wa-header>Tour</wa-header>${BODY}${BOOKING}`),
      ["whatsapp-category", '<wa-booking start="{{ start }}" location="Pier 1">'],
    ],
    [
      "no header",
      inUtility(BOOKING),
      ["whatsapp-combination", '<wa-booking start="{{ start }}" location="Pier 1">'],
    ],
    [
      "nowhere to go",
      utility(`<wa-header>Tour</wa-header>${BODY}<wa-booking start="{{ start }}"></wa-booking>`),
      ["whatsapp-combination", '<wa-booking start="{{ start }}">'],
    ],
    [
      "another button",
      utility(`<wa-header>Tour</wa-header>${BODY}${BOOKING}${URL}`),
      ["whatsapp-combination", '<wa-url href="https://example.com/a">'],
    ],
    [
      "a management address from the input",
      utility(
        `<wa-header>Tour</wa-header>${BODY}<wa-booking start="{{ start }}" phone="+15550100123" manage-href="https://example.com/{{ id }}"></wa-booking>`,
      ),
      ["whatsapp-unsupported", 'manage-href="https://example.com/{{ id }}"'],
    ],
    [
      "numbered variables in its notes",
      utility(
        `<wa-header>Tour</wa-header>${BODY}<wa-booking start="{{ start }}" location="Pier 1">Bring {{ item }}.</wa-booking>`,
      ),
      ["whatsapp-variable-name", "Bring {{ item }}."],
    ],
  ],
  "fixed values a send would refuse": [
    [
      "a place off the globe",
      header('type="location" latitude="200" longitude="abc"'),
      ["invalid-attribute", 'latitude="200"'],
      ["invalid-attribute", 'longitude="abc"'],
    ],
    [
      "an offer that ends on a word",
      inMarketing(`<wa-offer expires="tomorrow">Ends soon</wa-offer>${URL}`),
      ["invalid-attribute", 'expires="tomorrow"'],
    ],
    [
      "a booking on a date without its zone",
      booked('<wa-booking start="2027-01-04T09:00" location="Pier 1"></wa-booking>'),
      ["invalid-attribute", 'start="2027-01-04T09:00"'],
    ],
    [
      "a booking on a day that is not in the calendar",
      booked('<wa-booking start="2027-13-04T09:00Z" location="Pier 1"></wa-booking>'),
      ["invalid-attribute", 'start="2027-13-04T09:00Z"'],
    ],
    [
      "a booking's place past its limit",
      booked(`<wa-booking start="{{ start }}" location="${long(101)}"></wa-booking>`),
      ["invalid-attribute", `location="${long(101)}"`],
    ],
    [
      "a booking's email address past its limit",
      booked(
        `<wa-booking start="{{ start }}" location="Pier 1" email="${long(255)}"></wa-booking>`,
      ),
      ["invalid-attribute", `email="${long(255)}"`],
    ],
    [
      "a call's payload past its limit",
      inUtility(`<wa-call payload="${long(513)}"></wa-call>`),
      ["invalid-attribute", `payload="${long(513)}"`],
    ],
  ],
  "carousels and their cards": [
    [
      "a utility carousel",
      inUtility(`<wa-carousel>${CARD}${CARD}</wa-carousel>`),
      ["whatsapp-category", "<wa-carousel>"],
    ],
    ["one card", carousel(CARD), ["whatsapp-card-count", "<wa-carousel>"]],
    ["an eleventh card", carousel(times(11, CARD)), ["whatsapp-card-count", "<wa-card>"]],
    [
      "a card with other buttons",
      carousel(`${CARD}<wa-card>${IMAGE}${URL}</wa-card>`),
      ["whatsapp-card-shape", "<wa-card>"],
    ],
    [
      "a card without a header",
      carousel(`${CARD}<wa-card>${REPLY}</wa-card>`),
      ["whatsapp-card-shape", "<wa-card>"],
    ],
    [
      "a card without a button",
      carousel(`${CARD}<wa-card>${IMAGE}</wa-card>`),
      ["whatsapp-card-shape", "<wa-card>"],
      ["whatsapp-card-shape", "<wa-card>"],
    ],
    [
      "a third button on a card",
      carousel(times(2, `<wa-card>${IMAGE}${times(3, "<wa-reply>Pick #</wa-reply>")}</wa-card>`)),
      ["whatsapp-button-limit", "<wa-reply>Pick 3</wa-reply>"],
      ["whatsapp-button-limit", "<wa-reply>Pick 3</wa-reply>"],
    ],
    [
      "a text header on a card",
      carousel(`${CARD}<wa-card><wa-header>Hi</wa-header>${REPLY}</wa-card>`),
      ["whatsapp-card-shape", "<wa-header>"],
    ],
    [
      "a card body past its limit",
      carousel(times(2, `<wa-card>${IMAGE}<wa-body>${long(161)}</wa-body>${REPLY}</wa-card>`)),
      ["whatsapp-length", long(161)],
      ["whatsapp-length", long(161)],
    ],
    [
      "media cards from a list",
      carousel(`<wa-card data-each="item in items">${IMAGE}${REPLY}</wa-card>`),
      ["whatsapp-card-shape", 'data-each="item in items"'],
    ],
    [
      "a button beside a carousel",
      inMarketing(`<wa-carousel>${CARD}${CARD}</wa-carousel>${REPLY}`),
      ["whatsapp-unverified", "<wa-reply>", "warning"],
    ],
    [
      "an address from the input on a product card",
      carousel(
        times(
          2,
          `<wa-card>${PRODUCT}<wa-url href="https://example.com/{{ sku# }}">Buy</wa-url></wa-card>`,
        ),
      ),
      ["whatsapp-unsupported", 'href="https://example.com/{{ sku1 }}"'],
      ["whatsapp-unsupported", 'href="https://example.com/{{ sku2 }}"'],
    ],
    [
      "product cards with different buttons",
      carousel(`<wa-card>${PRODUCT}</wa-card><wa-card>${PRODUCT}${URL}</wa-card>`),
      ["whatsapp-card-shape", "<wa-card>"],
    ],
    [
      "product cards whose buttons open different apps",
      carousel(
        times(
          2,
          `<wa-card>${PRODUCT}<wa-url href="https://example.com/a" meta-app-id="#" android-href="app://a">Open</wa-url></wa-card>`,
        ),
      ),
      ["whatsapp-card-shape", "<wa-card>"],
    ],
    [
      "a tap target on product cards",
      carousel(
        times(
          2,
          `<wa-card>${PRODUCT}<wa-url href="https://example.com/a" tap-target="Shop">Open</wa-url></wa-card>`,
        ),
      ),
      ["whatsapp-combination", 'tap-target="Shop"'],
      ["whatsapp-combination", 'tap-target="Shop"'],
    ],
  ],
  "catalogs, lists and products": [
    ["a utility catalog", inUtility(CATALOG), ["whatsapp-category", "<wa-catalog>"]],
    [
      "a catalog beside a product",
      inMarketing(`${CATALOG}${PRODUCT}`),
      ["whatsapp-combination", '<wa-product sku="7" catalog="9">'],
      ["whatsapp-combination", "<wa-catalog>"],
    ],
    [
      "a product without its catalog",
      inMarketing('<wa-product sku="7"></wa-product>'),
      ["whatsapp-product", '<wa-product sku="7">'],
    ],
    [
      "a header above a product",
      marketing(`<wa-header>Hi</wa-header>${BODY}${PRODUCT}`),
      ["whatsapp-combination", "<wa-header>"],
    ],
    [
      "a product's body past its limit",
      marketing(`<wa-body>${long(161)}</wa-body>${PRODUCT}`),
      ["whatsapp-length", long(161)],
    ],
    [
      "a list without a header",
      inMarketing(`<wa-products>${section('<wa-product sku="7"></wa-product>')}</wa-products>`),
      ["whatsapp-combination", "<wa-products>"],
    ],
    ["a list without a section", list(""), ["whatsapp-product", "<wa-products>"]],
    [
      "a section without a product",
      list(section("")),
      ["whatsapp-product", '<wa-section title="Best">'],
    ],
    [
      "a section title past its limit",
      list(section('<wa-product sku="7"></wa-product>', long(25))),
      ["whatsapp-length", `title="${long(25)}"`],
    ],
    [
      "an eleventh section",
      list(times(11, section('<wa-product sku="7"></wa-product>', "S#"))),
      ["whatsapp-product", '<wa-section title="S11">'],
    ],
    [
      "a thirty-first product",
      list(section(times(31, '<wa-product sku="p#"></wa-product>'))),
      ["whatsapp-product", '<wa-product sku="p31">'],
    ],
    ["a catalog on a listed product", list(section(PRODUCT)), ["whatsapp-product", 'catalog="9"']],
  ],
  "limited-time offers": [
    [
      "a utility offer",
      utility(`${OFFER}${BODY}${URL}`),
      ["whatsapp-category", '<wa-offer expires="{{ ends }}">'],
    ],
    [
      "no address",
      marketing(`${OFFER}${BODY}<wa-copy-code>SAVE</wa-copy-code>`),
      ["whatsapp-combination", '<wa-offer expires="{{ ends }}">'],
    ],
    [
      "a footer",
      marketing(`${OFFER}${BODY}<wa-footer>Bye</wa-footer>${URL}`),
      ["whatsapp-combination", "<wa-footer>"],
    ],
    [
      "a text header",
      marketing(`<wa-header>Sale</wa-header>${OFFER}${BODY}${URL}`),
      ["whatsapp-combination", "<wa-header>"],
    ],
    [
      "an address before its code",
      marketing(`${OFFER}${BODY}${URL}<wa-copy-code>SAVE</wa-copy-code>`),
      ["whatsapp-button-order", "<wa-copy-code>SAVE</wa-copy-code>"],
    ],
    [
      "a heading past its limit",
      marketing(`<wa-offer>${long(17)}</wa-offer>${BODY}${URL}`),
      ["whatsapp-length", long(17)],
    ],
    [
      "a code past the offer's limit",
      marketing(`${OFFER}${BODY}<wa-copy-code>${long(16)}</wa-copy-code>${URL}`),
      ["whatsapp-length", long(16)],
    ],
    [
      "a body past the offer's limit",
      marketing(`${OFFER}<wa-body>${long(601)}</wa-body>${URL}`),
      ["whatsapp-length", long(601)],
    ],
  ],
};

const used = new Set<string>();

for (const [family, cases] of Object.entries(FAMILIES))
  describe(`whatsapp.html: ${family}`, () => {
    for (const [name, source, ...findings] of cases) {
      for (const [code] of findings) used.add(code);
      it(`reports ${name}`, () => {
        expect(lower(source, { alone: true }).findings).toEqual(
          findings.map(([code, at, severity]) => [severity ?? "error", code, at]),
        );
      });
    }
  });

describe("whatsapp.html: what is deferred", () => {
  const tags = WHATSAPP_DEFERRALS.flatMap((deferral) =>
    deferral.tags.map((tag) => [tag, deferral.reason] as const),
  );
  it.each(tags)("refuses <%s> with its reason", (tag, reason) => {
    const { diagnostics, findings } = lower(inUtility(`<${tag}></${tag}>`), { alone: true });
    expect(findings).toEqual([["error", "whatsapp-unsupported", `<${tag}>`]]);
    expect(diagnostics[0]!.message).toContain(reason);
  });
});

describe("whatsapp.html: what is reviewed", () => {
  const source = marketing(
    "<wa-body>Hi {{ name }}.</wa-body><wa-copy-code>{{ offer.code }}</wa-copy-code>",
  );
  const cases: readonly (readonly [string, string, WhatsAppProjectInput, ...Finding[]])[] = [
    [
      "examples nobody wrote",
      source,
      {},
      ["whatsapp-review-example", "{{ name }}", "warning"],
      ["whatsapp-review-example", "{{ offer.code }}", "warning"],
    ],
    [
      "a blank example",
      source,
      { review: { name: " ", offer: { code: "SAVE" } } },
      ["whatsapp-review-example", "{{ name }}", "warning"],
    ],
    [
      "a code written as a number",
      source,
      { review: '{ "name": "Ada", "offer": { "code": 48291 } }' },
      ["whatsapp-review-file", "48291"],
      ["whatsapp-review-example", "{{ offer.code }}", "warning"],
    ],
    [
      "a list where an object belongs",
      utility(BODY.replace("there", "{{ name }}")),
      { review: "[]" },
      ["whatsapp-review-file", "[]"],
      ["whatsapp-review-example", "{{ name }}", "warning"],
    ],
    [
      "a code longer than Meta allows",
      source,
      { review: { name: "Ada", offer: { code: long(21) } } },
      ["whatsapp-length", "{{ offer.code }}"],
    ],
    [
      "a sample the project does not have",
      header('type="image" src="{{ photo }}" sample="./a.jpg"'),
      {},
      ["whatsapp-review-asset", 'sample="./a.jpg"'],
    ],
  ];
  for (const [name, text, project, ...findings] of cases) {
    for (const [code] of findings) used.add(code);
    it(`reports ${name}`, () => {
      expect(lower(text, project).findings).toEqual(
        findings.map(([code, at, severity]) => [severity ?? "error", code, at]),
      );
    });
  }

  it("reports a review file that is not JSON once, at the file", () => {
    const { diagnostics } = lower(source, { review: "{ nope" });
    const [first] = diagnostics.filter((item) => item.code === "whatsapp-review-file");
    expect(first).toMatchObject({ severity: "error", origins: [{ fileName: REVIEW }] });
    expect(diagnostics.filter((item) => item.code === "whatsapp-review-file")).toHaveLength(1);
  });

  it("leaves the registration incomplete, and says which input it lacks and where", () => {
    const { lowered } = lower(source, { review: { name: "Ada" } });
    expect(lowered!.registration).toMatchObject({
      complete: false,
      missing: [{ inputs: ["offer.code"] }],
    });
    const { source: place } = lowered!.registration!.missing[0]!;
    expect(source.slice(place!.start, place!.end)).toBe("{{ offer.code }}");
  });
});

it("covers every WhatsApp finding an entry can have", () => {
  const all = Object.keys(DIAGNOSTIC_CODES).filter((code) => code.startsWith("whatsapp-"));
  // `tests/html-channels.test.ts` covers the finding about Meta's name for a template.
  expect(all.filter((code) => !used.has(code))).toEqual(["whatsapp-template-name"]);
});
