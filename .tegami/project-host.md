---
packages:
  group:authoring:
    type: minor
---

## Give an embedded editor a whole HTML project

`AsyncEditorHost` takes an optional `project` capability (`plan`, `apply`, `undo`, `redo`, `history`,
`earlier`, `compare`), and a document may carry `message`, the source behind it. Build the host against the
`contractVersion` exported by `@samva/editor/host`.

The element controls, the style toolbar and the SMS and WhatsApp forms of such a message edit through
`apply` too, not the host's writer, so an edit the project refuses is not written. `apply` takes
`{ typing: true }` for text saved as it is typed, and `editProject` takes `burst` to keep such a run as
one step to undo.

`EditorTopBar` now holds the Visual | Source switch. A host that lays out its own top bar places
`EditorViewSwitch` in it. `EditorMessageSwitch` offers the channels and languages of one message.
