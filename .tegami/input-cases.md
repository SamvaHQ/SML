---
packages:
  group:authoring:
    type: minor
---

## Check a message with inputs its examples do not hold

After the examples, `sml check` tries an HTML message with small changes of them: a field left out,
null or blank text, a list with no row or one more than a limit in `prepare.js`. An input the message
accepts and cannot show is a warning, or info where only the text of one field was changed, and the
command still exits with 0. The cases are made in memory. They change no file, input type, revision or
export, and what an example holds stays out of their names and the log. A row they add has a `data-key`
of its own.

- `sml check --examples` lists each case with its id, and what no case could be made for.
- `sml check <template> --replay <case>` tries one again, after a change of the message. It exits with
  1 when a message named does not show it, or has an error of its own.
- `sml check <template> --stress --seed 42` tries many more, several changes at once.
- `sml inspect <template> --inputs` says what a sender supplies and what in the project says so.

The local editor lists the same inputs under Generated in its example picker. One the message refuses
is explained where the preview would be. A host of `@samva/editor` offers them with the optional
`cases` of its fixtures and `keep` of its project.

A run tries at most 12 cases for each message and 96 in all, and says how many it left out.
