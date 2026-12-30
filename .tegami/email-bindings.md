---
packages:
  group:authoring:
    type: minor
---

## Keep the whole sender contract for an email

With `schema.json` beside an email, write `<html data-input-schema="full">` to validate every
delivery against that schema, including fields the email never displays. Other entries keep their
own contracts. Rename custom `data-input-schema` attributes on content elements and update their
CSS selectors.

## Bind an email's language and individual styles

Use `<html lang="{{ language }}">` with a declared list of language tags or choose a tag in
`prepare.js`. Bind a hex color with `data-bind-style-color="ink"`, or bind the background color,
border color, width, radius or style. Empty values leave the static CSS in place.

Update renderers before using these bindings. They require the version 3 capability
`constrained-bindings` so the same limits hold in email, web pages and previews.
