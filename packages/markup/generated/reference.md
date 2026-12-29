# Template authoring reference

A template is one TSX file that default-exports `defineTemplate({ id, schema, fixtures, email })`
from `@samva/markup`, in `templates/` (`emails/` is also recognized). Set
`jsxImportSource: "@samva/markup/email"`. `email` is `{ subject, preheader?, body }`; each is a
function of the validated input that the compiler reads without running. The compiled template it
produces is what every preview and send renders (compiled template version 2).

## Static profile

| Form                   | Example                                                                                          | Compiles to                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Text binding           | `{input.name}`                                                                                   | bind                                                |
| Attribute binding      | `{input.trackingUrl && <a href={input.trackingUrl}>Track</a>}`                                   | bind on the attribute                               |
| Template string        | `` `Order ${input.orderId}` ``                                                                   | concat                                              |
| Conditional            | `{input.trackingUrl && <p>Track it</p>}`                                                         | if                                                  |
| Either/or              | `{input.vip ? <p>Gold</p> : <p>Standard</p>}`                                                    | if / else                                           |
| Conditions             | `{input.items.length > 1 && input.total !== 0 && <p>Many</p>}`                                   | a predicate (===, !==, <, >, !, &&, \|\|, .length)  |
| Loop                   | `{input.items.map((item, index) => <li key={index}>{item.title}</li>)}`                          | each                                                |
| Filtered loop or count | `{input.items.filter((item) => item.qty > 1).length}`                                            | each with a where predicate, or a count             |
| Grid                   | `<Columns each={input.items} per={2}>{(item) => <Column><p>{item.title}</p></Column>}</Columns>` | each with a chunk size, one row per chunk           |
| Formatter              | `{fmt.money(input.total, input.currency)}`                                                       | format                                              |
| Arithmetic             | `{fmt.money(input.total * 2, input.currency)}`                                                   | an expression node, inside a formatter or condition |
| Conditional class      | `<p className={input.vip ? "bg-amber-100" : "bg-white"}>Hi</p>`                                  | if on the attribute                                 |

Refused, each with a diagnostic that names the fix:

| Form                             | Example                                                                   | Code                 |
| -------------------------------- | ------------------------------------------------------------------------- | -------------------- |
| A call other than fmt.* and .map | `{input.name.toUpperCase()}`                                              | `dynamic-expression` |
| A statement in a body            | `(input) => { const label = input.name; return <Email>{label}</Email>; }` | `statement-in-body`  |
| A hook                           | `{useState(0)}`                                                           | `hook-call`          |
| An event handler                 | `<a href="/x" onClick={() => 1}>x</a>`                                    | `event-handler`      |
| A class name built at run time   | ``<p className={`text-${input.name}`}>x</p>``                             | `dynamic-class`      |

There is no escape hatch: compute the value where the message is sent and add it to the schema.

## Formatters

| Formatter    | Signature                                                                            |
| ------------ | ------------------------------------------------------------------------------------ |
| `fmt.money`  | `money(amount: number, currency: string, locale?: string): string`                   |
| `fmt.number` | `number(value: number, options?: Intl.NumberFormatOptions, locale?: string): string` |
| `fmt.date`   | `date(iso: string, style?: DateStyle, locale?: string): string`                      |
| `fmt.time`   | `time(iso: string, style?: DateStyle, locale?: string): string`                      |
| `fmt.plural` | `plural(count: number, forms: PluralForms, locale?: string): string`                 |
| `fmt.list`   | `list(values: readonly string[], locale?: string): string`                           |

## Components

### Email

Import from `@samva/markup/email`.

| Prop               | Type             | Notes                                                                                                                                                                                               |
| ------------------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `className?`       | `string`         | CSS classes applied to the primitive's content element.                                                                                                                                             |
| `lang?`            | `string`         |                                                                                                                                                                                                     |
| `dir?`             | `"ltr" \| "rtl"` |                                                                                                                                                                                                     |
| `title?`           | `string`         | Document title; several clients use it as the fallback preview line.                                                                                                                                |
| `backgroundColor?` | `string`         | The page color, painted across the whole body and, as `bgcolor`, on the wrapper table for clients that drop body styles. Defaults to the theme's `--color-background`, which switches in dark mode. |
| `gutter?`          | `number`         | Pixels of space each side of the content, so it never touches the screen edge on a narrow viewport. Defaults to 16; `0` lets content run edge to edge.                                              |
| `style?`           | `EmailStyle`     | Applied to the content cell, where Yahoo and AOL keep body styling.                                                                                                                                 |
| `children?`        | `EmailChild`     |                                                                                                                                                                                                     |

### Section

Import from `@samva/markup/email`.

| Prop          | Type                            | Notes                                                                                                                                                           |
| ------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `className?`  | `string`                        | CSS classes applied to the primitive's content element.                                                                                                         |
| `align?`      | `"left" \| "center" \| "right"` |                                                                                                                                                                 |
| `width?`      | `number \| string`              | The band's width. A pixel width (`600`) is a maximum: the band fills a narrower screen, and classic Outlook, which ignores `max-width`, draws it at that width. |
| `bgcolor?`    | `string`                        |                                                                                                                                                                 |
| `style?`      | `EmailStyle`                    | Applied to the content cell so padding survives Outlook and Klaviyo.                                                                                            |
| `tableStyle?` | `EmailStyle`                    |                                                                                                                                                                 |
| `children?`   | `EmailChild`                    |                                                                                                                                                                 |

### Columns

Import from `@samva/markup/email`.

| Prop         | Type                                                        | Notes                                                                                                                                                                                                                                        |
| ------------ | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `className?` | `string`                                                    | CSS classes applied to the primitive's content element.                                                                                                                                                                                      |
| `align?`     | `"left" \| "center" \| "right"`                             |                                                                                                                                                                                                                                              |
| `width?`     | `number \| string`                                          |                                                                                                                                                                                                                                              |
| `style?`     | `EmailStyle`                                                |                                                                                                                                                                                                                                              |
| `each?`      | `readonly Item[]`                                           | Repeat the cells for each item: `children` is then a function from an item (and its index in the row) to a `Column`. Without `per` all items share one row.                                                                                  |
| `per?`       | `number`                                                    | With `each`, the cells in a row; each chunk of items is its own `Columns` table.                                                                                                                                                             |
| `stack?`     | `boolean`                                                   | Stack the cells into one column, each full width, on a viewport narrower than 600px. On by default; `stack={false}` keeps a row of small cells (icons, a price beside a label) side by side. Clients that ignore media queries keep the row. |
| `gap?`       | `number`                                                    | Pixels between the cells of a row. A stacked row puts the same space between the stacked cells instead, so a gap needs no padding on the cells that would misalign them when stacked. The cells must be written out and always render.       |
| `children?`  | `EmailChild \| ((item: Item, index: number) => EmailChild)` | `Column` elements, or with `each` a function that returns one.                                                                                                                                                                               |

### Column

Import from `@samva/markup/email`.

| Prop         | Type                            | Notes                                                   |
| ------------ | ------------------------------- | ------------------------------------------------------- |
| `className?` | `string`                        | CSS classes applied to the primitive's content element. |
| `align?`     | `"left" \| "center" \| "right"` |                                                         |
| `valign?`    | `"top" \| "middle" \| "bottom"` |                                                         |
| `width?`     | `number \| string`              |                                                         |
| `style?`     | `EmailStyle`                    |                                                         |
| `children?`  | `EmailChild`                    |                                                         |

### Button

Import from `@samva/markup/email`.

| Prop               | Type                            | Notes                                                                                                                                                                           |
| ------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `className?`       | `string`                        | CSS classes applied to the primitive's content element.                                                                                                                         |
| `href`             | `string`                        |                                                                                                                                                                                 |
| `width?`           | `number`                        | Pixel width of the box. Classic Outlook draws the VML shape at a fixed width, so without this it is estimated from the label and `paddingX`, and the anchor sizes to its label. |
| `height?`          | `number`                        | Pixel height; classic Outlook's VML fallback needs it.                                                                                                                          |
| `paddingX?`        | `number`                        | Horizontal padding on each side of the label when no `width` fixes the box.                                                                                                     |
| `backgroundColor?` | `string`                        |                                                                                                                                                                                 |
| `color?`           | `string`                        |                                                                                                                                                                                 |
| `borderRadius?`    | `number`                        |                                                                                                                                                                                 |
| `borderColor?`     | `string`                        |                                                                                                                                                                                 |
| `borderWidth?`     | `number`                        |                                                                                                                                                                                 |
| `fontSize?`        | `number`                        |                                                                                                                                                                                 |
| `fontFamily?`      | `string`                        |                                                                                                                                                                                 |
| `align?`           | `"left" \| "center" \| "right"` |                                                                                                                                                                                 |
| `style?`           | `EmailStyle`                    |                                                                                                                                                                                 |
| `children?`        | `EmailChild`                    | The label. A string label is required for the classic Outlook fallback.                                                                                                         |

### Spacer

Import from `@samva/markup/email`.

| Prop     | Type     | Notes |
| -------- | -------- | ----- |
| `height` | `number` |       |

### Divider

Import from `@samva/markup/email`.

| Prop         | Type         | Notes                                                   |
| ------------ | ------------ | ------------------------------------------------------- |
| `className?` | `string`     | CSS classes applied to the primitive's content element. |
| `color?`     | `string`     |                                                         |
| `thickness?` | `number`     |                                                         |
| `style?`     | `EmailStyle` |                                                         |

### Image

Import from `@samva/markup/email`.

