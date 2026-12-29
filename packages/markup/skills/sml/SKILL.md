---
name: sml
description: Author, check, render and repair Samva templates written as static-profile TSX (defineTemplate) or as HTML and text files (email.html, whatsapp.html, sms.txt). Use when creating or editing a file under templates/ or emails/, fixing template diagnostics, or previewing a template.
---

# Authoring Samva templates

Look at the project root first. With an `sml.json`, a message is HTML and text files: follow "HTML
projects" and use the `sml` command, which needs no account. Without one, a message is a `.tsx` file:
follow "TSX projects" and the sections after it.

Either way the compiler reads what you write without running it and produces a compiled template: JSON.
Every preview and every send renders that template against the input, so nothing you write executes at
send time.

## HTML projects

Each `templates/<message>/` holds `email.html`, `whatsapp.html` and `sms.txt`, with inputs in
`examples/<name>.json`. The TSX sections of this skill do not apply. The forms are `{{ path }}`, `data-bind-<name>`,
`data-if`, `data-each="item in list"` with `data-key`, and components from
`components/<two-words>.html` with `props.*` and one `<slot>`. Values are paths only. `README.md`,
under "HTML and text entries", is the guide, and `generated/reference.md` lists what `prepare.js` and
`whatsapp.html` accept.

- Group, sort, count or format in `templates/<message>/prepare.js` and read the result as `view.*`. It
  is translated, not run, so write plain loops and list methods; no `Date`, `fetch` or patterns.
- Lay an email out with flex, `gap` and equal grid columns; they become tables. Do not overlap or
  reorder. Read the `adaptations` that `sml inspect` lists.
- The message and its examples say what a sender supplies. State what they cannot in `inputs.json`, one
  field at a time: `{ "order": { "properties": { "note": { "optional": true } } } }`. Where a message
  has a `schema.json`, the whole input is stated there instead, and shared definitions use `$ref`. A
  message never has both.
- `email.hi.html` is a language of `email.html`. Put its shared words in `locales/hi.json` and read
  them as `strings.*`. Never fill in a translation you cannot vouch for: leave the finding.
- WhatsApp text is fixed once Meta approves it. Samples for the review go in `whatsapp.review.json`,
  with invented data, and never in `examples/`. Codes are text, so leading zeros survive.

```bash
sml check shipped --examples --json          # findings with file, range and fix; every example's text
sml inspect shipped/email --target action    # where a label or address is written
sml inspect shipped --inputs                 # what a sender supplies, and the places that need it
sml contract --against before.json           # what an edit changed for senders and for Meta
sml edit --patch patch.json --dry-run --json # check an edit, and see what every message would say
```

Change words where `inspect` says they are written: a button's label belongs to the message that
uses the button, not to the shared component. Send an edit as a patch: `template`, `revision`, `file`
and `replacements` of `{ start, end, before, after }`, as `inspect --json` names them. `sml edit`
writes it only while the revision holds, and answers with every message it reaches. On `stale`,
inspect again; on `refused`, read the findings. Every edit moves the ranges and the revision, so
inspect again before the next one, and run `sml check <message>` when you are done.

### What senders supply

An edit can make a field mandatory even when every example looks identical. Before saving, run
`sml edit` with `--dry-run --json` and check `findings` for `sender-input-changed`.

- If the user wants the new requirement, explain which senders need to change and how.
- Otherwise, inspect `repair.patch` and `repair.remaining`. A patch from a dry run includes the
  requested edit and the proposed repair. It may restore omission while narrowing the allowed
  values. Check the remaining restrictions before applying the patch with `sml edit --patch`.
- If there is no patch, read `fix`. Reuse an existing prepared value when possible. A direct
  `data-if` hides zero, false and blank text. To show “Spots left: 0” when zero is valid, return
  `{ hasSpots: spots != null, spots: spots ?? 0 }` from `prepare.js` and use
  `<p data-if="view.hasSpots">Spots left: {{ view.spots }}</p>`. Reading the raw field inside
  that condition can still make it required.

Use `sml check shipped --examples` to find a generated case that exercises the change. Replace
`<case>` below with its id. Check each channel and any entries listed under `skipped`.

