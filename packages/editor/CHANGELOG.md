## @samva/editor@0.25.0

### Keep a generated input as an example

`sml edit <template> --keep <case> --as <name>` writes an input that `sml check` tried as a new
example, and `editProject` takes the same edit. It checks every message that reads the example,
refuses a name that is taken, and can be undone. In the local editor, choose the generated input and
then Keep as example, which shows the file before it adds it.

### Refuse to render a required field the input leaves out

`render` and `previewEmail` throw a `RenderError` with the diagnostic `missing-input` when the
message shows a field that its schema requires and the input does not have, or has as `null` where
the schema does not allow it. This applies across targets to text, attributes, styles,
subjects, preheaders, buttons and repeated lists. The diagnostic's `path` names the field, as in
`order.items.1.price`. Previously a missing name could turn “Hi Ada” into “Hi ”.

For a field that can be absent, declare it optional and guard its use with `data-if`. A field
read by `prepare.js` also needs a value unless the preparation handles its absence with `??`,
`||` or a condition.

### Write an email as a whole HTML document

`email.html` can be a complete document: a doctype, `<html lang dir>`, `<head>`, `<style>` and
`<body>`. The message keeps the language, direction, class and styles of the document, and the
compiler writes the document around it. Fragments work as before. A component can carry its own
`<style>`. Anything in `<head>` a mail client would ignore or refuse, such as a script or a remote
font, is reported where it is written.

Styles for phones and dark mode, and rules about an element's place such as `:first-child`, are
settled against all of the author's CSS while the message compiles, so they hold after the markup
becomes tables. The text alternative leaves out what the email hides on a desktop in a light theme,
so a logo with a dark version is named once.

### Ask what an element of an HTML message shows, and change one value

`elementValues` from `@samva/markup/edit` lists the text, links, images and input values of one
rendered element with the file and range that owns each. In a repeated row it gives the row's own input
path. `valueReplacement` and `jsonReplacement` write the exact change to a literal or to one value of an
example. `previewPage` renders the web page with the same element identities as `previewEmail`.

### State a message's input in schema.json

A message family in an HTML project can hold a `schema.json`: JSON Schema 2020-12, with `$ref` to its
own `$defs` or to other JSON files of the project. The file, not the examples, then says what a send
may carry. A field a message reads and the schema does not declare is an error, and an example the
schema refuses is reported at the value.

Each channel is checked against the part of the schema it reads, with the constraints on those
fields. A field a channel always shows is required for that channel alone. A change to a field only
the email reads leaves the WhatsApp and SMS contracts as they were. A union keeps what it
says of the fields a channel reads and asks nothing about the others. A family without `schema.json`
works as before.

A tuple closed with `"items": false` repeats as a list with a maximum length. `minProperties`,
`maxProperties` and `uniqueItems` hold for a message that reads all they count or compare. For any
other message they are left out with an `unchecked-constraint` warning at the keyword.

`@samva/markup/compiler` exports `inputTypes`, which writes TypeScript types for the inputs, and
`entryContract` and `compareContracts`, which report changes to validation, to what fills each
WhatsApp placeholder, and to what Meta reviews, each on its own.

### See what changed for the code that sends a message

`sml types` generates TypeScript from each message's input contract. When the contract includes
both `const` and `enum`, it compares objects by value regardless of key order.

`sml contract --json` prints what each template promises its senders. `sml contract --against <file>`
compares the project with a saved copy. It reports changes to input validation, WhatsApp placeholders
and Meta approvals separately. It exits with 1 when a change would break a sender, including a new
optional field that restricts values the previous schema accepted.

`sml check` and `sml inspect` take one language of a message, such as `shipped/email.hi`, and report
what email shows another way or leaves out. `inspect` also shows the translation or the computation
behind a value.

### Edit an HTML message where its words are written

The outline of an HTML message names its header, headings, text, rows, button and images. Select one
to see each value it shows, the file and line it comes from, and which other messages share it.
Change the words, a link, an image or an example value there; the editor says what the change
reaches before you save it, and refuses one that would break a message or show it wrongly. Message
text and example values you have not saved stay with their fields when the file or the example changes,
and go once another program has made the same change. If a label now appears in two places and the
editor cannot tell which one you meant, it asks you to confirm the location before saving, even if
you keep typing. If a row has no stable key and its example changes, confirm the row before
saving its draft or copying the change for an agent. The editor asks before you leave a message with
unsaved changes, whether by its own controls, the browser's Back and Forward, or a reload. An
image you picked stays while you select something else, and one that changed while you were picking
its replacement is not overwritten until you choose to.