| Prop         | Type                            | Notes                                                                |
| ------------ | ------------------------------- | -------------------------------------------------------------------- |
| `className?` | `string`                        | CSS classes applied to the primitive's content element.              |
| `src`        | `string`                        |                                                                      |
| `alt`        | `string`                        | Required. Use an empty string only for images that carry no meaning. |
| `width?`     | `number \| string`              |                                                                      |
| `height?`    | `number \| string`              |                                                                      |
| `align?`     | `"left" \| "center" \| "right"` |                                                                      |
| `style?`     | `EmailStyle`                    |                                                                      |

### Link

Import from `@samva/markup/email`.

| Prop         | Type         | Notes                                                   |
| ------------ | ------------ | ------------------------------------------------------- |
| `className?` | `string`     | CSS classes applied to the primitive's content element. |
| `href`       | `string`     |                                                         |
| `target?`    | `string`     |                                                         |
| `rel?`       | `string`     |                                                         |
| `style?`     | `EmailStyle` |                                                         |
| `children?`  | `EmailChild` |                                                         |

### BrandLogo

Import from `samva:brand`.

| Prop         | Type                            | Notes                                                   |
| ------------ | ------------------------------- | ------------------------------------------------------- |
| `width?`     | `number`                        | Rendered width in pixels; the height follows the image. |
| `alt?`       | `string`                        | Defaults to the brand footer's company name.            |
| `align?`     | `"left" \| "center" \| "right"` |                                                         |
| `className?` | `string`                        |                                                         |

### BrandFooter

Import from `samva:brand`.

| Prop                | Type     | Notes                         |
| ------------------- | -------- | ----------------------------- |
| `unsubscribeLabel?` | `string` | Text of the unsubscribe link. |
| `className?`        | `string` |                               |

## Markdown issues and layout directives

compileIssue inserts static Markdown and metadata into an email-only TSX layout before styling. Directives render as escaped text or content in both email and web; they are invalid in ordinary templates or Markdown prose. Exactly one unconditional IssueContent is required. IssueTitle and IssueDate are optional and may repeat, outside loops and conditions, including after partial expansion. Directives take no children.

Frontmatter fields:

| Field        | Type                                                                                   | Notes                                                                    |
| ------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `title`      | `string`                                                                               |                                                                          |
| `date?`      | `string`                                                                               | Calendar date in YYYY-MM-DD form, formatted in UTC by IssueDate.         |
| `slug`       | `string`                                                                               |                                                                          |
| `topic`      | `string`                                                                               |                                                                          |
| `preheader?` | `string`                                                                               |                                                                          |
| `seo?`       | `{ readonly title?: string; readonly description?: string; readonly image?: string; }` |                                                                          |
| `gate?`      | `{ readonly leadIn: number }`                                                          | Number of leading top-level blocks visible before the subscription gate. |

Optional valid ISO calendar date (YYYY-MM-DD). IssueDate uses fmt.date conventions: medium style, en-US locale, UTC. Literal style (short, medium, long or full) and locale props override the format at compile time; layout and render locale/time zone options do not change it. Without date, the directive renders nothing.

### IssueContent

Import from `@samva/markup/email`. The parsed issue body.

Takes no props.

### IssueTitle

Import from `@samva/markup/email`. The frontmatter title as escaped text.

Takes no props.

### IssueDate

Import from `@samva/markup/email`. The formatted frontmatter date as escaped text, or nothing when absent.

| Prop      | Type        | Notes                                                                     |
| --------- | ----------- | ------------------------------------------------------------------------- |
| `style?`  | `DateStyle` | Same date styles as fmt.date; defaults to medium.                         |
| `locale?` | `string`    | Literal locale, default en-US. Formatting happens at compile time in UTC. |

## Theme

Every project compiles over a default theme in this vocabulary. `starter.css`, a brand
(`@import "samva:brand";`) and the project's own `@theme` in `theme.css` layer over it, each
setting the same names. A block that reads only these utilities restyles with the theme.

| Token                          | Utilities                   | Role                                                                                 | Default light | Default dark |
| ------------------------------ | --------------------------- | ------------------------------------------------------------------------------------ | ------------- | ------------ |
| `--color-background`           | `bg-background`             | The page, behind everything.                                                         | `#ffffff`     | `#0a0a0a`    |
| `--color-foreground`           | `text-foreground`           | Text on the page.                                                                    | `#0a0a0a`     | `#fafafa`    |
| `--color-card`                 | `bg-card`                   | A surface that groups the message's content.                                         | `#ffffff`     | `#171717`    |
| `--color-card-foreground`      | `text-card-foreground`      | Text on a card.                                                                      | `#0a0a0a`     | `#fafafa`    |
| `--color-primary`              | `bg-primary`                | The main action's fill (a button), and links.                                        | `#171717`     | `#fafafa`    |
| `--color-primary-foreground`   | `text-primary-foreground`   | Text on a primary fill.                                                              | `#fafafa`     | `#171717`    |
| `--color-secondary`            | `bg-secondary`              | A quieter action's fill.                                                             | `#f5f5f5`     | `#262626`    |
| `--color-secondary-foreground` | `text-secondary-foreground` | Text on a secondary fill.                                                            | `#171717`     | `#fafafa`    |
| `--color-muted`                | `bg-muted`                  | A subdued surface: a code block, a table header.                                     | `#f5f5f5`     | `#262626`    |
| `--color-muted-foreground`     | `text-muted-foreground`     | Secondary text on the page, a card or a muted surface: labels, captions, the footer. | `#737373`     | `#a3a3a3`    |
| `--color-accent`               | `bg-accent`                 | A highlighted surface: a callout, a selected row.                                    | `#f5f5f5`     | `#262626`    |
| `--color-accent-foreground`    | `text-accent-foreground`    | Text on an accent surface.                                                           | `#171717`     | `#fafafa`    |
| `--color-border`               | `border-border`             | Rules, dividers and outlines.                                                        | `#e5e5e5`     | `#2e2e2e`    |

| Token            | Utilities                          | Default                                                                               |
| ---------------- | ---------------------------------- | ------------------------------------------------------------------------------------- |
| `--radius`       | `rounded, rounded-sm … rounded-xl` | `8px`                                                                                 |
| `--font-sans`    | `font-sans`                        | `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif` |
| `--font-heading` | `font-heading`                     | `var(--font-sans)`                                                                    |

- Dark mode: One mechanism: the theme's @media (prefers-color-scheme: dark) { @theme { --color-*: … } } block. Write each token's utility once (bg-card); every declaration that reads a color the dark block sets switches in dark mode. Use dark: only to pick a different token in dark mode. Opacity modifiers (bg-primary/10) keep the light value.
- Layers: Each layer owns the colors it sets: a color a layer sets in light mode and not in its dark block keeps that value in dark mode.
- Fills: A layer that sets --color-primary, --color-secondary, --color-accent without its -foreground gets black or white, whichever contrasts more, in each mode.
- Primitives: Primitive defaults sit beneath utilities: a class on a primitive overrides its default; a prop is an inline style and overrides both. `Email` paints `--color-background` and pads
  its content 16px each side (`gutter`); `Columns` stacks its cells below 600px unless
  `stack={false}`.
- Contrast: `email-contrast` checks every fixture in light and dark mode. Text below
  3:1 and a filled button below 1.5:1 against its surroundings are errors;
  text under 24px (18.5px bold) below 4.5:1 and a button below 3:1 are warnings.

## HTML elements

- `html`: flow content; attributes: `xmlns`, `xmlns:o`, `xmlns:v`, `xmlns:w`.
- `head`: flow content; attributes: global attributes only.
- `title`: text content; attributes: global attributes only.
- `style`: raw content; attributes: `type`.
- `meta`: void content; attributes: `name`, `content`, `charset`, `http-equiv`.
- `body`: flow content; attributes: `bgcolor`.
- `div`: flow content; attributes: `align`.
- `section`: flow content; attributes: `align`.
- `article`: flow content; attributes: `align`.
- `header`: flow content; attributes: `align`.
- `footer`: flow content; attributes: `align`.
- `main`: flow content; attributes: `align`.
- `center`: flow content; attributes: global attributes only.
- `p`: flow content; attributes: `align`.
- `blockquote`: flow content; attributes: `align`.
- `pre`: flow content; attributes: global attributes only.
- `h1`: flow content; attributes: `align`.
- `h2`: flow content; attributes: `align`.
- `h3`: flow content; attributes: `align`.
- `h4`: flow content; attributes: `align`.
- `h5`: flow content; attributes: `align`.
- `h6`: flow content; attributes: `align`.
- `span`: flow content; attributes: global attributes only.
- `strong`: flow content; attributes: global attributes only.
- `b`: flow content; attributes: global attributes only.
- `em`: flow content; attributes: global attributes only.
- `i`: flow content; attributes: global attributes only.
- `u`: flow content; attributes: global attributes only.
- `s`: flow content; attributes: global attributes only.
- `small`: flow content; attributes: global attributes only.
- `code`: flow content; attributes: global attributes only.
- `a`: flow content; attributes: `href`, `target`, `rel`, `name`.
- `img`: void content; attributes: `src`, `alt`, `width`, `height`, `border`, `align`.
- `table`: flow content; attributes: `width`, `height`, `border`, `cellpadding`, `cellspacing`, `align`, `bgcolor`.
- `caption`: flow content; attributes: `align`.
- `colgroup`: flow content; attributes: `span`, `width`.
- `col`: void content; attributes: `span`, `width`.
- `thead`: flow content; attributes: `align`, `valign`, `bgcolor`.
- `tbody`: flow content; attributes: `align`, `valign`, `bgcolor`.
- `tfoot`: flow content; attributes: `align`, `valign`, `bgcolor`.
- `tr`: flow content; attributes: `align`, `valign`, `bgcolor`, `height`.
- `td`: flow content; attributes: `align`, `valign`, `width`, `height`, `bgcolor`, `colspan`, `rowspan`.
- `th`: flow content; attributes: `align`, `valign`, `width`, `height`, `bgcolor`, `colspan`, `rowspan`.
- `ul`: flow content; attributes: global attributes only.
- `ol`: flow content; attributes: `start`, `type`.
- `li`: flow content; attributes: global attributes only.
- `br`: void content; attributes: global attributes only.
- `hr`: void content; attributes: `width`, `size`, `align`.

