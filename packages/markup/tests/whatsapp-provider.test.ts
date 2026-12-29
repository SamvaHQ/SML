import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";

import type { CompiledTemplate } from "../src/compiled-template";
import { render, RenderError } from "../src/render";
import { WHATSAPP_DEFERRALS } from "../src/whatsapp/deferrals";
import { WHATSAPP_ELEMENTS } from "../src/whatsapp/html/grammar";
import {
  WHATSAPP_RULES_SNAPSHOT,
  whatsappBindings,
  whatsappRegistrationRequest,
  whatsappSend,
} from "../src/whatsapp/provider";
import { REVIEW_FILE } from "../src/whatsapp/review";
import { WHATSAPP_SUPPORT } from "../src/whatsapp/support";
import { whatsappText } from "../src/whatsapp/text";
import { version2Urls } from "./support/version-2-reader";
import { compiled, lower, REVIEW, template } from "./support/whatsapp";

/** One input every example of the support table can be sent with. */
const INPUT = {
  code: "048291",
  customer: { firstName: "Ada" },
  order: {
    number: "1042",
    trackingId: "T 7",
    invoiceUrl: "https://example.com/1042.pdf",
  },
  offer: { code: "0025", endsAt: "2027-01-01T00:00:00Z" },
  depot: { latitude: 37.44, longitude: -122.16, name: "Depot" },
  visit: {
    id: "7",
    token: "visit-7",
    startsAt: "2027-01-15T09:00:00Z",
    place: "Pier 1",
    room: "r1",
  },
  fern: { photoUrl: "https://example.com/1.jpg", price: "£4", slug: "fern" },
  moss: { photoUrl: "https://example.com/2.jpg", price: "£5", slug: "moss" },
  picks: [{ sku: "007" }, { sku: "008" }],
  store: { catalogId: "900100" },
  hero: { sku: "007" },
  cart: { items: [{ sku: "009" }] },
};

const refusal = (result: CompiledTemplate, input: unknown): RenderError => {
  try {
    whatsappSend(result, input);
  } catch (error) {
    expect(error).toBeInstanceOf(RenderError);
    return error as RenderError;
  }
  throw new Error("The send was not refused.");
};
const messages = (result: CompiledTemplate, input: unknown) =>
  refusal(result, input).diagnostics.map((item) => item.message);

describe("what SML supports for WhatsApp", () => {
  it.each(WHATSAPP_SUPPORT.map((row) => [`${row.family}: ${row.feature}`, row] as const))(
    "compiles, registers, previews and sends the example of %s",
    (_, row) => {
      const { template: result, registration } = compiled(row.example, { example: INPUT });
      expect(registration.complete).toBe(true);
      expect(row.categories).toContain(result.whatsapp!.category);
      const { components } = whatsappSend(result, INPUT);
      expect(JSON.stringify([registration.components, components])).toMatch(
        new RegExp(`"(?:type|format)":"${row.component}"`, "i"),
      );
      expect(render(result, INPUT, { target: "whatsapp" }).body).not.toBe("");
      expect(whatsappSend(result, INPUT).language.code).toBe("en_US");
      expect(row.sources.length).toBeGreaterThan(0);
      const { unresolved } = whatsappRegistrationRequest(registration, { name: "note" });
      expect(unresolved.length > 0).toBe(row.review === "needs an upload handle");
      expect(registration.flows.length > 0).toBe(row.review === "needs a flow id");
    },
  );

  it("never claims that a host or an account accepts a form", () => {
    expect(new Set(WHATSAPP_SUPPORT.map((row) => row.host))).toEqual(new Set(["unknown"]));
  });

  it("is what the published contract and its reference say", () => {
    const generated = (file: string) =>
      readFileSync(join(import.meta.dirname, "../generated", file), "utf8");
    const contract = JSON.parse(generated("contract.json"));
    expect(contract.channels.whatsapp.html).toEqual(
      JSON.parse(
        JSON.stringify({
          entry: "whatsapp.html",
          reviewFile: REVIEW_FILE,
          rules: WHATSAPP_RULES_SNAPSHOT,
          elements: WHATSAPP_ELEMENTS,
          support: WHATSAPP_SUPPORT,
          deferrals: WHATSAPP_DEFERRALS,
        }),
      ),
    );
    const reference = generated("reference.md");
    for (const { feature, example } of WHATSAPP_SUPPORT)
      expect(reference).toContain(
        `${feature}:\n\n<!-- prettier-ignore -->\n\`\`\`html\n${example}`,
      );
    for (const row of WHATSAPP_DEFERRALS) expect(reference).toContain(row.feature);
  });
});