When a translation comes from a fallback language, editing it changes the file that supplied
that string. `sml inspect` names the file for each string, with `translationFile` in JSON.

Undo covers every file the message reads and refuses to step over a newer change. Compare shows an
earlier version beside the current one, under a list of the words, links and images that differ.
Source opens any file the message reads, with the same check before a shared file is saved.

The editor now has one slim top bar with the channel, language, Visual | Source, save state and undo.
Appearance, width, example and comparison sit above the message. On a phone the message comes first.

### Replay generated inputs and save useful cases as examples

In HTML projects, `sml check` now tries variations on your examples, including missing fields,
blank text and lists just beyond a limit in `prepare.js`. Generated rows get distinct keys.
Cases stay in memory and do not affect inferred types or exports until you save one.

- `sml inspect <template> --inputs` explains where each sender requirement comes from.
- `sml check --examples` lists case ids, results and gaps in coverage. The default limits are
  12 cases per message and 96 overall. Use `--stress --seed 42` to try repeatable combinations.
- A generated input that passes validation but fails to render produces a warning, or an
  informational finding for a text-only variation. The batch check can still pass.
- `sml check <template> --replay <case>` exits with 1 on rejection, render failure or an error
  in the project or a selected message.
- `sml edit <template> --keep <case> --as <name>` saves a new example. Use `sml undo` to remove it.

In the local editor, select a case under Generated to preview it or see why validation failed.
Hosts embedding `@samva/editor` can provide `cases` on fixtures and `keep` on the project.

### Give an embedded editor a whole HTML project

`AsyncEditorHost` takes an optional `project` capability (`plan`, `apply`, `undo`, `redo`, `history`,
`earlier`, `compare`), and a document may carry `message`, the source behind it. Build the host against the
`contractVersion` exported by `@samva/editor/host`.

The element controls, the style toolbar and the SMS and WhatsApp forms of such a message edit through
`apply` too, not the host's writer, so an edit the project refuses is not written. `apply` takes
`{ typing: true }` for text saved as it is typed, and `editProject` takes `burst` to keep such a run as
one step to undo.

`EditorTopBar` now holds the Visual | Source switch. A host that lays out its own top bar places
`EditorViewSwitch` in it. `EditorMessageSwitch` offers the channels and languages of one message.

### Write a message as HTML and text files

A project holds one directory per message. Write `email.html`, `whatsapp.html` and `sms.txt`
for its channels and `examples/*.json` for its inputs. Use `{{ path }}` placeholders, `data-bind-*`,
`data-if`, `data-each` and components from `components/*.html`. Configuration is optional. Use
`sml.json` to pin IDs when paths change. Files saved with a byte order mark compile the same,
and edits land in the right place.

`@samva/vite` installs an `sml` command with `dev`, `check`, `inspect` and `build`. `check --json`
reports findings with their file, range and fix, and `inspect` shows where each part of a message is
written. A name that matches no template is a finding too, and exits with 2.

`editProject` from `@samva/vite/project` replaces such a range after checking the project's revision
and the text it replaces. Edits and the local editor's saves on one project take turns,
across processes, so two edits read from the same revision cannot both be written.

`@samva/markup/compiler` returns a `trace` beside the compiled template of an HTML or text entry, and
exports `readHtmlEntry` and `checkInput`.

In the editor, an email, SMS or WhatsApp document can carry
`origin.kind: "html"`, an email one can carry the `components` it uses so visual edits are checked
against them, and `selections` of a repeated element can carry `row.key`, which the editor
follows when the input is reordered. Clicking a message selects an element in Safari as it does
elsewhere, and a link in it is not followed.

### Say what a message's senders supply, one field at a time

An HTML message can now have an `inputs.json` beside it that states facts about some of its input:

```json
{
  "meeting": { "type": "string", "optional": true },
  "status": { "enum": ["planned", "confirmed"] },
  "walks": { "items": { "properties": { "distance": { "type": "number", "minimum": 0 } } } }
}
```