Global attributes: `id`, `title`, `lang`, `dir`, `role`.

## prepare.js

A message family of an HTML project can hold a `prepare.js` with one
`export function prepare(input, { strings })`. The object it returns is `view` in every channel of
that family. It is synchronous JavaScript that is never run: the compiler turns it into
operations inside the compiled template, and reports what it cannot turn, where it is written. The
second argument holds the strings of the message's language.

| Supported                                                          | Notes                                                                                                                                  |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `const, let, =, +=, ++`                                            | Destructuring takes defaults, which replace undefined and not null, and a list can take ...rest.                                       |
| `if / else, ?:, &&, \|\|, !`                                       | A field that may be missing is checked before it is used.                                                                              |
| `for (const item of items)`                                        | Over a list, a Map or a Set, or its keys(), values() or entries(), with break and continue.                                            |
| `for (let i = 0; i < items.length; i++)`                           | The counter moves by a fixed step to a fixed end.                                                                                      |
| `===, !==, <, >, <=, >=, == null`                                  | Text is ordered by code units, as JavaScript orders it. A field of the input is compared with == null, which covers null and left out. |
| `` +, -, *, /, %, `${value}` ``                                    | + joins text or adds numbers, never one of each.                                                                                       |
| `?., ??`                                                           | What is missing reads as undefined.                                                                                                    |
| `{ ...row, name }, [...items, item]`                               | An object names its fields literally. A list can spread a Map, a Set, or its keys(), values() or entries().                            |
| `function name() {}, (item) => …`                                  | A helper of the same file that does not call itself.                                                                                   |
| `new Map(), new Set(), Map.groupBy(items, key), Array.from(items)` | In insertion order.                                                                                                                    |
| `String(value), Boolean(value)`                                    |                                                                                                                                        |
| `import { fmt } from "@samva/markup/fmt"`                          | The one import.                                                                                                                        |

- list: `map`, `flatMap`, `filter`, `find`, `some`, `every`, `forEach`, `reduce`, `toSorted`, `slice`, `at`, `includes`, `indexOf`, `concat`, `join`, `push`, `keys`, `values`, `entries`, `toReversed`
- Map: `get`, `set`, `has`, `delete`, `keys`, `values`, `entries`
- Set: `add`, `has`, `delete`, `values`
- text: `slice`, `at`, `toUpperCase`, `toLowerCase`, `trim`, `includes`, `startsWith`, `endsWith`, `indexOf`, `split`, `replace`, `replaceAll`, `padStart`, `padEnd`
- Math: `min`, `max`, `round`, `floor`, `ceil`, `trunc`, `abs`

`sort` and `reverse` work on a list the function made itself, such as `[...items].sort(…)`.
`.replace()` and `.replaceAll()` take text for both arguments.

| Not supported                                      | Instead                                                                                                                          |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `while, do, for…in`                                | Write for…of, or a loop that counts.                                                                                             |
| `switch`                                           | Write if and else if.                                                                                                            |
| `try, throw`                                       | Check for the value with if, or use ??.                                                                                          |
| `async, await`                                     | Read what the message needs before the send, and put it in the input.                                                            |
| `class, this, var, a function that calls itself`   | Write const, let and a loop.                                                                                                     |
| `/pattern/`                                        | Use .includes(), .startsWith(), .split() or .replace() with text.                                                                |
| `== and != between two values`                     | Write === or !==.                                                                                                                |
| `row[name] on an object`                           | Name the field, or make a Map.                                                                                                   |
| `Changing the input`                               | Build a new list or object.                                                                                                      |
| `Reading .find() or .get() without a check`        | Use ?., ?? or if.                                                                                                                |
| `.keys(), .values() or .entries() as a list`       | Write [...map.values()].                                                                                                         |
| `field === null, field === undefined on the input` | Write == null, which covers both.                                                                                                |
| `.pop()`                                           | Read the last item with .at(-1), and take the rest with .slice(0, -1).                                                           |
| `.shift()`                                         | Read the first item with .at(0), and take the rest with .slice(1).                                                               |
| `.unshift()`                                       | Write [item, ...items].                                                                                                          |
| `.splice()`                                        | Build the list you need with .slice() or .filter().                                                                              |
| `.fill()`                                          | Build the list with .map().                                                                                                      |
| `.localeCompare()`                                 | Order with a.name < b.name ? -1 : a.name > b.name ? 1 : 0.                                                                       |
| `.toLocaleString()`                                | Use fmt from "@samva/markup/fmt", such as fmt.number(value).                                                                     |
| `.toLocaleDateString()`                            | Use fmt from "@samva/markup/fmt", such as fmt.date(value).                                                                       |
| `.toFixed()`                                       | Use fmt from "@samva/markup/fmt", such as fmt.number(value, { minimumFractionDigits: 2 }).                                       |
| `.toString()`                                      | Write String(value).                                                                                                             |
| `.match()`                                         | Send the parts as fields of the input.                                                                                           |
| `.reduceRight()`                                   | Write items.toReversed().reduce(…).                                                                                              |
| `.findLast()`                                      | Write items.toReversed().find(…).                                                                                                |
| `.findIndex()`                                     | Write for (const [index, item] of items.entries()).                                                                              |
| `Date`                                             | A message is the same each time it is rendered. Send the date in the input and format it with fmt.date from "@samva/markup/fmt". |
| `Intl`                                             | Use fmt from "@samva/markup/fmt".                                                                                                |
| `fetch`                                            | Read what the message needs before the send, and put it in the input.                                                            |
| `console`                                          | Remove it, and look at the prepared values in the preview.                                                                       |
| `Number`                                           | Send a number in the input.                                                                                                      |
| `parseInt`                                         | Send a number in the input.                                                                                                      |
| `parseFloat`                                       | Send a number in the input.                                                                                                      |
| `JSON`                                             | Read the fields the message shows.                                                                                               |
| `Promise`                                          | Read what the message needs before the send, and put it in the input.                                                            |
| `Symbol`                                           | Use text or a number.                                                                                                            |
| `RegExp`                                           | Use .includes(), .startsWith() or .split() with text.                                                                            |
| `globalThis`                                       | Read only the input.                                                                                                             |
| `process`                                          | Read only the input.                                                                                                             |
| `window`                                           | Read only the input.                                                                                                             |

One send stops with `prepare-limit` after 250,000 operations, 50,000 entries in what it builds,
1,000,000 characters of text, or 128 operations inside one another. Searching, trimming and comparing long text or
lists, and formatting, count as operations in proportion to what they read.

## WhatsApp entries

`whatsapp.html` holds one `<wa-template>` or one `<wa-authentication>`. It is checked against what
Meta documented on 2026-12-28. Whether a host or an account can send a form is theirs to say.

- Meta registers the words once, so nothing in them branches. A placeholder reads one input field.
- `whatsapp.review.json` beside the entry holds the examples Meta reviews, shaped like the input. It is
  neither a preview example nor a send, and only an edit to it changes what is submitted. Use
  invented data.
- A code and a product id are text: send `"048291"`, not `48291`.
- Keep the quick replies together, before or after every other button.

### Elements

- `<wa-template>`: A message you word yourself. Content: The parts below. `<wa-body>` is required.
  - `language` (required), fixed: Meta's language code. `language="en_US"`
  - `category` (required), fixed: utility or marketing. A one-time code is a `<wa-authentication>`. `category="utility"`
  - `parameters`, fixed: positional (default) registers {{1}}; named registers {{first_name}}. `parameters="named"`
  - `ttl-seconds`, fixed: How long Meta tries to deliver a send, within the range of its category. `ttl-seconds="600"`
- `<wa-header>`: One line of text, a media asset or a place, above the body. Content: Text with at most one placeholder, or nothing for another `type`.
  - `type`, fixed: text (default), image, video, document or location. `type="image"`
  - `src`, value: The https address of the asset a send delivers. Media only. `src="{{ order.photoUrl }}"`
  - `sample`, fixed: The asset Meta reviews: a project file or an https address. Media only. `sample="./assets/parcel.jpg"`
  - `latitude`, value: Degrees. Location only. `latitude="{{ depot.latitude }}"`
  - `longitude`, value: Degrees. Location only. `longitude="{{ depot.longitude }}"`
  - `name`, value: The place's name. Location only. `name="{{ depot.name }}"`
  - `address`, value: The place's address. Location only. `address="{{ depot.address }}"`
- `<wa-body>`: The message. Line breaks are kept; it cannot start or end with a placeholder. Content: Text with placeholders. Formatting is WhatsApp's own: `*bold*`, `_italic_`, `~struck~`.
- `<wa-var>`: Names the variable a placeholder registers, in a parameters="named" template. Content: One placeholder.
  - `name` (required), fixed: Lowercase letters and underscores. Without a `<wa-var>` the input path names it. `name="first_name"`
- `<wa-footer>`: One line of fixed text under the body. Content: Text without placeholders.
- `<wa-offer>`: A limited-time offer. Content: The offer in at most 16 fixed characters.
  - `expires`, value: When it ends: ISO 8601 with a zone, or milliseconds since 1970. `expires="{{ offer.endsAt }}"`
- `<wa-reply>`: A quick reply button. Content: The label.
  - `payload`, value: What the webhook of a tap carries back. `payload="stop-{{ order.id }}"`
