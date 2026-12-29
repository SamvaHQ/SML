---
packages:
  group:authoring:
    type: minor
---

## Edit an HTML message where its words are written

The outline of an HTML message names its header, headings, text, rows, button and images. Select one
to see each value it shows, the file and line it comes from, and which other messages share it.
Change the words, a link, an image or an example value there; the editor says what the change
reaches before you save it, and refuses one that would break a message or show it wrongly. Message
text and example values you have not saved stay with their fields when the file or the example changes,
and go once another program has made the same change. If a label now appears in two places and the
editor cannot tell which one you meant, it asks you to confirm the location before saving, even if
you keep typing. If a row has no stable key and its example changes, confirm the row before
saving its draft or copying the change for an agent. The editor asks before you leave a message with
unsaved changes, whether by its own controls, the browser's Back and Forward, or a reload. An
image you picked stays while you select something else, and one that changed while you were picking
its replacement is not overwritten until you choose to.

When a translation comes from a fallback language, editing it changes the file that supplied
that string. `sml inspect` names the file for each string, with `translationFile` in JSON.

Undo covers every file the message reads and refuses to step over a newer change. Compare shows an
earlier version beside the current one, under a list of the words, links and images that differ.
Source opens any file the message reads, with the same check before a shared file is saved.

The editor now has one slim top bar with the channel, language, Visual | Source, save state and undo.
Appearance, width, example and comparison sit above the message. On a phone the message comes first.
