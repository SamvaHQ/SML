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
    summary: "A newsletter issue layout does not declare only an email channel.",
    fix: "Use an email-only defineTemplate layout with one IssueContent slot.",
  },
  "issue-slot": {
    summary:
      "An issue directive is invalid, or a layout does not contain exactly one unconditional content slot.",
    fix: "Import IssueContent, IssueTitle or IssueDate from @samva/markup/email in an issue layout; use documented literal props, no children, and place directives outside loops and conditions with exactly one IssueContent.",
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
  "no-template": {
    summary: "The entry does not default-export a template.",
    fix: "Default-export defineTemplate({ ... }) imported from @samva/markup.",
  },
  "legacy-definition": {
    summary: "The entry default-exports something other than defineTemplate.",
    fix: 'Import { defineTemplate } from "@samva/markup" and default-export defineTemplate({ ... }).',
    upgrade: [
      'Read the entry and its imports without executing them. For a default-exported defineEmail definition, import defineTemplate from "@samva/markup" and replace the definition call.',
      "Preserve the entry path, template id, schema, named fixtures, content, design, bindings, conditions, project partials, assets, theme and brand imports. Replace render(input) returning { subject, preheader?, body } with email: { subject: (input) => ..., preheader: (input) => ..., body: (input) => ... }, retaining its parameter bindings and each returned expression; omit preheader when absent.",
      "Inline module constants only when they are literal strings, numbers or booleans and their bindings are unambiguous; never substitute a fixture value for an input binding. Keep each channel function a single static-profile expression, and keep subject and preheader off <Email>.",
      "Helper calls, `Math.*`, general arithmetic, render statements, spreads, computed properties and runtime clock or seed have no direct conversion. Rewrite with static-profile bindings, conditions, .map, .filter, project partials or `fmt.*` where equivalent; arithmetic is allowed only in formatter arguments and conditions. Otherwise compute the value in the sender, declare a payload field in the schema and every fixture, and explain the required sender change. Never guess time, randomness or computed data.",
      "Explicit text has no email-channel field: plain text is derived from the body. If deriving it changes intended content, or another construct cannot be preserved, explain the tradeoff and ask rather than silently discard it. Do not drop fixtures, weaken validation or hide diagnostics.",
      "Convert every affected entry in the project at its existing path, including emails/ entries. Compile each entry, render every declared fixture and inspect the affected output. Resolve errors before requesting one saved version for the whole project, approved by the user; do not publish.",
    ].join("\n\n"),
  },
  "dynamic-definition": {
    summary: "A definition field is spread or computed instead of written out.",
    fix: "Write each field as name: value.",
  },
  "invalid-template-id": {
    summary: "The template id is not a lowercase kebab-case string literal.",
    fix: 'Write id: "order-shipped".',
  },
  "missing-schema": {
    summary: "The template declares no input schema.",
    fix: "Add schema: jsonSchema<Input>({ ... }).",
  },
  "schema-not-static": {
    summary: "The schema cannot be read without running code.",
    fix: "Write the schema as a literal jsonSchema<Input>({ type: 'object', ... }).",
  },
  "invalid-schema": {
    summary: "The schema uses JSON Schema keywords the compiler cannot validate against.",
    fix: "Use only the JSON Schema keywords the package README lists.",
  },
  "missing-fixtures": {
    summary: "The template declares no fixtures.",
    fix: "Add fixtures: { default: { ... } } with at least one valid payload.",
  },
  "fixtures-not-static": {
    summary: "A fixture is computed instead of written as data.",
    fix: "Write each fixture as a literal object; an imported asset is allowed.",
  },
  "invalid-fixture-name": {
    summary: "A fixture key is not a single path segment.",
    fix: "Use letters, digits, '.', '_' and '-', starting with a letter or digit.",
  },
  "fixture-invalid": {
    summary: "A fixture does not match the schema.",
    fix: "Change the fixture, or the schema, so every fixture is a payload a send could carry.",
  },
  "missing-translation": {
    summary: "A message reads a string its locale file does not have.",
    fix: "Add the string to locales/<locale>.json. Another language stands in only where that file names a fallback, and never in a WhatsApp template.",
  },
  "invalid-locale": {
    summary: "A template's language, or a file in locales/, is not written as one.",
    fix: 'Write locale: "en-US" in a TSX template, and { "strings": { … } } in locales/en.json.',
  },
  "no-channel": {
    summary: "The template declares no channel body.",
    fix: "Add an email body.",
  },
  "invalid-channel": {
    summary: "A channel field is not shaped as the channel requires.",
    fix: "Write email: { subject, preheader?, body } with each a function of the input.",
  },
  "not-a-function": {
    summary: "A channel field is not a function of the input.",
    fix: "Write (input) => ... in place or declare the function in the project.",
  },
  "missing-subject": {
    summary: "The email channel has no subject.",
    fix: "Add subject: (input) => ....",
  },
  "missing-body": {
    summary: "The email channel has no body.",
    fix: "Add body: (input) => (<Email>...</Email>).",
  },
  "multiple-roots": {
    summary: "The body renders nothing or more than one root.",
    fix: "Wrap the body in a single element such as <Email>.",
  },
  "preheader-without-shell": {
    summary: "A preheader is set but the body has no <Email> shell to hold it.",
    fix: "Wrap the body in <Email>.",
  },
  "wrong-channel": {
    summary: "A channel body does not return its own channel component.",
    fix: "Return one element imported from the channel package.",
    channelOnly: true,
  },

  // Project
  "syntax-error": {
    summary: "A project file does not parse as TSX.",
    fix: "Fix the syntax at the reported location.",
  },
  "non-project-import": {
    summary: "The file imports something other than @samva/markup or a project file.",
    fix: "Remove the import, or copy the code you need into a project file.",
  },
  "moved-import": {
    summary: "The file imports an @samva/markup entry that moved.",
    fix: 'Import email components from "@samva/markup/email".',
    upgrade: [
      'Replace every import from "@samva/markup/email/components" with "@samva/markup/email" in every project file, templates and partials alike. The imported names are unchanged; change only the specifier.',
      "Compile each entry and render every declared fixture to confirm the output is unchanged. Resolve errors before requesting one saved version for the whole project, approved by the user; do not publish.",
    ].join("\n\n"),
  },
  "unresolved-import": {
    summary: "An import names no file in the project.",
    fix: "Check the path and the file extension.",
  },
  "recursive-partial": {
    summary: "A partial renders itself; partials are inlined at compile time.",
    fix: "Flatten the recursion, or repeat the structure with .map.",
  },
  "nesting-limit": {
    summary: "The template nests deeper than the compiler reads.",
    fix: "Flatten the structure.",
  },

  // Static profile
  "dynamic-expression": {
    summary:
      "An expression outside the static profile: a call other than fmt.* and .map, a computed value, or a spread.",
    fix: "Compute the value where the message is sent and bind it from the payload.",
  },
  "statement-in-body": {
    summary: "A body contains a statement (const, if, a loop); a body is one expression.",
    fix: "Use cond && <X />, cond ? <A /> : <B /> and .map, or send the computed value in the payload.",
  },
  "unsupported-pattern": {
    summary: "A parameter pattern or default value the profile cannot bind.",
    fix: "Use plain names or destructuring without defaults; declare the field required or guard it.",
  },
  "hook-call": {
    summary: "A hook was called; templates have no state, effects or context.",
    fix: "Read the input through the function's parameter and send anything else in the payload.",
  },
  "unknown-formatter": {
    summary: "fmt.<name> is not a formatter.",
    fix: "Use fmt.money, number, date, time, plural or list.",
  },
  "formatter-arguments": {
    summary: "A formatter got the wrong number of arguments.",
    fix: "Match the formatter's signature in the contract.",
  },
  "reserved-character": {
    summary: "Text contains a private-use character the compiler reserves.",
    fix: "Remove the characters U+E000 to U+E003.",
  },
  "reserved-url": {
    summary: "A URL is the unsubscribe placeholder only BrandFooter can write.",
    fix: "Render <BrandFooter /> instead.",
  },
  "reserved-attribute": {
    summary: "An attribute is written only by a brand component.",
    fix: "Render BrandFooter from the brand import instead of marking an element as the footer.",
  },
  "dynamic-class": {
    summary: "A class name is built at run time, and Tailwind cannot see it.",
    fix: 'Write classes literally, or choose between literal lists: input.vip ? "bg-amber-100" : "bg-white".',
  },
  "too-many-class-variants": {
    summary: "A class list chooses between more literal lists than the compiler resolves.",
    fix: "Split the choice into fewer conditions, or move part of it to a partial.",
  },
  "invalid-style": {
    summary: "A style prop is not a static property object.",
    fix: 'Write style={{ backgroundColor: "#fff" }} with literal values, or use classes.',
  },

  // Bindings
  "unknown-field": {
    summary: "A binding names a field the schema does not declare.",
    fix: "Add the field to the schema, or bind a field it declares (the message suggests the nearest).",
  },
  "unguarded-optional": {
    summary:
      "An optional field is read outside a guard, so a send without it would render a blank.",
    fix: "Guard it with {input.field && ...}, or make the field required.",
  },
  "invalid-binding-type": {
    summary: "A binding has the wrong type for where it is used.",
    fix: "Bind a field of the type the position needs, or send it in that type.",
  },

  // Components and elements
  "unknown-component": {
    summary: "A component the profile cannot read.",
    fix: "Import components from @samva/markup/email, the brand import, or the project.",
  },
  "dynamic-numeric-prop": {
    summary: "A prop that sizes layout at compile time is not a number literal.",
    fix: "Write the number literally, for example height={44}.",
  },
  "button-dynamic-label": {
    summary: "A Button label is read at render time, so classic Outlook cannot size it.",
    fix: "Give the button a width: <Button width={200}>.",
  },
  "invalid-columns-each": {
    summary: "<Columns each> is not a list from the input.",
    fix: "Write each={input.items} with a callback returning <Column>.",
  },
  "invalid-columns-per": {
    summary: "<Columns per> is not a positive integer literal.",
    fix: "Write per={2}.",
  },
  "invalid-columns-gap": {
    summary:
      "<Columns gap> is set on a Columns whose cells are repeated with each or rendered conditionally.",
    fix: "Write each Column out unconditionally, or pad the cells instead of using gap.",
  },
  "invalid-columns-stack": {
    summary: "<Columns stack> is not a true or false literal.",
    fix: "Write stack={false}, or leave it out to stack on narrow screens.",
  },
  "invalid-button-number": {
    summary: "A Button size prop is not a finite number.",
    fix: "Pass a finite number.",
  },
  "invalid-number-prop": {
    summary: "A primitive's numeric prop, such as <Email gutter>, is not a finite number in range.",
    fix: "Pass a finite number the message allows, for example gutter={16}.",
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
    summary: "An attribute value is not a string or number, or contains control characters.",
    fix: "Pass plain text.",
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
  "dangerous-html": {
    summary: "dangerouslySetInnerHTML; there is no raw-HTML escape hatch.",
    fix: "Write the markup as JSX.",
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
    summary: "A style property name is not a CSS property.",
    fix: "Write camelCase (backgroundColor) or a custom property (--brand).",
  },
  "invalid-style-value": {
    summary: "A style value is not a string or number.",
    fix: "Pass a string or number.",
  },
  "unsafe-style-value": {
    summary: "A style value contains CSS that could break out of its declaration.",
    fix: "Remove the offending characters.",
  },
  "missing-head": {
    summary: "Styles that cannot be inlined need a <head> to live in.",
    fix: "Wrap the message in <Email>, or write those declarations inline.",
  },
  "invalid-subject": {
    summary: "The subject is not one line of text.",
    fix: "Return a single-line string.",
  },
  "invalid-preheader": {
    summary: "The preheader is not a string.",
    fix: "Return a string.",
  },
  "invalid-text": {
    summary: "The plain-text body is not a string.",
    fix: "Return a string.",
  },
  "button-outlook-fallback": {
    summary: "Classic Outlook needs a height and a plain string label to draw the button.",
    fix: "Give <Button> a height and a string label.",
  },

  // Styles and fonts
  "unmatched-class": {
    summary: "A class produced no styles.",
    fix: "Use a class the theme or Tailwind defines, or write the style inline.",
  },
  "tailwind-dynamic-class": {
    summary: "A class list is assembled at run time.",
    fix: "Write the classes literally.",
  },
  "css-parse-error": {
    summary: "A stylesheet does not parse.",
    fix: "Fix the CSS at the reported location.",
  },
  "css-import-unresolved": {
    summary: "A stylesheet @import cannot be resolved.",
    fix: "Import the stylesheet from the template module, or use the theme.css layers.",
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
      "Move each --color-<name>-dark value into @media (prefers-color-scheme: dark) { @theme { --color-<name>: <value>; } } under the renamed token, and delete the -dark tokens. In every template and partial, rename the utilities to match (bg-surface to bg-card, text-muted to text-muted-foreground, and so on) and delete each dark:…-dark class whose token now has a dark value; keep a dark: class only where it picks a different token in dark mode.",
      "Then fix what email-contrast still reports at its location: pair each fill with its -foreground token, or give the dark block a value that reaches the ratio. Do not weaken the design to pass: keep the brand's colors and adjust the paired token.",
      "Compile every entry and render every fixture in light and dark mode; confirm the light render is unchanged apart from fixes. Resolve errors before requesting one saved version for the whole project, approved by the user; do not publish.",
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
    fix: "Add the image to the project's files and import it (import logo from './logo.png'), then use the import as the src.",
  },
  "invalid-asset-base": {
    summary: "The asset base is not an https URL or a path.",
    fix: "Use an https URL, an absolute path, or a relative path.",
  },

  // Brand
  "brand-unavailable": {
    summary: "The build has no brand to resolve a brand import.",
    fix: "Create or select the brand the import names.",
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
    fix: "Keep one <slot></slot> in the component that takes content.",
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
  "sms-markup": {
    summary: "An SMS body contains an element; SMS is plain text.",
    fix: "Write text and bindings, with a newline for a line break.",
    channelOnly: true,
  },
  "whatsapp-template-name": {
    summary: "A <WhatsApp> names its Meta template; the name comes from the template's handle.",
    fix: "Remove `name` from <WhatsApp>.",
    upgrade: [
      "Remove the `name` attribute from every <WhatsApp> element in the project, templates and partials alike. Samva registers each WhatsApp template with Meta under its handle, with hyphens as underscores, so the attribute has no replacement. Change nothing else.",
      "If an authored name differs from the name the handle produces and the template is already registered with Meta under it, tell the user: keeping that Meta name means renaming the template's handle, which you do not do yourself.",
      "Compile each entry and render every declared fixture to confirm the WhatsApp output is otherwise unchanged. Resolve errors before requesting one saved version for the whole project, approved by the user; do not publish.",
    ].join("\n\n"),
    channelOnly: true,
  },
  "whatsapp-structure": {
    summary: "WhatsApp content sits outside Header, Body, Footer or Buttons.",
    fix: "Move it into <WhatsApp.Body>.",
    channelOnly: true,
  },
  "whatsapp-body-required": {
    summary: "A WhatsApp template has no body.",
    fix: "Add <WhatsApp.Body>...</WhatsApp.Body>.",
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
