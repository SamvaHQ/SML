# @samva/markup

Compile SML email, WhatsApp and SMS files to JSON and render them with your application’s data.
The compiler reads the project files you supply. The renderer needs only the compiled template,
the input and the render options.

## Compile and render one email

```sh
bun add @samva/markup
```

```ts
import { compileTemplate } from "@samva/markup/compiler";
import { render } from "@samva/markup/render";

const entry = "templates/hello/email.html";
const result = await compileTemplate({
  entry,
  files: {
    [entry]: "<title>Hello, {{ name }}</title><h1>Welcome, {{ name }}</h1>",
    "templates/hello/examples/standard.json": JSON.stringify({ name: "Mina" }),
  },
  assetBase: "https://assets.example.com",
});

if (result.template) {
  const email = render(result.template, { name: "Jo" }, { target: "email" });
  console.log(email.subject); // Hello, Jo
} else {
  console.error(result.diagnostics);
}
```

The example lets the compiler infer that `name` is a string. The caller supplies Jo at render
time. Use `checkInput` from `@samva/markup/compiler` to locate missing values before rendering.
For a local editor, checks and exports, install `@samva/vite` with its `vite` peer. Coding agents
can start with `skills/sml/SKILL.md`. The package also ships `contract.json` and `reference.md`.

## Move from TSX

Before upgrading, record each template ID, examples, sender schema, links and rendered messages.
Keep a copy of the original project outside the new project root while you convert it.

| Previous source                  | Where it goes                                                                                 |
| -------------------------------- | --------------------------------------------------------------------------------------------- |
| `templates/shipped.tsx`          | `templates/shipped/` with `email.html`, `sms.txt` or `whatsapp.html` for the channels you use |
| Subject and preheader            | `<title>` and `<meta name="preheader" content="…">` in the email                              |
| `fixtures.standard`              | `templates/shipped/examples/standard.json`                                                    |
| A schema and its required fields | `schema.json` for a complete contract or `inputs.json` for individual overrides               |
| JSX partials and children        | `components/*.html`, `props.*` and `<slot>`                                                   |
| A button, section or column      | A styled link, HTML section or CSS layout. Check the compiler’s email adaptations.            |
| Computed presentation values     | A bounded `prepare.js` beside the message. Read results as `view.*`.                          |
| `layout.tsx` for a newsletter    | `layout.html` with one `<issue-content></issue-content>`                                      |

For example, a JSX link that read `input.order.trackingUrl` becomes
`<a data-bind-href="order.trackingUrl">Track order</a>`. The sender still provides the address.
Remove the JSX runtime setup and the template’s authoring imports. Applications that compile or
render messages import the package subpaths in the example above.

Each channel gets its own ID. Only one can keep the old ID. Before choosing, check the
WhatsApp template name approved by Meta. If your host uses the sender ID as the name,
changing `shipped` to `shipped-whatsapp` changes the registration name to `shipped_whatsapp`.
To keep `shipped` for WhatsApp, pin `templates/shipped/whatsapp.html` to it in `sml.json`
and update email callers to use `shipped-email`. If you change the registered name, get the
new name approved before switching.

If email should keep `shipped` instead, use this pin and update the other callers.

```json
{ "ids": { "templates/shipped/email.html": "shipped" } }
```

Run `sml check --examples` and `sml inspect shipped --inputs`. Compare subjects, URLs, visible
content, plain text and sender requirements with your saved examples. Check a missing optional
field and an empty list where applicable. A `legacy-tsx-template` finding identifies an old entry
that still needs conversion.

## HTML and text entries

A directory holds one message. Each file named `email.html`, `whatsapp.html` or `sms.txt`
defines a channel. Here the shop’s layout and button come from `components/`.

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

### Brand assets and footer

For a host that supplies a brand, use `<brand-logo></brand-logo>` and
`<brand-footer></brand-footer>` in the email layout. A project component with the same name takes
precedence. For a self-contained project, put the logo in `assets/` and the shared footer in a
component. Check the result in both light and dark modes.

### Documents, styles and layout

`email.html` is a fragment, as above, or a whole document. `<html lang dir>`, `<title>`,
`<meta name="preheader">`, `<style>`, a `<link rel="stylesheet">` to a `.css` file of the project, and
the class and styles of `<body>` are kept; the compiler writes the rest of the document. A component can
hold a `<style>` too. A script, a remote stylesheet or font and `<base>` are errors.

Bind a single property on a content element to a field, a component prop or a prepared value.
This paragraph keeps its static color when the field is absent, null or empty.

