## @samva/markup@0.25.0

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
