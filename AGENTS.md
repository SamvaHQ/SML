# SML — contributor guide

SML holds the Samva template toolchain: `@samva/markup` (authoring, compiler, renderer),
`@samva/vite` (local editor, dev server, build) with its embedded editor app in
`packages/vite/editor`, `@samva/editor` (the embeddable editor), and `examples/email-starter`.
Read this file, then the package's own `AGENTS.md`.

## Authoring

Start with `templates/<message>/email.html`, `whatsapp.html` or `sms.txt` and one input in
`examples/` beside the entry. Use `components/` for shared layouts and `layout.html` for
Markdown issues. `sml.json` can pin IDs. Preserve the `legacy-tsx-template` diagnostic and
upgrade recipe. The editor itself uses React, independently of the template language.

## Layout

- `packages/markup` builds first; `packages/editor` imports its published entries; the Vite
  plugin's build bundles the editor app, which imports the editor's. The root `build` script runs
  them in that order.
- Each package type-checks, tests and builds from its own directory and config. Packages import
  each other only through declared dependencies and published `exports`, never through relative
  paths or `src`; `packages/markup/tests/authoring-boundary.test.ts` enforces this.
- `examples/email-starter` is not a workspace member. It pins the published releases and installs
  from its own `bun.lock`, exactly as a template author does. `scripts/refresh-starter.ts` moves
  its pins after a release; do not point it at workspace packages.
  Stage a starter that needs an unreleased compiler in `examples/email-starter-next` without
  SML pins, lockfile or manifest. The first refresh after publication installs it in place.
- `examples/minimal`, `examples/fieldwork` and `examples/fieldwork-full` are HTML projects and not
  workspace members either. `scripts/pack-kit.ts` ships all three. The Vite package's tests read them, so a change to their files is a change to what those
  tests prove. Keep `fieldwork` to HTML and text with fields; what needs `prepare.js`, `schema.json`,
  languages, email layouts or another WhatsApp form goes in `fieldwork-full`. The commands and names
  in `fieldwork/first-message.md` have to keep working when the project changes.

## Commands

- Run `bun run verify` after `bun install --frozen-lockfile`. It runs `format:check`, lint, build,
  typecheck, unit tests and `templates:check` in order. It leaves tracked files unchanged.
- Reserve `bun check` for Bun's native checker. Use `bun run typecheck` for the workspace after
  building. Name scoped validation `<domain>:check`, including in examples.
- CI also runs `bun run test:browser` with Chromium and `bun run starter:check` with an isolated
  install of the published packages. `bun run candidate:check` rehearses the refresh against
  packed tarballs with a private cache. Keep all three separate from the local suite.
- Spell package scripts as `bun run --filter @samva/<package> <script>`. Bare `bun test` starts
  Bun's runner against Vitest suites.
- `bun run packages:check` builds and audits the exact tarballs a release would publish.

## Rules

- A review of a diff, by a person or a tool, applies the rules in `REVIEW.md`.
- Generated files are regenerated, not edited: `packages/markup/generated/*` through
  `bun run --filter @samva/markup codegen:contract`, and
  `packages/markup/src/email/tailwind-stylesheets.gen.ts` through `codegen:tailwind`.
- A change customers notice gets a Tegami changeset under `.tegami/`.
- A change that makes previously valid templates fail adds an `upgrade` recipe to the diagnostic
  code it reports, so hosted and local agents can migrate projects.
- Code and docs describe what the packages are now; history lives in Git.
- Template authors install `@samva/markup` and `@samva/vite`, so neither may depend on Effect.
  `@samva/editor` takes Effect, React and Base UI as peers.
- `packages/markup/tests/email-parity.test.ts` pins the compiler's published output to golden
  digests that Samva's hosted runtime also asserts. Change them only for an intended output change,
  and say so in the changeset.
- `throw`, `try`/`catch`, built-in `Error` construction and hand-rolled object guards are lint
  errors outside tests and tooling (`scripts/oxlint-plugin-samva.js`). A real boundary takes an
  inline `oxlint-disable` naming the rule and the reason.