A key is one name, and a path such as `"walks.*.distance"` is an error that shows how to nest it.
Everything it leaves out still comes from the message and its examples. `"optional": true` is a
promise that a sender may leave the field out, so a place that shows it with no guard is an error at
both the place and the promise. A message has an `inputs.json` or a whole `schema.json`, not both. A
field that no channel or language of the message reads is a warning, with the name it may have meant.

`"nullable": false` rejects an explicit `null` even when no example establishes a type. An optional
field can still be omitted.

`explainInputs` in `@samva/markup/compiler` says why a message asks for each field, and
`unreadDeclarations` lists what nothing reads. An absent field is no longer said to be always shown
where a condition around it checks another field.

### Edit, undo and compare messages from the command line

`sml edit` replaces text or an image in an HTML project after compiling the whole project with the
change, and lists every message it reaches with what each example says differently. A shared theme
change also checks Markdown newsletters and reports which issues look different. `--dry-run`
answers without writing, and `--patch` takes the ranges `sml inspect --json` reports. `sml undo`
takes back the last edit made by the command or the local editor, unless the file has changed since.

`sml compare` says what changed between two exports, or since one: words, links and images first.
`--out` writes a page that shows both side by side. A message an error kept out of either export is
`failed`, with that error, rather than removed, and an example whose data differs is marked.
`sml capture` keeps a picture taken in a mail client beside the export it shows, bound to that
message's digest. Comparisons and captures keep a newsletter issue separate from a template with
the same name. A capture of another version is refused, and a browser render or synthetic picture
is always labeled as one.

The `catalog.json` of an export now holds each template's revision, each example's subject and
preheader, and the digest of every file. `sml check` warns with `email-clipped` when an example is
longer than the 102 KB Gmail shows.

`sml check --json` adds `upgrades`, the migration recipe of each code that has one, when a project
still uses a form an older release took.

### Write a message in more than one language

`email.hi.html`, `whatsapp.hi.html` and `sms.hi.txt` are the Hindi message of a family, and
`locales/hi.json` holds the strings its messages share, with the direction, time zone and date style
of the language. `{{ strings.reset.title }}` reads one in a message or a component, and `prepare.js`
receives them as its second argument. `mark.hi.png` stands in for `mark.png`.

A string the language lacks is an error. When the locale file names a `fallback`, the string reads
in that language with a warning, except in a WhatsApp template, which Meta approves one language at
a time. `selectHtmlEntry` from `@samva/markup/compiler` finds the entry for a language by the same
rules and never guesses one.

### Lay an HTML email out with flex and grid

An HTML entry can use flex rows with gaps, columns and equal grids. Email clients that ignore them
get tables drawn from the resolved styles, with sized images, spacing and a stacked phone view, in
the order the author wrote. Gaps, fixed and shared widths, wrapping lines, auto margins and heights
take the space a browser gives them, or are reported. A row whose
words and pictures do not fit a 320 px phone stacks there. Text widths are estimated from the words
in the source. A web page keeps the authored CSS. A gradient gets a solid color behind it, and a padded link
keeps its space in Outlook. A layout that mail clients cannot show, such as an overlap, is reported
where it is written with a way to write it.

The compile result lists each of these under `adaptations`, as a fallback, a loss, or something a
client's behavior decides. A template that uses one compiles to version 3, which an older
`@samva/markup/render` refuses instead of showing the message without its layout.

### Write every WhatsApp template family as HTML

`whatsapp.html` covers media, location and product headers, named variables, authentication
templates, Flows, calls, contact requests, bookings, limited-time offers, carousels, catalogs and
product lists. Each form is checked against Meta's documented rules, with a finding where the
mistake is written. The reference lists every supported form with an example and its sources, and
every form that is left out with the reason. Whether an account or a host can register a form is
always reported as unknown.

What Meta reviews is separate from what a send fills. A compile returns a `registration` with the
fixed text, examples from `whatsapp.review.json` and review samples; render examples never reach it.
`whatsappSend`, `whatsappBindings` and `whatsappRegistrationRequest` from `@samva/markup/render`
project a template to a send's parameters, the input behind each of them, and the creation request.