- `<wa-url>`: A button that opens an https address. Content: The label.
  - `href` (required), value: A literal https site, which may end in one placeholder. The value there is percent-encoded in a preview, a send and the example Meta reviews. Write the rest of the address as it should be sent. `href="https://example.com/t/{{ order.trackingId }}"`
  - `tap-target`, value: Tapping the message opens the address too, under this title. First URL only. `tap-target="Offer details"`
  - `meta-app-id`, fixed: The Meta app of a deep link. Marketing only. `meta-app-id="634974688087057"`
  - `android-href`, fixed: The deep link Android opens instead. `android-href="example://deals"`
  - `android-store-href`, fixed: Where Android goes without the app. `android-store-href="https://play.google.com/store/apps/details?id=com.example"`
- `<wa-phone>`: A button that calls a number. Content: The label.
  - `number` (required), fixed: The number, with its country code and no spaces. `number="+15550100123"`
- `<wa-copy-code>`: A button that copies a coupon code. WhatsApp writes its label. Content: The code.
- `<wa-flow>`: A button that opens a WhatsApp Flow. Content: The label, and a `<wa-data>` for each value the first screen receives.
  - `flow` (required), fixed: The flow's handle. The host resolves it to each account's flow id. `flow="book-visit"`
  - `action`, fixed: navigate (default) opens `screen`; data-exchange lets the endpoint choose. `action="data-exchange"`
  - `screen`, fixed: The screen a navigate flow opens on. Required for navigate. `screen="WELCOME"`
  - `token`, value: Your own reference to this send of the flow. `token="{{ visit.token }}"`
- `<wa-data>`: A value the first screen of a flow receives. Content: Nothing.
  - `name` (required), fixed: The name the screen reads. `name="visit_id"`
  - `value` (required), value: The value. `value="{{ visit.id }}"`
- `<wa-call>`: A button that starts a WhatsApp call to the business. Content: The label, or nothing for "Call Now".
  - `ttl-minutes`, fixed: How long the button works: 1440 to 43200. `ttl-minutes="1440"`
  - `payload`, value: What the webhook of a tap carries back. `payload="stop-{{ order.id }}"`
- `<wa-call-permission>`: Asks whether the business may call. It takes no buttons beside it. Content: Nothing.
- `<wa-contact-request>`: A button that shares the contact's number. WhatsApp labels it "Share Contact Info". Content: Nothing.
- `<wa-booking>`: The booking card of an appointment. It is the only button of its message. Content: Notes shown in the card, with placeholders, or nothing.
  - `start` (required), value: ISO 8601 with a zone. `start="{{ visit.startsAt }}"`
  - `location`, value: Where, in at most 100 characters. `location="{{ visit.place }}"`
  - `phone`, value: A number to call about it. `phone="{{ visit.phone }}"`
  - `email`, value: An address to write to about it. `email="{{ visit.email }}"`
  - `href`, value: Where it takes place online. It may end in one placeholder. `href="https://example.com/j/{{ visit.room }}"`
  - `manage-href`, fixed: Where to change it. `manage-href="https://example.com/bookings"`
- `<wa-catalog>`: A "View catalog" button. Content: Nothing.
  - `thumbnail`, value: The product whose image is shown. Without it, the first in the catalog. `thumbnail="{{ hero.sku }}"`
- `<wa-products>`: A "View items" button that lists up to 30 products in up to 10 sections. Content: `<wa-section>`.
  - `thumbnail`, value: The product whose image is shown. Without it, the first listed. `thumbnail="{{ hero.sku }}"`
- `<wa-section>`: A titled group in `<wa-products>`. Content: `<wa-product>`.
  - `title` (required), value: At most 24 characters. `title="Left in your cart"`
  - `data-each`, value: Repeat for every row of an input list. Meta registers none of it. `data-each="item in cart.items"`
- `<wa-product>`: One product: the message's own, a card's or a section's. Content: Nothing.
  - `sku` (required), value: The product's content id in the catalog, as text. `sku="{{ product.sku }}"`
  - `catalog`, value: The catalog's id. Required except in a `<wa-section>`. `catalog="{{ store.catalogId }}"`
  - `data-each`, value: Repeat for every row of an input list. Meta registers none of it. `data-each="item in cart.items"`
- `<wa-carousel>`: Two to ten cards the reader swipes through. Content: `<wa-card>`.
- `<wa-card>`: A card. Every card of a carousel has the same parts. Content: A media `<wa-header>`, a `<wa-body>` of 160 characters or none, and one or two buttons; or a `<wa-product>` and at most one static `<wa-url>`.
  - `data-each`, value: Repeat for every row of an input list. Meta registers none of it. `data-each="item in cart.items"`
- `<wa-authentication>`: A one-time code. Meta writes the text. Content: One `<wa-otp>`.
  - `language` (required), fixed: Meta's language code. `language="en_US"`
  - `code` (required), value: One placeholder. The code is text of at most 15 characters. `code="{{ code }}"`
  - `security-recommendation`, flag: Adds Meta's advice not to share the code. `security-recommendation`
  - `expiration-minutes`, fixed: Adds Meta's line about when the code expires: 1 to 90. `expiration-minutes="10"`
  - `ttl-seconds`, fixed: How long Meta tries to deliver a send, within the range of its category. `ttl-seconds="600"`
- `<wa-otp>`: The button that copies or fills the code. Content: The copy label, or nothing for Meta's own, and the `<wa-app>` it can fill.
  - `type` (required), fixed: copy-code, one-tap or zero-tap. `type="copy-code"`
  - `autofill-label`, fixed: The label where an app can be filled. one-tap and zero-tap. `autofill-label="Autofill"`
  - `terms-accepted`, flag: You accept Meta's zero-tap terms. Required for zero-tap. `terms-accepted`
- `<wa-app>`: An Android app the code can be handed to. One to five, for one-tap and zero-tap. Content: Nothing.
  - `package` (required), fixed: The app's package name. `package="com.example.app"`
  - `signature` (required), fixed: The 11 character hash of its signing key. `signature="K8a/AINcGX7"`

### Forms

| Form                                                                                           | Category           | Meta's component           | Review payload         | Send    | Preview                                                   | Host    |
| ---------------------------------------------------------------------------------------------- | ------------------ | -------------------------- | ---------------------- | ------- | --------------------------------------------------------- | ------- |
| Body with numbered variables                                                                   | utility, marketing | `body`                     | whole                  | values  | all of it                                                 | unknown |
| Body with named variables                                                                      | utility, marketing | `body`                     | whole                  | values  | all of it                                                 | unknown |
| Text header                                                                                    | utility, marketing | `header`                   | whole                  | values  | all of it                                                 | unknown |
| Footer                                                                                         | utility, marketing | `footer`                   | whole                  | nothing | all of it                                                 | unknown |
| Quick reply: replies, with a payload for the webhook                                           | utility, marketing | `QUICK_REPLY`              | whole                  | values  | all of it                                                 | unknown |
| URL button: opens an address                                                                   | utility, marketing | `URL`                      | whole                  | values  | all of it                                                 | unknown |
| URL button with an Android deep link: opens an app, or the address without it                  | marketing          | `URL`                      | whole                  | nothing | all of it                                                 | unknown |
| Phone button: calls a number                                                                   | utility, marketing | `PHONE_NUMBER`             | whole                  | nothing | all of it                                                 | unknown |
| Coupon code: copies a code                                                                     | utility, marketing | `COPY_CODE`                | whole                  | values  | all of it                                                 | unknown |
| Image, video or document header                                                                | utility, marketing | `header`                   | needs an upload handle | values  | all of it                                                 | unknown |
| Location header                                                                                | utility, marketing | `header`                   | whole                  | values  | all of it                                                 | unknown |
| One-time code, copy-code: copies the code                                                      | authentication     | `otp`                      | whole                  | values  | Meta's printed wording, in en_US where it prints no other | unknown |
| One-time code, one-tap: fills the code in an Android app, or copies it                         | authentication     | `otp`                      | whole                  | values  | Meta's printed wording, in en_US where it prints no other | unknown |
| One-time code, zero-tap: hands the code to an Android app without a tap, or fills or copies it | authentication     | `otp`                      | whole                  | values  | Meta's printed wording, in en_US where it prints no other | unknown |
| Flow: opens a flow                                                                             | utility, marketing | `FLOW`                     | needs a flow id        | values  | all of it                                                 | unknown |
| Voice call: calls the business on WhatsApp                                                     | utility, marketing | `voice_call`               | whole                  | values  | all of it                                                 | unknown |
| Contact request: shares the contact's number                                                   | utility, marketing | `REQUEST_CONTACT_INFO`     | whole                  | nothing | all of it                                                 | unknown |
| Call permission request: lets the business call                                                | utility, marketing | `call_permission_request`  | whole                  | nothing | all of it                                                 | unknown |
| Booking: shows the booking                                                                     | utility            | `booking_status`           | whole                  | values  | all of it                                                 | unknown |
| Tap target: opens the first URL from a tap anywhere on the message                             | utility, marketing | `tap_target_configuration` | whole                  | values  | all of it                                                 | unknown |
| Media card carousel: replies, opens an address or calls, per card                              | marketing          | `carousel`                 | needs an upload handle | values  | all of it                                                 | unknown |
| Product card carousel: opens a product                                                         | marketing          | `carousel`                 | whole                  | values  | ids, not the catalog's names and prices                   | unknown |
| Catalog: opens the catalog                                                                     | marketing          | `CATALOG`                  | whole                  | values  | ids, not the catalog's names and prices                   | unknown |
| Multi-product list: opens a list of products                                                   | marketing          | `MPM`                      | whole                  | values  | ids, not the catalog's names and prices                   | unknown |
| Single product: opens the product in the header                                                | marketing          | `spm`                      | whole                  | values  | ids, not the catalog's names and prices                   | unknown |
| Limited-time offer: copies a code and opens an address                                         | marketing          | `limited_time_offer`       | whole                  | values  | all of it                                                 | unknown |

