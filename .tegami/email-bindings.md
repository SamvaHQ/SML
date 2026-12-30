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
