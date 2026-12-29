# @samva/vite

The local editor, dev server and build for Samva templates. A template is one TSX file, or one HTML
or text file per channel, that `@samva/markup` compiles without running it; this package serves the
visual editor over the compiled templates, and checks, builds, renders and exports them, so what you
preview is what a publication renders.

## Start

`samva templates dev` bundles the dev server with sensible defaults, so most projects configure
nothing and need no `vite.config.ts`:

```sh
samva templates dev
```

`samva templates init` creates a project from the canonical starter. Templates live in `templates/`,
and `emails/` is also recognized. `@samva/vite` stays a public, configurable plugin for setups
those defaults cannot cover: templates in another folder, a monorepo, or a Vite server that also
runs your other plugins.

```sh
npm install --save-dev @samva/markup @samva/vite vite
```

```ts
import { samvaEditor } from "@samva/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [samvaEditor()],
});
```

Run `vite` and open `http://localhost:5173/`. The default assumes this dev server exists only for
Samva authoring:

- editor UI: `/`
- editor API and event streams: `/api/*`; `/api/theme` serves the theme's stylesheets (the theme and
  its relative `@import` closure under the project root, plus the resolved brand and the brand
  specifier) so the inspector paints real colours and font roles
- bundled editor assets: `/assets/*`

To share a Vite server with another app, choose a route:

```ts
samvaEditor({ route: "/__samva" });
```

That mounts the UI at `/__samva/`, the API at `/__samva/api/*`, and the bundled assets at
`/__samva/assets/*`. Requests outside the configured route pass through to the rest of the Vite
middleware stack.

The API changes files only for the editor page the same server serves. A write has to come from
this machine with an `Origin` equal to the server's own scheme, host and port, so a page on another
local port cannot make one, and neither can a tool that sends no `Origin`; those use `sml edit`.
Open the editor at the address Vite prints. Behind a proxy that changes the scheme, host or port,
the editor shows messages and refuses to save them.

## Options

| Option              | Type                | Default                    | Description                                                                                                       |
| ------------------- | ------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `templatesDir`      | `string`            | `templates/` and `emails/` | The one directory to scan for `.tsx` templates, relative to the project root. Unset scans whichever exist.        |
| `projectRoot`       | `string`            | the Vite root              | The folder holding `theme.css`, shared imports and `.samva/`, relative to the Vite root. Contains `templatesDir`. |
| `route`             | `string`            | `"/"`                      | Absolute editor UI route; API and assets are mounted beneath it.                                                  |
| `theme`             | `string \| false`   | `"theme.css"`              | Project theme file relative to the project root, or `false` to compile without one.                               |
| `brandResolver`     | `BrandResolver`     | unset                      | Host-owned brand lookup; required when a project imports a brand.                                                 |
| `brandPlugin`       | `BrandPlugin`       | markup default             | Brand import specifier, footer and unsubscribe behavior.                                                          |
| `authenticated`     | `boolean`           | `false`                    | Whether the host supplies authenticated editor capabilities.                                                      |
| `editorAffordances` | `EditorAffordances` | unset                      | Host-owned publishing instructions and authentication text.                                                       |

For templates in another folder of a monorepo, set `projectRoot` to a folder that contains both the
templates and the files they import; a templates directory outside the project root is an error.

## Authoring files

A template default-exports `defineTemplate` from `@samva/markup` and is written in the static
profile: ordinary JSX, HTML and Tailwind that the compiler reads and never executes. The editor
previews every declared fixture, offers source-aware edits where the source intent is unambiguous,
and saves them to the file.

