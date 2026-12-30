import type { DiagnosticCode } from "../diagnostic-codes";

// What an author can write in an HTML or text entry beyond plain HTML, as the contract publishes
// it. `tests/html-forms.test.ts` compiles every example, so the tables cannot list a form the
// compiler refuses or a refusal it does not make.

/** The files a project keeps, by what each one is for. */
export const PROJECT_FILES = [
  [
    "templates/<family>/email.html",
    'The email. `<title>` is the subject. <html lang="{{ language }}"> reads one of a fixed set of language tags.',
  ],
  ["templates/<family>/whatsapp.html", "The WhatsApp template."],
  ["templates/<family>/sms.txt", "The SMS, character for character."],
  [
    "templates/<family>/examples/<name>.json",
    "One input a send could carry. `standard` opens first, and the examples say what types the fields have.",
  ],
  [
    "templates/<family>/inputs.json",
    "Facts the examples cannot show: a description, an enum, a limit, an optional field.",
  ],
  [
    "templates/<family>/schema.json",
    'The whole input as JSON Schema, in place of inputs.json. Use <html data-input-schema="full"> to keep it all for one email.',
  ],
  ["templates/<family>/prepare.js", "Computes values the message reads as `view`."],
  ["templates/<family>/whatsapp.review.json", "The examples Meta reviews, shaped like the input."],
  ["components/<name>.html", "A part several messages share. The name has a hyphen."],
  ["locales/<locale>.json", "The strings of one language, read as `{{ strings.name }}`."],
  ["theme.css", "The colors, fonts and utilities of every email."],
  ["layout.html", "The email a Markdown issue is laid out in."],
  [
    "sml.json",
    'Optional. `{ "ids": { "templates/shipped/email.html": "order-shipped" } }` gives an entry another id than its path does.',
  ],
] as const;

/** The forms that read the input, with an element each compiles in. */
export const HTML_FORMS = [
  {
    form: "Text",
    example: "<p>Hi {{ customer.name }}</p>",
    note: "One dotted path, shown as escaped text.",
  },
  {
    form: "Attribute",
    example: '<img src="https://example.com/{{ order.id }}.png" alt="Order {{ order.id }}">',
    note: "A URL states its site literally.",
  },
  {
    form: "Whole attribute",
    example: '<a data-bind-href="order.trackingUrl">Track it</a>',
    note: "data-bind-<attribute> takes the value of one field.",
  },
  {
    form: "Style property",
    example: '<p data-bind-style-color="order.ink">On the way</p>',
    note: "Bind color, background-color or border-color to a hex color, border-width or border-radius to a pixel size, or border-style to none, solid, dashed, dotted or double. An empty value keeps the static style.",
  },
  {
    form: "Condition",
    example: '<p data-if="order.note">{{ order.note }}</p>',
    note: "Shown when the field is there and is not empty, false or 0.",
  },
  {
    form: "Loop",
    example: '<ul><li data-each="item in order.items" data-key="item.id">{{ item.name }}</li></ul>',
    note: "Repeats the element for each row. data-key names a field that tells rows apart.",
  },
  {
    form: "Component",
    example: '<order-card title="Order {{ order.id }}"><p>On its way</p></order-card>',
    note: "Expands components/order-card.html, which reads {{ props.title }} and shows the content at <slot></slot>.",
  },
  {
    form: "Brand logo",
    example: '<brand-logo width="120" alt="Fieldwork" align="center"></brand-logo>',
    note: "The logo of the brand, and its dark one in dark mode. Every attribute is optional; class is taken too.",
  },
  {
    form: "Brand footer",
    example: '<brand-footer unsubscribe-label="Unsubscribe"></brand-footer>',
    note: "The company, its address and links, and the unsubscribe link a send fills in. Every attribute is optional; class is taken too.",
  },
] as const satisfies readonly {
  readonly form: string;
  readonly example: string;
  readonly note: string;
}[];

/** Forms the compiler refuses, each with the code it reports. */
export const HTML_REFUSED = [
  {
    form: "An expression in a placeholder",
    example: "<p>{{ order.total * 2 }}</p>",
    code: "binding-syntax",
  },
  {
    form: "A class that reads the input",
    example: '<p class="text-{{ customer.name }}">Hi</p>',
    code: "dynamic-class",
  },
  {
    form: "A URL whose site comes from the input",
    example: '<a href="{{ order.id }}/track">Track it</a>',
    code: "unsafe-url",
  },
  {
    form: "An event handler",
    example: '<a href="https://example.com" onclick="track()">Track it</a>',
    code: "event-handler",
  },
  {
    form: "A script",
    example: "<script>track()</script>",
    code: "unsupported-element",
  },
  {
    form: "A tag of its own that is not closed",
    example: "<brand-logo />",
    code: "html-structure",
  },
] as const satisfies readonly {
  readonly form: string;
  readonly example: string;
  readonly code: DiagnosticCode;
}[];

/** The tags that place a Markdown issue in its layout. */
export const ISSUE_FORMS = [
  {
    form: "Content",
    example: "<issue-content></issue-content>",
    note: "The issue. Exactly once.",
  },
  {
    form: "Title",
    example: "<h1><issue-title></issue-title></h1>",
    note: "The frontmatter title, as escaped text.",
  },
  {
    form: "Date",
    example: '<p><issue-date format="long" locale="en-GB"></issue-date></p>',
    note: "The frontmatter date, or nothing. format is short, medium (default), long or full; locale is en-US by default; the date is read in UTC.",
  },
] as const;
