---
packages:
  group:authoring:
    type: minor
---

## Edit a message where it stands

Use `@samva/markup/edit` to change the whole text of a part with its fields in place, move a part
beside any other, start a new one in the theme's own style, and give a missing field a word to show.
`extractSection` and `planSection` take a section from one message to another with its components,
styles and images, and refuse one whose image reaches its place through a component's prop. An edit through `@samva/vite` can add the files it needs, as one step to undo.

`@samva/editor` moves, copies, adds and removes the sections of a message from its outline or its
panel, and sets typeface, spacing, corners and alignment on the selected part. A text shows its fields
in place, with what to show when one is missing. On a phone the panel is one sheet under the message, and
the assistant in it can take the whole height, as it does while a keyboard is up. A WhatsApp preview
reads as one message with its fields in place, and typing a space at the end of a WhatsApp or SMS
message no longer loses it.

A host can put its assistant in that panel with `placement: "panel"`, read the selected part in terms
of its source from `onSelectContent` or `workspace.selected`, and make edits with `planEdit`,
`applyEdit` and `undoEdit`. The optional `sections` capability keeps sections for other messages.
Hosts that add none of these keep working, and show none of the controls that need them.
