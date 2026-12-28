# Samva templates: local test kit

Version `{{version}}`, packed from commit `{{commit}}` ({{tree}}).

This is a private build for testing. It is not published anywhere: do not publish or redistribute
it. You do not need a Samva account or the source repository.

## What is here

{{projects}}
- `packages/`: the `@samva/markup`, `@samva/vite` and `@samva/editor` tarballs
- `manifest.json` and `SHA256SUMS`: what was packed, and the hash of every file

Each project installs `@samva/*` from `packages/` by relative path, so keep the folders together.

## Requirements

Bun 1.5 or newer, Node 22.12 or newer, and network access to the npm registry. Vite and the other
third-party dependencies are downloaded from npm. No `@samva/*` package is.

## Check the files

From the kit folder, before changing anything:

```sh
shasum -a 256 -c SHA256SUMS
```

On Linux, `sha256sum -c SHA256SUMS` does the same.

## Try a project

```sh
cd project
bun install
bun run check     # compile every template and render every example
bun run dev       # edit and preview in a browser; Ctrl+C stops it
bun run build     # write every example as files in dist/
cd ..
```

The other project folders work the same way.

## Verify the whole kit

From the kit folder:

```sh
bun run verify
```

This installs each project in a temporary folder, confirms that every installed `@samva/*` package
is version `{{version}}`, and runs `sml check` and `sml build`. It checks the kit as shipped: if you
have edited files in a project, unzip a fresh copy first.

## Not verified by this kit

- How messages look in real email inboxes, or on real phones for SMS and WhatsApp
- Sending through Samva's hosted service
- Publishing templates, and Meta's review of WhatsApp templates
