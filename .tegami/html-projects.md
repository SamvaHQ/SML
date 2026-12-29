---
packages:
  group:authoring:
    type: minor
---

## Write a message as HTML and text files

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
