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

Two columns are ordinary flex classes with a ratio, and on a phone they stack, stack in the other
order, or stay side by side. What a phone shows first is written first, so it is also read first.
