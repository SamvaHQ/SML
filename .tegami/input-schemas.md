---
packages:
  group:authoring:
    type: minor
---

## State a message's input in schema.json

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