describe("a registration", () => {
  const SOURCE = template(
    "marketing",
    '<wa-header type="image" src="{{ photo }}" sample="./a.jpg"></wa-header><wa-body>Hi {{ name }}, thanks.</wa-body><wa-flow flow="book-visit" screen="WELCOME">Book</wa-flow>',
  );
  const project = {
    review: { name: "Ada" },
    example: { name: "Real", photo: "https://example.com/r.jpg" },
    files: ["templates/note/a.jpg"],
  };

  it("does not change with the preview examples", () => {
    const { registration } = compiled(SOURCE, project);
    for (const example of [{ name: "Other", photo: "https://example.com/o.jpg" }, undefined])
      expect(
        compiled(SOURCE, {
          review: project.review,
          files: project.files,
          ...(example && { example }),
        }).registration,
      ).toEqual(registration);
    expect(JSON.stringify(registration)).not.toContain("Real");
  });

  it("names the files it was read from", () => {
    expect(compiled(SOURCE, project).files).toEqual(["templates/note/a.jpg", REVIEW]);
  });

  it("changes a binding alone when a placeholder reads another field", () => {
    const before = compiled(SOURCE, project);
    const after = compiled(SOURCE.replace("{{ name }}", "{{ nickname }}"), {
      ...project,
      example: { ...project.example, nickname: "Real" },
      review: { nickname: "Ada" },
    });
    expect(after.registration).toEqual(before.registration);
    expect(whatsappBindings(before.template.whatsapp!)).toContainEqual({
      component: "body",
      parameter: "1",
      inputs: ["name"],
    });
    expect(whatsappBindings(after.template.whatsapp!)).toContainEqual({
      component: "body",
      parameter: "1",
      inputs: ["nickname"],
    });
  });

  it("changes alone when the wording changes", () => {
    const before = compiled(SOURCE, project);
    const after = compiled(SOURCE.replace("thanks", "thank you"), project);
    expect(after.registration).not.toEqual(before.registration);
    expect(whatsappBindings(after.template.whatsapp!)).toEqual(
      whatsappBindings(before.template.whatsapp!),
    );
  });

  it("becomes Meta's request with the account's own references", () => {
    const { registration } = compiled(SOURCE, project);
    expect(whatsappRegistrationRequest(registration, { name: "order-late" })).toMatchObject({
      request: { name: "order_late" },
      unresolved: ["templates/note/a.jpg"],
    });
    expect(
      whatsappRegistrationRequest(registration, {
        name: "order-late",
        assets: { "templates/note/a.jpg": "4::handle" },
        flows: { "book-visit": "123" },
      }),
    ).toEqual({
      request: {
        name: "order_late",
        language: "en_US",
        category: "marketing",
        components: [
          { type: "header", format: "image", example: { header_handle: ["4::handle"] } },
          { type: "body", text: "Hi {{1}}, thanks.", example: { body_text: [["Ada"]] } },
          {
            type: "buttons",
            buttons: [
              {
                type: "FLOW",
                text: "Book",
                flow_id: "123",
                flow_action: "navigate",
                navigate_screen: "WELCOME",
              },
            ],
          },
        ],
      },
      unresolved: [],
    });
  });
});

