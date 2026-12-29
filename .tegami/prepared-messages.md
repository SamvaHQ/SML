---
packages:
  group:authoring:
    type: minor
---

## Group and sort a message's data in prepare.js

A message family in an HTML project can hold a `prepare.js`: `export function prepare({ order })`
returns the lists and totals its messages read as `view`. It is ordinary synchronous JavaScript that
is never run. The compiler translates it to data operations inside the compiled template, checks
their types against the input, and refuses what it cannot translate, such as `fetch`, `Date`, a
regular expression or `while`, with the place and a replacement. A send that would do too much work
stops with an error that names the limit.

Use `[].concat(...groups)` to collect the rows of several lists. Use `rows.push(...groups)`
to append each group as a separate list. On a list, `.at()` reads the first item and returns
`undefined` when the list is empty.

Each message takes only the part of the preparation it reads. A total only the email shows asks
nothing of an SMS, cannot stop its send, and does not change its contract.

A row made from one input row still knows which one it came from, in the trace and in the editor's
`selections`; a group or a total names none.

A template that needs a newer renderer now says so. It compiles to version 3 and lists what it
`requires`, and an earlier `@samva/markup` refuses it with `unsupported-version` instead of showing
a message with parts missing. Every other template still compiles to version 2.