```bash
sml check shipped --replay <case> --json
sml edit shipped --keep <case> --as no-tracking
```

Replay after the repair. Save a useful passing case as a regression example with `--keep`.
Use `sml check shipped --stress --seed 1` for broader coverage. Only tighten `inputs.json` when
the user or sending code confirms the constraint. A new limit can reject previously valid sends.

## Upgrades

When a diagnostic has an `upgrade` field in `@samva/markup/contract.json`, follow that recipe
for every affected entry while preserving project edits and entry paths. The Upgrades section of
`generated/reference.md` renders the same recipes. Check every converted entry and render its
fixtures before saving the project.

## TSX projects

A template is one `.tsx` file that default-exports `defineTemplate` from `@samva/markup`: ordinary JSX,
HTML and Tailwind in a static profile. Write, check, render, look, repair. Repeat until the check is
clean.

```bash
samva templates check                       # compile every template, print diagnostics with fixes
samva templates render --fixture no-tracking  # subject, preheader, text and HTML for one fixture
samva templates snapshot                    # desktop and mobile PNGs, light and dark
samva templates dev                         # local editor with every fixture rendered
```

Add `--json` for diagnostics as data: each has a `code`, a location, a severity and a `fix`. Apply
the fix the diagnostic names rather than rewriting around it. Without the CLI, call
`compileTemplate` from `@samva/markup/compiler` and `render` from `@samva/markup/render`.

## Shape

```tsx
import { defineTemplate } from "@samva/markup";
import { Email } from "@samva/markup/email";
import { fmt } from "@samva/markup/fmt";
import { jsonSchema } from "@samva/markup/input-schema";

export default defineTemplate({
  id: "order-shipped",
  schema: jsonSchema<{ name: string; total: number; currency: string; trackingUrl?: string }>({
    type: "object",
    properties: {
      name: { type: "string" },
      total: { type: "number" },
      currency: { type: "string" },
      trackingUrl: { type: "string" },
    },
    required: ["name", "total", "currency"],
    additionalProperties: false,
  }),
  fixtures: {
    default: { name: "Ada", total: 84, currency: "EUR", trackingUrl: "https://example.com/t/1" },
    "no-tracking": { name: "Ada", total: 84, currency: "EUR" },
  },
  email: {
    subject: (input) => `${input.name}, your order shipped`,
    body: (input) => (
      <Email>
        <h1 className="text-2xl font-semibold">Hi {input.name}, it shipped.</h1>
        <p>Total {fmt.money(input.total, input.currency)}</p>
        {input.trackingUrl && <a href={input.trackingUrl}>Track package</a>}
      </Email>
    ),
  },
});
```

- `id` is lowercase kebab-case and is the template's public handle.
- Put templates in `templates/` (`emails/` also works). Import only `@samva/markup` and files in
  the project; there are no dependencies to install.
- `subject` and `preheader` belong to the `email` channel, never to `<Email>`.
- Declare at least one fixture, and one per branch: default, missing optional fields, many items.

## The static profile

Use these forms; they are what models already write for React.

| Form                | Example                                                                     |
| ------------------- | --------------------------------------------------------------------------- |
| Text and attributes | `{input.name}`, `href={input.trackingUrl}`, template strings                |
| Condition           | `{input.trackingUrl && <A />}`, `{input.vip ? <A /> : <B />}`               |
| Comparison          | `===`, `!==`, `<`, `>`, `!`, `&&`, `\|\|`, `.length`                        |
| Loop                | `input.items.map((item) => <Row />)`                                        |
| Filter and count    | `input.items.filter((item) => item.done).length`                            |
| Grid                | `<Columns each={input.deals} per={2}>{(deal) => <Column />}</Columns>`      |
| Formatter           | `fmt.money`, `fmt.number`, `fmt.date`, `fmt.time`, `fmt.plural`, `fmt.list` |
| Partial             | any project component, inlined at compile time                              |
| Conditional class   | `className={input.vip ? "bg-amber-100" : "bg-white"}`                       |

