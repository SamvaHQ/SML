---
packages:
  group:authoring:
    type: minor
---

## Refuse to render a required field the input leaves out

`render` and `previewEmail` throw a `RenderError` with the diagnostic `missing-input` when the
message shows a field that its schema requires and the input does not have, or has as `null` where
the schema does not allow it. This applies across targets to text, attributes, styles,
subjects, preheaders, buttons and repeated lists. The diagnostic's `path` names the field, as in
`order.items.1.price`. Previously a missing name could turn “Hi Ada” into “Hi ”.

For a field that can be absent, declare it optional and guard its use with `data-if`. A field
read by `prepare.js` also needs a value unless the preparation handles its absence with `??`,
`||` or a condition.
