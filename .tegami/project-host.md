---
packages:
  group:authoring:
    type: minor
---

## Give an embedded editor a whole HTML project

`AsyncEditorHost` takes an optional `project` capability (`plan`, `apply`, `undo`, `redo`, `history`,
`earlier`, `compare`), and a document may carry `message`, the source behind it. The contract version
is `2026-12-28.2`; build the host against the new one.

`EditorTopBar` now holds the Visual | Source switch. A host that lays out its own top bar places
`EditorViewSwitch` in it. `EditorMessageSwitch` offers the channels and languages of one message.
