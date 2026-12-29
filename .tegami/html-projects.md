---
packages:
  group:authoring:
    type: minor
---

## Write a message as HTML and text files

A project with `{ "profile": "html" }` in `sml.json` holds one directory per message, with
`email.html`, `whatsapp.html` and `sms.txt` for its channels and `examples/*.json` for its inputs.
The files use `{{ path }}` placeholders, `data-bind-*`, `data-if` and `data-each`, and components
from `components/*.html`. Nothing in them runs, and they compile to the same compiled template as a
TSX entry. Projects without `sml.json` are read as before. Files saved with a byte order mark
compile the same, and edits land in the right place.

`@samva/vite` installs an `sml` command with `dev`, `check`, `inspect` and `build`. `check --json`
reports findings with their file, range and fix, and `inspect` shows where each part of a message is
written. A name that matches no template is a finding too, and exits with 2.

`editProject` from `@samva/vite/project` replaces such a range after checking the project's revision
and the text it replaces. Edits and the local editor's saves on one project take turns,
across processes, so two edits read from the same revision cannot both be written.

`@samva/markup/compiler` returns a `trace` beside the compiled template of an HTML or text entry, and
exports `readHtmlEntry` and `checkInput`.

Editor hosts: `contractVersion` is `2026-12-28.1`. An email, SMS or WhatsApp document can carry
`origin.kind: "html"`, an email one can carry the `components` it uses so visual edits are checked
against them, and `selections` of a repeated element can carry `row.key`, which the editor
follows when the input is reordered. Clicking a message selects an element in Safari as it does
elsewhere, and a link in it is not followed.
