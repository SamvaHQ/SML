# @samva/vite agent guide

The Vite plugin, local Studio, `sml` CLI and programmatic APIs share the same compiler and
renderer. Read `email.html`, `whatsapp.html` and `sms.txt` under each message directory. Group
language variants and examples with the same message. A project works without `sml.json`.
Report former TSX entries with `legacy-tsx-template`, including when valid messages share the
project. Ignore unrelated React application code.

## Entry points

- `@samva/vite` — `samvaEditor()`, the plugin you add to `vite.config.ts` when the defaults do not
  cover your setup. Options are typed by `SamvaEditorPluginOptions`; the README lists them.
- `@samva/vite/dev` — `startDevServer(options)`: a Vite server with no config file,
  `samvaEditor()`, and defaults.
- `@samva/vite/build` — `buildTemplates(options)` and `createTemplateBuildSession(options)` for
  programmatic checks and builds.
- `@samva/vite/render` — `renderTemplate()` and `renderChannel()`: one template and fixture to a
  plain JSON result.
- `@samva/vite/edit` — compare compiled project snapshots, check sender requirements and generate
  cases in memory. Keep filesystem access, the journal and the Vite server outside this entry.
  When the host supplies a repair compiler, a declined repair stays declined.
- `@samva/vite/project` — the folder-of-templates surface: `loadProject()`, `compileProject()`,
  `createProjectSession()`, `exportProject()`, `editProject()` (revision-guarded edits of source and
  assets in an HTML project, with a dry run and a report of what each example says differently),
  `undoProjectEdit()`, `compareExports()` and the render helpers over a compiled entry.
- `sml` (bin) — `dev`, `check`, `inspect`, `build`, `types`, `contract`, `edit`, `undo`, `compare` and
  `capture` over the same functions, for a project that has no Samva CLI. All but `dev`, `build` and
  `types` take `--json`, which writes one document holding `ok`,
  `findings` and `templates` (`contracts` for `contract`), failures included. Exit codes are 0, 1 for findings, 2 for misuse, which
  includes any template name or `--target` that matches nothing.

Install `@samva/markup`, `@samva/vite` and `vite` in the template project. Use the compiler its
lockfile pins. Never execute a template module or resolve its files through Vite's plugin graph.

## Project boundaries

- **Putting templates where the project root cannot see them.** Files are addressed relative to
  the project root, which holds `theme.css`, shared imports and `.samva/`. A templates directory
  outside it is refused rather than half-read. Set `projectRoot` (plugin) or `root` (entry points)
  to a folder that contains both.
- **Scanning the wrong directories.** With no `dir`, `templates/` and `emails/` are both scanned,
  whichever exist. Setting `dir` scans only that one, so a project that keeps templates in both
  and sets `dir` loses the other.
- **Renaming a directory of an HTML project.** There a path is the identity:
  `templates/shipped/sms.txt` is `shipped-sms`, so a rename names a new template. Pin the published id to the new path under
  `ids` in `sml.json`. A pin whose file is gone is an error, never a silent rename.
- **A broken file elsewhere in the project.** The compiler reads an entry and the files it imports.
  A file it cannot parse is a finding that names the file, and it stops the templates that import
  it; the others keep their render.
- **Exporting for delivery with the default asset base.** `exportProject` renders with relative
  URLs and writes each page at `templates/<id>/<fixture>.html` beside a content-addressed `assets/`
  directory, so its default base, `DEFAULT_EXPORT_ASSET_BASE`, only works when those files are
  browsed from disk. An inbox has no directory to resolve a relative URL against, so delivery
  refuses one. For an export you will send, pass the https origin that will serve the assets.
- **Expecting the editor to overwrite concurrent edits.** The editor writes back to the entry's
  source file after checking that the file on disk is still the revision it read, so a change you
  saved elsewhere is not overwritten; reload the entry and retry. `editProject()` calls and editor
  saves on one project root also wait for each other, in any process, on `.samva/edit.lock`; a
  program that writes the file without that lock is caught only by the comparison before the write.
- **Editing generated state.** Keep `.samva/` out of Git and out of the watcher.

## Rules

- **Brand resolution belongs to the host.** Keep Samva authentication and storage in the CLI so
  standalone authoring stays independent of a Samva account. Pass the host's resolver and brand
  plugin through compilation, preview and rendering together; dropping the plugin changes footer
  and unsubscribe behavior. Brand-resolution and editor-plugin tests enforce this boundary.

- **Newsletter issues live in `issues/*.md`.** Compile them with `issueLayout` (default
  `layout.html`). Require exactly one unconditional `<issue-content>`. Keep issues and
  templates distinct even when they have the same ID and example name.
- **IDs and example names enter file paths.** Use `TEMPLATE_ID_PATTERN` and
  `TEMPLATE_NAME_PATTERN` from the compiler. Never concatenate unchecked names into paths.
- **An HTML entry's revision is its trace's.** The editor, `sml check` and an installed consumer
  report `trace.revision`, a digest of every file the entry reads, for the same files. An edit is
  bound to it and to the text it replaces.
- **The dev server writes only for its own page.** `isFromEditor` compares `Origin` with the scheme,
  host and port the request reached, in one gate in front of every API request that is not `GET` or
  `HEAD`. Keep a new write behind that gate, and a read free of side effects.
- **Every write by this package is journaled.** `noteEdit` records both sides of a write while the
  project's writer is held, so `sml undo` and the editor share one history. A new way to write a
  project file goes through `editProject` or `noteEdit`.
- **A comparison says only what both exports show.** A message missing from an export that had an
  error in its entry is `failed`, never `removed` or `added`, and one given other example data says
  so. `catalog.json` holds the errors, the `incomplete` entries and a digest of each example's data.
  In the editor, `changes` is null when either message cannot show the example, and while the open
  source does not compile, when the message on screen is the last one that did.
- **A capture proves only the bytes it names.** `readCaptures` drops one whose digest, revision or
  picture differs from the export, and every surface prints its `kind`. Never present a browser
  render or a synthetic capture as an inbox test.
- **Fixtures are validated against the template's own schema before they render.** A bad fixture is
  a finding on that template, not a runtime surprise at send time.
- **One failure stays with its template.** A refused render reports against its fixture, and an
  entry that does not compile stays in the catalog with a null render and the findings that
  stopped it; an editor document whose file stops compiling keeps its place the same way.
- **Results are values.** `buildTemplates`, `renderTemplate` and `renderChannel` return
  discriminated results with an `ok` field and never throw for a finding about your source. A
  missing `vite` peer, or a templates directory outside the project root, throws.
- **The asset base is a build input, not authored source.** The same content can be built for one
  origin and exported for another. The dev server is not an https origin, so editor previews
  reference assets through the editor's own route by path.

## Proving your setup

Run `sml check --examples` in an installed project. Use `sml dev` to preview it. In the repository
run `bun run verify` from the root, then run the isolated browser and starter checks described in
the root guide.