A body that starts or ends with a variable, quick replies that are not together, a second copy-code
button, and a header, body, footer or button label whose fixed words pass Meta's limit are now
errors in `whatsapp.html`, because Meta refuses them. So is a fixed value no send could carry, such
as `latitude="200"` or `expires="tomorrow"`. The limit of a button label is 40 characters, Meta's
own, instead of 25. A media header's address that is not https, or has a space in it, is refused when it
is rendered, not only when it is sent.

`whatsappSend` refuses a body, header, card or booking note whose variable is blank or only spaces,
in every form. Spaces and line breaks inside the value are allowed.

A link in `whatsapp.html` that ends in a value, such as
`<wa-url href="https://example.com/t/{{ order.id }}">`, shows that value percent-encoded in a preview
and in the example Meta reviews, as a send carries it. Such a template compiles to version 3, so an
earlier `@samva/markup` refuses it with `unsupported-version` instead of showing another address. One
whose links are all fixed still compiles to version 2.

The editor previews every form. A message with a part its visual form cannot hold is edited in
Source.

### Count SMS segments the way they are sent

`smsSegmentInfo` packs a message into parts of 153 septets or 67 UTF-16 code units, and starts a new
part where an escaped character or a surrogate pair would straddle two. A message in UCS-2 was
counted in code points, so 36 parcel emoji, which are 72 code units, were reported as one segment.
The result also carries `unitCount`, the septets or code units the text occupies.

### Group and sort a message's data in prepare.js

A message family in an HTML project can hold a `prepare.js`: `export function prepare({ order })`
returns the lists and totals its messages read as `view`. It is ordinary synchronous JavaScript that
is never run. The compiler translates it to data operations inside the compiled template, checks
their types against the input, and refuses what it cannot translate, such as `fetch`, `Date`, a
regular expression or `while`, with the place and a replacement. A send that would do too much work
stops with an error that names the limit.

Use `[].concat(...groups)` to collect the rows of several lists. Use `rows.push(...groups)`
to append each group as a separate list. On a list, `.at()` reads the first item and returns
`undefined` when the list is empty.

Each message takes only the part of the preparation it reads. A total only the email shows asks
nothing of an SMS, cannot stop its send, and does not change its contract.

A row made from one input row still knows which one it came from, in the trace and in the editor's
`selections`; a group or a total names none.

A template that needs a newer renderer now says so. It compiles to version 3 and lists what it
`requires`, and an earlier `@samva/markup` refuses it with `unsupported-version` instead of showing
a message with parts missing. Every other template still compiles to version 2.

### Breaking change · Move TSX messages to HTML and text

SML no longer compiles TSX templates. Remove `defineTemplate` and the authoring imports for JSX,
email, SMS, WhatsApp and brand components. Import the compiler and renderer from
`@samva/markup/compiler` and `@samva/markup/render`. You can still import `fmt` from
`@samva/markup/fmt` in `prepare.js`.

Give `templates/shipped.tsx` its own directory, `templates/shipped/`. Write an `email.html`,
`sms.txt` or `whatsapp.html` for each channel you use.
Give each fixture a JSON file under `templates/shipped/examples/`. Keep shared elements in
`components/`. Use `<brand-logo></brand-logo>` and `<brand-footer></brand-footer>` for a host’s
brand. A newsletter uses `layout.html` with a single `<issue-content></issue-content>` slot.

Check the approved WhatsApp name before splitting channels. Only one path in `sml.json` can
keep the old sender ID. If your host derives the name from that ID, pin it to `whatsapp.html`
or get the new name approved before switching. Update callers for each ID that changes.

Run `sml check --examples` and compare the results with your saved
messages. The `legacy-tsx-template` diagnostic includes a migration recipe.

The HTML starter’s welcome email uses the ID `welcome-email`. If your sender uses `welcome`,
update the ID or pin it in `sml.json`. Supply `membersUrl` for “Invite teammates” alongside
`ctaUrl` for the main button. Each link takes a complete destination.

### Update a host or integration

- The authoring reference at `@samva/markup/contract.json` now has `contract: 2`. Read
  `project`, `html`, `issue`, `prepare` and `channels` for the file formats and supported operations.
  This version describes the reference itself. Renderers still read compiled templates at versions 2 and 3.
