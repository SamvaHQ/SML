## @samva/markup@0.28.0

### Edit a message where it stands

Use `@samva/markup/edit` to change the whole text of a part with its fields in place, move a part
beside any other, start a new one in the theme's own style, and give a missing field a word to show.
`extractSection` and `planSection` take a section from one message to another with its components,
styles and images, and refuse one whose image reaches its place through a component's prop. An edit through `@samva/vite` can add the files it needs, as one step to undo.

`@samva/editor` moves, copies, adds and removes the sections of a message from its outline or its
panel, and sets typeface, spacing, corners and alignment on the selected part. A text shows its fields
in place, with what to show when one is missing. On a phone the panel is one sheet under the message, and
the assistant in it can take the whole height, as it does while a keyboard is up. A WhatsApp preview
reads as one message with its fields in place, and typing a space at the end of a WhatsApp or SMS
message no longer loses it.

A host can put its assistant in that panel with `placement: "panel"`, read the selected part in terms
of its source from `onSelectContent` or `workspace.selected`, and make edits with `planEdit`,
`applyEdit` and `undoEdit`. The optional `sections` capability keeps sections for other messages.
Hosts that add none of these keep working, and show none of the controls that need them.

## @samva/markup@0.27.0

### Compare edits in memory

Use `@samva/vite/edit` to compare two in-memory versions of a message project, check what changes
for senders and try repairs with your own compiler. Your editor keeps control of storage and saves.

## @samva/markup@0.26.0

### Keep the whole sender contract for an email

With `schema.json` beside an email, write `<html data-input-schema="full">` to validate every
delivery against that schema, including fields the email never displays. Other entries keep their
own contracts. Rename custom `data-input-schema` attributes on content elements and update their
CSS selectors.

### Bind an email's language and individual styles

Use `<html lang="{{ language }}">` with a declared list of language tags or choose a tag in
`prepare.js`. Bind a hex color with `data-bind-style-color="ink"`, or bind the background color,
border color, width, radius or style. Empty values leave the static CSS in place.

Update renderers before using these bindings. They require the version 3 capability
`constrained-bindings` so the same limits hold in email, web pages and previews.

## @samva/markup@0.25.0

### Breaking change · SML no longer compiles TSX templates