Body with numbered variables:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>
</wa-template>
```

Meta leaves open: How many variables a text of a given length may hold; Meta rejects too many and names no ratio.

Body with named variables:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility" parameters="named">
  <wa-body>Hi <wa-var name="first_name">{{ customer.firstName }}</wa-var>, order {{ order.number }} has shipped.</wa-body>
</wa-template>
```

Meta leaves open: Whether a name may hold a digit.

Text header:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-header>Order {{ order.number }}</wa-header>
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>
</wa-template>
```

Footer:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>
  <wa-footer>Reply STOP to opt out</wa-footer>
</wa-template>
```

Quick reply:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>
  <wa-reply payload="late-{{ order.number }}">It is late</wa-reply>
  <wa-reply>Thanks</wa-reply>
</wa-template>
```

URL button:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>
  <wa-url href="https://example.com/t/{{ order.trackingId }}">Track order</wa-url>
</wa-template>
```

URL button with an Android deep link:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="marketing">
  <wa-body>Our winter sale is on.</wa-body>
  <wa-url href="https://example.com/deals" meta-app-id="634974688087057" android-href="example://deals">View deals</wa-url>
</wa-template>
```

Phone button:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>
  <wa-phone number="+15550100123">Call us</wa-phone>
</wa-template>
```

Coupon code:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="marketing">
  <wa-body>Our winter sale is on.</wa-body>
  <wa-copy-code>{{ offer.code }}</wa-copy-code>
</wa-template>
```

Meta leaves open: Whether a utility template keeps its category with one; the compiler warns.

Image, video or document header:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-header type="document" src="{{ order.invoiceUrl }}" sample="https://example.com/sample.pdf"></wa-header>
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>
</wa-template>
```

Meta leaves open: Whether a WebP file can be the review sample; the compiler warns.

Location header:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-header type="location" latitude="{{ depot.latitude }}" longitude="{{ depot.longitude }}" name="{{ depot.name }}"></wa-header>
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>
</wa-template>
```

One-time code, copy-code:

<!-- prettier-ignore -->
```html
<wa-authentication language="en_US" code="{{ code }}" security-recommendation expiration-minutes="10">
  <wa-otp type="copy-code"></wa-otp>
</wa-authentication>
```

One-time code, one-tap:

<!-- prettier-ignore -->
```html
<wa-authentication language="en_US" code="{{ code }}" security-recommendation expiration-minutes="10">
  <wa-otp type="one-tap"><wa-app package="com.example.app" signature="K8a/AINcGX7"></wa-app></wa-otp>
</wa-authentication>
```

One-time code, zero-tap:

<!-- prettier-ignore -->
```html
<wa-authentication language="en_US" code="{{ code }}" security-recommendation expiration-minutes="10">
  <wa-otp type="zero-tap" terms-accepted><wa-app package="com.example.app" signature="K8a/AINcGX7"></wa-app></wa-otp>
</wa-authentication>
```

Flow:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="marketing">
  <wa-body>Our winter sale is on.</wa-body>
  <wa-flow flow="book-visit" screen="WELCOME" token="{{ visit.token }}">
  Book a visit
  <wa-data name="visit_id" value="{{ visit.id }}"></wa-data>
  </wa-flow>
</wa-template>
```

Meta leaves open: Whether a utility template may have one, how many, and beside which buttons.

Voice call:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>
  <wa-call ttl-minutes="1440" payload="{{ order.number }}">Call now</wa-call>
</wa-template>
```

Meta leaves open: Its category and count. The number must have Calling enabled.

Contact request:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ customer.firstName }}, order {{ order.number }} has shipped.</wa-body>
  <wa-contact-request></wa-contact-request>
</wa-template>
```

Meta leaves open: How many, and beside which buttons.

Call permission request:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ customer.firstName }}, may we call you about your order?</wa-body>
  <wa-call-permission></wa-call-permission>
</wa-template>
```

Meta leaves open: Whether a header or a footer may sit beside it; the compiler warns.

Booking:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="utility" parameters="named">
  <wa-header>Walking tour</wa-header>
  <wa-body>Hi {{ customer.firstName }}, your tour is confirmed.</wa-body>
  <wa-booking start="{{ visit.startsAt }}" location="{{ visit.place }}" href="https://example.com/j/{{ visit.room }}">
  Bring water, {{ customer.firstName }}.
  </wa-booking>
</wa-template>
```

Tap target:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="marketing">
  <wa-body>Our winter sale is on.</wa-body>
  <wa-url href="https://example.com/sale" tap-target="Offer details">Shop now</wa-url>
</wa-template>
```

Meta leaves open: How long its title may be. Meta enables it for verified, high-quality senders.

Media card carousel:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="marketing">
  <wa-body>Our winter sale is on.</wa-body>
  <wa-carousel>
    <wa-card>
      <wa-header type="image" src="{{ fern.photoUrl }}" sample="https://example.com/fern.jpg"></wa-header>
      <wa-body>From {{ fern.price }} today.</wa-body>
      <wa-url href="https://example.com/p/{{ fern.slug }}">Shop</wa-url>
    </wa-card>
    <wa-card>
      <wa-header type="image" src="{{ moss.photoUrl }}" sample="https://example.com/moss.jpg"></wa-header>
      <wa-body>From {{ moss.price }} today.</wa-body>
      <wa-url href="https://example.com/p/{{ moss.slug }}">Shop</wa-url>
    </wa-card>
  </wa-carousel>
</wa-template>
```

Meta leaves open: Whether a header, a footer or buttons may sit outside the cards; the compiler warns.

Product card carousel:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="marketing">
  <wa-body>Our winter sale is on.</wa-body>
  <wa-carousel>
    <wa-card data-each="item in picks">
      <wa-product sku="{{ item.sku }}" catalog="{{ store.catalogId }}"></wa-product>
    </wa-card>
  </wa-carousel>
</wa-template>
```

Meta leaves open: How a send fills a variable address on a card, which is refused.

Catalog:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="marketing">
  <wa-body>Our winter sale is on.</wa-body>
  <wa-catalog thumbnail="{{ hero.sku }}"></wa-catalog>
</wa-template>
```

Multi-product list:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="marketing">
  <wa-header>Still interested?</wa-header>
  <wa-body>These are waiting in your cart.</wa-body>
  <wa-products>
    <wa-section title="In your cart">
      <wa-product data-each="item in cart.items" sku="{{ item.sku }}"></wa-product>
    </wa-section>
  </wa-products>
</wa-template>
```

Single product:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="marketing">
  <wa-body>Our winter sale is on.</wa-body>
  <wa-product sku="{{ hero.sku }}" catalog="{{ store.catalogId }}"></wa-product>
</wa-template>
```

Limited-time offer:

<!-- prettier-ignore -->
```html
<wa-template language="en_US" category="marketing">
  <wa-offer expires="{{ offer.endsAt }}">Expiring offer!</wa-offer>
  <wa-body>Our winter sale is on.</wa-body>
  <wa-copy-code>{{ offer.code }}</wa-copy-code>
  <wa-url href="https://example.com/sale?code={{ offer.code }}">Shop now</wa-url>
</wa-template>
```

### Not supported

| Feature                                                                | Reason                                                                                                                                                      | Meta's page                                                                                                         |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| GIF header                                                             | Only the Marketing Messages API accepts it, and Meta documents no parameter for sending one.                                                                | https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components                      |
| Order details and checkout (India)                                     | A send carries a priced order whose fields Meta defines in its payments integration pages, which are not checked here.                                      | https://developers.facebook.com/documentation/business-messaging/whatsapp/payments/payments-in/orderdetailstemplate |
| Order status (India)                                                   | It continues an order-details payment by its reference, so it follows the support for those.                                                                | https://developers.facebook.com/documentation/business-messaging/whatsapp/payments/payments-in/orderstatustemplate  |
| Order details and payment request (Brazil)                             | Meta's pages contradict each other on the button mix and leave the Pix label and most send parameters unstated.                                             | https://developers.facebook.com/documentation/business-messaging/whatsapp/payments/payments-br/payment-request-cta  |
| Order details (Mexico), unified catalog and location request templates | Meta's index lists the pages and they do not load, so no rule can be sourced.                                                                               | https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview                        |
| Video call, postback, greeting, album and attachment parts             | The Graph API reference names the types and no guide says how to write or send them.                                                                        | https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates               |
| Flow icon and inline Flow JSON                                         | No guide documents the icon, and a flow is its own project file, so `<wa-flow>` names it by handle.                                                         | https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/sendingaflow                 |
| Media by id and a document's file name                                 | A media id belongs to one account, so a host that uploads assets replaces `link` with `id`; the file name is documented for messages and not for templates. | https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-media                  |
| Currency and date-time parameters                                      | Every parameter is sent as text, already formatted for the reader.                                                                                          | https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-media                  |

### WhatsApp findings

