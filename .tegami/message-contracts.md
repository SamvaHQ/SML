---
packages:
  group:authoring:
    type: minor
---

## See what changed for the code that sends a message

`sml types` generates TypeScript from each message's input contract. When the contract includes
both `const` and `enum`, it compares objects by value regardless of key order.

`sml contract --json` prints what each template promises its senders. `sml contract --against <file>`
compares the project with a saved copy. It reports changes to input validation, WhatsApp placeholders
and Meta approvals separately. It exits with 1 when a change would break a sender, including a new
optional field that restricts values the previous schema accepted.

`sml check` and `sml inspect` take one language of a message, such as `shipped/email.hi`, and report
what email shows another way or leaves out. `inspect` also shows the translation or the computation
behind a value.
