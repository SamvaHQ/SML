---
packages:
  group:authoring:
    type: minor
---

## See what changed for the code that sends a message

`sml types` prints the TypeScript of each template's input. `sml contract --json` prints what each
template promises its senders, and `sml contract --against <file>` compares the project with a saved
copy: what a send must hold, what fills each WhatsApp placeholder, and what Meta approved, each
reported on its own. It exits with 1 when a change would break a sender.
This includes new optional fields that restrict values the previous schema accepted.

`sml check` and `sml inspect` take one language of a message, such as `shipped/email.hi`, and report
what email shows another way or leaves out. `inspect` also shows the translation or the computation
behind a value.