- In `@samva/markup/edit` use `SourceLocation` in place of `JsxSourceLocation`. Remove SMS
  `category` and WhatsApp `headerType` edit operations. Choose an SMS category when sending.
- Build editor hosts against `contractVersion` `2026-12-29.1`. The mock welcome message is
  `NIMBUS_WELCOME_HTML`. The Vite host uses the entry path as the document ID for every channel.
  Remove `#sms` and `#whatsapp` suffixes.
- If your brand resolver calls `projectBrandSpecifier`, pass `issueShowsBrand` to distinguish
  indented Markdown code samples from real brand components. The Vite guide shows how to use
  `parseIssue` for this check.
- In `@samva/vite` remove uses of `sourceKind`, `discoverEntries`, `LoadedProject.profile` and
  `CompiledProject.helpers`. Set `theme: false` to build without the project theme.

The email parity test now uses `templates/receipt/email.html` and the `standard` example.
The compiled output, HTML and plain-text digests change with the new source. The subject digest
stays the same. Hosts that run this test should update their fixture and expected digests together.

### Take local edits only from the editor page itself

The dev server changes project files only for a request from this machine whose `Origin` is the
server's own scheme, host and port. A page on another local port can no longer save over your
templates. A proxy that changes the scheme, host or port in front of the editor now stops it from
saving; open the address Vite prints instead.

### Catch new sender requirements before saving an edit

An edit can make a field required even when every example looks identical. `sml edit`, `sml undo`
and `editProject` now report changes to sender requirements alongside changes to rendered examples.
For a newly required field, look for the read, the condition around it and an input that used
to work without it.

When SML can verify a repair, the warning includes a patch for `sml edit --patch` and lists
any remaining restrictions. A direct `data-if` can hide zero, false and blank text. Check the
suggestion before applying it. Sender warnings let the edit proceed. Use `sml contract --against`
to fail a check on a breaking change.

The editor shows warnings before saving and in Checks relative to the version you opened.
Compare lists sender changes separately and flags entries it could not compare. Open a warning
to see the read in Source.

For tools built on `@samva/markup/compiler`, `inputUses` locates reads in HTML messages and
the trace records the conditions around each value.

### Plan, write and undo an edit of an HTML project

`editProject` takes `{ dryRun: true }` to check an edit and describe it without writing. Either way
the result names every template the edit reaches and what each example says differently: its subject,
preheader, words, links and images, or only its appearance. `unaffected` names the templates it does
not reach. An edit can now replace an image or a font by its bytes, as well as text in markup, a
theme, an example or a language file.

`undoProjectEdit` and `redoProjectEdit` step through the edits this project's tools made, including
the local editor's saves and from a new process. A step happens only while the file still holds what
the edit wrote, so a newer change from another program is never lost. The journal lives in
`.samva/edits/`.

`compareContent` reports the differences between two renders in the same terms.

## @samva/editor@0.24.0

### Design mode reads like the email it edits

