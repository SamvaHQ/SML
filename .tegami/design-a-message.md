---
packages:
  group:authoring:
    type: minor
---

## Plan design changes as data

`@samva/markup/edit` can now plan a design. `planDesign` takes a list of changes that say what they
mean, such as putting two parts side by side, boxing neighbours, or giving one part less room on a
phone, and returns exact source replacements for the whole list or a refusal that names the change.
Targets are checked against the source they were chosen from, a change that would show in every row
of a list has to say so, and `protect` holds a layout change to the words, links and fields the
message already has.

`readStructure` says what each section of a message is for, `readContent` and `contentChanges`
compare what two versions say, and `planReversal` takes back one edit among later ones without
touching what somebody wrote since.

A message that stands in a shared card, such as `<message-card>` between a header and a footer, is laid
out like any other. Give `readStructure` the project's files and it reads what the card holds as the
message's `body`. The card's own file has to do no more than stand around its `<slot>`; any other
component stays one piece, and the refusal names the file that decides it.

Two columns are ordinary flex classes with a ratio, and on a phone they stack, stack in the other
order, or stay side by side. What a phone shows first is written first, so it is also read first.

`blockMarkup("columns")` starts a pair.

## Design and write a message in one editor

An HTML message in `@samva/editor` has a new layout. **Blocks** lists what a reader meets, **Write** sets
the same words as one manuscript, and the panel beside the message holds the host's assistant until a part
is picked, and then that part's controls. **Advanced styling** sets spacing, surface, border, corners and
where a block shows, with a base and a phone value for each. **Arrange** puts two blocks side by side, boxes
one, and takes either away again. On a phone each is a sheet under the message. The editor goes by the
width of its own box, so it does the same in a page's column.

Hosts gain, all optional:

- `designs`, a capability that offers other layouts of the open message. **Explore designs** compares one
  with the draft at the same width and appearance, and applies it as one step that Undo takes back.
- the slots `panel`, `rail.footer`, `menu.name` and `menu.more`, and `useEditorShell` to read and change the
  layout from inside a contribution
- `places` on a `CheckItem`, which the editor lists and goes to

The top bar tells a draft from a version, and neither bar calls anything saved before the host has
answered. Undo and Redo keep the keyboard's focus when there is nothing left to step to, and the top bar
folds its labels again after the window narrows.

Hosts that style or compose the chrome have three names to change:

- The layout that was `narrow` is now `phone`, up to 760px, and `compact` is now `narrow`, from 761 to
  1089px. `standard` starts at 1090px and `wide` still at 1280px. This is `data-layout` and the `layout`
  a part's `className` function gets.
- A row of Blocks is `data-slot="editor-block"` with `data-role`. It was `editor-outline-part` with
  `data-part`.
- An HTML message's bar is `EditorCanvasBar`, `data-slot="editor-canvas-bar"`. Other messages keep
  `EditorPreviewBar`.