```tsx
import { defineTemplate } from "@samva/markup";
import { Email, Section } from "@samva/markup/email";
import { jsonSchema } from "@samva/markup/input-schema";

export default defineTemplate({
  id: "welcome",
  schema: jsonSchema<{ firstName: string }>({
    type: "object",
    required: ["firstName"],
    properties: { firstName: { type: "string" } },
    additionalProperties: false,
  }),
  fixtures: { basic: { firstName: "Ada" } },
  email: {
    subject: (input) => `Welcome, ${input.firstName}`,
    preheader: () => "Your account is ready",
    body: (input) => (
      <Email>
        <Section>
          <h1>Welcome, {input.firstName}</h1>
        </Section>
      </Email>
    ),
  },
});
```

Any other `.tsx` module in the templates directory (a partial, a component) is an ordinary module
that templates import; a module is a template only if its default export is `defineTemplate`.
Identity is the `id` the definition declares, unique within the project. A template that declares
`sms` or `whatsapp` beside `email` shows one editor document per channel over the same file.

The browser canvas is a structural preview of Samva's modern and Outlook-safe compiler output. It
does not emulate the exact Gmail, Outlook, Apple Mail, or Yahoo rendering engines. Use
compatibility findings and inbox tests for client-specific proof.

## HTML projects

A project whose root holds `sml.json` is written in HTML instead of TSX:

```json
{ "profile": "html" }
```

```text
sml.json
theme.css
assets/mark.png
components/primary-button.html
templates/shipped/email.html
templates/shipped/whatsapp.html
templates/shipped/sms.txt
templates/shipped/examples/standard.json
templates/shipped/email.hi.html          the same email in Hindi
templates/shipped/prepare.js             grouping, sorting and formatting
templates/shipped/inputs.json            what senders supply, where the examples cannot say
templates/shipped/schema.json            or the whole input as JSON Schema, instead of inputs.json
templates/shipped/whatsapp.review.json   the samples Meta reviews
locales/hi.json                          strings the Hindi messages share
```

