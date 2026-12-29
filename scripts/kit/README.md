# SML local test kit

Version `{{version}}`, packed from commit `{{commit}}` ({{tree}}).

This is a private build for testing. It is not published anywhere: do not publish or redistribute
it. You do not need a Samva account or the source repository.

## What is here

{{projects}}
- `packages/`: the `@samva/markup`, `@samva/vite` and `@samva/editor` tarballs
- `manifest.json` and `SHA256SUMS`: what was packed, and the hash of every file

Each project installs `@samva/*` from `packages/` by relative path, so keep the folders together.
The whole kit can be moved, also to a path with spaces.

## Requirements

Bun 1.5 or newer, Node 22.12 or newer, and network access to the npm registry. Vite and the other
third-party dependencies are downloaded from npm. No `@samva/*` package is.

## Check the files

From the kit folder, before changing anything:

```sh
shasum -a 256 -c SHA256SUMS
```

On Linux, `sha256sum -c SHA256SUMS` does the same.

## 1. One email

Start with `templates/hello/email.html` and its example. Check that changing the customer’s
name updates the subject and heading. Then change only the heading and compare the subject again.

```sh
cd minimal
bun install
bun run dev
```

Open the address it prints. Change the heading in the editor, then in
`templates/hello/email.html`, and see each follow the other. Ctrl+C stops it.

## 2. A family of messages

```sh
cd ../project
bun install
bun run templates:check --examples    # every message, and what each example says
bun run dev
```

Work through these in the editor. Each has a result you can check in the files.

| Try                                                                      | Expect                                                                                    |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Open Shipped, select the button and change its words                     | Only `templates/shipped/email.html` changes. The editor names one message before you save |
| Select a product row and change its name                                 | Only the example file changes, and the editor says so                                     |
| Undo both, reload the page between the two                               | The files are as they were                                                                |
| Select the mark in the header, choose another PNG                        | The editor lists every email that shows it before you save                                |
| In another program change `components/brand-email.html`, then press Undo | The mark goes back and your other change stays                                            |
| Delete a closing tag in Source                                           | The last good preview stays, with the reason. Put it back and editing continues           |
| Compare, above the preview                                               | What changed as a list, then the earlier and current email                                |
| Make the window as narrow as a phone                                     | The message comes first; the outline and inspector open over it                           |
| Copy for an agent, in the inspector                                      | A request with the message, file, line, revision and any words you typed                  |

`README.md` in that folder shows where to change the brand once, and
[Add a pickup email](project/first-message.md) writes a new message on the shared frame.

## 3. The same from a terminal

In `project/`:

```sh
bunx --no-install sml inspect shipped/email --target action --json
bunx --no-install sml edit shipped/email --replace "Track order" --with "Follow shipment" --dry-run
bunx --no-install sml build --out before
bunx --no-install sml edit shipped/email --replace "Track order" --with "Follow shipment"
bunx --no-install sml build --out after
bunx --no-install sml compare before after --out report.html
bunx --no-install sml undo
```

`report.html` shows both versions side by side. A picture you take in a real mail client joins it
with `sml capture`; `node_modules/@samva/vite/README.md` has the command.

## 4. The larger project

`project-full/` groups an order's rows by parcel in `prepare.js`, and has three languages and more
WhatsApp forms. Open Split shipment and select “1 more” to go to the calculation behind it.

Open Walk and choose “Without walk.meeting” under Generated in the example picker to see a message
with a field its sender left out.
[Change what a message asks of its sender](project-full/sender-input.md) goes on from there.

## Verify the whole kit

From the kit folder:

```sh
bun run verify
```

This installs each project in a temporary folder, confirms that every installed `@samva/*` package
is version `{{version}}`, and runs `sml check` and `sml build`. It checks the kit as shipped: if you
have edited files in a project, start from a fresh copy.

## Not verified by this kit

- How messages look in real email inboxes, or on real phones for SMS and WhatsApp
- Sending through Samva's hosted service
- Publishing templates, and Meta's review of WhatsApp templates