| Code                              | Meaning                                                                                                                 | Fix                                                                                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `whatsapp-authentication-code`    | The code of a <wa-authentication> is not one placeholder.                                                               | Write code="{{ code }}", and send the code as text.                                                       |
| `whatsapp-authentication-content` | A <wa-authentication> holds words or parts of its own; Meta writes the whole message.                                   | Keep one <wa-otp> in it, and choose the rest with attributes.                                             |
| `whatsapp-body-required`          | A WhatsApp template has no body.                                                                                        | Add <WhatsApp.Body>...</WhatsApp.Body>.                                                                   |
| `whatsapp-button-limit`           | The conditions can produce more buttons of a kind than Meta allows.                                                     | Remove buttons, or split the template.                                                                    |
| `whatsapp-button-order`           | The quick replies and the other buttons of a WhatsApp message are not two groups, or an offer's copy code is not first. | Keep the quick replies together, before or after every other button.                                      |
| `whatsapp-button-text`            | A WhatsApp button has no label or value between its tags.                                                               | Write the label or value as text between the tags.                                                        |
| `whatsapp-button-variable`        | A fixed label of a WhatsApp message holds a placeholder, which no send can fill.                                        | Write the words, and move the placeholder to <wa-body>.                                                   |
| `whatsapp-card-count`             | A WhatsApp carousel has fewer than 2 or more than 10 cards.                                                             | Write 2 to 10 cards.                                                                                      |
| `whatsapp-card-shape`             | The cards of a WhatsApp carousel do not all have the same, permitted parts.                                             | Give every card the same header kind, body and buttons, in the same order.                                |
| `whatsapp-category`               | Meta accepts this WhatsApp form in another category alone.                                                              | Set the category Meta names, or remove the part.                                                          |
| `whatsapp-combination`            | Two parts of a WhatsApp message cannot be registered together, or a form lacks a part it needs.                         | Keep the parts the form takes, or write a separate family.                                                |
| `whatsapp-conditional`            | A WhatsApp part branches or contains elements; Meta registers its text once.                                            | Choose the wording in the payload, or write separate templates.                                           |
| `whatsapp-flow`                   | A <wa-flow> names a screen and an action that do not go together.                                                       | Write screen="…" for a navigate flow, and leave it out for data-exchange.                                 |
| `whatsapp-header-markdown`        | A WhatsApp text header holds a formatting character, which Meta forbids there.                                          | Remove the character, or move the words to <wa-body>.                                                     |
| `whatsapp-header-media`           | A WhatsApp media header is not exactly one URL.                                                                         | Write the URL as the only child: a literal or one binding.                                                |
| `whatsapp-header-variables`       | A WhatsApp header text takes more than one variable.                                                                    | Keep one binding in the header and move the rest to the body.                                             |
| `whatsapp-length`                 | A WhatsApp part exceeds Meta's length limit.                                                                            | Shorten the text.                                                                                         |
| `whatsapp-otp-app`                | The apps and terms of a <wa-otp> do not fit its type.                                                                   | Add <wa-app> with a package and a signature to a one-tap or zero-tap button, and none to a copy-code one. |
| `whatsapp-product`                | A WhatsApp product, section or catalog reference is missing or out of place.                                            | Name the product's content id with sku and, outside a <wa-section>, its catalog.                          |
| `whatsapp-review-asset`           | A media header has no review sample, or one that is not a file of its kind.                                             | Write sample="./assets/parcel.jpg" with a file of the header's type.                                      |
| `whatsapp-review-example`         | Meta reviews an example of every variable, and the family submits none for this one.                                    | Add the field to whatsapp.review.json beside the entry.                                                   |
| `whatsapp-review-file`            | whatsapp.review.json cannot supply the examples Meta reviews.                                                           | Write one JSON object shaped like the input, with codes and ids as text.                                  |
| `whatsapp-structure`              | WhatsApp content sits outside Header, Body, Footer or Buttons.                                                          | Move it into <WhatsApp.Body>.                                                                             |
| `whatsapp-template-name`          | A <WhatsApp> names its Meta template; the name comes from the template's handle.                                        | Remove `name` from <WhatsApp>.                                                                            |
| `whatsapp-unsupported`            | Meta offers this, and SML cannot yet write it faithfully.                                                               | Use a supported form; the reference lists each deferral with its reason.                                  |
| `whatsapp-unverified`             | Meta's documentation does not settle whether a template may do this.                                                    | Test it on one account before relying on it, or use a documented form.                                    |
| `whatsapp-url-variable`           | A WhatsApp button URL has a variable anywhere but at its end.                                                           | Write the site literally and end with one variable: href="https://example.com/t/{{ order.trackingId }}".  |
| `whatsapp-variable-edge`          | A WhatsApp body starts or ends with a placeholder, which Meta rejects.                                                  | Write words before the first placeholder and after the last.                                              |
| `whatsapp-variable-name`          | A <wa-var> does not name one placeholder with one unused name.                                                          | Write <wa-var name="first_name">{{ customer.firstName }}</wa-var> in a parameters="named" template.       |

## Diagnostics