describe("the bindings of a template", () => {
  it("place every value by component, card and button, with * for a row", () => {
    const { template: result, strings } = compiled(
      template(
        "marketing",
        '<wa-header>Picks</wa-header><wa-body>Hi {{ name }}, and {{ name }} again.</wa-body><wa-products><wa-section data-each="group in groups" title="{{ group.title }}"><wa-product data-each="item in group.items" sku="{{ item.sku }}"></wa-product></wa-section></wa-products>',
      ),
      { example: { name: "Ada", groups: [{ title: "Best", items: [{ sku: "007" }] }] } },
    );
    expect(whatsappBindings(result.whatsapp!)).toEqual([
      { component: "body", parameter: "1", inputs: ["name"] },
      { component: "button", button: 0, parameter: "sections.title", inputs: ["groups.*.title"] },
      {
        component: "button",
        button: 0,
        parameter: "sections.product_retailer_id",
        inputs: ["groups.*.items.*.sku"],
      },
    ]);
    expect(strings).toEqual(["groups.*.items.*.sku"]);
  });

  it("place both uses of an authentication code", () => {
    const { template: result } = compiled(
      '<wa-authentication language="en_US" code="{{ otp }}"><wa-otp type="copy-code"></wa-otp></wa-authentication>',
    );
    expect(whatsappBindings(result.whatsapp!)).toEqual([
      { component: "body", parameter: "1", inputs: ["otp"] },
      { component: "button", button: 0, parameter: "text", inputs: ["otp"] },
    ]);
  });
});