```html
<p style="background-color:#fff;color:#222" data-bind-style-color="order.ink">Ready</p>
```

A value that is present comes after the static declarations regardless of attribute order.
CSS `!important` still applies.

| After `data-bind-style-`                    | Allowed values                                                                            |
| ------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `color`, `background-color`, `border-color` | Hex colors such as `#abc` or `#14532d`                                                    |
| `border-width`, `border-radius`             | Numbers in pixels or strings like `2px`. Widths run from 0 to 32 and radii from 0 to 256. |
| `border-style`                              | `none`, `solid`, `dashed`, `dotted` or `double`                                           |

Use a pattern such as `"^#[0-9A-Fa-f]{6}$"` in `schema.json` to restrict the colors a sender
may supply. The renderer checks each bound property even when it comes from a computation.
Keep CSS in `style` and stylesheets literal.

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

For locale-aware formatting, import `fmt` from `@samva/markup/fmt` in `prepare.js`. For example,
an email can display `{{ view.arrival }}` using a date supplied by the sender.

```js
import { fmt } from "@samva/markup/fmt";

export function prepare({ delivery }) {
  return { arrival: fmt.date(delivery.date, "long") };
}
```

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
  "walks": {
    "items": {
      "properties": { "distance": { "type": "number", "minimum": 0 } }
    }
  }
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

Write `<html data-input-schema="full">` to require the complete `schema.json` for this email.
For example, a receipt can show just `{{ name }}` and require a separate reference for every
delivery. Declare both in `required` and use `additionalProperties: false` to refuse other fields.
Declare the root and any objects or lists you read with `"type": "object"` or `"type": "array"`.
Guard optional or nullable fields with `data-if` or give them a fallback in `prepare.js`.
If a list allows null rows, guard the row itself with `data-if="row"` or read its fields
with a fallback such as `row?.tag ?? "en"`. A bound style already handles a missing value.
An SMS beside the email still asks only for the fields it reads.

With the default projection, some keywords speak of a whole object or list:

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

For an email without a fixed locale, `<html lang="{{ language }}">` sets the language of the email
and web page. List the tags in `inputs.json` as `{ "language": { "enum": ["en", "fr"] } }` or
declare the field in `schema.json`. A `view` field can pass the value through or choose between
literal tags in `prepare.js`. Keep `lang` off `<body>` when binding it on `<html>`. This sets the
document language only. It leaves translations, direction and formatter settings alone.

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
that lacks a requirement with `unsupported-capability`. Bound document language and style properties
require `constrained-bindings` in version 3. A full sender schema alone needs no new reader.

The result's `trace` names the file, the range and the component invocations behind each part of the
message, and the `revision` of the files it was read from. It is beside the compiled template, never
inside it.

## Markdown newsletter issues

`@samva/markup/markdown` parses the prose in `issues/*.md`. Files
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

Write a shared `layout.html` at the root of the project. Use exactly one unconditional
`<issue-content>` element. The compiler inserts the issue there before applying styles.

SML reads `examples/*.json`, `inputs.json`, `schema.json` and `prepare.js` beside the layout.
An invalid example can block every issue, even when the layout has no fields. If those paths
belong to another part of your app, put the layout in its own directory and pass
`layout: "newsletter/layout.html"` to `compileIssue`.

```html
<h1><issue-title></issue-title></h1>
<p><issue-date format="long" locale="en-GB"></issue-date></p>
<issue-content></issue-content>
```

The example date renders as 28 October 2026. An issue without a date contributes no date text.
Use a surrounding element to style each value. Put examples for any additional layout inputs in
`examples/` beside the layout.

```ts
import { compileIssue, parseIssue } from "@samva/markup/markdown";
import { render } from "@samva/markup/render";

const parsed = parseIssue(files["issues/october.md"], "issues/october.md");
const compiled = await compileIssue({
  files,
  entry: "issues/october.md",
  layout: "layout.html",
  assetBase: "https://assets.example.com",
});
if (compiled.template) {
  const page = render(compiled.template, Object.values(compiled.fixtures)[0], {
    target: "web",
  });
}
```

`compileIssue` takes its schema, fixtures, theme and body shell from the layout; the issue slug
becomes the compiled identity, its title becomes the subject, and its preheader becomes the inbox
preview. Frontmatter is returned separately and is not injected into layout inputs. Layout and issue
nodes retain their own source files. `parseIssue` returns no usable nodes when it reports an error.

`inspectMarkdownNode` from `@samva/markup/edit` maps a rendered selection back to the issue.
Check its file and revision before replacing the selected prose. Offsets are UTF-16 and the
end offset is exclusive.