| Code                          | Meaning                                                                                                                                                                                     | Fix                                                                                                                                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `binding-syntax`              | A placeholder or directive holds something other than one input path.                                                                                                                       | Write one dotted path, such as {{ order.number }} or data-bind-href="order.trackingUrl".                                                                                                                              |
| `brand-import-conflict`       | The project imports two different brands.                                                                                                                                                   | Import one brand specifier everywhere.                                                                                                                                                                                |
| `brand-unavailable`           | The build has no brand to resolve a brand import.                                                                                                                                           | Create or select the brand the import names.                                                                                                                                                                          |
| `button-dynamic-label`        | A Button label is read at render time, so classic Outlook cannot size it.                                                                                                                   | Give the button a width: <Button width={200}>.                                                                                                                                                                        |
| `button-outlook-fallback`     | Classic Outlook needs a height and a plain string label to draw the button.                                                                                                                 | Give <Button> a height and a string label.                                                                                                                                                                            |
| `caniemail/unknown-coverage`  | A feature has no client-support data.                                                                                                                                                       | Verify it in the target clients.                                                                                                                                                                                      |
| `component-scope`             | A component reads the input directly; it sees only the props it is given.                                                                                                                   | Read props.name in the component and pass data-bind-name where it is used.                                                                                                                                            |
| `conditional-comment`         | An Outlook conditional comment, which the compiled message leaves out.                                                                                                                      | Remove it; the compiler writes the Outlook markup its layouts and buttons need.                                                                                                                                       |
| `css-conditional-variable`    | A custom property is redefined inside a conditional at-rule.                                                                                                                                | Keep the override on a class rule.                                                                                                                                                                                    |
| `css-import-unresolved`       | A stylesheet @import cannot be resolved.                                                                                                                                                    | Import the stylesheet from the template module, or use the theme.css layers.                                                                                                                                          |
| `css-parse-error`             | A stylesheet does not parse.                                                                                                                                                                | Fix the CSS at the reported location.                                                                                                                                                                                 |
| `css-unsupported-at-rule`     | An at-rule is not applied to email output.                                                                                                                                                  | Remove it or move the declarations into a class rule.                                                                                                                                                                 |
| `dangerous-html`              | dangerouslySetInnerHTML; there is no raw-HTML escape hatch.                                                                                                                                 | Write the markup as JSX.                                                                                                                                                                                              |
| `duplicate-attribute`         | An attribute is written twice.                                                                                                                                                              | Keep one.                                                                                                                                                                                                             |
| `dynamic-class`               | A class name is built at run time, and Tailwind cannot see it.                                                                                                                              | Write classes literally, or choose between literal lists: input.vip ? "bg-amber-100" : "bg-white".                                                                                                                    |
| `dynamic-definition`          | A definition field is spread or computed instead of written out.                                                                                                                            | Write each field as name: value.                                                                                                                                                                                      |
| `dynamic-expression`          | An expression outside the static profile: a call other than fmt.* and .map, a computed value, or a spread.                                                                                  | Compute the value where the message is sent and bind it from the payload.                                                                                                                                             |
| `dynamic-numeric-prop`        | A prop that sizes layout at compile time is not a number literal.                                                                                                                           | Write the number literally, for example height={44}.                                                                                                                                                                  |
| `email-component-degradation` | A component loses content or behavior when lowered to email.                                                                                                                                | Compare the email and web previews; provide an email-safe equivalent for content readers need.                                                                                                                        |
| `email-contrast`              | Text, or a filled button against its surroundings, falls below the contrast ratio in light or dark mode (below 1.5:1 a button is indistinguishable from its surface; WCAG 1.4.11 asks 3:1). | Pair background and text tokens (bg-primary with text-primary-foreground), give the theme's dark-mode @theme a value for the token, or choose colors that reach the required ratio.                                   |
| `email-external-asset`        | An image points at another site's URL; a hotlinked image can disappear, be blocked, track recipients or slow the message.                                                                   | Add the image to the project's files and import it (import logo from './logo.png'), then use the import as the src.                                                                                                   |
| `email-font-fallback`         | A font stack names a project font without a generic fallback.                                                                                                                               | End the stack with sans-serif, serif or monospace.                                                                                                                                                                    |
| `email-font-family`           | @font-face declares no font-family.                                                                                                                                                         | Add font-family.                                                                                                                                                                                                      |
| `email-font-format`           | @font-face uses a format other than WOFF2.                                                                                                                                                  | Convert the file to .woff2.                                                                                                                                                                                           |
| `email-font-missing`          | @font-face names a file the project does not hold.                                                                                                                                          | Add the file; paths resolve from the stylesheet's directory.                                                                                                                                                          |
| `email-font-src`              | @font-face declares no usable url() src.                                                                                                                                                    | Add a url() pointing at a .woff2 file.                                                                                                                                                                                |
| `event-handler`               | An event handler; email clients strip scripting.                                                                                                                                            | Remove the handler; use a link for interaction.                                                                                                                                                                       |
| `example-type-conflict`       | Two examples give one field values of different types.                                                                                                                                      | Use one type for the field in every example.                                                                                                                                                                          |
| `fixture-invalid`             | A fixture does not match the schema.                                                                                                                                                        | Change the fixture, or the schema, so every fixture is a payload a send could carry.                                                                                                                                  |
| `fixtures-not-static`         | A fixture is computed instead of written as data.                                                                                                                                           | Write each fixture as a literal object; an imported asset is allowed.                                                                                                                                                 |
| `formatter-arguments`         | A formatter got the wrong number of arguments.                                                                                                                                              | Match the formatter's signature in the contract.                                                                                                                                                                      |
| `hook-call`                   | A hook was called; templates have no state, effects or context.                                                                                                                             | Read the input through the function's parameter and send anything else in the payload.                                                                                                                                |
| `html-structure`              | An HTML file has a tag, quote or comment that is not closed, a closing tag with nothing to close, or a document put together out of order.                                                  | Close each element, quote and comment where it ends. A whole email document is <!doctype html>, then <html> holding one <head> and one <body>.                                                                        |
| `invalid-asset-base`          | The asset base is not an https URL or a path.                                                                                                                                               | Use an https URL, an absolute path, or a relative path.                                                                                                                                                               |
| `invalid-attribute-value`     | An attribute value is not a string or number, or contains control characters.                                                                                                               | Pass plain text.                                                                                                                                                                                                      |
| `invalid-binding-type`        | A binding has the wrong type for where it is used.                                                                                                                                          | Bind a field of the type the position needs, or send it in that type.                                                                                                                                                 |
| `invalid-button-number`       | A Button size prop is not a finite number.                                                                                                                                                  | Pass a finite number.                                                                                                                                                                                                 |
| `invalid-channel`             | A channel field is not shaped as the channel requires.                                                                                                                                      | Write email: { subject, preheader?, body } with each a function of the input.                                                                                                                                         |
| `invalid-columns-each`        | <Columns each> is not a list from the input.                                                                                                                                                | Write each={input.items} with a callback returning <Column>.                                                                                                                                                          |
| `invalid-columns-gap`         | <Columns gap> is set on a Columns whose cells are repeated with each or rendered conditionally.                                                                                             | Write each Column out unconditionally, or pad the cells instead of using gap.                                                                                                                                         |
| `invalid-columns-per`         | <Columns per> is not a positive integer literal.                                                                                                                                            | Write per={2}.                                                                                                                                                                                                        |
| `invalid-columns-stack`       | <Columns stack> is not a true or false literal.                                                                                                                                             | Write stack={false}, or leave it out to stack on narrow screens.                                                                                                                                                      |
| `invalid-content`             | An element holds content its content model does not allow.                                                                                                                                  | Move the child to a parent that accepts it.                                                                                                                                                                           |
| `invalid-directive`           | A data-each, data-key or data-bind directive is not written in a form the compiler reads.                                                                                                   | Write data-each="item in order.items", data-key="item.id" or data-bind-href="order.trackingUrl".                                                                                                                      |
| `invalid-example`             | An example file is not a JSON object.                                                                                                                                                       | Write one JSON object holding the input a send would carry.                                                                                                                                                           |
| `invalid-fixture-name`        | A fixture key is not a single path segment.                                                                                                                                                 | Use letters, digits, '.', '_' and '-', starting with a letter or digit.                                                                                                                                               |
| `invalid-input`               | A delivery sends a field in a type the message cannot show.                                                                                                                                 | Send the type the examples use.                                                                                                                                                                                       |
| `invalid-inputs`              | inputs.json says something of a field that it cannot say, or stands beside schema.json.                                                                                                     | Describe a field with type, enum, optional, nullable, limits, properties and items, or write a complete schema.json in its place.                                                                                     |
| `invalid-locale`              | A template's language, or a file in locales/, is not written as one.                                                                                                                        | Write locale: "en-US" in a TSX template, and { "strings": { … } } in locales/en.json.                                                                                                                                 |
| `invalid-number-prop`         | A primitive's numeric prop, such as <Email gutter>, is not a finite number in range.                                                                                                        | Pass a finite number the message allows, for example gutter={16}.                                                                                                                                                     |
| `invalid-preheader`           | The preheader is not a string.                                                                                                                                                              | Return a string.                                                                                                                                                                                                      |
| `invalid-schema`              | The schema uses JSON Schema keywords the compiler cannot validate against.                                                                                                                  | Use only the JSON Schema keywords the package README lists.                                                                                                                                                           |
| `invalid-slot`                | A slot is missing, repeated, named, or written outside a component.                                                                                                                         | Keep one <slot></slot> in the component that takes content.                                                                                                                                                           |
| `invalid-style`               | A style prop is not a static property object.                                                                                                                                               | Write style={{ backgroundColor: "#fff" }} with literal values, or use classes.                                                                                                                                        |
| `invalid-style-value`         | A style value is not a string or number.                                                                                                                                                    | Pass a string or number.                                                                                                                                                                                              |
| `invalid-subject`             | The subject is not one line of text.                                                                                                                                                        | Return a single-line string.                                                                                                                                                                                          |
| `invalid-template-id`         | The template id is not a lowercase kebab-case string literal.                                                                                                                               | Write id: "order-shipped".                                                                                                                                                                                            |
| `invalid-text`                | The plain-text body is not a string.                                                                                                                                                        | Return a string.                                                                                                                                                                                                      |
| `issue-layout`                | A newsletter issue layout does not declare only an email channel.                                                                                                                           | Use an email-only defineTemplate layout with one IssueContent slot.                                                                                                                                                   |
| `issue-slot`                  | An issue directive is invalid, or a layout does not contain exactly one unconditional content slot.                                                                                         | Import IssueContent, IssueTitle or IssueDate from @samva/markup/email in an issue layout; use documented literal props, no children, and place directives outside loops and conditions with exactly one IssueContent. |
| `layout-overlap`              | A style that puts one thing on top of another, which mail clients do not do.                                                                                                                | Place each thing in the flow, in its own row or column, or make what overlaps one image.                                                                                                                              |
| `layout-unsupported`          | A flex or grid layout that email cannot draw as a table, because its order, wrapping or sizes are not settled when the message is compiled.                                                 | Use a row, a column, or a grid with a number of equal columns, written in the order it is read.                                                                                                                       |
| `legacy-definition`           | The entry default-exports something other than defineTemplate.                                                                                                                              | Import { defineTemplate } from "@samva/markup" and default-export defineTemplate({ ... }).                                                                                                                            |
| `markdown-expression`         | An issue contains an expression or spread, which is never evaluated.                                                                                                                        | Replace expressions with literal prose or quoted static component attributes.                                                                                                                                         |
| `markdown-frontmatter`        | Issue frontmatter is missing or does not match the typed contract.                                                                                                                          | Provide title, slug and topic strings; use only the documented date (valid YYYY-MM-DD), preheader, seo and gate fields.                                                                                               |
| `markdown-html`               | An issue contains raw HTML rather than a supported SML component.                                                                                                                           | Use Markdown syntax or a component from the closed SML component set.                                                                                                                                                 |
| `markdown-prop`               | A Markdown component has an unknown, missing or invalid literal prop.                                                                                                                       | Use the component's documented props with quoted static values or bare boolean flags.                                                                                                                                 |
| `markdown-syntax`             | An issue contains syntax outside SML Markdown.                                                                                                                                              | Write Markdown prose and supported SML component tags.                                                                                                                                                                |
| `misplaced-metadata`          | A title, meta or link element sits inside the content, or is not one a message uses.                                                                                                        | Keep <title>, <meta name="preheader">, <link rel="stylesheet"> and <style> in <head>, or at the top level of an email.html without one.                                                                               |
| `missing-attribute`           | An element is missing a required attribute.                                                                                                                                                 | Add the attribute, for example alt on img.                                                                                                                                                                            |
| `missing-body`                | The email channel has no body.                                                                                                                                                              | Add body: (input) => (<Email>...</Email>).                                                                                                                                                                            |
| `missing-fixtures`            | The template declares no fixtures.                                                                                                                                                          | Add fixtures: { default: { ... } } with at least one valid payload.                                                                                                                                                   |
| `missing-head`                | Styles that cannot be inlined need a <head> to live in.                                                                                                                                     | Wrap the message in <Email>, or write those declarations inline.                                                                                                                                                      |
| `missing-input`               | A delivery leaves out a field the message always shows.                                                                                                                                     | Send the field, or show the content that reads it only when the field is there.                                                                                                                                       |
| `missing-prop`                | A component is used without a prop it reads.                                                                                                                                                | Add the attribute where the component is used.                                                                                                                                                                        |
| `missing-schema`              | The template declares no input schema.                                                                                                                                                      | Add schema: jsonSchema<Input>({ ... }).                                                                                                                                                                               |
| `missing-subject`             | The email channel has no subject.                                                                                                                                                           | Add subject: (input) => ....                                                                                                                                                                                          |
| `missing-translation`         | A message reads a string its locale file does not have.                                                                                                                                     | Add the string to locales/<locale>.json. Another language stands in only where that file names a fallback, and never in a WhatsApp template.                                                                          |
| `moved-import`                | The file imports an @samva/markup entry that moved.                                                                                                                                         | Import email components from "@samva/markup/email".                                                                                                                                                                   |
| `multiple-roots`              | The body renders nothing or more than one root.                                                                                                                                             | Wrap the body in a single element such as <Email>.                                                                                                                                                                    |
| `nesting-limit`               | The template nests deeper than the compiler reads.                                                                                                                                          | Flatten the structure.                                                                                                                                                                                                |
| `no-channel`                  | The template declares no channel body.                                                                                                                                                      | Add an email body.                                                                                                                                                                                                    |
| `no-template`                 | The entry does not default-export a template.                                                                                                                                               | Default-export defineTemplate({ ... }) imported from @samva/markup.                                                                                                                                                   |
| `non-project-import`          | The file imports something other than @samva/markup or a project file.                                                                                                                      | Remove the import, or copy the code you need into a project file.                                                                                                                                                     |
| `not-a-function`              | A channel field is not a function of the input.                                                                                                                                             | Write (input) => ... in place or declare the function in the project.                                                                                                                                                 |
| `preheader-without-shell`     | A preheader is set but the body has no <Email> shell to hold it.                                                                                                                            | Wrap the body in <Email>.                                                                                                                                                                                             |
| `prepare-limit`               | A preparation did more work, or made more data, than one message may.                                                                                                                       | Loop over the rows once, group with a Map, and return only what the message shows.                                                                                                                                    |
| `prepare-missing`             | A prepare.js has no `export function prepare`.                                                                                                                                              | Export one function named prepare that takes the input and returns the values to show.                                                                                                                                |
| `prepare-syntax`              | A prepare.js uses JavaScript that cannot be turned into data operations.                                                                                                                    | Use the form the message names, or compute the value before the send and put it in the input.                                                                                                                         |
| `prepare-value`               | A preparation uses a value in a way it does not allow, such as text where it needs a list.                                                                                                  | Check for the value first, or read the field that holds what the operation needs.                                                                                                                                     |
| `recursive-partial`           | A partial renders itself; partials are inlined at compile time.                                                                                                                             | Flatten the recursion, or repeat the structure with .map.                                                                                                                                                             |
| `reserved-attribute`          | An attribute is written only by a brand component.                                                                                                                                          | Render BrandFooter from the brand import instead of marking an element as the footer.                                                                                                                                 |
| `reserved-character`          | Text contains a private-use character the compiler reserves.                                                                                                                                | Remove the characters U+E000 to U+E003.                                                                                                                                                                               |
| `reserved-url`                | A URL is the unsubscribe placeholder only BrandFooter can write.                                                                                                                            | Render <BrandFooter /> instead.                                                                                                                                                                                       |
| `schema-not-static`           | The schema cannot be read without running code.                                                                                                                                             | Write the schema as a literal jsonSchema<Input>({ type: 'object', ... }).                                                                                                                                             |
| `statement-in-body`           | A body contains a statement (const, if, a loop); a body is one expression.                                                                                                                  | Use cond && <X />, cond ? <A /> : <B /> and .map, or send the computed value in the payload.                                                                                                                          |
| `syntax-error`                | A project file does not parse as TSX.                                                                                                                                                       | Fix the syntax at the reported location.                                                                                                                                                                              |
| `tailwind-dynamic-class`      | A class list is assembled at run time.                                                                                                                                                      | Write the classes literally.                                                                                                                                                                                          |
| `too-many-class-variants`     | A class list chooses between more literal lists than the compiler resolves.                                                                                                                 | Split the choice into fewer conditions, or move part of it to a partial.                                                                                                                                              |
| `unchecked-constraint`        | A limit in schema.json counts or compares fields this message does not read, so its deliveries are not held to it.                                                                          | State what must be there with required, or check the limit in the code that sends.                                                                                                                                    |
| `unguarded-optional`          | An optional field is read outside a guard, so a send without it would render a blank.                                                                                                       | Guard it with {input.field && ...}, or make the field required.                                                                                                                                                       |
| `unknown-component`           | A component the profile cannot read.                                                                                                                                                        | Import components from @samva/markup/email, the brand import, or the project.                                                                                                                                         |
| `unknown-field`               | A binding names a field the schema does not declare.                                                                                                                                        | Add the field to the schema, or bind a field it declares (the message suggests the nearest).                                                                                                                          |
| `unknown-formatter`           | fmt.<name> is not a formatter.                                                                                                                                                              | Use fmt.money, number, date, time, plural or list.                                                                                                                                                                    |
| `unknown-prop`                | A component is given an attribute it never reads.                                                                                                                                           | Remove the attribute, correct its name, or read it as a prop in the component.                                                                                                                                        |
| `unmatched-class`             | A class produced no styles.                                                                                                                                                                 | Use a class the theme or Tailwind defines, or write the style inline.                                                                                                                                                 |
| `unproven-binding`            | No example shows the value a binding reads, so its type is assumed to be text.                                                                                                              | Add the field to an example.                                                                                                                                                                                          |
| `unread-input`                | inputs.json describes a field that no message beside it reads.                                                                                                                              | Correct the name, or remove it.                                                                                                                                                                                       |
| `unresolved-asset`            | A relative URL names no asset in the project.                                                                                                                                               | Correct the path; it resolves from the file that writes it.                                                                                                                                                           |
| `unresolved-import`           | An import names no file in the project.                                                                                                                                                     | Check the path and the file extension.                                                                                                                                                                                |
| `unsafe-raw-text`             | Raw text content contains markup that could end its element.                                                                                                                                | Remove the offending sequence.                                                                                                                                                                                        |
| `unsafe-style-value`          | A style value contains CSS that could break out of its declaration.                                                                                                                         | Remove the offending characters.                                                                                                                                                                                      |
| `unsafe-url`                  | A URL uses a scheme email cannot send safely.                                                                                                                                               | Use an https URL, a mailto: or tel: link, or a bound URL.                                                                                                                                                             |
| `unsupported-attribute`       | An attribute the element does not support.                                                                                                                                                  | Use a supported attribute, or data-* and aria-*.                                                                                                                                                                      |
| `unsupported-element`         | An element outside the supported email vocabulary.                                                                                                                                          | Use an element from the contract's element table.                                                                                                                                                                     |
| `unsupported-head`            | A document's <head> holds something no mail client honors: a script, a refresh, a remote stylesheet, or metadata of a web page.                                                             | Remove it. An entry sets <title>, <meta name="preheader">, <link rel="stylesheet"> and <style>; the compiler writes the rest.                                                                                         |
| `unsupported-pattern`         | A parameter pattern or default value the profile cannot bind.                                                                                                                               | Use plain names or destructuring without defaults; declare the field required or guard it.                                                                                                                            |
| `unsupported-style-property`  | A style property name is not a CSS property.                                                                                                                                                | Write camelCase (backgroundColor) or a custom property (--brand).                                                                                                                                                     |
| `void-element-children`       | A void element has children.                                                                                                                                                                | Remove the children.                                                                                                                                                                                                  |
| `caniemail/<feature>`         | A CSS property, HTML element or attribute that a target email client ignores or partly supports (from the caniemail.com data), reported as caniemail/<feature>.                             | Use the alternative the message names, such as an email component instead of display: flex.                                                                                                                           |