- **Real colours.** The inspector resolves the theme through its imports (the starter stylesheet, the brand and the project's own `@theme`), so colours show their values instead of a hatched placeholder. Each colour property is one field with a swatch, a name taken from the token ("Card text") and the value, and its list groups the brand's colours, this email's overrides and the theme, then Inherited and a custom colour.
- **Data fields.** Bindings read as named fields ("Product short name") with the active fixture's sample underneath; the path is in the tooltip.
- **Type.** A Font control offers the theme's font roles by family name, and Size and Weight show what the element renders at. Size offers the full type scale.
- **Edits keep their controls.** The panel stays while an edit is written and rendered, with a spinner on the field that changed, and a just-edited element is no longer called read-only.
- **One save status.** Design edits are ordinary unsaved changes: the status bar says how many changes are not in a version yet and saves them with Save version, Discard changes moves into its menu, and the draft's autosave is a tooltip. Apply, Reset and the Design count badge are gone.
- **Nothing selected** opens on the email: the page background and fonts, the sample to preview with, and sample data and file details folded away.
- **The element toolbar** sits in the gutter beside the email when there is room, and otherwise above or below the element where it covers nothing. The breadcrumb names blocks by role.
- **The local editor** (`@samva/vite`) serves the project theme to the inspector.

### Breaking changes for hosts

- `contractVersion` is `2026-11-17.1`.
- `versions.save` and `versions.savedRevision` resolve a `SavedVersion` (`{ revision, number? }`) instead of a revision token; `number` lets the status bar say "Saved as version 13".
- A new optional `theme` capability (`tokens(): Promise<ThemeTokens>`) gives the editor the resolved theme, brand included. `themeTokensFromStylesheets` from `@samva/editor/host` builds `ThemeTokens` from project stylesheets and a brand's CSS, over the compiler's default theme; `brandSpecifier` names a brand import other than `samva:brand`. A token's `source` can be `{ kind: "default" }`, a colour or font the project leaves to the default theme.
- The assistant contract: `workspace.design` is `{ on }`, `workspace.saveVersionStatus` is replaced by `workspace.version` (`{ status, changes, number?, reason? }`), and `EditorAssistantControls.saveVersion()` saves the draft as a version before a turn. Without `versions` it writes every pending edit and rejects when the draft could not be written. Design edits no longer hold the chat.
- `workspace.pointedElement` follows a click only outside Design; in Design it is set by "Ask agent about this" and cleared on leaving Design.

## @samva/editor@0.23.0

### Bind the editor's keyboard shortcuts through react-hotkeys-hook

Save version (⌘S / Ctrl+S), canvas zoom (⌘ / Ctrl with +, − or 0, on the main row or the keypad, including inside the email) and Escape to close an overlay panel are bound with `react-hotkeys-hook`, now a dependency of `@samva/editor`. Keys match the physical key, and the zoom and save chords use ⌘ on macOS and Ctrl elsewhere, so Ctrl no longer zooms or saves on macOS.

## @samva/editor@0.22.1

### Update editor Effect runtime

Update the editor and embedded local editor to Effect 4.1.2, with matching Effect test tooling. Markup and Vite continue to require no Effect runtime dependency from template authors.

## @samva/editor@0.22.0

### Keep editor popups inside the shell portal

Menus, popovers, selects, tooltips, and dialogs render inside the editor shell's portal with Base UI 1.9, and explicit menu portal compositions inherit the shell container.

## @samva/editor@0.21.0

### `useEditorPortalContainer` returns the portal element

`useEditorPortalContainer()` returns the mounted portal element (`HTMLDivElement | null`) instead of a ref. `null` means the shell is up and the element is not yet; `undefined` still means there is no shell, and popups use `document.body`. Pass the element to a Base UI portal `container`. Reading `.current` on the return value no longer typechecks.

Base UI 1.9 reads a ref's `.current` from `useLayoutEffect` before React attaches a later sibling's ref, so a ref that is still empty sends every popup to `document.body` and does not try again. The shell still paints the portal root after the frame.

### Use saved versions without publishing

Hosts can omit `lifecycle.api.publish` from both the Promise and Effect APIs. The editor then shows Saved versions instead of Publish and keeps history, restore, and project-file editing available. Issue editors can schedule or send without a publish stub or a failing Publish button.

Use `EditorToolbarButton` with `variant="default"` for a primary host action such as Schedule; it shares the editor's primary button styling. The default remains `ghost`.

## @samva/editor@0.20.0

### Calmer checks, a clearer brand menu, and toolbar buttons hosts can match

The Checks panel no longer shows "Needs attention" above "No known risks found." When nothing is actionable it shows a settled "No issues found", and the note about email clients now counts "tips", the same word as the status bar.

The brand menu lists your brands by name with their swatches, under "Apply a brand" when the template has none. The organization default carries a muted "Default" tag, left off when the brand is already named Default.

The Publish sheet shows placeholder rows shaped like saved versions while they load, so the list does not jump when it arrives.

`@samva/editor/shell` exports `EditorToolbarButton`. Contribute it to `toolbar.actions` and it matches the top bar's buttons in size, radius and type, folds to its icon with a tooltip when the top bar folds its own labels, and works as a Base UI `render` target such as a popover trigger.

### Open Markdown issues in Source

Email documents accept a `markdown` origin with the complete issue source, including frontmatter,
and `layout: { file }` identifying the host-owned TSX layout. The Source tab edits the issue through
the existing revision-fenced writer. Prose edits from either preview update the same source and
participate in undo/redo without requiring a project lifecycle capability. Layout spans are
read-only, and TSX-only structural, expression, fixture-data and class-name edits are hidden.

The host contract version is now `2026-10-26.1`: hosts must handle the email origin union and
write `origin.file` for source saves. SMS and WhatsApp remain TSX-only. The TSX editing behavior
and compiled email output are unchanged.

## @samva/editor@0.19.0

### Author newsletter issues in SML Markdown

Parse `issues/*.md` with typed YAML frontmatter and static SML component tags through
`@samva/markup/markdown`. Unknown components, raw HTML, expressions, and invalid metadata return
located diagnostics. Prose and component attributes retain exact editable source spans. Prose
edits preserve ordinary punctuation and protect only syntax-sensitive delimiters and whitespace.

Compile each issue into an email-only TSX layout containing one `<IssueContent />` from
`@samva/markup/email`, then render the shared document to email or web. Vite discovers issues
separately from template entries and includes them in project build, render, and export workflows.
Existing template email output and golden digests are unchanged.

### Preview the web page beside the email, and edit Markdown text on the page

A host that offers `render(entry, fixture, target)` shows an Email | Web toggle in the preview bar. The web page is selected the same way as the email: a click resolves `data-samva-instance` to the authored element, and the selection stays on the same element when you switch between the two. A host that does not offer `render` is unchanged, and `EmailRender` gains an optional `kind` so a render can be told apart from a `PageRender`.

Double-click text that was written in Markdown to edit it in place on the web page. Enter saves the text into the Markdown file through the host's project `lifecycle`, and Escape puts the text back. Text that holds inline markup, and text written in TSX, is not edited in place.

The Checks tab opens with "Email differences", which lists the components that look simpler in email than on the web, how many places each appears, and a Show action that selects the first one in the email. On the web page, the preview bar counts them.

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

## @samva/editor@0.18.1

### Preview and compatibility report close with an X

The Preview overlay and the Compatibility report dialog close from an icon-only X button instead of
a bordered "Close" label. Esc still dismisses both.

## @samva/editor@0.18.0

### The brand chip is one menu, and the top and status bars read cleanly

The brand chip opens a menu of the organization's brands. Choosing one rewrites the theme's brand
import, and every `samva:brand` component import in the project's scripts, and saves a version; a project with no brand offers "Use {default}", and "Manage brands"
links to the host's page. `EditorBrandSource.brandLink(slug)` is replaced by an optional
`manageLink()`, and `EditorBrand` takes an optional `color` for the chip's swatch. The status bar
splits checks by severity ("3 warnings · 22 tips", errors in the error tone) and reads "Draft ·
saved 2 min ago" from the draft's last save. The Assistant header, the work pane's tab row and the
preview bar share one height and divider. `@samva/editor/shell` exports `editorChipClass` and
`editorChipTriggerClass` so a host's control beside the document name, such as an email switcher,
matches the editor's chips.

## @samva/editor@0.17.3

### A host can open a narrow workspace on the preview

`EditorProvider` takes `initialPane`. Below 1280px a docked workspace shows one pane at a time and
starts on the chat; a host whose own app is the conversation, such as ChatGPT, passes
`initialPane="preview"` so the email is on screen first. The Chat | Preview switch works as before.

## @samva/editor@0.17.2

### The status bar says what is left to check

The status bar's checks summary reads "24 checks to review" when client verification remains and
"No issues found" when nothing does, instead of "No known risks · 24 need verification". In an email
workspace with a docked assistant, clicking it opens the Checks tab; other layouts keep the popover.

## @samva/editor@0.17.1

### The editor's chrome stays put while a document opens

The preview bar, the brand chip and the docked pane switch now draw from the first paint instead
of appearing when the document arrives, so the canvas and the top bar controls no longer move
when a slow host finishes opening the document. The brand chip shows a "Brand" placeholder while
the theme loads.

## @samva/editor@0.17.0

### A tabbed work pane beside the assistant

With a docked assistant, the editor shows the chat beside one work pane instead of a third
Design column. Preview is always open; Source, Design (layers beside the inspector), Review and
Checks open from the pane's "+" menu, close from a × that appears on hover or focus (always on
touch screens), and stay open the next time the editor loads. Collapse the chat to give the work
pane the full width, or drag the divider: the chat keeps between 280px and 640px and collapses
when dragged narrower than 140px, by mouse, touch or keyboard.

