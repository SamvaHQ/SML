// Every diagnostic code the compiler can report, with what it means and how to repair it. The
// contract (`generated/contract.json`) and the docs read this table, and the lowering funnels
// (`Findings.add`, the lowerer's `error`) accept only these codes, so a new finding cannot ship
// without its explanation. `tests/diagnostic-codes.test.ts` pins the table against the sources.

export interface DiagnosticCodeSpec {
  /** What is wrong, in one sentence an agent can act on. */
  readonly summary: string;
  /** The repair, in one sentence. */
  readonly fix: string;
  /** Agent instructions for upgrading an incompatible template format. */
  readonly upgrade?: string;
  /** Reported only for an SMS or WhatsApp body; surfaces that gate those channels omit it. */
  readonly channelOnly?: true;
}

const codes = <const Table extends Record<string, DiagnosticCodeSpec>>(table: Table): Table =>
  table;

export const DIAGNOSTIC_CODES = codes({
  "issue-layout": {
    summary: "The HTML email a Markdown issue is laid out in is missing.",
    fix: "Write layout.html, a whole HTML email with <issue-content></issue-content> where the issue goes.",
  },
  "issue-slot": {
    summary:
      "<issue-content>, <issue-title> or <issue-date> is missing, repeated, conditional or outside an issue layout.",
    fix: "Write <issue-content></issue-content> once in layout.html, outside every data-if and data-each.",
  },
  "markdown-syntax": {
    summary: "An issue contains syntax outside SML Markdown.",
    fix: "Write Markdown prose and supported SML component tags.",
  },
  "markdown-expression": {
    summary: "An issue contains an expression or spread, which is never evaluated.",
    fix: "Replace expressions with literal prose or quoted static component attributes.",
  },
  "markdown-html": {
    summary: "An issue contains raw HTML rather than a supported SML component.",
    fix: "Use Markdown syntax or a component from the closed SML component set.",
  },
  "markdown-frontmatter": {
    summary: "Issue frontmatter is missing or does not match the typed contract.",
    fix: "Provide title, slug and topic strings; use only the documented date (valid YYYY-MM-DD), preheader, seo and gate fields.",
  },
  "markdown-prop": {
    summary: "A Markdown component has an unknown, missing or invalid literal prop.",
    fix: "Use the component's documented props with quoted static values or bare boolean flags.",
  },
  // Definition
  "legacy-tsx-template": {
    summary: "The project holds a TSX template or issue layout, which SML no longer compiles.",
    fix: "Convert it to HTML and text, as the upgrade recipe says, and delete the TSX file.",
    upgrade: [
      "Convert every file this code names; a project cannot mix the two. Read the TSX and the files it imports without running them. The React code of an app is not a template: leave it alone.",
      'Give each template a directory named after its id: templates/<id>/. Its email body becomes templates/<id>/email.html, its WhatsApp body whatsapp.html and its SMS body sms.txt. A message is published under its directory and channel (templates/order-shipped/email.html is order-shipped-email), so keep an id that code already sends by with an ids entry in sml.json: { "ids": { "templates/order-shipped/email.html": "order-shipped" } }. Check the approved WhatsApp name before assigning ids. If your host derives that name from the sender id, pin the old id to whatsapp.html or arrange approval for the new name before switching.',
      'Write email.html as a fragment, or as a whole document when it sets the language or the page. The subject is <title> and the preheader <meta name="preheader" content="…">. {input.order.number} becomes {{ order.number }}. An attribute that is one field becomes data-bind-href="order.trackingUrl". {input.note && <p>…</p>} becomes <p data-if="note">, and .map becomes data-each="item in order.items" with data-key="item.id". className becomes class, and style a CSS string.',
      "Replace the email components with HTML and CSS. <Email> goes, and its lang, className and style move to <html> and <body>. <Section> is a <div> with padding, <Columns> a <div> with display: flex or grid, <Button> an <a> with padding and a background, <Divider> an <hr>, <Spacer> a margin, <Image> an <img> and <Link> an <a>. The compiler draws the tables and the Outlook markup. BrandLogo and BrandFooter are <brand-logo></brand-logo> and <brand-footer></brand-footer>.",
      "Move each partial to components/<name>.html, where the name has a hyphen. It reads its attributes as {{ props.name }} and shows its children at <slot></slot>.",
      "Write each fixture as examples/<name>.json beside the message, and name the main one standard.json. The input is inferred from the examples; when the schema says more, such as an enum or an optional field, put it in inputs.json, or keep the whole JSON Schema as schema.json. Do not drop a fixture or loosen a rule.",
      'Compute what HTML cannot in templates/<id>/prepare.js, whose prepare function returns the values the message reads, as in {{ view.total }}. Call fmt.money, fmt.date and the other formatters there as before, with import { fmt } from "@samva/markup/fmt" as the file\'s one import. An else, a comparison and a filtered or grouped list also go there.',
      'In whatsapp.html, <WhatsApp> becomes <wa-template language="…" category="…"> with <wa-header>, <wa-body>, <wa-footer> and the button tags the reference lists. In sms.txt, write the message as text with placeholders; the category is chosen when it is sent.',
      'An issue layout, layout.tsx, becomes layout.html at the root of the project. <IssueContent /> becomes <issue-content></issue-content>, <IssueTitle /> becomes <issue-title></issue-title>, and <IssueDate style="long" /> becomes <issue-date format="long"></issue-date>. The issues themselves do not change.',
      "Compile every entry, render every example and compare it with what the TSX rendered. Explain each difference and ask about any that changes what a reader is told. Then delete the TSX templates and the imports of @samva/markup only they used. Remove jsxImportSource from tsconfig.json when it names @samva/markup/email; leave it when an app uses it for React. Resolve errors before requesting one saved version for the whole project, approved by the user; do not publish.",
    ].join("\n\n"),
  },
  "no-template": {
    summary: "The path names no message of the project.",
    fix: "Name an email.html, whatsapp.html or sms.txt that exists, such as templates/shipped/email.html.",
  },
  "invalid-template-id": {
    summary: "The id a path implies, or the project configures, is not lowercase kebab-case.",
    fix: "Name the directory with lowercase letters, digits and single hyphens, such as templates/order-shipped.",
  },
  "invalid-input-schema": {
    summary: "An email requests a sender contract in the wrong place or without a schema.",
    fix: 'Set data-input-schema="full" on <html> with schema.json beside the email.',
    upgrade:
      "Rename any custom data-input-schema attribute on a content element, including in CSS selectors that use it.",
  },
  "invalid-schema": {
    summary: "schema.json uses JSON Schema keywords the compiler cannot validate against.",
    fix: "Use only the JSON Schema keywords the package README lists.",
  },
  "missing-fixtures": {
    summary: "The message reads the input and has no example of it.",
    fix: "Add examples/standard.json beside the message, with the input a send would carry.",
  },
  "invalid-fixture-name": {
    summary: "An example's file name is not a single path segment.",
    fix: "Use letters, digits, '.', '_' and '-', starting with a letter or digit.",
  },
  "fixture-invalid": {
    summary: "An example does not match what the message or its schema takes.",
    fix: "Change the example, or the schema, so every example is an input a send could carry.",
  },
  "missing-translation": {
    summary: "A message reads a string its locale file does not have.",
    fix: "Add the string to locales/<locale>.json. Another language stands in only where that file names a fallback, and never in a WhatsApp template.",
  },
  "invalid-locale": {
    summary: "A message's language, or a file in locales/, is not written as one.",
    fix: 'Write lang="en-US" on <html>, and { "strings": { … } } in locales/en.json.',
  },
  "missing-subject": {
    summary: "The email has no subject.",
    fix: "Add <title>Order {{ order.number }} has shipped</title> to <head>.",
  },
  "missing-body": {
    summary: "The message shows nothing.",
    fix: "Write its content: in <body>, in <wa-body>, or as the text of sms.txt.",
  },
  "wrong-channel": {
    summary: "A tag of one channel is used in another's file.",
    fix: "Write <wa-…> tags in whatsapp.html, and HTML elements in email.html.",
    channelOnly: true,
  },

  // Project
  "syntax-error": {
    summary: "A prepare.js does not parse as JavaScript.",
    fix: "Fix the syntax at the reported location.",
  },
  "recursive-partial": {
    summary: "A component contains itself; components are expanded when the message is compiled.",
    fix: "Remove one of the uses, or repeat the structure with data-each.",
  },
  "nesting-limit": {
    summary: "Components nest deeper than the compiler reads.",
    fix: "Flatten the components.",
  },

  // HTML and text
  "reserved-character": {
    summary: "Text contains a private-use character the compiler reserves.",
    fix: "Remove the characters U+E000 to U+E003.",
  },
  "reserved-url": {
    summary: "A URL is the unsubscribe placeholder only the brand footer can write.",
    fix: "Write <brand-footer></brand-footer> instead.",
  },
  "reserved-attribute": {
    summary: "An attribute only the compiler writes.",
    fix: "Remove it; <brand-footer> marks the footer itself.",
  },
  "dynamic-class": {
    summary: "A class list reads the input, and Tailwind compiles only the classes it can see.",
    fix: "Write the classes literally, and choose between two elements with data-if.",
  },
  "invalid-style": {
    summary: "A style is not a list of literal declarations.",
    fix: 'Write style="background-color: #fff", or use classes.',
  },

  // Bindings
  "unknown-field": {
    summary: "A binding names a field the schema does not declare.",
    fix: "Add the field to the schema or return it from prepare.js, or bind a field that is there (the message suggests the nearest).",
  },
  "unguarded-optional": {
    summary:
      "An optional field is read outside a guard, so a send without it would render a blank.",
    fix: 'Show the content only when the field is there with data-if="order.note", or make the field required.',
  },
  "invalid-binding-type": {
    summary: "A binding has the wrong type for where it is used.",
    fix: "Bind a field of the type the position needs, or send it in that type.",
  },

  // Components and elements
  "unknown-component": {
    summary: "A tag with a hyphen names no component.",
    fix: "Create components/<tag>.html, or use an HTML element.",
  },
  "button-dynamic-label": {
    summary: "A Button label is read at render time, so classic Outlook cannot size it.",
    fix: "Give the button a width: <Button width={200}>.",
  },
  "invalid-button-number": {
    summary: "A Button size prop is not a finite number.",
    fix: "Pass a finite number.",
  },
  "invalid-number-prop": {
    summary: "A component's numeric attribute is not a finite number in range.",
    fix: "Write a finite number the message allows.",
  },
  "unsupported-element": {
    summary: "An element outside the supported email vocabulary.",
    fix: "Use an element from the contract's element table.",
  },
  "unsupported-attribute": {
    summary: "An attribute the element does not support.",
    fix: "Use a supported attribute, or data-* and aria-*.",
  },
  "missing-attribute": {
    summary: "An element is missing a required attribute.",
    fix: "Add the attribute, for example alt on img.",
  },
  "invalid-attribute-value": {
    summary: "An attribute has a value its element does not take, or one with control characters.",
    fix: "Write a value the message names.",
  },
  "duplicate-attribute": {
    summary: "An attribute is written twice.",
    fix: "Keep one.",
  },
  "invalid-content": {
    summary: "An element holds content its content model does not allow.",
    fix: "Move the child to a parent that accepts it.",
  },
  "void-element-children": {
    summary: "A void element has children.",
    fix: "Remove the children.",
  },
  "event-handler": {
    summary: "An event handler; email clients strip scripting.",
    fix: "Remove the handler; use a link for interaction.",
  },
  "unsafe-url": {
    summary: "A URL uses a scheme email cannot send safely.",
    fix: "Use an https URL, a mailto: or tel: link, or a bound URL.",
  },
  "unsafe-raw-text": {
    summary: "Raw text content contains markup that could end its element.",
    fix: "Remove the offending sequence.",
  },
  "unsupported-style-property": {
    summary: "A style property is invalid or cannot be bound.",
    fix: "Bind only color, background-color, border-color, border-width, border-radius or border-style. Write other CSS literally.",
  },
  "invalid-style-value": {
    summary: "A style value has the wrong type or is outside the limits of a bound property.",
    fix: "Use a hex color, a bounded pixel size or a supported border style for a binding.",
  },
  "unsafe-style-value": {
    summary: "A style value contains CSS that could break out of its declaration.",
    fix: "Remove the offending characters.",
  },
  "missing-head": {
    summary: "Styles that cannot be inlined need a <head> to live in.",
    fix: "Write the message as a whole HTML document, or write those declarations inline.",
  },
  "invalid-subject": {
    summary: "The subject is not one line of text.",
    fix: "Write the subject on one line.",
  },
  "invalid-preheader": {
    summary: "The preheader is not a string.",
    fix: "Write text.",
  },
  "invalid-text": {
    summary: "The plain-text body is not a string.",
    fix: "Write text.",
  },
  "button-outlook-fallback": {
    summary: "Classic Outlook needs a height and a plain string label to draw the button.",
    fix: "Give the Button a height and a label that is text.",
  },

  // Styles and fonts
  "unmatched-class": {
    summary: "A class produced no styles.",
    fix: "Use a class the theme or Tailwind defines, or write the style inline.",
  },
  "css-parse-error": {
    summary: "A stylesheet does not parse.",
    fix: "Fix the CSS at the reported location.",
  },
  "css-import-unresolved": {
    summary: "A stylesheet @import cannot be resolved.",
    fix: 'Link the stylesheet with <link rel="stylesheet" href="./styles.css">, or import a project file from theme.css.',
  },
  "css-unsupported-at-rule": {
    summary: "An at-rule is not applied to email output.",
    fix: "Remove it or move the declarations into a class rule.",
  },
  "css-conditional-variable": {
    summary: "A custom property is redefined inside a conditional at-rule.",
    fix: "Keep the override on a class rule.",
  },
  "email-contrast": {
    summary:
      "Text, or a filled button against its surroundings, falls below the contrast ratio in light or dark mode (below 1.5:1 a button is indistinguishable from its surface; WCAG 1.4.11 asks 3:1).",
    fix: "Pair background and text tokens (bg-primary with text-primary-foreground), give the theme's dark-mode @theme a value for the token, or choose colors that reach the required ratio.",
    upgrade: [
      "Move the project's theme onto the theme vocabulary with one dark-mode block. In starter.css and theme.css, rename each color token to the vocabulary name for its role (reference.md, Theme): a page color to --color-background, the main text to --color-foreground, a surface to --color-card with --color-card-foreground, the brand or action color to --color-primary with --color-primary-foreground, subdued text to --color-muted-foreground, a highlight to --color-accent with --color-accent-foreground, rules to --color-border, body and heading fonts to --font-sans and --font-heading, and a corner radius to --radius. Keep every value.",
      "Move each --color-<name>-dark value into @media (prefers-color-scheme: dark) { @theme { --color-<name>: <value>; } } under the renamed token, and delete the -dark tokens. In every template and component, rename the utilities to match (bg-surface to bg-card, text-muted to text-muted-foreground, and so on) and delete each dark:…-dark class whose token now has a dark value; keep a dark: class only where it picks a different token in dark mode.",
      "Then fix what email-contrast still reports at its location: pair each fill with its -foreground token, or give the dark block a value that reaches the ratio. Do not weaken the design to pass: keep the brand's colors and adjust the paired token.",
      "Compile every entry and render every example in light and dark mode; confirm the light render is unchanged apart from fixes. Resolve errors before requesting one saved version for the whole project, approved by the user; do not publish.",
    ].join("\n\n"),
  },
  "email-font-fallback": {
    summary: "A font stack names a project font without a generic fallback.",
    fix: "End the stack with sans-serif, serif or monospace.",
  },
  "email-font-family": {
    summary: "@font-face declares no font-family.",
    fix: "Add font-family.",
  },
  "email-font-src": {
    summary: "@font-face declares no usable url() src.",
    fix: "Add a url() pointing at a .woff2 file.",
  },
  "email-font-format": {
    summary: "@font-face uses a format other than WOFF2.",
    fix: "Convert the file to .woff2.",
  },
  "email-font-missing": {
    summary: "@font-face names a file the project does not hold.",
    fix: "Add the file; paths resolve from the stylesheet's directory.",
  },
  "email-external-asset": {
    summary:
      "An image points at another site's URL; a hotlinked image can disappear, be blocked, track recipients or slow the message.",
    fix: 'Add the image to the project and name it by its path, such as src="./assets/logo.png".',
  },
  "invalid-asset-base": {
    summary: "The asset base is not an https URL or a path.",
    fix: "Use an https URL, an absolute path, or a relative path.",
  },

  // Brand
  "brand-unavailable": {
    summary: "The build has no brand for a brand import, <brand-logo> or <brand-footer>.",
    fix: "Create or select the brand, or write components/brand-logo.html or components/brand-footer.html to show your own.",
  },
  "brand-import-conflict": {
    summary: "The project imports two different brands.",
    fix: "Import one brand specifier everywhere.",
  },

  // HTML and text entries
  "html-structure": {
    summary:
      "An HTML file has a tag, quote or comment that is not closed, a closing tag with nothing to close, or a document put together out of order.",
    fix: "Close each element, quote and comment where it ends. A whole email document is <!doctype html>, then <html> holding one <head> and one <body>.",
  },
  "binding-syntax": {
    summary: "A placeholder or directive holds something other than one input path.",
    fix: 'Write one dotted path, such as {{ order.number }} or data-bind-href="order.trackingUrl".',
  },
  "invalid-directive": {
    summary:
      "A data-each, data-key or data-bind directive is not written in a form the compiler reads.",
    fix: 'Write data-each="item in order.items", data-key="item.id" or data-bind-href="order.trackingUrl".',
  },
  "layout-unsupported": {
    summary:
      "A flex or grid layout that email cannot draw as a table, because its order, wrapping or sizes are not settled when the message is compiled.",
    fix: "Use a row, a column, or a grid with a number of equal columns, written in the order it is read.",
  },
  "layout-overlap": {
    summary: "A style that puts one thing on top of another, which mail clients do not do.",
    fix: "Place each thing in the flow, in its own row or column, or make what overlaps one image.",
  },
  "unsupported-head": {
    summary:
      "A document's <head> holds something no mail client honors: a script, a refresh, a remote stylesheet, or metadata of a web page.",
    fix: 'Remove it. An entry sets <title>, <meta name="preheader">, <link rel="stylesheet"> and <style>; the compiler writes the rest.',
  },
  "conditional-comment": {
    summary: "An Outlook conditional comment, which the compiled message leaves out.",
    fix: "Remove it; the compiler writes the Outlook markup its layouts and buttons need.",
  },
  "misplaced-metadata": {
    summary: "A title, meta or link element sits inside the content, or is not one a message uses.",
    fix: 'Keep <title>, <meta name="preheader">, <link rel="stylesheet"> and <style> in <head>, or at the top level of an email.html without one.',
  },
  "component-scope": {
    summary: "A component reads the input directly; it sees only the props it is given.",
    fix: "Read props.name in the component and pass data-bind-name where it is used.",
  },
  "unknown-prop": {
    summary: "A component is given an attribute it never reads.",
    fix: "Remove the attribute, correct its name, or read it as a prop in the component.",
  },
  "missing-prop": {
    summary: "A component is used without a prop it reads.",
    fix: "Add the attribute where the component is used.",
  },
  "invalid-slot": {
    summary: "A slot is missing, repeated, named, or written outside a component.",
    fix: "Keep one <slot></slot> in the component that takes content, and write content only where a component shows it.",
  },
  "unresolved-asset": {
    summary: "A relative URL names no asset in the project.",
    fix: "Correct the path; it resolves from the file that writes it.",
  },
  "unproven-binding": {
    summary: "No example shows the value a binding reads, so its type is assumed to be text.",
    fix: "Add the field to an example.",
  },
  "example-type-conflict": {
    summary: "Two examples give one field values of different types.",
    fix: "Use one type for the field in every example.",
  },
  "invalid-example": {
    summary: "An example file is not a JSON object.",
    fix: "Write one JSON object holding the input a send would carry.",
  },
  "invalid-inputs": {
    summary:
      "inputs.json says something of a field that it cannot say, or stands beside schema.json.",
    fix: "Describe a field with type, enum, optional, nullable, limits, properties and items, or write a complete schema.json in its place.",
  },
  "unread-input": {
    summary: "inputs.json describes a field that no message beside it reads.",
    fix: "Correct the name, or remove it.",
  },
  "unchecked-constraint": {
    summary:
      "A limit in schema.json counts or compares fields this message does not read, so its deliveries are not held to it.",
    fix: "State what must be there with required, or check the limit in the code that sends.",
  },
  "missing-input": {
    summary: "A delivery leaves out a field the message always shows.",
    fix: "Send the field, or show the content that reads it only when the field is there.",
  },
  "invalid-input": {
    summary: "A delivery sends a field in a type the message cannot show.",
    fix: "Send the type the examples use.",
  },

  // Preparation
  "prepare-missing": {
    summary: "A prepare.js has no `export function prepare`.",
    fix: "Export one function named prepare that takes the input and returns the values to show.",
  },
  "prepare-syntax": {
    summary: "A prepare.js uses JavaScript that cannot be turned into data operations.",
    fix: "Use the form the message names, or compute the value before the send and put it in the input.",
  },
  "prepare-value": {
    summary:
      "A preparation uses a value in a way it does not allow, such as text where it needs a list.",
    fix: "Check for the value first, or read the field that holds what the operation needs.",
  },
  "prepare-limit": {
    summary: "A preparation did more work, or made more data, than one message may.",
    fix: "Loop over the rows once, group with a Map, and return only what the message shows.",
  },

  // Client compatibility
  "email-component-degradation": {
    summary: "A component loses content or behavior when lowered to email.",
    fix: "Compare the email and web previews; provide an email-safe equivalent for content readers need.",
  },
  "caniemail/unknown-coverage": {
    summary: "A feature has no client-support data.",
    fix: "Verify it in the target clients.",
  },

  // Channels
  "invalid-attribute": {
    summary: "A channel component attribute has a value the channel does not accept.",
    fix: "Use one of the listed values.",
    channelOnly: true,
  },
  "unknown-attribute": {
    summary: "A channel component attribute the component does not have.",
    fix: "Use one of the listed attributes.",
    channelOnly: true,
  },
  "whatsapp-template-name": {
    summary: "A <wa-template> names its Meta template; the name comes from the template's id.",
    fix: "Remove `name` from <wa-template>.",
    upgrade: [
      "Remove the `name` attribute from every <wa-template> in the project. Samva registers each WhatsApp template with Meta under its id, with hyphens as underscores, so the attribute has no replacement. Change nothing else.",
      "If a written name differs from the name the id produces and the template is already registered with Meta under it, tell the user: keeping that Meta name means changing the template's id, which you do not do yourself.",
      "Compile each entry and render every example to confirm the WhatsApp output is otherwise unchanged. Resolve errors before requesting one saved version for the whole project, approved by the user; do not publish.",
    ].join("\n\n"),
    channelOnly: true,
  },
  "whatsapp-structure": {
    summary: "WhatsApp content sits outside the parts of <wa-template>.",
    fix: "Move it into <wa-body>.",
    channelOnly: true,
  },
  "whatsapp-body-required": {
    summary: "A WhatsApp template has no body.",
    fix: "Add <wa-body>…</wa-body>.",
    channelOnly: true,
  },
  "whatsapp-conditional": {
    summary: "A WhatsApp part branches or contains elements; Meta registers its text once.",
    fix: "Choose the wording in the payload, or write separate templates.",
    channelOnly: true,
  },
  "whatsapp-header-media": {
    summary: "A WhatsApp media header is not exactly one URL.",
    fix: "Write the URL as the only child: a literal or one binding.",
    channelOnly: true,
  },
  "whatsapp-header-variables": {
    summary: "A WhatsApp header text takes more than one variable.",
    fix: "Keep one binding in the header and move the rest to the body.",
    channelOnly: true,
  },
  "whatsapp-length": {
    summary: "A WhatsApp part exceeds Meta's length limit.",
    fix: "Shorten the text.",
    channelOnly: true,
  },
  "whatsapp-url-variable": {
    summary: "A WhatsApp button URL has a variable anywhere but at its end.",
    fix: 'Write the site literally and end with one variable: href="https://example.com/t/{{ order.trackingId }}".',
    channelOnly: true,
  },
  "whatsapp-button-text": {
    summary: "A WhatsApp button has no label or value between its tags.",
    fix: "Write the label or value as text between the tags.",
    channelOnly: true,
  },
  "whatsapp-button-limit": {
    summary: "The conditions can produce more buttons of a kind than Meta allows.",
    fix: "Remove buttons, or split the template.",
    channelOnly: true,
  },
  "whatsapp-button-order": {
    summary:
      "The quick replies and the other buttons of a WhatsApp message are not two groups, or an offer's copy code is not first.",
    fix: "Keep the quick replies together, before or after every other button.",
    channelOnly: true,
  },
  "whatsapp-button-variable": {
    summary: "A fixed label of a WhatsApp message holds a placeholder, which no send can fill.",
    fix: "Write the words, and move the placeholder to <wa-body>.",
    channelOnly: true,
  },
  "whatsapp-combination": {
    summary:
      "Two parts of a WhatsApp message cannot be registered together, or a form lacks a part it needs.",
    fix: "Keep the parts the form takes, or write a separate family.",
    channelOnly: true,
  },
  "whatsapp-category": {
    summary: "Meta accepts this WhatsApp form in another category alone.",
    fix: "Set the category Meta names, or remove the part.",
    channelOnly: true,
  },
  "whatsapp-variable-edge": {
    summary: "A WhatsApp body starts or ends with a placeholder, which Meta rejects.",
    fix: "Write words before the first placeholder and after the last.",
    channelOnly: true,
  },
  "whatsapp-variable-name": {
    summary: "A <wa-var> does not name one placeholder with one unused name.",
    fix: 'Write <wa-var name="first_name">{{ customer.firstName }}</wa-var> in a parameters="named" template.',
    channelOnly: true,
  },
  "whatsapp-header-markdown": {
    summary: "A WhatsApp text header holds a formatting character, which Meta forbids there.",
    fix: "Remove the character, or move the words to <wa-body>.",
    channelOnly: true,
  },
  "whatsapp-card-shape": {
    summary: "The cards of a WhatsApp carousel do not all have the same, permitted parts.",
    fix: "Give every card the same header kind, body and buttons, in the same order.",
    channelOnly: true,
  },
  "whatsapp-card-count": {
    summary: "A WhatsApp carousel has fewer than 2 or more than 10 cards.",
    fix: "Write 2 to 10 cards.",
    channelOnly: true,
  },
  "whatsapp-flow": {
    summary: "A <wa-flow> names a screen and an action that do not go together.",
    fix: 'Write screen="\u2026" for a navigate flow, and leave it out for data-exchange.',
    channelOnly: true,
  },
  "whatsapp-product": {
    summary: "A WhatsApp product, section or catalog reference is missing or out of place.",
    fix: "Name the product's content id with sku and, outside a <wa-section>, its catalog.",
    channelOnly: true,
  },
  "whatsapp-authentication-content": {
    summary:
      "A <wa-authentication> holds words or parts of its own; Meta writes the whole message.",
    fix: "Keep one <wa-otp> in it, and choose the rest with attributes.",
    channelOnly: true,
  },
  "whatsapp-authentication-code": {
    summary: "The code of a <wa-authentication> is not one placeholder.",
    fix: 'Write code="{{ code }}", and send the code as text.',
    channelOnly: true,
  },
  "whatsapp-otp-app": {
    summary: "The apps and terms of a <wa-otp> do not fit its type.",
    fix: "Add <wa-app> with a package and a signature to a one-tap or zero-tap button, and none to a copy-code one.",
    channelOnly: true,
  },
  "whatsapp-review-file": {
    summary: "whatsapp.review.json cannot supply the examples Meta reviews.",
    fix: "Write one JSON object shaped like the input, with codes and ids as text.",
    channelOnly: true,
  },
  "whatsapp-review-example": {
    summary: "Meta reviews an example of every variable, and the family submits none for this one.",
    fix: "Add the field to whatsapp.review.json beside the entry.",
    channelOnly: true,
  },
  "whatsapp-review-asset": {
    summary: "A media header has no review sample, or one that is not a file of its kind.",
    fix: 'Write sample="./assets/parcel.jpg" with a file of the header\'s type.',
    channelOnly: true,
  },
  "whatsapp-unverified": {
    summary: "Meta's documentation does not settle whether a template may do this.",
    fix: "Test it on one account before relying on it, or use a documented form.",
    channelOnly: true,
  },
  "whatsapp-unsupported": {
    summary: "Meta offers this, and SML cannot yet write it faithfully.",
    fix: "Use a supported form; the reference lists each deferral with its reason.",
    channelOnly: true,
  },
});

/** Whether a diagnostic identifier selects an agent-driven format upgrade. */
export const hasUpgradeRecipe = (code: string): boolean =>
  Object.entries(DIAGNOSTIC_CODES).some(
    ([identifier, spec]) => identifier === code && "upgrade" in spec,
  );

export type DiagnosticCode = keyof typeof DIAGNOSTIC_CODES;

/** Families whose code carries a suffix chosen at run time. */
export const DIAGNOSTIC_CODE_FAMILIES = {
  "caniemail/": {
    summary:
      "A CSS property, HTML element or attribute that a target email client ignores or partly supports (from the caniemail.com data), reported as caniemail/<feature>.",
    fix: "Use the alternative the message names, such as an email component instead of display: flex.",
  },
} as const satisfies Record<string, DiagnosticCodeSpec>;
