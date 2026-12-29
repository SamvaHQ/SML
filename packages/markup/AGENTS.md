# @samva/markup agent guide

SML reads HTML email and WhatsApp entries, SMS text and Markdown newsletter issues. The compiler
builds a versioned JSON template and a separate trace of its sources. The renderer takes that
template and an input. Keep both independent of Vite and the editor. Never evaluate project code.

For template work start with `skills/sml/SKILL.md`. The README shows a complete compile and
render, syntax for each channel and how to migrate a TSX project. Keep the example in the skill
executable with its adjacent JSON block.

## Entry points

- `@samva/markup/compiler` provides `compileTemplate({ files, entry, assetBase })`. Check the
  diagnostics and template before rendering. An entry's `trace` records source ranges, component
  invocations and a revision of the files it read. `readHtmlEntry` identifies a channel from its
  path. `selectHtmlEntry` applies the language selection rules. `checkInput` reports problems at
  each use. `inputTypes`, `entryContract` and `compareContracts` describe the sender contract.
  Keep compilation usable in browsers and Workers. Do not import Vite or Node builtins.
- `@samva/markup/fmt` supplies the formatters allowed in `prepare.js`. Keep the formatters
  accepted by the compiler in sync with the renderer and the generated reference.
- `@samva/markup/markdown` parses issue frontmatter and prose with source ranges. `compileIssue`
  places the issue in the single unconditional `<issue-content>` of `layout.html`. Preserve both
  origins when applying CSS. Use `<issue-title>` and `<issue-date>` for metadata.
- `@samva/markup/input-schema` validates the portable input schema. Inferred requirements,
  partial declarations and explicit schemas have distinct rules. Test the sender's input and
  every example against the resulting schema.
- `@samva/markup/compatibility` — `checkCompatibility`, which checks each fixture against
  the client matrix and locates findings at source; `checkHtmlCompatibility` for HTML a host
  already has; `hasBlockingCompatibility` and the matrix. It is the only entry that loads
  caniemail, whose glob dependency reads `process` when it loads.
- `@samva/markup/diagnostics` — source spans and line maps, the `DIAGNOSTIC_CODES` registry with
  each code's fix and upgrade recipe, and `EmailDiagnostic`. It does not load the compiler, so a
  host that only reports imports it.
- `@samva/markup/render` — `render(template, input, { target, locale?, timeZone?, brandPlugin? })`,
  which returns the target's output (`RenderedEmail`, `RenderedPage` with body HTML and head hints,
  `RenderedSms` with its segment counts, or `RenderedWhatsApp`) and throws only `RenderError`, including for a template compiled by another
  `COMPILED_TEMPLATE_VERSION`; the `Compiled*` types; the email element table and `escapeText` /
  `escapeAttribute`; `smsSegmentInfo`; and `whatsappSend`, `whatsappBindings` and
  `whatsappRegistrationRequest`, which project a WhatsApp template to Meta's shapes. Its import closure excludes the compiler's libraries
  (`tests/entry-closure.test.ts`): it is the send-time security boundary and what the API bundles.
- `@samva/markup/edit` maps preview selections to the files that own their values.
  `previewEmail` and `previewPage` expose rendered instances. Use `elementValues` and
  `fieldValues` with the trace, and guard replacements against the original text and revision.
- `@samva/markup/brand` — brand records and their CSS model (`parseBrandCss`, `printBrandCss`), the
  theme vocabulary (`THEME_COLOR_ROLES`, `THEME_TOKENS`, `DEFAULT_THEME`, `foregroundDefaults`), the
  footer markers a send reads (`renderedFooterMarkers`, `withoutUnsubscribeRow`), and project
  assets (`isAssetPath`, `ASSET_CONTENT_TYPES`, `assetUrl`): which imported files become
  content-addressed assets. The send path imports it, so its closure holds only the css-tree parser
  `theme.css` needs; rendering a footer compiles Tailwind and lives in `./compiler`.

