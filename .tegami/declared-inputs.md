---
packages:
  group:authoring:
    type: minor
---

## Say what a message's senders supply, one field at a time

An HTML message can now have an `inputs.json` beside it that states facts about some of its input:

```json
{
  "meeting": { "type": "string", "optional": true },
  "status": { "enum": ["planned", "confirmed"] },
  "walks": { "items": { "properties": { "distance": { "type": "number", "minimum": 0 } } } }
}
```

A key is one name, and a path such as `"walks.*.distance"` is an error that shows how to nest it.
Everything it leaves out still comes from the message and its examples. `"optional": true` is a
promise that a sender may leave the field out, so a place that shows it with no guard is an error at
both the place and the promise. A message has an `inputs.json` or a whole `schema.json`, not both. A
field that no channel or language of the message reads is a warning, with the name it may have meant.

`"nullable": false` rejects an explicit `null` even when no example establishes a type. An optional
field can still be omitted.

`explainInputs` in `@samva/markup/compiler` says why a message asks for each field, and
`unreadDeclarations` lists what nothing reads. An absent field is no longer said to be always shown
where a condition around it checks another field.