describe("a send", () => {
  const authentication = compiled(
    '<wa-authentication language="en_US" code="{{ code }}"><wa-otp type="copy-code"></wa-otp></wa-authentication>',
  ).template;

  it.each([
    ["a number", { code: 48291 }],
    ["a code over 15 characters", { code: "0123456789abcdef" }],
    ["a link", { code: "https://e.co" }],
    ["a blank code", { code: " " }],
    ["nothing", {}],
  ])("refuses %s as an authentication code", (_, input) => {
    expect(messages(authentication, input).length).toBeGreaterThan(0);
  });

  const link = compiled(
    template(
      "utility",
      '<wa-body>Hello there.</wa-body><wa-url href="https://example.com/s?q={{ q }}">Open</wa-url>',
    ),
    { example: { q: "x" } },
  ).template;

  it("escapes the end of an address, and refuses text that is not well formed", () => {
    const suffix = (q: string) =>
      (whatsappSend(link, { q }).components[0] as { parameters: { text: string }[] }).parameters[0]!
        .text;
    expect(suffix("a b|c:d/é&x=1#z")).toBe("a%20b%7Cc%3Ad%2F%C3%A9%26x%3D1%23z");
    expect(messages(link, { q: "\uD800" })).toEqual([
      "The value at the end of a button's URL is not well-formed text.",
    ]);
  });

  it("reviews, shows and sends one end of an address", () => {
    const parts =
      '<wa-body>Hello there.</wa-body><wa-url href="https://example.com/a%20b/{{ q }}">Open</wa-url><wa-reply>Stop</wa-reply>';
    const { template: result, registration } = compiled(template("utility", parts), {
      example: { q: "a b/c" },
      review: { q: "x y/z" },
    });
    expect(result).toMatchObject({ sml: 3, requires: ["whatsapp-message"] });
    // Meta reviews the value of `whatsapp.review.json`, written as a send writes one.
    expect(registration.components[1]).toMatchObject({
      buttons: [{ url: "https://example.com/a%20b/{{1}}", example: ["x%20y%2Fz"] }, {}],
    });
    const shown = render(result, { q: "a b/c" }, { target: "whatsapp" });
    // What the author wrote stays as written; the value is encoded once.
    expect(shown.buttons[0]).toEqual({
      type: "url",
      text: "Open",
      url: "https://example.com/a%20b/a%20b%2Fc",
    });
    const sent = whatsappSend(result, { q: "a b/c" }).components[0];
    expect(sent).toMatchObject({ parameters: [{ type: "text", text: "a%20b%2Fc" }] });
    expect(whatsappBindings(result.whatsapp!)[0]).toMatchObject({ inputs: ["q"] });
    expect(() => render(result, { q: "\uD800" }, { target: "whatsapp" })).toThrow(
      "The value at the end of a button's URL is not well-formed text.",
    );
  });

  it("has no example of an address for a review value that is not well-formed text", () => {
    const { lowered } = lower(
      template(
        "utility",
        '<wa-body>Hello there.</wa-body><wa-url href="https://example.com/{{ q }}">Open</wa-url>',
      ),
      { example: { q: "a" }, review: { q: "\uD800" } },
    );
    expect(lowered!.registration).toMatchObject({ complete: false });
    expect(JSON.stringify(lowered!.registration!.components)).not.toContain('example"');
  });

  it.each([
    ["a link that ends in a value", "https://example.com/order/{{ n }}", undefined],
    ["a fixed link", "https://example.com/a%20b", ["https://example.com/a%20b"]],
  ])("leaves a version 2 reader no other address for %s", (_, href, urls) => {
    const input = { n: "a b/c" };
    const { template: result } = compiled(
      template(
        "utility",
        `<wa-body>Order {{ n }} is ready.</wa-body><wa-url href="${href}">See</wa-url>`,
      ),
      { example: input },
    );
    expect(version2Urls(result, input)).toEqual(
      urls === undefined ? { refused: "unsupported-version" } : { urls },
    );
    if (urls !== undefined)
      expect(render(result, input, { target: "whatsapp" }).buttons).toMatchObject(
        urls.map((url) => ({ url })),
      );
  });

  it("refuses a blank wherever a text parameter goes, and nothing else about its spaces", () => {
    const header = "<wa-header>For {{ h }}</wa-header>";
    const forms = [
      template("utility", `${header}<wa-body>Hi {{ b }}, thanks.</wa-body>`),
      template(
        "utility",
        `${header}<wa-body>Hi {{ b }}, thanks.</wa-body><wa-reply payload="p">Stop</wa-reply>`,
      ),
      template(
        "utility",
        '<wa-header>For <wa-var name="h">{{ h }}</wa-var></wa-header><wa-body>Hi <wa-var name="b">{{ b }}</wa-var>, thanks.</wa-body>',
      ).replace("<wa-template ", '<wa-template parameters="named" '),
    ];
    for (const [index, source] of forms.entries()) {
      const { template: result } = compiled(source, { example: { h: "Ada", b: "Bo" } });
      const [first, second] = index === 2 ? ["h", "b"] : ["1", "1"];
      for (const blank of ["", " ", "\n\t", "\u00A0"])
        expect(messages(result, { h: blank, b: blank })).toEqual([
          `The value of {{${first}}} in the header is blank.`,
          `The value of {{${second}}} in the body is blank.`,
        ]);
      const sent = whatsappSend(result, { h: "Ada", b: " a    b\nc " }).components[1];
      expect(sent).toMatchObject({ parameters: [{ type: "text", text: " a    b\nc " }] });
    }
  });

  const carousel = compiled(
    template(
      "marketing",
      '<wa-body>Our picks.</wa-body><wa-carousel><wa-card data-each="item in picks"><wa-product sku="{{ item.sku }}" catalog="9"></wa-product></wa-card></wa-carousel>',
    ),
    { example: { picks: [{ sku: "1" }, { sku: "2" }] } },
  ).template;

  it.each([1, 11])("refuses a carousel of %i cards", (count) => {
    const picks = Array.from({ length: count }, (_, index) => ({ sku: `p${index}` }));
    expect(messages(carousel, { picks }).join(" ")).toContain("cards");
  });

  it("refuses a product id that has lost its zeros", () => {
    expect(messages(carousel, { picks: [{ sku: "1" }, { sku: 2 }] }).join(" ")).toContain(
      "so that it keeps every digit",
    );
  });

  it("refuses more products than a list may hold, and an empty section", () => {
    const { template: list } = compiled(
      template(
        "marketing",
        '<wa-header>Picks</wa-header><wa-body>Our picks.</wa-body><wa-products><wa-section title="Best"><wa-product data-each="item in items" sku="{{ item.sku }}"></wa-product></wa-section></wa-products>',
      ),
      { example: { items: [{ sku: "1" }] } },
    );
    const items = Array.from({ length: 31 }, (_, index) => ({ sku: `p${index}` }));
    expect(messages(list, { items })).toEqual(["The message has 31 products, and Meta allows 30."]);
    expect(messages(list, { items: [] })).toContain('The section "Best" has no product.');
  });

  it("refuses a place off the map, a time without its zone and a media address off https", () => {
    const at = (parts: string, category: "utility" | "marketing" = "utility") =>
      lower(template(category, parts), { alone: true }).template();
    const body = "<wa-body>Hello there.</wa-body>";
    expect(
      messages(
        at(`<wa-header type="location" latitude="{{ lat }}" longitude="2"></wa-header>${body}`),
        { lat: 91 },
      ),
    ).toEqual(["The latitude must be a number of degrees between -90 and 90."]);
    expect(
      messages(
        at(
          `<wa-header>Tour</wa-header>${body}<wa-booking start="{{ start }}" location="Pier 1"></wa-booking>`,
        ),
        { start: "2027-01-15T09:00:00" },
      ),
    ).toEqual(["The booking's start must be an ISO 8601 date and time with its zone."]);
    expect(
      messages(
        at(
          `<wa-header type="image" src="{{ photo }}" sample="https://example.com/a.jpg"></wa-header>${body}<wa-reply payload="a">Yes</wa-reply>`,
        ),
        { photo: "http://example.com/a.jpg" },
      ),
    ).toEqual(["The header image must be an absolute https URL."]);
  });

  it("refuses a media address with a space when it renders, as when it sends", () => {
    const photo = lower(
      template(
        "utility",
        '<wa-header type="image" src="https://example.com/{{ file }}.jpg" sample="https://example.com/a.jpg"></wa-header><wa-body>Hello there.</wa-body>',
      ),
      { alone: true },
    ).template();
    for (const read of [
      () => render(photo, { file: "a b" }, { target: "whatsapp" }),
      () => whatsappSend(photo, { file: "a b" }),
    ])
      expect(read).toThrow(/absolute https URL/);
    expect(render(photo, { file: "a%20b" }, { target: "whatsapp" }).header?.text).toBe(
      "https://example.com/a%20b.jpg",
    );
  });

  it("refuses a stored footer past Meta's limit", () => {
    const short = lower(
      template("utility", "<wa-body>Hello there.</wa-body><wa-footer>Bye</wa-footer>"),
      { alone: true },
    ).template();
    const long = {
      ...short,
      whatsapp: { ...short.whatsapp!, footer: ["f".repeat(61)] },
    };
    expect(() => whatsappSend(long, {})).toThrow(
      "The footer is 61 characters, and Meta allows 60.",
    );
  });

  it("throws only a render error for a compiled message that is not one", () => {
    const { whatsapp, ...rest } = carousel;
    const base: object = whatsapp!.message!;
    const broken: unknown[] = [
      null,
      "text",
      { type: "sticker" },
      { ...base, body: 7 },
      { ...base, body: [{ variable: "Not a name", value: "x" }] },
      { ...base, buttons: { length: 3 } },
      { ...base, buttons: [null, { type: "constructor" }] },
      { ...base, header: { type: "document" } },
      { ...base, carousel: { type: "media", cards: [{}] } },
      { ...base, carousel: { type: "product", cards: [{ each: 1, as: "x", item: {} }] } },
      { type: "authentication", code: { bind: "nope" }, otp: null },
    ];
    const accepted = broken.filter((message) => {
      const stored = JSON.stringify({ ...rest, whatsapp: { ...whatsapp!, message } });
      try {
        whatsappSend(JSON.parse(stored), INPUT);
        return true;
      } catch (error) {
        expect(error).toBeInstanceOf(RenderError);
        return false;
      }
    });
    expect(accepted).toEqual([]);
  });
});