Anything else is a diagnostic: other calls (`reduce`, `Math.floor`, `Date.now`), statements in a
body (`const`, `if`, loops), imports outside the project, hooks, event handlers,
`dangerouslySetInnerHTML`, and class names built at run time. There is no escape hatch. When the
profile cannot express something, compute it where the message is sent and add a field to the
schema.

## Data

- The schema is a literal `jsonSchema<Input>({ ... })` or any Standard JSON Schema converter. It
  validates every send and drives the binding checker: `input.ordr` fails with a suggestion.
- Guard optional fields before binding them: `{input.trackingUrl && ...}` (`unguarded-optional`).
- Every fixture must validate against the schema (`fixture-invalid`). Nothing is coerced and no
  defaults are inserted.
- Locale and time zone are send options; `fmt` reads them, and an explicit locale argument wins.

## Theme

Style with Tailwind classes that read the theme vocabulary, so a theme restyles the message:

| Surface               | Fill            | Text on it                  |
| --------------------- | --------------- | --------------------------- |
| Page                  | `bg-background` | `text-foreground`           |
| Card (groups content) | `bg-card`       | `text-card-foreground`      |
| Main action, links    | `bg-primary`    | `text-primary-foreground`   |
| Quieter action        | `bg-secondary`  | `text-secondary-foreground` |
| Subdued surface       | `bg-muted`      | `text-muted-foreground`     |
| Highlight, callout    | `bg-accent`     | `text-accent-foreground`    |
| Rules and outlines    | `border-border` |                             |

`text-muted-foreground` is also secondary text on the page or a card. `rounded` (and
`rounded-sm` to `rounded-xl`) follow `--radius`; `font-sans` and `font-heading` are the body and
heading families. Pair each fill with its text token; never put a raw color or a Tailwind palette
color (`bg-indigo-600`) in a block.

`theme.css` layers a default theme, then `starter.css`, then `@import "samva:brand";`, then the
project's own `@theme`. Dark mode is the theme's dark block, never a second set of names:

```css
@theme {
  --color-card: #ffffff;
  --color-card-foreground: #14232a;
}
@media (prefers-color-scheme: dark) {
  @theme {
    --color-card: #131c20;
    --color-card-foreground: #e3ebed;
  }
}
```

Write `bg-card` once; it switches in dark mode by itself. Use `dark:` only to pick a different
token in dark mode. Opacity modifiers (`bg-primary/10`) keep the light value. Fonts are `.woff2`
files declared with `@font-face`, and a font stack ends in a generic family.

## Components and blocks

Components exist only where an email client needs something HTML cannot say: `Email`, `Section`,
`Columns`/`Column`, `Button`, `Image`, `Link`, `Spacer`, `Divider`, and `BrandLogo`/`BrandFooter`
from `samva:brand`. Their defaults read the theme; a class on one overrides its default, a prop
overrides both.

- `Email` paints `bg-background` behind the whole message and keeps a 16px gutter each side
  (`gutter={0}` for edge-to-edge bands).
- `Section width={560}` is a maximum: the band fills a phone screen.
- `Columns` stacks its cells into one column on screens narrower than 600px; `gap={24}` spaces
  them in both layouts. `stack={false}` keeps a row of small cells side by side.
- `Button` defaults to `bg-primary text-primary-foreground`. Classic Outlook draws it from its
  props, so give it `height`, a string label and `borderRadius`.

Blocks are project partials in `templates/blocks/`: the starter ships `Header`, `Hero`,
`PrimaryButton`, `KeyValue`/`KeyValueRow`, `Callout` and `Footer`. Compose a message from them,
copy one to make a variant, and keep every block on the vocabulary above.

## Contrast

`email-contrast` checks every fixture in light and dark mode, located at the element. Text too
faint to read, or a button its surroundings hide, is an error that fails the check; text below the
WCAG AA ratio is a warning (the ratios are in `reference.md`, under Theme). Fix it in the theme:
pair the fill with its `-foreground` token and give the dark block a value for the token, rather
than adding `dark:` overrides element by element.

## References

- `contract.json` (`@samva/markup/contract.json`): components with props, profile forms,
  formatters, elements and every diagnostic code, generated from the compiler.
- `generated/reference.md`: the same contract as a readable reference.
- `AGENTS.md`: the package guide, including what goes wrong and why.
