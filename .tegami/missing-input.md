---
packages:
  group:authoring:
    type: minor
---

## Refuse to render a required field the input leaves out

`render` and `previewEmail` throw a `RenderError` with the diagnostic `missing-input` when the
message shows a field that its schema requires and the input does not have, or has as `null` where
the schema does not allow it. This holds for every target, for TSX and HTML templates, and for text,
attributes, styles, subjects, preheaders, buttons and the lists a message repeats. The diagnostic's
`path` names the field, as in `order.items.1.price`. Such a field was rendered as nothing before, so
"Hi Ada" went out as "Hi ".

Input that matches the template's schema renders as before. A condition can still ask about any
field: `input.name === undefined ? … : …` and `input.name !== "VIP" && …` choose the same branch as
before when `name` is absent. A field the message shows only sometimes belongs in the schema as
optional, behind a condition.

A message that reads a `prepare.js` is held to the same: a field the preparation computes with, or
passes on to be shown, is refused by its own name before anything is computed. A field it covers
with `??`, `||` or a condition is not asked for.
