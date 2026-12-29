# @samva/markup

Type-safe authoring and compilation primitives for Samva email, SMS, and WhatsApp templates. Use it
directly for TSX or HTML templates or together with `@samva/vite` for the visual editor and project build.

## For coding agents

- **SML** is the name of this toolkit, not a second syntax. An email is a TSX file that
  default-exports `defineTemplate`, written in the static profile (ordinary JSX, HTML, and Tailwind
  classes read without running). Compiling it produces the **compiled template**, the JSON description that
  previews and sends render. In a project whose root holds `sml.json`, a message is HTML and text files
  instead, one for each channel; see [HTML and text entries](#html-and-text-entries).
- The package ships the `sml` skill at `skills/sml/SKILL.md`; it routes you through write, check,
  render, look, and repair. `AGENTS.md` and `contract.json` ship alongside it.
- Run `sml check --json` in an HTML project, or `samva templates check --json` in a TSX one, after
  every edit for diagnostics with `file:line:column` and a fix for each.

## Install

```sh
npm install --save-dev @samva/markup
```

Configure TypeScript with `jsx: "react-jsx"` and `jsxImportSource: "@samva/markup/email"`. A
template is one `.tsx` file that default-exports `defineTemplate`:

```tsx
import { defineTemplate } from "@samva/markup";
import { Button, Email, Section } from "@samva/markup/email";
import { fmt } from "@samva/markup/fmt";
import { jsonSchema } from "@samva/markup/input-schema";

import { OrderRow } from "../partials/order-row";

export default defineTemplate({
  id: "order-shipped",
  schema: jsonSchema<{
    name: string;
    orderId: string;
    currency: string;
    total: number;
    items: { title: string; qty: number; price: number }[];
    trackingUrl?: string;
  }>({
    type: "object",
    properties: {
      name: { type: "string" },
      orderId: { type: "string" },
      currency: { type: "string" },
      total: { type: "number" },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            qty: { type: "number" },
            price: { type: "number" },
          },
          required: ["title", "qty", "price"],
          additionalProperties: false,
        },
      },
      trackingUrl: { type: "string" },
    },
    required: ["name", "orderId", "currency", "total", "items"],
    additionalProperties: false,
  }),
  fixtures: {
    default: {
      name: "Ada",
      orderId: "A-1042",
      currency: "USD",
      total: 84,
      items: [{ title: "Linen shirt", qty: 2, price: 42 }],
      trackingUrl: "https://track.example.com/A-1042",
    },
    "no-tracking": {
      name: "Ada",
      orderId: "A-1042",
      currency: "USD",
      total: 84,
      items: [{ title: "Linen shirt", qty: 2, price: 42 }],
    },
  },
  email: {
    subject: (input) => `Order ${input.orderId} is on its way`,
    preheader: (input) => `${input.items.length} items, ${fmt.money(input.total, input.currency)}`,
    body: (input) => (
      <Email>
        <Section className="px-8 py-6">
          <h1 className="text-2xl font-semibold">Hi {input.name}, it shipped.</h1>
          {input.items.map((item) => (
            <OrderRow item={item} currency={input.currency} />
          ))}
          <p className="mt-4 font-medium">Total {fmt.money(input.total, input.currency)}</p>
          {input.trackingUrl && (
            <Button href={input.trackingUrl} width={200} height={44}>
              Track package
            </Button>
          )}
        </Section>
      </Email>
    ),
  },
});
```

A template is read, not run. `@samva/markup/compiler` parses the file and the project files it
imports without evaluating them, checks every binding against the schema, resolves Tailwind and CSS
against the markup, and produces a semantic document: JSON, versioned (`"sml": 2`), carrying
components, block and inline content, bindings, conditions, loops, formatters, and source positions.
`@samva/markup/render` lowers that document to the requested target against an input. Rendering is
pure, with no authored code or external I/O at send time.

```ts
import { compileTemplate } from "@samva/markup/compiler";
import { render } from "@samva/markup/render";

const compiled = await compileTemplate({
  files, // the project's files by path; binary files become content-addressed assets
  entry: "templates/order-shipped.tsx",
  assetBase: "https://assets.example.com",
  tailwind: { css: files["theme.css"] },
});
if (compiled.template === undefined) throw new Error(compiled.diagnostics.map(String).join("\n"));

const { subject, preheader, html, text } = render(compiled.template, compiled.fixtures.default, {
  target: "email",
  locale: "en-US",
  timeZone: "UTC",
});
```

Every email template also has a web target. It returns the page body and hints for the host's page
shell; the host owns the document head, canonical URL, indexing, and access control.

```ts
const page = render(compiled.template, compiled.fixtures.default, { target: "web" });
// page.html is semantic HTML; page.headHints carries the styles and document hints.
```

Web renders retain the template background by default. A publication shell that supplies its own
page background can omit the generated root background:

```ts
const page = render(template, input, { target: "web", rootBackground: "transparent" });
```

This omits the web root's default `--color-background` fill. Authored background styles, nested
components, theme tokens, and email rendering are unchanged. `rootBackground: "template"` is the
default.

Email lowering preserves email layout, Outlook fallbacks, subject, preheader, and plain text.
Web lowering uses semantic elements and supplies styles separately from the HTML body. Both read
the same authored components and source positions. `COMPONENT_DEGRADATIONS` from
`@samva/markup/compatibility` declares what each component loses in email.
`templateEmailDegradations(compiled.template)` locates those declarations in the authored source;
`checkCompatibility` reports content degradations alongside client HTML findings. A `same`
declaration records that content is preserved and adds no finding.

### The static profile

The profile is the subset of TSX the compiler reads without running it: the forms an agent already
writes for React. Anything else is a compile error that names the fix.

| Form                | Example                                                                  |
| ------------------- | ------------------------------------------------------------------------ |
| Text binding        | `{input.name}`                                                           |
| Attribute binding   | `href={input.trackingUrl}`                                               |
| Template string     | `` `Order ${input.orderId}` ``                                           |
| Conditional         | `{input.trackingUrl && <Button … />}`                                    |
| Either/or           | `{input.vip ? <Gold /> : <Standard />}`                                  |
| Conditions          | `===`, `!==`, `<`, `>`, `<=`, `>=`, `!`, `&&`, `\|\|`, `.length`         |
| Loop                | `{input.items.map((item, i) => <Row … />)}`                              |
| Filter              | `input.steps.filter((step) => step.done).map(…)`, `.filter(…).length`    |
| Grid                | `<Columns each={input.deals} per={2}>{(deal) => <Column … />}</Columns>` |
| Formatter           | `fmt.money(input.total, input.currency)`                                 |
| Partial             | `<OrderRow item={item} />`, with props and `children`                    |
| Conditional class   | `className={input.vip ? "bg-amber-100" : "bg-white"}`                    |
| Destructured params | `body: ({ name, items }) => …`                                           |
| Arithmetic          | `item.price * item.qty`, inside a formatter argument or a condition      |

A `.filter` callback takes the item and one condition from the same grammar as `&&` and `?:`; it
chains before `.map(...)` or `.length`. `<Columns each per>` lays a list out in rows of `per` cells
(one row without `per`): the child is a function from an item, and its index within the row, to a
`Column`. A `Column` that states no `width` takes an equal share of the row, whole percent rounded
down, and a last row with fewer items keeps that share, so it leaves empty space instead of
stretching. Both lower to a loop in the compiled template, so nothing is computed at send time.

Rejected, each with its own diagnostic: calls other than `fmt.*` and `.map` (`dynamic-expression`),
statements in a body (`statement-in-body`), imports other than `@samva/markup` and project files
(`non-project-import`), event handlers, hooks and `dangerouslySetInnerHTML`, class names built at
run time (`dynamic-class`), and recursion (`recursive-partial`). There is no escape hatch: logic the
profile cannot express is computed by the caller and sent in the payload.

Each diagnostic has a stable `code`, the exact `file:line:column`, a one-sentence `message` and a
`fix`. `unknown-field` names the field and suggests the nearest one, `unguarded-optional` marks an
optional field read outside a guard, and `fixture-invalid` names the fixture that no longer matches
the schema.

Only `@samva/markup` and files inside the project can be imported, so a project has no other
dependency to install. A fixture is data: a literal, or constants and imported assets assembled from
literals.

### Formatters

`@samva/markup/fmt` is the only set of functions a body may call. Each one is deterministic `Intl`
with the locale and time zone the render supplies; the template's `locale` is the default and an
explicit argument overrides it.

| Formatter                              | Example                                            | Output        |
| -------------------------------------- | -------------------------------------------------- | ------------- |
| `fmt.money(amount, currency, locale?)` | `fmt.money(84, "EUR", "de")`                       | 84,00 €       |
| `fmt.number(n, options?, locale?)`     | `fmt.number(1234.5, { maximumFractionDigits: 0 })` | 1,235         |
| `fmt.date(iso, style?, locale?)`       | `fmt.date(input.shippedAt, "medium")`              | Sep 29, 2026  |
| `fmt.time(iso, style?, locale?)`       | `fmt.time(input.slot, "short")`                    | 3:30 PM       |
| `fmt.plural(n, forms, locale?)`        | `fmt.plural(n, { one: "item", other: "items" })`   | items         |
| `fmt.list(values, locale?)`            | `fmt.list(["Ada", "Grace"])`                       | Ada and Grace |

### Channels

One template carries one schema and a body for each channel it supports. `@samva/markup/sms` and
`@samva/markup/whatsapp` export the channel components (`Sms`; `WhatsApp` with `WhatsApp.Header`,
`.Body`, `.Footer`, `.Buttons`, `.UrlButton`, `.QuickReplyButton`, `.PhoneButton` and
`.CopyCodeButton` and `.FlowButton`). Their names are distinct per channel, so a wrong prop fails in the type checker.
A WhatsApp binding compiles to a bind node in the compiled template, from which Meta's positional
`{{1}}` placeholders and their values are derived when the template is registered; a conditional in
a WhatsApp text part is refused because Meta templates cannot branch. The platform gates these
channels.

### Explicit template inputs

`@samva/markup` exports `defineTemplate` and `TemplateInput`.
The schema must implement Standard **JSON Schema** v1; a validator-only Standard Schema is
insufficient. `Schema.toStandardJSONSchemaV1` (Effect) and Zod 4 schemas support caller-input
inference, including named fixtures. `TemplateInput<typeof template>` extracts the caller type.
Rendering receives input unchanged.

The portable profile uses JSON Schema 2020-12. Supported validation keywords are `type`, `enum`,
`const`, `required`, numeric bounds and `multipleOf`, string lengths and `pattern`, object/array
size bounds, `uniqueItems`, `properties`, `patternProperties`, `additionalProperties`,
`dependentSchemas`, `propertyNames`, `items`, `prefixItems`, `contains`, `allOf`, `anyOf`, `oneOf`,
`not`, `if`, `then`, `else`, `$defs`, and local JSON Pointer `$ref`. Boolean schemas are supported.
Remote references, alternative dialects, `$id`, dynamic references, `format`, and unknown keywords
fail. Regex constraints use the validator's Unicode JavaScript regular-expression semantics.

`title`, `description`, `default`, `examples`, `deprecated`, `readOnly`, `writeOnly`, and `$comment`
are annotations retained in the complete schema but excluded from `validationIdentity`. Defaults
are never inserted, values are never coerced, and extra properties are never removed. Identity
sorts schema object keys; it is a canonical document, not a semantic-equivalence proof.

Converters must export portable input and output schemas with equal validation documents.
Transforms that cannot export output, differing input/output documents, and non-JSON exports fail.
Custom library refinements are not portable merely because their validator works: converters must
reject unsupported refinements instead of silently dropping them. This interface cannot detect an
arbitrary dishonest or lossy converter. The tested Effect and Zod fixtures cover structural nested
objects, arrays, primitive constraints, and rejection of nonportable exports.

The pinned Zod/Effect adapter rejects lazy/suspended schema nodes before executing their getters;
author recursive contracts directly using local JSON Schema references. Custom predicate metadata
is checked for these vendors, but a converter-supplied JSON Schema constraint remains its contract.

### Authoring with an agent

The package ships what an agent needs without any other source. `AGENTS.md` opens with the model:
a template is TSX in the static profile that compiles to a compiled template, and nothing runs at send time.
`@samva/markup/contract.json` lists the components with their props, the profile's forms, the
formatters, the HTML elements and every diagnostic code with its fix; it is generated from the
compiler, so it matches the version you installed. `skills/sml/SKILL.md` is the `sml` skill: it
routes an agent through write, check, render, look and repair. Run `sml check --json` in an HTML
project, or `samva templates check --json` in a TSX one, for diagnostics an agent can apply.

### Previewing a render

`previewEmail(template, input)` from `@samva/markup/edit` renders a fixture the way `render` does
and stamps `data-samva-instance` on every element. Its `selections` map each stamped element to the
line and column of the JSX that produced it, so an editor can select an element on the canvas and
edit the source at that span. A delivered message never carries the attribute. `previewPage` does the
same for the web page a template renders as.

For an HTML entry, pass the compile's `trace` to both. `elementValues(trace, selection, files)` then
says what one element shows: each literal, link, image and input value, with the file and range that
owns it and, in a repeated row, the exact input path of that row. `fieldValues(trace, "subject")` does
it for a part outside the body. `valueReplacement` writes a literal where its author wrote it, and
`jsonReplacement(source, "order.items.0.name", text)` changes one value of an example and keeps its
type. Both return a replacement for `editProject`, or `null` when the value is not one they can write.

Portable validation uses `@cfworker/json-schema` without runtime code generation. The
2020-12 meta-schema is checked at every supported schema position, and the explicit profile rejects
keywords outside its contract before interpretation. The dialect ships inside the package as the
vendored files under `src/json-schema/2020-12`, so no validator generator is invoked in a loaded
template.

## HTML and text entries

`compileTemplate` also reads a message written without TSX. An entry named `email.html`,
`whatsapp.html` or `sms.txt` is one channel, and compiles to the same compiled template a TSX entry
does:

```html
<title>Order {{ order.number }} has shipped</title>
<meta name="preheader" content="Follow your delivery" />

<brand-email>
  <p data-if="customer.firstName">Thanks, {{ customer.firstName }}.</p>
  <table>
    <tbody>
      <tr data-each="item in order.items" data-key="item.id">
        <td>{{ item.name }}</td>
        <td>{{ item.price }}</td>
      </tr>
    </tbody>
  </table>
  <primary-button data-bind-href="order.trackingUrl">Track order</primary-button>
</brand-email>
```

| Form                                 | Meaning                                                            |
| ------------------------------------ | ------------------------------------------------------------------ |
| `{{ order.number }}`                 | A value of the input, escaped where it is written                  |
| `data-bind-href="order.trackingUrl"` | A whole attribute, or a component's prop, read from the input      |
| `data-if="customer.firstName"`       | The element is there only when the field has a value               |
| `data-each="item in order.items"`    | The element once per row, in the order of the input                |
| `data-key="item.id"`                 | The field that tells rows apart when the input is reordered        |
| `<primary-button>`                   | `components/primary-button.html`; the name always has a hyphen     |
| `props.href`                         | What the caller of a component passed; a component reads only that |
| `<slot></slot>`                      | Where a component shows the content its caller wrote               |

A path is all an expression can be: a price, a date or a plural arrives as the text to show, or comes
from `prepare.js`. A script, an event handler, or any element or attribute an email cannot carry is
a diagnostic with its range.

`sms.txt` is the message itself with placeholders.

A message needs no schema. A field shown without a `data-if` is required, and
`examples/<name>.json` beside the entry supplies the fixtures and each field's type. An example that
lacks a required field is an error for that example alone. A `data-if` proves only the path it names:
`data-if="view.hasNote"` does not make a place that shows `order.note` safe. `inputs.json` adds what
the examples cannot show.

### Documents, styles and layout

`email.html` is a fragment, as above, or a whole document. `<html lang dir>`, `<title>`,
`<meta name="preheader">`, `<style>`, a `<link rel="stylesheet">` to a `.css` file of the project, and
the class and styles of `<body>` are kept; the compiler writes the rest of the document. A component can
hold a `<style>` too. A script, a remote stylesheet or font and `<base>` are errors.

Mail clients do not agree on flex and grid, so an email shows them as tables, resolved from the
project's CSS when it compiles. The web render keeps the CSS as written.

| Written                                          | In email                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `display: flex` in a row, with `gap`             | A table row with sized images                                                                                                                                                                                                                                                                                                                    |
| The same row on a phone                          | It stacks when its phone styles stack it, when the phone has another number of columns, or when nothing keeps it a row: growing or shared widths, `nowrap`, or short content. A row whose words and pictures need more than a 320 px phone has stacks too, unless `flex-nowrap` holds it                                                         |
| `flex-wrap: wrap`                                | One table row per line, when the lines follow from percentages, `calc(50% - 8px)`, a basis, `min-width` or pixels in a container of a fixed greatest width. A few short pieces that fit a phone stay on one line. Otherwise blocks side by side, which Outlook on Windows stacks, and the gap also stands below the last line, which is a `loss` |
| `justify-content`, `align-items`, `margin: auto` | The place of the cells, mirrored for `dir="rtl"`; free space becomes empty cells                                                                                                                                                                                                                                                                 |
| `height` or `min-height` with centered content   | A cell of that height                                                                                                                                                                                                                                                                                                                            |
| `flex-direction: column` with `gap`              | A table of one column, or ordinary blocks when no gap, margin or alignment needs one                                                                                                                                                                                                                                                             |
| `display: grid` with fixed or equal columns      | A table, one row per line; `col-span-*` spans the columns the grid names                                                                                                                                                                                                                                                                         |
| A gradient                                       | The gradient over a solid color                                                                                                                                                                                                                                                                                                                  |
| A padded, filled link                            | A button that keeps its space in Outlook                                                                                                                                                                                                                                                                                                         |

Widths of text are estimated from the words in the source, because no mail client's font is known, so
a row can be a few pixels off and a long text can break one word earlier or later than on the web. A
word wider than its column, a share of a container that is as wide as its content, and columns too
wide for a phone are each a `loss`. What the input holds is unknown when the message compiles and
counts as no width: give it a width of its own or let it grow where its place matters, and
`min-width: 0` with `overflow-wrap: anywhere` (`min-w-0 wrap-anywhere`) where a name, code or address
may be longer than its line.

`position: absolute`, `order`, a reversed column, a row only a phone reverses, a cell
placed on a grid line or spanning columns its grid does not have, and growing items whose lines
depend on the width are errors with another way to write them. `display: flex` on a link or a
paragraph places its text; pieces spread apart need a `<div>`. The result's `adaptations` lists each
change: a `fallback` keeps the meaning, a `loss` leaves something out, and `unknown` depends on the
client. It comes from the CSS, not from a test in an inbox.

Styles for a width or for dark mode, and selectors such as `:first-child` and `>`, are settled against
the whole stylesheet when the message compiles, so they hold in the tables too. One that depends on
what the input repeats or leaves out stays with the client, and is a `loss` where a cell ends it.

### prepare.js

`prepare.js` beside the entries groups, sorts, counts and formats:

```js
export function prepare({ order }) {
  const parcels = Map.groupBy(order.items, (item) => item.shipment);
  const shipments = [];
  for (const [id, rows] of parcels) {
    const visible = rows.slice(0, 3);
    shipments.push({ id, visible, more: rows.length - visible.length });
  }
  return { shipments };
}
```

A message reads the result as `view`: `data-each="group in view.shipments"`. The function is
ordinary synchronous JavaScript, and it is never run. The compiler reads it and writes the same work
as data operations into the compiled template, which `render` carries out within fixed limits. What
it cannot translate is an error at that place. `reference.md`, under "prepare.js", lists every
supported form and what to write instead of the others. A row made from one input row keeps its
identity: `row.input` of a selection in `previewEmail` names that row, wherever the preparation
moved it. A group, a total or a row made from several has none.

Each message carries only the part of the preparation it reads. When the SMS shows `view.count` and
only the email shows `view.total`, what `total` reads is not asked of an SMS, its formatting cannot
stop one, and a change to it leaves the SMS's contract as it was. A kept value keeps all it depends
on: the changes to a list under any name, the loop those are in, and a `return`, `break`, `continue`
or condition that decides whether they happen. So an early `return` that gives other values makes
its condition part of every message that reads one of them; compute what one message needs after
the values they share, or without leaving early. An expression that holds a needed change, such as
`rows.push(price(item))`, is kept whole. Syntax the compiler cannot translate is an error for every
message that reads `view`; any other mistake is reported for the messages that read the value.

`.keys()`, `.values()` and `.entries()` are for a loop or a spread; write `[...map.values()]` for a
list. A default such as `{ note = "none" }` stands in for a field left out, not for null; `??`
covers both.

### inputs.json

`inputs.json` beside the entries states facts about some of the input. Everything it leaves out still
comes from the message and its examples:

```json
{
  "meeting": { "type": "string", "optional": true },
  "status": { "enum": ["planned", "confirmed"] },
  "walks": { "items": { "properties": { "distance": { "type": "number", "minimum": 0 } } } }
}
```

A key at the top is a field of the input. `properties` holds the fields of an object, and `items`
describes each row of a list. A key is one name and not a path: `"walks.*.distance"` is an error that
shows how to nest it.

| Word                                                                   | Says                                                                                                                                  |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                                                                 | `string`, `number`, `integer`, `boolean`, `object` or `array`                                                                         |
| `enum`                                                                 | The values a sender may give                                                                                                          |
| `optional`                                                             | `true` promises that a sender may leave the field out, so a place that shows it with no guard is an error. `false` makes it required. |
| `nullable`                                                             | Whether null is accepted, which is separate from leaving the field out                                                                |
| `minimum`, `maximum`, `minLength`, `maxLength`, `minItems`, `maxItems` | Limits on a number, a text or a list                                                                                                  |

A send outside what it says is refused, and nothing is converted to fit. A field that no channel or
language of the message reads is an `unread-input` warning, with the name it may have meant. A message
has an `inputs.json` or a `schema.json`; both together are an error.

`explainInputs` lists what a message asks of its sender and the example, file or place each fact comes
from, and `unreadDeclarations` lists what nothing reads.

### schema.json

`schema.json` beside the entries states the input instead of the examples. It is JSON Schema 2020-12
in the keywords listed under "Explicit template inputs", with `$ref` to its own `$defs` or to
another JSON file of the project. A message that reads an undeclared field is an error. Each
channel's schema is the part that channel reads, so a field only the email shows is not asked of an
SMS. A union or condition keeps what it says of the fields that channel reads, so a channel never
refuses an input the whole schema allows because of a field it does not read. A `$ref` may recurse
through a field or `items`, not to itself for the same value.

Some keywords speak of a whole object or list, and carry over like this:

- `minProperties` and `maxProperties` hold for a message that reads every field the object declares,
  with `additionalProperties: false` where the schema closes it. `uniqueItems` holds where every field
  of a row is read. In a message that reads only some, they would refuse a delivery for what it left
  out, so they are dropped with an `unchecked-constraint` warning at the keyword.
- `prefixItems` with `"items": false` is a list with an end: positions of one kind repeat with
  `data-each` as any list does, and `maxItems` keeps the length. Positions that differ keep their own
  types, and one that a message cannot show is an error.
- `not`, `if`, `dependentSchemas` and the branches of a union drop what they say of fields the message
  does not read, without a warning. `additionalProperties: false` alone does too, so a channel accepts
  a field only another channel reads.

`inputTypes` prints TypeScript types for the inputs. `inputUses(trace, "order.note")` lists the places
that cannot do without a field, each with the conditions around it. `entryContract` records what a send must hold, what
fills each WhatsApp placeholder and what Meta reviews; `compareContracts` reports what changed between
two of them, each of the three on its own. It treats every changed WhatsApp binding as breaking, says
when it cannot compare an `anyOf`, and does not look inside a formatter or a preparation.
Adding an optional field can break a sender. If the old schema allowed any extra fields, a sender
could already supply `{ "code": 123 }`. Declaring `code` as an optional string now rejects that input.

### Languages

`email.hi.html`, `whatsapp.hi.html` and `sms.hi.txt` are the message in Hindi. An entry without a
language is in the one whose file says `"default": true`. Strings that entries share live in
`locales/<language>.json`:

```json
{
  "direction": "rtl",
  "timeZone": "Asia/Dubai",
  "dateStyle": "long",
  "fallback": "en",
  "strings": {
    "reset": { "title": "اختر كلمة مرور جديدة" }
  }
}
```

`{{ strings.reset.title }}` reads one in an entry or a component. `prepare` gets them as `(input, {
strings })`, and picks a plural with `fmt.plural(count, strings.items)`. Without a `fallback`, a
missing string is an error; with one, it reads in that language and warns. In WhatsApp a missing
string is always an error, because Meta approves each language on its own. `mark.ar.png` takes the
place of `mark.png` in Arabic. `selectHtmlEntry` finds the entry to send for a language by these
rules, and gives none rather than guess: `hi-IN` does not find `hi`. The file is named by its
language tag, with a hyphen: `en-US.json`.

### WhatsApp

`whatsapp.html` holds one `<wa-template language category>`, or one `<wa-authentication>` for a code.
`reference.md`, under "WhatsApp entries", has every element, an example of every supported form and
the forms that are left out with the reason. The rules are Meta's, as documented on the date it names.

Three things stay apart:

- `examples/*.json` render previews.
- `whatsapp.review.json` holds the samples Meta reviews. The compile result's `registration` is what a
  creation request says, and `whatsappRegistrationRequest` from `@samva/markup/render` writes it for an
  account, listing the media and ids still to supply.
- `whatsappSend` gives the parameters of one send, and `whatsappBindings` the input behind each.

The value at the end of a link, as in `<wa-url href="https://example.com/t/{{ order.id }}">`, is
percent-encoded in all three. What is written before it is left alone. Meta requires the encoding of
a send. Its pages do not say whether the example it reviews is encoded, and disagree on whether that
example is the value or the whole address. SML encodes it as a send does and follows the example Meta
prints for each form: the whole address for a limited-time offer, the value alone for the others.

Nothing here talks to Meta, so whether an account may register a form is reported as unknown.

### Versions

A template that uses only what every reader knows compiles to version 2. One with a preparation, an
email layout, words its styles hide, a time zone of its language, a WhatsApp form beyond text and
buttons or a `wa-url` that ends in a value compiles to version 3 and names what it needs in
`requires`. A renderer that does not know the version refuses it with `unsupported-version`, and one
that lacks a requirement with `unsupported-capability`.

The result's `trace` names the file, the range and the component invocations behind each part of the
message, and the `revision` of the files it was read from. It is beside the compiled template, never
inside it.

## Markdown newsletter issues

`@samva/markup/markdown` parses newsletter prose into the same semantic document as TSX. Files
carry YAML frontmatter and CommonMark prose, with static tags from SML's email component set:

```md
---
title: October product news
date: 2026-10-28
slug: october-product-news
topic: product
preheader: What shipped this month
seo:
  description: October updates from the team
  image: https://example.com/october.png
gate:
  leadIn: 2
---

# What shipped

Read the **latest updates**.

<Button href="https://example.com/updates">See every update</Button>
```

`title`, `slug`, and `topic` are required nonempty strings. The slug is lowercase kebab-case.
`date` is an optional valid ISO calendar date (`YYYY-MM-DD`); invalid dates such as `2026-02-29`
are diagnosed at the YAML value. `preheader` is optional text; `seo` accepts optional `title`, `description`, and an absolute HTTPS
`image`; `gate.leadIn` counts leading top-level content blocks before a host-owned subscription
wall. SML preserves this metadata; the host owns SEO tags, gating, and publication. Unknown fields,
invalid YAML, raw HTML, unknown components, expressions, spreads, and nonliteral props are errors.
Use explicit `[label](url)` links; angle autolinks are outside this grammar.
Numeric and boolean props use quoted values (`height="24"`, `stack="false"`); bare boolean flags
mean true. Fenced code is literal content, including any HTML or braces inside it.

A layout is an ordinary email-only `defineTemplate` entry containing one static `<IssueContent />`
imported from `@samva/markup/email`. The directive takes no props or children and must sit outside
conditions and loops. It disappears during compilation before styles are applied.

The same import provides `<IssueTitle />` and `<IssueDate />` to insert the issue's own metadata:

```tsx
<h1><IssueTitle /></h1>
<p><IssueDate /></p>
<IssueContent />
```

`IssueTitle` inserts frontmatter `title` as escaped text and takes no props. `IssueDate` inserts
frontmatter `date` as escaped text, or nothing when it is absent. It follows `fmt.date` conventions:
medium style, `en-US` locale, UTC (`2026-10-28` becomes `Oct 28, 2026`). Optional literal `style`
(`short`, `medium`, `long`, `full`) and `locale` props select another format, for example
`<IssueDate style="long" locale="en-GB" />` produces `28 October 2026`.
Formatting happens during compilation; the layout's locale and render-time locale/time zone do not
change this text. Both directives work in email and web output, may repeat, take no children, and
must stay outside conditions and loops, including inside partials. They are valid only in issue
layouts compiled with `compileIssue`, never in ordinary templates or Markdown prose. Style their
surrounding HTML elements rather than passing classes to the directives.

```ts
import { compileIssue, parseIssue } from "@samva/markup/markdown";
import { render } from "@samva/markup/render";

const parsed = parseIssue(files["issues/october.md"], "issues/october.md");
const compiled = await compileIssue({
  files,
  entry: "issues/october.md",
  layout: "layout.tsx",
  assetBase: "https://assets.example.com",
});
if (compiled.template) {
  const page = render(compiled.template, compiled.fixtures.default, { target: "web" });
}
```

`compileIssue` takes its schema, fixtures, theme and body shell from the layout; the issue slug
becomes the compiled identity, its title becomes the subject, and its preheader becomes the inbox
preview. Frontmatter is returned separately and is not injected into layout inputs. Layout and issue
nodes retain their own source files. `parseIssue` returns no usable nodes when it reports an error.

`inspectMarkdownNode` from `@samva/markup/edit` resolves a rendered origin to editable prose and
literal attributes. Pass `{ tag: "a" }` as its fourth argument to distinguish a link from a
paragraph sharing its source origin; without a tag it prefers the editable element. Feed its
property to `literalReplacement`, then call `applySourceReplacements`
with `{ markdown: { file: "issues/october.md" } }` to validate the rewritten issue. Offsets are
UTF-16, end-exclusive, and stale spans are refused. Prose edits retain ordinary punctuation;
syntax delimiters are escaped only where they could change the authored structure, and literal
line breaks or edge whitespace are encoded as character references.