The package includes `contract.json`, `reference.md` and a skill for agents. Update the
source of the contract and regenerate it with `bun run --filter @samva/markup codegen:contract`.
Every diagnostic needs a registered code and fix. Include an upgrade recipe for a breaking change.

## Compiler and renderer invariants

- **Preserve the author’s input.** The title and preheader belong to the email. Text bindings
  stay escaped. Check URLs and styles in the context where the value appears. Runtime strings
  cannot supply raw markup. Keep compiler-only dependencies out of the renderer.
- **Treat IDs as path segments.** Keep template IDs lowercase kebab-case and example names
  within a single path segment. Apply the shared patterns at input boundaries.
- **Naming a second set of tokens for dark mode.** A theme states dark mode once, in
  `@media (prefers-color-scheme: dark) { @theme { --color-card: … } }`, with the same names as its
  light `@theme`. The cascade gives every element whose inlined styles read one of those colors a
  generated `sml-dark-*` class, so `bg-card` switches by itself. A `--color-card-dark` token is just
  another color, and `dark:` only picks a different token. A block styled with palette colors
  (`bg-indigo-600`) or raw hex ignores the theme; style with the vocabulary in `THEME_COLOR_ROLES`.
- **Reading contrast off the light render.** `checkHtmlCompatibility` includes `email-contrast`,
  which judges each fixture in light and dark mode (`CONTRAST_THRESHOLDS`); a color a dark block
  leaves unpaired is an error there, not a visual nit.
- **Declaring a webfont as if every client loads it.** A project font is an ordinary `@font-face`
  in the project's CSS (usually `theme.css`) whose `src` is a `.woff2` file in the project, named
  by a path relative to that stylesheet; the compiler serves it as a content-addressed asset and
  hides the rule from classic Outlook. Gmail and Outlook never load it, so a `font-family` stack
  that names a project font must end in a generic (`sans-serif`, `serif`, `monospace`) or the
  render fails with `email-font-fallback`. Only WOFF2 is accepted; an `https:` `src` stays an
  external reference.
- **Preserve input types.** Never insert defaults or coerce values during validation.
- **Running a `prepare.js`.** Nothing evaluates it: `src/prepare/lower.ts` reads it into the closed
  operations of `src/prepare/ir.ts`, and `src/prepare/evaluate.ts` carries those out in the renderer.
  A construct gets one operation with JavaScript's own meaning or a finding, never an approximation;
  `tests/prepare.test.ts` runs each program both ways. Raising `PREPARE_LIMITS` or adding an operation
  changes what version 3 means to a deployed reader, so it needs a new capability. An operation that
  reads text or a list charges `scan` for what it reads. A row's input path is true or absent, never
  a guess. A message carries only the operations its values depend on (`src/prepare/demand.ts`): an
  operation that reads, changes or leaves early says so in its `Uses`, or the projection drops it.
- **Adding to the compiled template without telling old readers.** A field an earlier renderer would
  ignore and so misrender belongs to a capability in `src/capabilities.ts`, which moves the template
  to version 3. A template that does not use it stays at version 2, byte for byte.
- **Treating a condition as proof of another field.** A place is safe only when a condition around it
  names the path it reads. `inputUses` and `explainInputs` give the conditions and the origin of each
  fact; do not infer one from what a preparation computes. `inputs.json` narrows or loosens the
  inferred schema by path and never replaces it, so a new word there needs a rule for the case where
  the message reads the field differently.
- **Letting a render example reach a WhatsApp registration.** `examples/*.json` hold values a customer
  could have; `whatsapp.review.json` holds the samples Meta sees. The registration is built from the
  second alone.
- **Stating a Meta rule from memory.** Every WhatsApp limit is in `src/whatsapp/rules.ts`,
  `support.ts` or `deferrals.ts` with the page it comes from and the date it was read.

## Verification

Use `sml check --examples` in an installed project. In the repository run `bun run verify`
from the root. Check the generated contract, published entries and render dependency boundary
when an export changes. Record any intended change to the email parity digests in the changeset.