## Upgrades

### `email-contrast`

Move the project's theme onto the theme vocabulary with one dark-mode block. In starter.css and theme.css, rename each color token to the vocabulary name for its role (reference.md, Theme): a page color to --color-background, the main text to --color-foreground, a surface to --color-card with --color-card-foreground, the brand or action color to --color-primary with --color-primary-foreground, subdued text to --color-muted-foreground, a highlight to --color-accent with --color-accent-foreground, rules to --color-border, body and heading fonts to --font-sans and --font-heading, and a corner radius to --radius. Keep every value.

Move each --color-<name>-dark value into @media (prefers-color-scheme: dark) { @theme { --color-<name>: <value>; } } under the renamed token, and delete the -dark tokens. In every template and partial, rename the utilities to match (bg-surface to bg-card, text-muted to text-muted-foreground, and so on) and delete each dark:…-dark class whose token now has a dark value; keep a dark: class only where it picks a different token in dark mode.

Then fix what email-contrast still reports at its location: pair each fill with its -foreground token, or give the dark block a value that reaches the ratio. Do not weaken the design to pass: keep the brand's colors and adjust the paired token.

Compile every entry and render every fixture in light and dark mode; confirm the light render is unchanged apart from fixes. Resolve errors before requesting one saved version for the whole project, approved by the user; do not publish.

### `legacy-definition`

Read the entry and its imports without executing them. For a default-exported defineEmail definition, import defineTemplate from "@samva/markup" and replace the definition call.

Preserve the entry path, template id, schema, named fixtures, content, design, bindings, conditions, project partials, assets, theme and brand imports. Replace render(input) returning { subject, preheader?, body } with email: { subject: (input) => ..., preheader: (input) => ..., body: (input) => ... }, retaining its parameter bindings and each returned expression; omit preheader when absent.

Inline module constants only when they are literal strings, numbers or booleans and their bindings are unambiguous; never substitute a fixture value for an input binding. Keep each channel function a single static-profile expression, and keep subject and preheader off <Email>.

Helper calls, `Math.*`, general arithmetic, render statements, spreads, computed properties and runtime clock or seed have no direct conversion. Rewrite with static-profile bindings, conditions, .map, .filter, project partials or `fmt.*` where equivalent; arithmetic is allowed only in formatter arguments and conditions. Otherwise compute the value in the sender, declare a payload field in the schema and every fixture, and explain the required sender change. Never guess time, randomness or computed data.

Explicit text has no email-channel field: plain text is derived from the body. If deriving it changes intended content, or another construct cannot be preserved, explain the tradeoff and ask rather than silently discard it. Do not drop fixtures, weaken validation or hide diagnostics.

Convert every affected entry in the project at its existing path, including emails/ entries. Compile each entry, render every declared fixture and inspect the affected output. Resolve errors before requesting one saved version for the whole project, approved by the user; do not publish.

### `moved-import`

Replace every import from "@samva/markup/email/components" with "@samva/markup/email" in every project file, templates and partials alike. The imported names are unchanged; change only the specifier.

Compile each entry and render every declared fixture to confirm the output is unchanged. Resolve errors before requesting one saved version for the whole project, approved by the user; do not publish.

## Quality bar

- Run the check until it reports no errors, then render every fixture.
- Cover every branch with a fixture: default, missing optional fields, many items.
- Look at the render at desktop and mobile widths before finishing.
- Compute anything the profile cannot express where the message is sent and add it to the schema.
