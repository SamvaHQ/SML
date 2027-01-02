---
packages:
  group:authoring:
    type: patch
---

## Save a version after the host changes the draft, and keep the top bar clickable

Save version in `@samva/editor` now saves after a host writes the project itself, such as an
assistant applying its own suggestion, instead of doing nothing until the page is reloaded. Typing
after such a write no longer reports that the template changed somewhere else, and choosing a brand
saves a version that holds it.

The top bar's controls no longer cover each other when a host adds several actions or the names are
long. A long brand name is shortened first, and `EditorToolbarButton` actions fold to their icons,
with their names as tooltips, whenever the labels do not fit.