Each directory under `templates/` is one message, and each file in it is one channel of that
message, in one language. Only one channel and one example are needed. The examples beside them supply the fixtures and the type of every field.
[`@samva/markup`](https://www.npmjs.com/package/@samva/markup) documents what the files hold.
Without `sml.json` a project is read as TSX whatever its folders hold.

A template's id is its message, channel and language: `shipped-email`, `shipped-sms`,
`shipped-email-hi`. Renaming a directory
therefore names new templates. To keep a published id through a rename, pin it to the file's path:

```json
{
  "profile": "html",
  "ids": { "templates/dispatched/email.html": "shipped-email" }
}
```

Two files that arrive at one id are an error, and so is a pin whose file is gone.

### The `sml` command

The package installs `sml`, which works on the project in the current directory (`--root` names
another) and needs no account:

```sh
sml dev                                          # the editor, with every message and example
sml check shipped --examples --json              # compile, render every example, report findings
sml inspect shipped/email --target action        # the file and range each part is written in
sml inspect shipped --inputs                     # what a sender supplies, and the places that need it
sml build --out dist                             # every example as files
sml types > src/messages.ts                      # the TypeScript of each template's input
sml contract --json > contract.json              # what each template promises its senders
sml contract --against contract.json             # what changed since, by kind
sml edit shipped/email --replace "Track order" --with "Follow shipment" --dry-run
sml undo                                         # take back the last edit
sml compare before                               # what every example says differently since an export
```

A template is named by its message (`shipped`), one channel (`shipped/email`), one language of that
(`shipped/email.hi`), its id or its file.

`check` prints where an email leaves something out or depends on the client, and what a WhatsApp
registration still lacks. `inspect` also lists each layout email shows another way, the string behind
a translated text and the code behind a computed one. `types` writes nothing to stdout when a
template it needs does not compile. `contract --against` exits with 1 when a change would break a
sender; validation, WhatsApp bindings and what Meta reviews are reported separately.

`sml` exits with 0 when clean, 1 when something in the project has to be fixed and 2 when the
command is misused or names nothing: an unknown command or flag, text `sml edit` cannot find exactly
once, and for `check` and `inspect` a
`--root` that is no directory, a project with no templates, or any template name or `--target` that
matches nothing. One unknown name makes the exit code 2 even when the others match, and `check`
still reports the ones that do. `inspect` also exits with 2 for a TSX or Markdown template, which it
does not trace.

A missing value blocks the example that lacks it, on the channels that need it. Until `--asset-base`
names the https address of the project's images, a check uses a stand-in and its JSON says
`"assetBase": null`.

With `--json`, `check` and `inspect` write one JSON document to stdout however they end, and so does
any command line that is refused:

```json
{
  "ok": false,
  "compiler": "@samva/markup@<version>",
  "findings": [
    {
      "severity": "error",
      "code": "unknown-template",
      "message": "No template matches shiped.",
      "fix": "Did you mean shipped? The project has shipped-email, shipped-sms.",
      "callers": []
    }
  ],
  "templates": []
}
```

`check` adds `assetBase`, and `upgrades` when a finding has a migration recipe. Its `findings` are about the command and the project as a whole; each
entry of `templates` carries its own, with `locale`, `adaptations` and `registration` where they apply.
`contract --json` writes `contracts`, and `changes` with `--against`. A finding about a place in a file has `file`, `line` and
`column` too. `check` warns with `email-clipped` when an example is longer than the 102 KB Gmail shows. Beside the
compiler's codes, the command reports `unknown-template`, `unknown-target`,
`untraced-template`, `no-template`, `unknown-command`, `invalid-arguments` and `project-unreadable`.

### Inputs no example has

Examples hold what someone thought of. After them, `check` tries each HTML message with small changes
of them: a field left out, null or blank text, long text, a list with no row or with one more than a
limit in `prepare.js`. An input the message accepts and cannot show is `case-failed`: a warning, or
info where only the text of one field was changed, such as a blank address. Neither changes the exit
code. The text report sums up the info ones in a line, and `--json` holds each. `--examples` lists
every case with its id:

```
  12 generated cases: 9 rendered, 3 refused, 11 not tried; 2 to look at
    Without walk.meeting, from standard  renders
      1:standard:22e336fcd8:omit@walk.meeting
    walk.day is blank, from standard  renders
      Nothing guards `walk.day`, so the place that shows it is empty.
      1:standard:22e336fcd8:blank@walk.day
```

A refused case is one the message says it does not take. The cases are made in memory: they change no
file, input type, revision or export, and what an example holds stays out of their names and the log.
A run tries at most 12 for each message and 96 in all, or 200 and 1,000 with `--stress`, and counts
the other single changes as not tried.

A row that a case adds repeats one of the example with new values for the fields that any channel or
language names in `data-key`, or for `id` where none does. Where the message takes no other value of
such a field, or `prepare.js` works the key out, no row is added and `--examples` says so.

```sh
sml check shipped --replay <case>                     # one case again, in every channel and language
sml check shipped --stress --seed 42                  # many more, several changes at once
sml edit shipped --keep <case> --as no-tracking       # write the case as a new example
```

`--replay` is strict: it exits with 1 when a message refuses the case or cannot show it, whatever the
reason, and when a message you named or the project has an error of its own. A message without the
case's example is listed under `skipped`.

An id names the example, a digest of what it holds and the change, so it finds the same input after an
edit of the message. Once the example itself changes, the id is refused as `stale-case`. So is one of
an earlier version of `@samva/vite` that would now make another input. A seed repeats
the same cases while the message and its examples stay as they are. A failure `--stress` finds is cut
down to the fewest changes that still show it.

When a case should not happen, say so in `inputs.json`, such as `"minLength": 1` for an address. When
it should work, mend the message and keep the case, so that every later check renders it. In a TSX
project `check` renders the declared fixtures only.

### The local editor

`sml dev` lists the project's messages by folder and opens each with its channels, languages and
examples. Select a part of an email to see every value it shows, where it is written and which
messages share it. Change it there and the editor names the messages the change reaches before it
is saved to the file that owns it: the message, a component, a language file, an example or an
image. It refuses an edit that would break a message and one read from an older state of the files.
Source opens every text file the message reads.

Drafts for message text and example values stay with their fields as you select other parts. Save
image choices and apply advanced markup or custom color changes before switching parts. The editor
asks before leaving a message with unsaved changes, by its own Back, the browser's Back and Forward,
or a reload. A draft goes once another program has made the same change.

Undo is the project's own history, the one `sml undo` uses, so it survives a reload and never steps
over a change made since. Compare shows an email as it was earlier in the session beside the
current one. A file that stops compiling leaves the last good preview on screen until it is fixed;
one that another tool broke outside the open message is fixed there or in that tool.

The example picker lists the inputs `check` tries under **Generated**. One the message refuses is
explained where the preview would be, and **Keep as example** shows the file before it adds it. When
an edit asks more of senders, the editor says so before a change is saved and under Checks after it,
and Compare has a **Sender input** section for the version it is set to. None of this stops you from
typing or saving.

The preview is this project's compiler output in your browser. It is not a test of any inbox.

### Edits from the command line

`sml edit` makes one edit of one file. It checks the edit by compiling the whole project with it,
writes nothing if a message would gain an error, and lists every message it reaches with what each
example says differently. `--dry-run` answers the same without writing. The text to replace has to
stand exactly once in the template's own file, or in the file `--file` names, such as a component,
an example or `theme.css`:

```sh
sml edit shipped/email --file components/brand-email.html --replace "Reply to this email." --with "We answer every reply."
sml edit shipped/email --file assets/mark.png --with-file new-mark.png --dry-run
```

`--revision` refuses the edit when the template is no longer the one that was read. An agent sends
the ranges `sml inspect --json` reports, which always carry a revision:

```sh
sml inspect shipped/email --target action --json    # revision, file, start, end and written
sml edit --patch patch.json --json                  # or --patch - to read it from stdin
sml check shipped --examples --json                 # the message on every channel
```

```json
{
  "template": "shipped-email",
  "revision": "fecc35b0…",
  "file": "templates/shipped/email.html",
  "replacements": [
    { "start": 674, "end": 685, "before": "Track order", "after": "Follow shipment" }
  ]
}
```

Examples that render the same do not mean a sender can stay as it is. When every example holds a
field, showing it where it was optional before changes no example, and a send without it is refused
from then on. So each message an edit reaches also reports what it asks of its sender:

```
  week-email  revision fa66807708fd
    every example renders the same
    sender input
      breaking  `meeting` is now required.
      breaking  `meeting` no longer accepts null.
  warning sender-input-changed  week-email  templates/week/email.html:4:6
    Senders must now include `meeting`. It can’t be null.
    The condition around it checks `view.hasMeeting`. It doesn’t check whether `meeting` was supplied. “Without meeting, from standard” was accepted before and is refused now.
    Fix: Show `{{ view.meeting }}` here again. It comes from `meeting` and has a value without it.
```

The edit is valid, so it can be made and exits with 0. `sml contract --against` is the check that
fails. A `data-if` proves only the path it names: a flag `prepare.js` worked out does not prove that
the field behind it was sent.

With `--json` the answer holds `written`, `file`, `templates`, `unaffected` and `uncompared`, the
entries that compile neither before nor after. In `templates`, `sender.status` is `unchanged`,
`changed`, `added`, `removed`, or `unknown` when one side does not compile. Each of its `changes` is
one that `sml contract` would report. One that makes a field required has `uses`, the places that
need it and the conditions around them, and `regression`, the example and the field to leave out of
it to see the difference. `findings` holds a warning for each field a sender has to act on. Its `case`
can be given to `--replay` and `--keep`. Its `repair` is there when a change of the message was compiled
and lets a sender leave the field out again: the earlier prepared value, or a `data-if` around the place.
A `data-if` hides 0, false and blank text too. Where the place says something of such a value, there is
no `repair`, and `fix` says what to do instead.
`repair.patch` is that change for `sml edit --patch`, and `repair.remaining` what senders would still
have to do, such as send a number where any value was taken. After a dry run the patch makes your edit
and the repair together. A refused edit exits
with 1 and has a `kind`: `stale` means read the source again, `refused` comes with the findings the
edit would cause.

`sml undo` takes back the last edit that `sml edit`, `editProject` or the local editor made, and
`sml undo --redo` makes it again. It refuses when the file has changed since. The last 50 edits are
kept in `.samva/edits/`, which belongs in `.gitignore`. Undoing `--keep` removes the example it added.

### Comparing two versions

`sml build` writes every example with its revision and digest. `sml compare` reads such an export
and says what changed since, or between two of them. Words, links and images come first, and
`appearance` means only the look differs:

```sh
sml build --out before
# make a change
sml compare before
sml build --out after && sml compare before after --out report.html
```

An error in either export is reported with the export it is in, and the command exits with 1. A
message it kept out is `failed`, not `removed`: what changed in it is not known. Each message also
says whether both exports gave its example the same data. When `input` is `changed`, the example
itself was edited and the differences are not the message's alone; `unknown` means an older version
wrote one of the exports. An export keeps a SHA-256 digest of each example's data, not the data. A
digest of a value that is easy to guess can be matched by guessing, so keep real customer data out
of examples.

`sml capture` keeps a picture of an exported page beside the export, with what is needed to say what
it proves: the client and platform, the viewport, the theme, whether images were shown, when it was
taken, and the revision and digest of the message.

```sh
sml capture after/templates/shipped-email/standard.html --image phone.png \
  --kind client --client "Apple Mail 18" --platform "iOS 27" --viewport 390x844 --theme dark
```

`--kind` says what the picture is worth: `client` for a real mail or messaging client, `browser` for
the exported page in a browser, `synthetic` for a made-up example. Every report repeats it. Captures taken the same way in both exports are shown as a pair. One of
another version of the message, or whose picture was changed, is left out with a finding. `sml`
takes no pictures itself, and the exported page in a browser is not a test of any inbox.

### Moving a project to a newer release

Keep what the project says and promises now, install the newer packages, and read what differs:

```sh
sml build --out before && sml contract --json > before.json
bun add --dev @samva/markup@latest @samva/vite@latest
sml check --json                 # each finding has a code, a file, a range and a fix
sml compare before               # words, links, images and look, example by example
sml contract --against before.json
```

When a finding is about a form an older release took, `sml check --json` adds `upgrades`: the
migration recipe of each such code, once however many files have it. The same recipes are under
Upgrades in `@samva/markup/reference.md`. Apply one to every file the check names, then check again.
`sml undo` does not cover the install; commit before you start.

### Edits from code

`inspect` and `CompiledEntry.trace` give the range of every part of a message as JavaScript string
offsets, and the revision of the files behind it. `editProject` replaces such ranges:

```ts
import { editProject, loadProject } from "@samva/vite/project";

const { catalog } = await loadProject({ root: ".", assetBase: "https://assets.example.com" });
const { trace } = catalog.templates.find((entry) => entry.id === "shipped-email")!;
const label = trace!.values.find((value) => value.text === "Track order")!.source;

const result = await editProject(
  { root: "." },
  {
    template: "shipped-email",
    revision: trace!.revision,
    file: label.file,
    replacements: [
      { start: label.start, end: label.end, before: "Track order", after: "Follow shipment" },
    ],
  },
);
```

It writes only when the files are still at that revision, the range still holds `before`, and no
template of the project gains an error. `result.templates` lists each template the edit reaches, with
what each example says differently, and `result.unaffected` the others; otherwise `result.kind` is
`"stale"` (read the source again) or `"refused"`, with diagnostics. A third argument of
`{ dryRun: true }` answers without writing, and `{ burst: "<who>" }` makes quick edits of one file under
one name a single step to undo. An edit with `content`, the new bytes, in place of
`replacements` replaces an image or a font, and one with `case` and `name` in place of `file` and
`replacements` keeps a generated case as an example. `result.warnings` holds what the edit asks of
senders. `undoProjectEdit` and `redoProjectEdit` are `sml undo`,
and `compareExports` is `sml compare`.

Edits and the local editor's saves take turns on one project root, across processes, through
`.samva/edit.lock`. Of two edits read from the same revision, the second is `"stale"`. The lock is
removed after each write and recovered when its process has ended. An edit that cannot have it within
30 seconds is refused and writes nothing. Other programs do not take part
in it: a change they make while an edit is checked is noticed and kept, but one made in the instant
the file is replaced is not.

## Theme, check, and publish

A root `theme.css` uses Tailwind v4 `@theme` syntax and may `@import` other project `.css` files
and a brand import recognized by the configured brand plugin; any other import is a compile error.
It layers over the default theme in `@samva/markup`'s vocabulary (`reference.md`, under Theme),
and its `@media (prefers-color-scheme: dark) { @theme { … } }` block sets the dark-mode colors.
A change to the theme, a partial, or an imported stylesheet recompiles every template that reads it.

`samva templates check` and `buildTemplates()` compile every template, render every declared
fixture through each channel the template declares, and check the email output against the client
matrix. `buildTemplates()` returns `files`, one per template entry, with `ok`, the compiled template,
input schema, each fixture's rendered output, and structured diagnostics; helper modules have no
entry. A template requires at least one fixture.

```ts
import { buildTemplates } from "@samva/vite/build";

const result = await buildTemplates({ root: ".", assetBase: "https://assets.example.com/p" });
```

`buildTemplates(options)` and `createTemplateBuildSession(options)` take `root`, `dir`, `theme`,
`assetBase`, `brandResolver` and `brandPlugin`. Imported email assets require an HTTPS `assetBase`,
which names where their bytes are served in delivered messages. `createTemplateBuildSession` also reports file
changes for `check --watch`.

`samva templates build --out dist/templates.json` writes the CLI's local artifact. Check writes no
files. A successful fixture check does not prove every possible input branch.

## Render one fixture

`samva templates render` runs this package's `render` entry from your project, so it uses the
compiler version your lockfile pins. The results are plain JSON.

```ts
import { renderChannel, renderTemplate } from "@samva/vite/render";

const email = await renderTemplate({ root: ".", template: "welcome", fixture: "basic" });
// { ok: true, subject, preheader?, html, text, diagnostics } or { ok: false, diagnostics }

const sms = await renderChannel({ root: ".", template: "order", fixture: "first", channel: "sms" });
```

`template` is a template id or the project-relative path of its entry. `locale` and `timeZone`
override the formatters' defaults.

## Dev server without a config file

```ts
import { startDevServer } from "@samva/vite/dev";

const server = await startDevServer({ root: ".", port: 5173, open: true });
console.log(server.url);
await server.close();
```

`startDevServer` creates a Vite server with `configFile: false` and `samvaEditor()`, which is what
`samva templates dev` does.

## Brand resolution

`samvaEditor()`, `startDevServer()`, and the project, build, render and export APIs accept
`brandResolver` and `brandPlugin`. The resolver supplies an `EmailBrand`; the plugin defines the
brand import, footer and unsubscribe behavior. A project with no brand import runs without a
resolver or credentials. A brand import without a resolver reports `brand-unavailable`.

For example, supply a brand from your own configuration:

```ts
import { samvaBrandPlugin } from "@samva/markup/brand";
import { samvaEditor } from "@samva/vite";

samvaEditor({
  brandPlugin: samvaBrandPlugin,
  brandResolver: {
    resolve: async () => ({
      ok: true,
      brand: { slug: "local", css: "@theme { --color-primary: #2563eb; }" },
      source: "configuration",
      warnings: [],
    }),
  },
});
```

`samva templates dev/check/build/render/export` supplies the Samva resolver and brand plugin. These
commands resolve `samva:brand` from the organization's live brand or a cached
`.samva/brands/<slug>.json` snapshot. Configure Samva credentials and snapshot behavior through the
CLI; the standalone Vite plugin does not read them.

## The `.samva/` folder

`.samva/` holds files the Samva CLI generates in your project, such as the brand snapshot
`samva brands pull` writes, the way `.next/` and `.tanstack/` hold generated output. Keep it in
`.gitignore`. It is not part of the project's source: this package's watcher ignores it, so changes
inside it never recompile templates.

## Publish

For a hosted project, commit and push the checked TSX tree with ordinary Git, then publish one exact
commit:

```sh
git add .
git commit -m "feat: update welcome email"
git push origin main
samva templates publish --commit HEAD
```

The CLI's repository-local credential helper obtains a short-lived Artifact credential through
Samva's credential protocol when Git needs one. It validates the repository host/path and does not
store the token in Git config or the remote URL. `templates publish` requires a clean worktree and
an exact commit reachable from the fetched `origin` default branch; it creates an immutable
publication receipt and does not push or rewrite history. Sending selects an exact immutable
publication by default; later source edits do not change that publication.

## Local export

```ts
import { exportProject } from "@samva/vite/project";

const receipt = await exportProject({ root: ".", out: "dist/email" });
```

`root` is the project: its `theme.css` themes the export, as in `buildTemplates()`; `dir` narrows
the templates directory, `theme` names another file or `false` disables it, and `brandResolver` / `brandPlugin`
configure brand resolution as described above.

Export writes `templates/<id>/<fixture>.html` and `.txt`, plus `.sms.txt` and `.whatsapp.json` for
those channels, content-addressed files under `assets/`, and `catalog.json` with the asset mapping
and findings. The default `../../assets` base resolves from each exported page. For delivery,
supply the actual HTTPS `assetBase` and serve those bytes there; relative URLs are for local
export. External HTTPS images stay external references.

## Markdown issues

Place newsletter issues in `issues/*.md` (nested directories are supported) beside an email-only
`layout.tsx`. Issues are discovered by path independently of registered TSX template entries.
A layout uses one static content slot:

```tsx
import { defineTemplate } from "@samva/markup";
import { Email, Section, IssueContent } from "@samva/markup/email";
import { jsonSchema } from "@samva/markup/input-schema";

export default defineTemplate({
  id: "newsletter-layout",
  schema: jsonSchema({ type: "object", properties: {}, additionalProperties: false }),
  fixtures: { default: {} },
  email: {
    subject: () => "Layout",
    body: () => (
      <Email>
        <Section>
          <IssueContent />
        </Section>
      </Email>
    ),
  },
});
```

Issue frontmatter requires `title`, `slug` and `topic`; optional fields are `date`, `preheader`,
`seo` and `gate`. See [markup's Markdown contract](../markup/README.md#markdown-newsletter-issues)
for the closed grammar. The issue title and preheader set its email subject and inbox preview, and
a layout can place the title and the formatted `date` with the static `IssueTitle` and `IssueDate`
directives. Its slug must be unique among issues in the project. A broken issue is retained in
`catalog.failures` while other issues continue compiling; a missing layout is an error.

Programmatic project, build, render, and export options accept `issueLayout` to select a different
root-relative layout. `loadProject` returns issues under `catalog.issues`, with their frontmatter
and compiled documents, separately from `catalog.templates`. `renderTemplate` accepts an issue's
`.md` path and a layout fixture; builds label the source `kind: "md"`, and exports write issue
fixtures under `issues/<slug>/`. Layout CSS and literal classes used only in Markdown are compiled
with the combined document.