Below 1280px of editor width the two panes become a Chat | Preview switch, with a dot on Preview
when the email changed while you were in the chat. Every view stays reachable down to a phone,
where the editor's own controls take 44px touch targets.

### A preview bar and real zoom

Above the email, the preview bar holds the version picker (search the saved versions; restoring an
older one asks first), the desktop and phone widths, the fixture picker (moved from the toolbar for
email; SMS and WhatsApp keep it there), the size of the email, open in a new tab, and refresh, with
a thin progress line while a new preview is on its way. The canvas zooms from 50% to 200% or fits
its pane, from the floating control, a trackpad pinch, or ⌘/Ctrl with +, − and 0, without zooming
the page.

Hosts can report the size of the email as sent on `EmailRender.sentBytes`; the size readout and
the Gmail clipping check use it, and otherwise say they measure the preview. `EditorShell` takes
`previewBusy` to show the progress line while the host works, and `onOpenPreview` to offer open
in a new tab.

### Chrome built from shadcn parts

The editor's controls are shadcn's Base UI components (`base-nova` classes) styled with Tailwind on
shadcn's token names, so a shadcn host draws the editor in its own theme. `EditorShell` is now a
thin assembly of exported parts — `EditorRoot`, `EditorTopBar`, `EditorWorkspace`,
`EditorStatusBar`, `EditorAssistantDock`, `EditorDivider`, `EditorPaneSwitch`, `EditorWorkPane`,
`EditorCanvas`, `EditorPreviewBar`, `EditorVersionPicker`, `EditorFixtureSelect` and
`EditorZoomControl` — that a host can rearrange. Each part carries a `data-slot`, exposes its state
as data attributes, merges `className` (a string or a function of its state) with tailwind-merge,
and takes Base UI's `render` prop. The README lists every slot and state attribute.