/** A compiled template frozen at version 2, with inputs it can be sent with. */
const version2 = (
  name: string,
): {
  readonly template: CompiledTemplate;
  readonly inputs: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
} =>
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, "fixtures/compiled-templates", `static-${name}.golden`),
      "utf8",
    ),
  );

describe("a version 2 template", () => {
  const input = { name: "Ada", id: "A 7", late: true };
  const linked = version2("whatsapp-url").template;

  it("sends and binds through the same functions", () => {
    expect(linked.sml).toBe(2);
    expect(linked.whatsapp!.message).toBeUndefined();
    expect(whatsappSend(linked, input)).toEqual({
      language: { code: "en_US" },
      components: [
        { type: "body", parameters: [{ type: "text", text: "Ada" }] },
        {
          type: "button",
          sub_type: "url",
          index: "0",
          parameters: [{ type: "text", text: "A%207" }],
        },
      ],
    });
    expect(whatsappBindings(linked.whatsapp!)).toEqual([
      { component: "body", parameter: "1", inputs: ["name"] },
      { component: "button", button: 0, parameter: "text", inputs: ["id"] },
    ]);
  });

  it("renders an address as the template string gives it", () => {
    expect(render(linked, { ...input, id: "a b/c" }, { target: "whatsapp" }).buttons).toEqual([
      { type: "url", text: "Track", url: "https://example.com/t/a b/c" },
    ]);
  });

  it("is refused by a send for a blank name, and renders as before", () => {
    const blank = { ...input, name: " " };
    expect(render(linked, blank, { target: "whatsapp" }).body).toBe("Hi  , thanks.");
    expect(messages(linked, blank)).toEqual(["The value of {{1}} in the body is blank."]);
  });

  it("is refused by a send when a button comes and goes, because Meta registered one set", () => {
    const { template: result } = version2("whatsapp-some-times-button");
    expect(messages(result, input)).toEqual([
      "The template shows a button only sometimes, and Meta registers every button once.",
    ]);
    expect(whatsappBindings(result.whatsapp!)).toEqual([]);
  });

  it("renders header, body, footer and buttons, leaving out a button whose condition fails", () => {
    const { template: result, inputs } = version2("channels");
    expect(result.whatsapp!.buttons?.[0]).toHaveProperty("if");
    expect(render(result, inputs.default, { target: "whatsapp" })).toEqual({
      language: "en_US",
      category: "utility",
      header: { type: "text", text: "Order A-1" },
      body: "Hi Ada, your order A-1 has shipped.",
      footer: "Thanks for shopping",
      buttons: [
        { type: "url", text: "Track", url: "https://track.example/A-1" },
        { type: "quick-reply", text: "Stop" },
        { type: "phone", text: "Call us", phone: "+15551234567" },
        { type: "copy-code", code: "SAVE10" },
      ],
    });
    expect(
      render(result, inputs.bare, { target: "whatsapp" }).buttons.map((button) => button.type),
    ).toEqual(["quick-reply", "phone", "copy-code"]);
  });

  it("renders a media header and the button a condition chooses", () => {
    const { template: result, inputs } = version2("whatsapp-media");
    const rendered = render(result, inputs.bare, { target: "whatsapp" });
    expect(rendered.header).toEqual({ type: "image", text: "https://cdn.example/a.png" });
    expect(rendered.buttons).toEqual([{ type: "quick-reply", text: "Join" }]);
    expect(render(result, inputs.default, { target: "whatsapp" }).buttons).toEqual([
      { type: "quick-reply", text: "VIP" },
    ]);
  });

  it("renders a flow button with its screen and its action", () => {
    const { template: result, inputs } = version2("whatsapp-flow");
    expect(render(result, inputs.default, { target: "whatsapp" }).buttons).toEqual([
      {
        type: "flow",
        text: "Rate",
        flow: "order-survey",
        action: "navigate",
        screen: "RATE_ORDER",
      },
    ]);
    expect(render(result, inputs.bare, { target: "whatsapp" }).buttons).toEqual([
      { type: "flow", text: "Take survey", flow: "order-survey", action: "data_exchange" },
    ]);
  });
});

describe("whatsappText", () => {
  it("numbers distinct values in order of first appearance and keeps text literal", () => {
    expect(
      whatsappText([
        "Hi ",
        { bind: "name" },
        ", order ",
        { concat: ["#", { bind: "order.id" }, " for ", { bind: "name" }] },
        ". ",
        { format: "money", args: [{ bind: "order.total" }, "USD"] },
      ]),
    ).toEqual([
      "Hi ",
      { variable: "1", value: { bind: "name" } },
      ", order ",
      "#",
      { variable: "2", value: { bind: "order.id" } },
      " for ",
      { variable: "1", value: { bind: "name" } },
      ". ",
      { variable: "3", value: { format: "money", args: [{ bind: "order.total" }, "USD"] } },
    ]);
  });

  it("reads the values of a compiled body", () => {
    expect(whatsappText(version2("channels").template.whatsapp!.body)).toEqual([
      "Hi ",
      { variable: "1", value: { bind: "name" } },
      ", your order ",
      { variable: "2", value: { bind: "order.id" } },
      " has shipped.",
    ]);
  });
});
