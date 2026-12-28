---
packages:
  group:authoring:
    type: minor
---

## Edit, undo and compare messages from the command line

`sml edit` replaces text or an image in an HTML project after compiling the whole project with the
change, and lists every message it reaches with what each example says differently. A shared theme
change also checks Markdown newsletters and reports which issues look different. `--dry-run`
answers without writing, and `--patch` takes the ranges `sml inspect --json` reports. `sml undo`
takes back the last edit made by the command or the local editor, unless the file has changed since.

`sml compare` says what changed between two exports, or since one: words, links and images first.
`--out` writes a page that shows both side by side. A message an error kept out of either export is
`failed`, with that error, rather than removed, and an example whose data differs is marked.
`sml capture` keeps a picture taken in a mail client beside the export it shows, bound to that
message's digest. Comparisons and captures keep a newsletter issue separate from a template with
the same name. A capture of another version is refused, and a browser render or synthetic picture
is always labeled as one.

The `catalog.json` of an export now holds each template's revision, each example's subject and
preheader, and the digest of every file. `sml check` warns with `email-clipped` when an example is
longer than the 102 KB Gmail shows.

`sml check --json` adds `upgrades`, the migration recipe of each code that has one, when a project
still uses a form an older release took.