Below 1280px the Chat | Preview switch sits in the top bar; on a phone the top bar stays one row,
the work pane's tab row steps aside while Preview is its only tab, and the editor's own controls
get an invisible 44px hit area instead of growing. The status bar lines up with the panes.

The `--editor-raised-*`, `--editor-chip-*` and `--editor-pressed-*` variables are gone; restyle the
chrome through Tailwind on shadcn's tokens or the parts' `className`. Popups animate with
`tw-animate-css` where the host loads it.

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

## @samva/editor@0.15.1

### Fit zoom holds steady when the email nearly fills the canvas

The canvas reserves its scrollbar gutter, so Fit zoom no longer flips between two sizes when the
zoomed email is close to the canvas height.

## @samva/editor@0.15.0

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

## @samva/editor@0.13.0

### Meta's WhatsApp template name comes from the template's handle

`<WhatsApp>` no longer takes `name`. Samva registers each WhatsApp template with Meta under its
handle, so an authored name could only disagree with it. A template that still sets `name` fails
with `whatsapp-template-name`, which carries an upgrade recipe: remove the attribute.

`WhatsAppProps`, `IrWhatsApp`, `RenderedIrWhatsApp`, `WhatsAppChannelForm` and the editor host's
`WhatsAppRender` drop `name`. A `WhatsAppEdit` attribute edit names only `language` or `category`,
with a string value. The WhatsApp workspace no longer shows a Template name field.

## @samva/editor@0.12.0

### Hosts can prepare preview documents before parsing

`EditorProvider` accepts `preparePreviewDocument`, and `@samva/editor/shell` exports
`PreparedPreviewDocument`. Canvas and Preview write the prepared HTML, then mount host resources
before measurement and paint. Resources are cleaned up for their exact document on replacement,
unmount, and StrictMode replay. Replacing the preparation callback replaces the preview frames.

## @samva/editor@0.11.3

### Hosts can follow element selection gestures

`EditorProvider` accepts `onSelectElement`, which reports the selected instance path, render
revision and fixture only when the user selects an element. Automatic selection rebinding after a
document change does not call it. `UserSelection` is exported from `@samva/editor/shell`.

### Hosts can import a neutral editor theme

`@samva/editor/base.css` supplies light and dark design tokens for hosts without their own
theme. Import it after Tailwind and before `@samva/editor/styles.css`.

## @samva/editor@0.11.2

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