[Move each message to its own directory](https://github.com/SamvaHQ/SML/blob/e3ff96b1346582b85dd5c2f10f63b380c03c9bac/packages/markup/README.md#move-from-tsx).
For example, replace `templates/welcome.tsx` with `templates/welcome/email.html` and put one
sample input in `templates/welcome/examples/standard.json`. Add `whatsapp.html` or `sms.txt`
alongside the email for other channels.

**Before you switch**

- Each channel gets its own ID. You can pin the old ID to one channel in `sml.json`. Check the
  WhatsApp name Meta approved before choosing, then update the other callers.
- The starter uses `welcome-email`. Supply nonempty `ctaUrl`, `membersUrl` and `trialEndsAt`.
  The invite link uses `membersUrl`.
- Upgrade the renderer first. It reads compiled versions 2 and 3. A missing required value now
  causes `render` and `previewEmail` to throw a `RenderError` with the code `missing-input`.

**What’s new**

- Share layouts, components and translations. Group or sort data in `prepare.js`.
- Start with inferred inputs. Declare individual fields in `inputs.json` or a full schema in
  `schema.json`. Generate TypeScript types with `sml types`.
- Run `sml check --examples` to try missing fields and blank text. Save useful cases as examples.
- Preview a shared edit in Studio or with `sml edit --dry-run`. See which messages, links and
  sender requirements change. Studio and the CLI share undo history.
- Email gets table fallbacks for supported flex and grid layouts. WhatsApp adds authentication
  templates, media headers and carousels. SMS counts now account for emoji at segment boundaries.

[Host upgrade notes](https://github.com/SamvaHQ/SML/blob/e3ff96b1346582b85dd5c2f10f63b380c03c9bac/.tegami/html-authoring.md#update-a-host-or-integration)
cover the editor contract, removed exports and updated email parity digests.

## @samva/markup@0.24.1

### Remove link underlines in more email clients

Inline a `text-decoration` shorthand for Tailwind's `no-underline`, `underline`,
`line-through`, and `overline` utilities so email viewers that ignore
`text-decoration-line` render the intended decoration. Preserve separately
specified decoration color, style, and thickness.

The compiler and HTML parity digests change because brand footer links now
include `text-decoration:underline`.

## @samva/markup@0.23.1

### Report a client caniemail has no data for as unknown coverage

The email compatibility check no longer fails when a declaration names a feature the pinned caniemail data covers for some clients but not others, such as `word-wrap`, which has no Gmail iOS entry. That client gets a `caniemail/unknown-coverage` info finding located at the source, and every other finding for it is still reported. Compiled output is unchanged.

## @samva/markup@0.22.0

### Render an issue's title and date in its layout

Issue layouts can place the issue's title and date with the static `IssueTitle` and `IssueDate` directives from `@samva/markup/email`, in email and web output:

```tsx
<h1><IssueTitle /></h1>
<p><IssueDate /></p>
<IssueContent />
```

`IssueDate` reads an optional `date: YYYY-MM-DD` frontmatter field and formats it at compile time like `fmt.date` (medium, en-US, UTC); literal `style` and `locale` props override that. A missing date renders nothing. Both directives are refused outside issue layouts and inside loops or conditions. Output for existing templates is unchanged.

## @samva/markup@0.21.0

### Let a publication shell supply the web background

Pass `rootBackground: "transparent"` to `render(template, input, { target: "web", ... })` to omit the web root's default theme background. Existing web renders retain it by default. Authored background styles and email output are unchanged.

## @samva/markup@0.19.0

### Author newsletter issues in SML Markdown

Parse `issues/*.md` with typed YAML frontmatter and static SML component tags through
`@samva/markup/markdown`. Unknown components, raw HTML, expressions, and invalid metadata return
located diagnostics. Prose and component attributes retain exact editable source spans. Prose
edits preserve ordinary punctuation and protect only syntax-sensitive delimiters and whitespace.

Compile each issue into an email-only TSX layout containing one `<IssueContent />` from
`@samva/markup/email`, then render the shared document to email or web. Vite discovers issues
separately from template entries and includes them in project build, render, and export workflows.
Existing template email output and golden digests are unchanged.

### Render email templates as web pages

**Breaking:** replace `render(template, input, { channel })` with
`render(template, input, { target })`. Use `target: "email"`, `"sms"`, or `"whatsapp"` for message
delivery, and `target: "web"` for the semantic HTML body and head hints of an email template.
Recompile stored templates to compiled document version `sml: 2` before rendering them with this
version. Compilation digests change with this document format.

Email and web share the template's components, bindings, conditions, loops, and source positions.
Email preserves the existing rendered HTML, subject, preheader, and text byte for byte, including
Outlook fallbacks. The web target emits semantic HTML with styles supplied separately to the page
shell. `templateEmailDegradations` locates component fidelity declarations in source, and
`checkCompatibility` reports content losses alongside client HTML findings.

### An important declaration keeps `!important` when it is inlined

A stylesheet `!important` that wins the cascade is written onto the element's `style` with `!important`. The flag used to decide the winner and then disappear, so a later important rule could override the inlined value. An author's own important inline style is kept the same way.

A logical padding shorthand keeps that flag on every physical side. `padding-inline: 3px 4px !important` becomes `padding-left: 3px !important` and `padding-right: 4px !important`.

A property the generated dark-mode class restates is inlined without `!important`, including a declaration that only overlaps the color that changed. That class also uses `!important`, and an important inline style would keep the light color. A weaker rule kept in the head, such as a hover, is copied onto a more specific selector so it does not take that color; the copy inside the dark-mode query keeps the theme switch. A stronger rule is copied again after that guard. A shorthand in that copy also restates any locked longhand that still outranks it, so the shorthand does not reset a stronger inline color. The dark-mode copy resolves that shorthand and the longhand at their dark values. A pseudo-element keeps the color it sets for itself.

## @samva/markup@0.17.0

### One compiler for every host, one render, one error model

Breaking. Update imports and calls as follows:

| Before                                                                         | After                                                                                                                   |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `renderIr(ir, input, options)`                                                 | `render(template, input, { channel: "email", ...options })`                                                             |
| `renderIrSms(ir, input)` (a string)                                            | `render(template, input, { channel: "sms" })` (`{ text, segments }`)                                                    |
| `renderIrWhatsApp(ir, input)`                                                  | `render(template, input, { channel: "whatsapp" })`                                                                      |
| `renderIrPreview` from `./render`                                              | `previewEmail` from `./edit`                                                                                            |
| `TemplateIr`, `SML_IR_VERSION`                                                 | `CompiledTemplate`, `COMPILED_TEMPLATE_VERSION`                                                                         |
| `IrRenderError`                                                                | `RenderError`, a tagged error                                                                                           |
| `compileTemplate(...).ir`                                                      | `compileTemplate(...).template`                                                                                         |
| `checkStaticProfile(files, entry, plugin)`                                     | `checkTemplate(files, { entry, brandPlugin })`                                                                          |
| `introducedProfileErrors`                                                      | `introducedErrors`                                                                                                      |
| `checkTemplateCompatibility`, `checkEmailCompatibility` from `./compiler`      | `checkCompatibility`, `checkHtmlCompatibility` from `./compatibility`                                                   |
| `renderBrandFooter(brand, { unsubscribe })`                                    | `compileFooter(brand)`, which returns `{ footer, diagnostics }`; strip the unsubscribe row with `withoutUnsubscribeRow` |
| `renderBrandSample` from `./brand-sample`                                      | `previewBrand(brand)` from `./compiler`                                                                                 |
| `parseBrandSpecifier(s, plugin)`, `projectBrandSpecifier(files, path, plugin)` | `parseBrandSpecifier(s, { brandPlugin })`, `projectBrandSpecifier(files, { themePath, brandPlugin })`                   |
| `@samva/vite` `TemplateBuild.ir`, `CompiledEntry.ir`                           | `.compiled`                                                                                                             |

- `./compiler` now loads in a browser. caniemail, whose glob dependency reads Node's `process`, is
  only in `./compatibility`.
- `./compiler` exports only `compileTemplate`, `checkTemplate`, `introducedErrors`,
  `compileFooter`, `previewBrand` and the brand specifiers. The cascade, CSS, Tailwind and
  serializer helpers are no longer public, and `./brand-sample` is removed.
- Compile and check functions return diagnostics and do not throw for bad input; `render` throws
  only `RenderError`, including for a compiled template version it does not know. Stored compiled
  templates keep their `sml` key and stay readable.
- `readSmsChannel` and `readWhatsAppChannel` return `undefined` instead of `null`.

### Design mode and pins

The preview bar has a **Design** switch. In Design, a click on the email selects it with a
toolbar that steps out to its container, moves, duplicates or deletes it, and beside a docked
assistant the element's properties sit next to the email. Edits from the toolbar, the properties
and the fixture data are staged instead of saved one field at a time: the preview shows them, a
dock counts them, and undo, redo, reset (after a confirm) and a locked before-and-after compare
work over them. **Apply** saves them as one version named "Design: N edits". Leaving Design waits
for the edits to be applied or reset, and Design waits while an assistant turn is running.

The Design tab speaks the author's language. Layers name the blocks and elements the template
wrote (`Section`, `Button`, `Heading`, `Text`, `Image`) and leave out the compiler's tables and
cells; a loop's copies are one layer. The inspector names the element and the blocks around it,
with no internal paths, and edits it with plain controls: text with data bindings shown as chips,
image description and size, component settings, theme colors as named swatches, type size and
weight, alignment, and spacing. Each change is staged like any Design edit. The raw props and
classes are under **Advanced**, and the whole template is in Source.

Beside a docked assistant, the **Pin** switch drops numbered pins on parts of the email. A tray
lists them with a note each, removes one at a time, and clears all after a confirm.

For hosts:

- `EditorProvider` takes `onPinsChange`, called with every `EditorPin` in tray order whenever the
  pins change. The `rail.assistant` contribution reads `workspace.pins` and gets `removePin` and
  `clearPins`, so a chat can attach pins to its next message and clear them once sent.
- `workspace.design` reports `{ on, pending, applying, waiting }`. Hold the chat while `waiting`
  is true.
- `versions.save(revision, options)` receives `options.message`, the name the editor asks for.
  The parameter is optional, so an existing host keeps working and names versions itself.

### A warning for hotlinked images

`email-external-asset` warns when an email's image points at an absolute URL outside the project's
asset base. A hotlinked image can disappear, be blocked, track recipients or slow the message; the
fix is to add the image to the project and import it. It is a warning, so every template that
compiled before still compiles, and compiled output is unchanged: the email parity digests do not
move.

## @samva/markup@0.16.0

### The brand footer is one line

`BrandFooter` renders the company name, social links and the unsubscribe link on one line,
separated by `·`, with the postal address on the line below. It follows a `text-left` or
`text-right` `className` instead of always centering. Sends without an unsubscribe group drop only
the unsubscribe link and its separator, and still strip the row of footers compiled before this
release.

This is an intended change to published output: the email parity digests
(`packages/markup/tests/support/email-parity.ts`) move with the new footer markup, and Samva's hosted
runtime must take the same values when it repins to this release.

### Render a brand sample in the browser

`@samva/markup/brand-sample` exports `renderBrandSample` without caniemail, whose glob dependency
reads Node's `process` when it loads. Import it to preview a brand in a browser; `./compiler`
still exports `renderBrandSample` for Node, Bun and Workers.

## @samva/markup@0.15.0

### WhatsApp template FLOW buttons

`<WhatsApp.FlowButton flow="order-survey">Take survey</WhatsApp.FlowButton>` adds a Meta FLOW
button to a WhatsApp template. `flow` is the Samva flow handle (lowercase kebab-case, the file
`flows/<handle>.json` in the template project); Samva maps it to Meta's flow id per business
account when it registers the template. `action` is `navigate` by default or `data_exchange`, and
`screen` names the screen a `navigate` flow opens on (omitted, the flow's first entry screen);
`screen` is refused with `data_exchange`. `flow`, `action` and `screen` are string literals, and a
template holds at most one flow button.

The IR button is `{ type: "flow", text, flow, action, screen? }`, and the rendered WhatsApp
channel and the editor preview carry it. The editor shows a flow button as a locked row; it is
authored in source.

## @samva/markup@0.14.0

### A semantic theme vocabulary, one dark-mode mechanism and a contrast check

Every project compiles over a default theme in a shadcn-style vocabulary: `background`,
`foreground`, `card`, `primary`, `secondary`, `muted`, `accent` (each with its `-foreground`),
`border`, `--radius` (with `rounded-sm` to `rounded-xl` derived from it), `--font-sans` and
`--font-heading`. `starter.css`, a brand and the project's own `@theme` set the same names, so
`bg-card` or `text-primary-foreground` resolve in any project and a theme restyles every block that
reads them. `reference.md` and `contract.json` list the tokens, their roles and their defaults;
`@samva/markup/brand` exports `THEME_COLOR_ROLES`, `THEME_TOKENS` and `DEFAULT_THEME`.

Dark mode is one mechanism: the theme's `@media (prefers-color-scheme: dark) { @theme { … } }`
block, in project CSS and brand CSS alike. The compiler gives each element whose inlined styles
read a color that block redefines a generated `sml-dark-*` class with a dark-mode rule, so a block
writes `bg-card` once. Explicit `dark:` utilities still apply after it and resolve theme colors at
their dark values. A layer that sets a color in light mode only keeps it in dark mode, and a layer
that sets `--color-primary`, `--color-secondary` or `--color-accent` without its `-foreground` gets
black or white by contrast.

Breaking: the `-dark` suffix convention is gone. Nothing lowers a dark color to
`--color-<name>-dark` any more; move those values into the dark-mode block and drop the matching
`dark:…-dark` classes. `brandTailwindCss`, `brandThemeVariables`, `darkVariableName`,
`BRAND_COLOR_VARIABLE`, `BRAND_FOREGROUND_VARIABLE` and the `brand-css-dark-conflict` finding are
removed; `brandForegroundDefaults(brand)` is `foregroundDefaults(light, dark)` over the fills.
The brand footer and logo use `text-muted-foreground`.

The primitives read the theme. `Email` paints the page color (`--color-background` by default) on
the body and, as `bgcolor`, on the wrapper table, and pads its content 16px each side (`gutter`).
`Section` treats a pixel width as a maximum, so it fits a phone. `Columns` stacks its cells below
600px (`stack={false}` keeps a row) and spaces them with `gap` in both layouts. `Button`, `Link`
and `Divider` default to the primary fill, the primary color and the border color through classes
a utility on them overrides; their explicit props are inline styles as before. These change the
compiled output of every template, so the email-parity golden digests change.

`checkEmailCompatibility` adds `email-contrast`: each fixture is judged in light and dark mode,
and text below 3:1 or a button below 1.5:1 against its surroundings is an error located at the
element; normal-size text below 4.5:1 and a button below 3:1 are warnings. New diagnostic codes:
`email-contrast`, `invalid-columns-stack`, `invalid-columns-gap` and `invalid-number-prop`.

The email starter is redesigned on the vocabulary from copyable blocks in `templates/blocks/`.

## @samva/markup@0.13.1

### The authoring reference omits channel-only upgrade recipes

`generated/reference.md` lists upgrade recipes only for diagnostics that apply to every template,
matching its diagnostics table and `contract.json`. The `whatsapp-template-name` recipe stays in the
diagnostic codes, where an agent migrating a WhatsApp template reads it.

## @samva/markup@0.13.0

### Meta's WhatsApp template name comes from the template's handle

`<WhatsApp>` no longer takes `name`. Samva registers each WhatsApp template with Meta under its
handle, so an authored name could only disagree with it. A template that still sets `name` fails
with `whatsapp-template-name`, which carries an upgrade recipe: remove the attribute.

`WhatsAppProps`, `IrWhatsApp`, `RenderedIrWhatsApp`, `WhatsAppChannelForm` and the editor host's
`WhatsAppRender` drop `name`. A `WhatsAppEdit` attribute edit names only `language` or `category`,
with a string value. The WhatsApp workspace no longer shows a Template name field.

## @samva/markup@0.11.4

### Diagnostics carry their upgrade recipe

A template diagnostic whose code marks an incompatible template format now includes `upgrade`, the
agent instructions for migrating the template, in structured results and after `Fix:` in formatted
output.

## @samva/markup@0.11.2

### Published files no longer point at missing source maps

The packages no longer build source maps, so no published JavaScript or declaration file ends in a
`sourceMappingURL` comment for a `.map` file the package does not ship. Devtools and bundlers stop
requesting maps that 404.

### `@samva/editor` accepts any compatible `@samva/markup`

`@samva/editor` and `@samva/vite` both depend on `@samva/markup` with a caret range, so a project
that installs both resolves one copy of the compiler.

### The editor's mock project uses a reserved domain

`@samva/editor/mock` addresses its sample brand at `nimbus.example` instead of a registered domain.
The mock's logo URL no longer resolves, so the demo shows its alt text.

### The editor keeps up with rapid saves on Linux

`samvaEditor()` turns on the watcher's pending-write tracking unless the project configures its
own, so a save that lands within 50 ms of the previous one still reaches the editor on Linux. Event
streams load the template catalog before they connect, so the first edit after opening the editor
is reported as a change.

## @samva/markup@0.11.0

### Breaking: `@samva/markup` reads brand and footer names from a brand plugin

Templates do not change: `samva:brand`, `BrandLogo`, `BrandFooter` and the unsubscribe row work as
before, because Samva's brand plugin is the default.

A host that compiles or renders templates can pass its own `BrandPlugin` as `brandPlugin` to
`compileTemplate`, `transformProject`, `projectBrandSpecifier`, `parseBrandSpecifier`,
`checkStaticProfile`, `renderIr`, `compileEmail`, `renderBrandFooter`, `renderBrandSample`,
`brandComponents`, `renderedFooterMarkers` and `withoutUnsubscribeRow`. The plugin names the brand
import, the attributes that mark the footer and its unsubscribe row, the unsubscribe link's URL
placeholder, and the attribute that marks that link as untracked.

`BrandFooter`'s unsubscribe link now carries `data-samva-no-track` instead of SES's
`ses:no-track`. A host that delivers mail through SES turns the marker into `ses:no-track` before it
sends.

`@samva/markup/brand` exports `samvaBrandPlugin` and the `BrandPlugin` type in place of
`FOOTER_ATTRIBUTE`, `UNSUBSCRIBE_ROW_ATTRIBUTE` and `UNSUBSCRIBE_URL_PLACEHOLDER`; read
`samvaBrandPlugin.footerAttribute`, `.unsubscribeRowAttribute` and `.unsubscribeUrlPlaceholder`.
`@samva/markup/compiler` no longer exports `BRAND_SPECIFIER`; read `samvaBrandPlugin.specifier`.

### Breaking: supply brand resolution to the authoring toolchain

`@samva/vite` accepts `brandResolver` and `brandPlugin` on the editor plugin and its dev, project,
build, render and export APIs. A brand import without a resolver fails with `brand-unavailable`.
Standalone callers supply a resolver; the package does not read Samva credentials, invoke the
Samva CLI or load Samva brand snapshots. The `offline` option and Samva snapshot helpers move to
the CLI.

`samva templates dev`, `check`, `build`, `render`, `snapshot` and `export` supply the Samva resolver
and brand plugin, preserving live lookup, cached snapshots and brand diagnostics.

## @samva/markup@0.10.0

### Breaking: `@samva/markup` publishes 17 entries in two tiers

Template files import `@samva/markup`, `@samva/markup/email`, `@samva/markup/fmt`,
`@samva/markup/sms`, `@samva/markup/whatsapp` and `@samva/markup/input-schema`. Email components
move from `@samva/markup/email/components` to `@samva/markup/email`, the entry `jsxImportSource`
already names. A template that still imports the old path fails with `moved-import`, which names
the replacement.

Hosts import five tooling entries:

| Entry                       | Replaces                                                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `@samva/markup/compiler`    | `./compiler`, `./static`, `./template` (`TEMPLATE_NAME_PATTERN`), `./email/brand-footer`                                   |
| `@samva/markup/diagnostics` | `./diagnostics`, `./diagnostic-codes`, `./email/diagnostics`                                                               |
| `@samva/markup/render`      | `./ir`, `./render-ir`, `./preview`, `./email/render`, `./email/html`, `./email/text`, `./email/elements`, `./sms-segments` |
| `@samva/markup/edit`        | `./source-edit`, `./channel-edit`, `./source-locations`                                                                    |
| `@samva/markup/brand`       | `./email/brand`, `./email/assets`, `./theme-css`                                                                           |

`@samva/markup/reference.md` replaces `@samva/markup/generated/*`. `tailwindcss`, `css-tree`,
`caniemail` and `@babel/parser` are dependencies instead of optional peers, so a project that
depends on `@samva/markup` alone can run `samva templates check`.

## @samva/markup@0.9.0

### Breaking: remove textual email SML APIs

`@samva/markup` removes textual email SML components and grammar types, plus the
`@samva/markup/candidate`, `/classes`, `/checks`, `/model`, `/ops`, `/registry`, and `/tsx-tracer`
subpaths. Email templates use TSX `defineEmail` modules and lower directly to subject, HTML, and text
through the email semantic tree. The structured SML language and compiler remain for SMS and
WhatsApp.

`@samva/vite` removes `darkClassCount` from the public `AuthoringValidationSummary` returned by its
emit API. Email validation no longer reports a count derived from textual email SML classes.

### Breaking: the executing template runtime and the textual SML grammar are removed

A template is `defineTemplate` in the static profile, compiled to IR; nothing in `@samva/markup`
runs a template any more.

- **Removed.** `defineEmail`, `isTemplateDefinition`, `TemplateDefinition`, `TemplateRuntime`,
  `renderEmail` and `bindStylesheets`; `compileEmailProject` and the generated entry, reset and
  stylesheet-registry modules (`@samva/markup/email/stylesheets`); the TSX source instrumentation and
  runtime tracing (`@samva/markup/tsx-source-instrumentation`, `@samva/markup/email/selection`); and
  the textual structured SML grammar with its JSX runtime and components
  (`@samva/markup/{ast,components,compile,compile-sms,compile-whatsapp,conditionals,emit,
  interpolate,jsx-runtime,jsx-dev-runtime,lexer,parser,predicate,printer,render-template,variables}`).
  SMS and WhatsApp bodies are the `sms` and `whatsapp` fields of `defineTemplate`, written with
  `Sms` from `@samva/markup/sms` and `WhatsApp` from `@samva/markup/whatsapp`.
- **`@samva/markup/preview`** adds `renderIrPreview`, which renders a fixture from the IR with an
  instance path on every element and the selection each path resolves to, taken from the source
  spans the compiler recorded. The selection helpers that lived in `email/selection` move here.
- **`@samva/markup/source-edit`** (moved from `email/source-edit`) is the set of code transforms behind
  visual edits: text, attributes, `className`, and inserting, duplicating, moving and deleting
  elements. `checkStaticProfile` in `@samva/markup/static` refuses an edit that would leave the
  static profile. `@samva/markup/channel-edit` does the same for `sms` and `whatsapp` bodies.
- **`TemplateInput`** reads the caller input from a template's `schema`.

### Breaking: templates are `defineTemplate` in a static profile

`@samva/markup` adds `defineTemplate({ id, schema, fixtures, locale?, email, sms?, whatsapp? })` at
its root. A template is one TSX file in a static profile that the new compiler reads without running:
text and attribute bindings, template strings, `&&`, `?:`, comparisons, `||`, `.length`, `.map`,
`fmt.*` calls, arithmetic inside formatter arguments and conditions, partials with props and
children, conditional class names, `.filter(condition)` before `.map` or `.length`, and
`<Columns each per>` for grids (a `Column` without a `width` takes an equal share of its row). Everything else is a compile error with a stable code, a
`file:line:column` location and a fix.

- `@samva/markup/static` compiles a project to a versioned JSON IR (`"sml": 1`) and checks every
  binding against the input schema: `unknown-field` with a did-you-mean, `unguarded-optional`, and
  `fixture-invalid` per fixture. Tailwind, project CSS, brand themes, fonts and assets resolve at
  compile time, and `checkTemplateCompatibility` locates client findings at source.
- `@samva/markup/render-ir` renders the IR against an input as a pure, dependency-free function.
  It escapes for text, attribute and URL contexts and rejects unsafe bound values.
- `@samva/markup/fmt` adds the deterministic formatters `money`, `number`, `date`, `time`, `plural`
  and `list`, which take their locale and time zone from the render.
- `@samva/markup/sms` and `@samva/markup/whatsapp` add channel components with distinct names per
  channel; WhatsApp bindings become Meta's positional `{{n}}` placeholders.
- `id` is lowercase kebab-case, the rule the CLI and API slugs share. `subject` and `preheader`
  belong to the channel; the `Email` component no longer takes a `preheader` prop.

`defineEmail` remains for templates that compute over their input, and it stays outside the static
profile.

### Agents get a contract, a skill and a `templates/` root

- **`@samva/markup`.** Ships `@samva/markup/contract.json` and `generated/reference.md`, generated
  from the compiler: component props, the static-profile forms and the forms it refuses, formatters,
  HTML elements and every diagnostic code with its fix. The `sml` skill ships in the package under
  `skills/sml`. Every compiler finding now comes from one registry of codes
  (`DIAGNOSTIC_CODES`). The generated `sml-*-contract.json` and `sml-*-reference.md` files are
  replaced by these two.
- **Entry root.** New hosted projects, the starter and the gallery use `templates/` as the entry
  root. `emails/` is still accepted for entry paths in the API, the SDK types and the CLI
  (`samva templates add`, `move`, `publish`).

## @samva/markup@0.8.0

### Breaking: `@samva/markup/presets` is `@samva/markup/starters`

Every `@samva/markup/presets*` subpath is renamed to `@samva/markup/starters*`, and its exports
follow: `presetCatalog` is `starterCatalog`, `presetProject` is `starterProject`,
`presetEmailFixtures` is `starterEmailFixtures`, and every other `preset*` / `Preset*` name reads
`starter*` / `Starter*`. A public gallery entry's `presetId` is `starterId`, and the corpus
record types are `OwnedEditableStarter` and `BrandRecreationStarter`. `RECOMMENDED_THEME` and
`showcaseProjectPaths` are removed.

### Starters on theme variables

Every starter styles each color and font through a theme variable, and keeps its look in its own
`starter.css`. `@samva/markup/starters/theme` names the variables every starter defines and a
brand sets to restyle one (`STARTER_THEME_VARIABLES`: `--color-brand`, `--color-surface`,
`--font-body` and the rest; `starterThemeVariableNames` adds each color's `-dark` pair) and writes
the `theme.css` a project starts with (`starterThemeCss({ brand })`), which imports `samva:brand`
only when `brand` is true:

```css
@import "./starter.css";
@import "samva:brand";
@theme {
}
```

`var()` now resolves in a `Button`'s classic Outlook shape and in a `bgcolor`, so
`<Button backgroundColor="var(--color-brand)">` paints the theme color everywhere. Every `@theme`
in project and brand CSS compiles as `static`, so a variable a project stylesheet reads reaches
the inliner even when no utility class reads it.

### Theme imports and brand themes

A project `theme.css` layers with `@import`: another project stylesheet by relative path, then the
organization's brand, then the project's own `@theme` overrides.

```css
@import "./starter.css";
@import "samva:brand";

@theme {
  --color-accent: #0f766e;
}
```

`samva:brand` names the organization's default brand and `samva:brand/<slug>` names one brand; the
build supplies it through `compileEmailProject`'s `brand` option. `parseBrandCss` and
`printBrandCss` (`@samva/markup/theme-css`) read and write the brand theme grammar: `@theme`
variables in the color, font, text, leading, tracking, radius, spacing, container and shadow
namespaces, `--color-*` variables in a `@media (prefers-color-scheme: dark)` block, and
`@font-face` rules with https WOFF2 sources. A dark-mode color compiles to its `--color-*-dark`
theme variable, read by `dark:` utilities.

A project compiles against one brand: importing two fails with `brand-import-conflict`, and a
`samva:brand` import the build has no brand for, or whose slug names another brand, fails with
`brand-unavailable`. A brand theme outside the grammar fails with its `brand-css-*` finding.
`@samva/markup/compiler` exports `parseBrandSpecifier`, `projectBrandSpecifier` and the
`EmailBrand` types.

Breaking: any other `@import` in the theme — including `@import "tailwindcss"` — now refuses the
compile with `css-import-unresolved` instead of resolving to nothing. An `@import` with layer,
supports or media conditions, one that imports itself, or a `.css` path outside the project is
refused the same way. A theme with no utility class in use still compiles its `@font-face` rules.

### `BrandLogo` and `BrandFooter`

```tsx
import { BrandFooter, BrandLogo } from "samva:brand";
```

`BrandLogo` renders the brand's logo and swaps to its dark logo where the client honors dark mode.
It takes `width` (default 120), `alt`, `align` and `className`, and renders nothing when the brand
has no logo. `BrandFooter` takes `unsubscribeLabel` and `className`.
`BrandFooter` renders the company name, postal address, social links and an unsubscribe row; the
send path fills the unsubscribe link per delivery and never click-tracks it, and a template that
renders `BrandFooter` gets no appended footer. Add `"types": ["@samva/markup/samva-brand"]` to the
project's tsconfig so `tsc` knows the module.

### Breaking: token-table exports removed

`@samva/markup/footer`, `@samva/markup/theme`, and `@samva/markup/tokens` are removed; a brand's
footer renders through `BrandFooter`. `parseThemeCss` and `printThemeCss` are replaced by
`parseBrandCss` and `printBrandCss` in `@samva/markup/theme-css`.

### Local builds resolve `samva:brand`

`samvaEditor()`, `buildTemplates()` and `exportEmailProject()` compile a project that imports
`samva:brand` or `samva:brand/<slug>` against its organization's brand, resolved in this order:

1. Live. With `SAMVA_API_KEY` in the environment or the project's `.env` (and `SAMVA_API_URL` for
   another API), the brand is fetched from `/v1/brands`. Without one, the `samva` CLI on `PATH`
   answers `samva brands get --json` with its `samva login` session; `@samva/vite` stores no
   credential.
2. Snapshot. `.samva/brands/<slug>.json`, written by `samva brands pull [slug]`, with a
   `brand-offline` warning. The default brand reads the most recent snapshot pulled while it was
   the default.
3. Neither. The build fails with `brand-unavailable`, naming both fixes.

When the live brand's digest differs from the snapshot's, the build warns with
`brand-snapshot-stale`; run `samva brands pull` again. Warnings are build diagnostics and editor log
lines and never fail a build. The editor and `check --watch` reuse a resolution for up to 30
seconds. Keep `.samva` in `.gitignore`; a project that imports no brand needs no credentials.

`@samva/vite/project` exports `resolveProjectBrand`, `loadBrandEnv`, `BRAND_SNAPSHOT_DIR` and the
`BrandResolution`, `BrandSnapshot`, `BrandWarning` and `ResolvedBrand` types. The editor recompiles
the theme when any stylesheet it imports changes.

### Breaking: `exportEmailProject` themes the export

`exportEmailProject` drops `tailwind` and takes `root` and `theme`. `dir` holds the templates and
`root` (default `dir`) is the project: its `theme.css` themes the export as in `buildTemplates()`,
`theme` names another file or `false` disables it, and only `.tsx` files under `dir` are entries.

```ts
const receipt = await exportEmailProject({ dir: "emails", root: ".", out: "dist/email" });
```

### Project fonts in `@font-face`

A template project declares a webfont with ordinary CSS: an `@font-face` in `theme.css` (or any
imported stylesheet) whose `src` names a `.woff2` file in the project, plus a `--font-*` token in
`@theme`.

```css
@font-face {
  font-family: "Brand Sans";
  src: url("./fonts/brand-sans.woff2") format("woff2");
  font-weight: 400;
}
@theme {
  --font-brand: "Brand Sans", Helvetica, Arial, sans-serif;
}
```

The compiler serves the file as a content-addressed asset, so local previews, exports and
publications all load the same bytes, and it puts the rule in a `<style>` classic Outlook does not
read, so Outlook uses the rest of the stack instead of Times New Roman.

Breaking for projects that already declared fonts: a relative `src` that names no project file, a
source that is not WOFF2, and an `http:` or `data:` source are compile errors, and a `font-family`
stack that names a project font without ending in a generic family fails with
`email-font-fallback`. `Stylesheet` gains `fontFaces`, and `@font-face` no longer appears in
`headAtRules`.

## @samva/markup@0.7.0

### Breaking: WhatsApp `category="service"` removed

`<WhatsApp category>` accepts `marketing`, `utility`, or `authentication`, the categories Meta
approves templates under.

## @samva/markup@0.6.0

### Improve markup compilation safety

Invalid or unsafe markup is now rejected earlier, preventing malformed email output. Complex styles
and conditions also compile more reliably.

### Carry the plain-text alternative on a public preview artifact

`buildPublicTemplatePreviewArtifact` returns `text` alongside `html`, `subject` and `preheader`, so
a surface that mounts a preset's published preview has the whole executed fixture rather than its
HTML half. It is the same value `renderEmail` derived when the artifact was built; nothing is
recomputed.

## @samva/markup@0.5.0

### Breaking: a template project no longer installs Effect

- **A much smaller install:** `@samva/markup` has no Effect dependency and no `ajv` dependency, so a template project's lockfile and `node_modules` drop both graphs. The JSON Schema 2020-12 dialect the input validator checks against ships inside the package. Writing templates is unchanged: JSX, `defineEmail`, components, fixtures, and the input schema all work exactly as before, and you can still declare template input with an Effect, Zod, or plain JSON schema.
- **`@samva/vite` drops Effect too:** The Vite plugin carries no Effect dependency either, so `samva email templates build`, the editor dev server, and a template project that installs both packages resolve neither graph.
- **Breaking: compile and render results:** Everything the compiler returns is now a [better-result](https://better-result.dev) `Result`. Read a success with `Result.isOk(result)` and `result.value`, a failure with `Result.isError(result)` and `result.error`. Errors keep their names and tags — `SmlParseError`, `SmlCompileError`, `SmlOpError`, `EmailCompileError` — so code that matches on `_tag` or catches `EmailCompileError` still works.
- **Breaking: data unions discriminate on `type`:** `EmailNode` and the editor-op, corpus and gallery unions name their variant with `type` instead of `_tag` — `node.type === "Element"`, `op.type === "setProp"`. Compiler errors are unaffected: `SmlParseError`, `SmlCompileError`, `SmlOpError` and `EmailCompileError` keep `_tag`, which is their error library's own field.
- **Breaking: schema values are gone:** The package declares its data models as TypeScript types only. Runtime schema values such as `EmailDiagnostic`, `EmailElementSelection`, `SmlOpSchema`, and `SmlDocumentSchema` no longer exist; the types of the same name do, and the shapes are identical. If you decoded one of these at a boundary, declare the schema in your own project against the exported type.

## @samva/markup@0.4.0

### Faster, reliable saves in large projects

- **Saves in large projects are quick again:** Saving a template no longer re-evaluates every template in the project, so previews come back in about the time one template takes to build.
- **No false "Document changed elsewhere" banner:** Your own edits and fixture switches are recognized as yours, so the editor no longer locks the source panel and undo after a save. Edits made outside the editor are still detected.

### Breaking: every email template is a complete, editable project

- **28 templates rebuilt:** The 28 remaining single-file presets are rebuilt as showcase projects with their own stylesheet, drawn artwork, and `default` and `long-content` sample data. Marketing, digest, lifecycle, commerce, and notification templates are covered, authored for five fictional senders: Northwick, Kestrel, Northloop, Fernhollow, and Meridian. Template ids and their gallery pages are unchanged.
- **Breaking: simpler template inputs:** Repeating content such as stories, deals, agenda items, checklist steps, and order lines is a list instead of numbered fields. Images are bundled with the project instead of passed as URLs, and headline and body copy is edited in the template source rather than supplied as input. Optional sections such as sponsors, gift cards, and reminders appear only when you send them. Dates, days remaining, and step numbers come from your input, so scheduled sends never depend on the clock. If you render one of these templates with your own data, move to the new input shape; each template's sample data shows it.
- **Breaking: four presets retired:** `receipt`, `newsletter`, `promo`, and `order-delivered` are removed from the catalog, the public gallery, and the `PresetId` types. Use `order-receipt`, `product-newsletter`, and `product-launch-promo` instead.
- **Stock photography removed:** The onboarding tour and setup checklist templates now use drawn artwork, so no template depends on third-party images.

## @samva/markup@0.3.0

- **Reliable project styling:** Switching between projects or preview fixtures preserves each template's styles and avoids unexpected revision changes.
- **Better Outlook buttons:** `<Button>` sizes to its label without requiring a fixed width. Explicit widths remain supported.
- **New editable templates:** Product newsletter, order receipt, product launch promotion, and an attributed Vercel invitation, including styles, images, and sample data.
- **Richer template inputs:** Use lists and objects for repeating content such as newsletter stories and receipt items.
- **Cleaner plain-text emails:** Empty table cells no longer leave unnecessary separators.
- **For custom render integrations:** `bindStylesheets` from `@samva/markup/email/render` binds a renderer to one project's styles.

## @samva/markup@0.2.0

### Breaking: author email templates with typed input and executable TSX

Email entries now default-export `defineEmail({ id, schema, fixtures, render })` from
`@samva/markup/template`. Replace function-based email entries and `Variables<T>` placeholders
with a schema and a `render(input)` function. Set `jsxImportSource` to `@samva/markup/email`,
import email components from `@samva/markup/email/components`, and upgrade `@samva/markup` and
`@samva/vite` together to 0.2.0. Regenerate the project's dependency lockfile before publishing.

The input contract supports Standard JSON Schema, including Effect and Zod schema adapters.
`TemplateInput<typeof template>` extracts the inferred input type. Named fixtures supply preview
and validation inputs; rendering evaluates ordinary TSX, imported components, conditionals and
mapped arrays against actual input. Time and randomness must come from input or fixed `runtime`
configuration.

The shared local and hosted compiler resolves CSS, Tailwind and imported assets, validates fixture
inputs, and produces HTML, text and email-client diagnostics. Diagnostics identify known support
constraints; they do not certify rendering in every email client.

The Vite editor maps rendered instances to canonical TSX source. Literal edits preserve the
source expression; computed or structural changes use reviewed source edits. Fixture switching,
undo/redo, save/reopen and revision-conflict handling keep source edits tied to the preview.

Published email templates pin an executable, input contract, dependency graph and runtime
configuration. Existing email source must adopt the new contract and be republished; previously
published HTML snapshots are not executable publications.

## @samva/markup@0.1.2

### Reject oversized SML templates before compilation

Templates that exceed supported size, nesting, or node limits now return a validation error before
compilation.

## @samva/markup@0.1.1

### Release the 0.1.1 package family

`@samva/markup` publishes with the rest of the 0.1.1 family.

## @samva/markup@0.1.0

### Publish the Samva template authoring toolchain

`@samva/markup` and `@samva/vite` are published on npm. They provide typed TSX authoring, local
visual editing, and deterministic template builds. `samva templates push` uploads the compiled
templates.
