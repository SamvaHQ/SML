---
packages:
  group:authoring:
    type: minor
---

## See when an edit asks more of the sender

An edit can leave every example looking the same and still require a field that senders were free to
leave out. `sml edit`, `sml undo` and `editProject` now report what each message asks of its sender
beside what its examples say differently. A newly required field is named with the place that reads
it, the condition around that place, and an example that was accepted without the field and is now
refused. Where showing the earlier prepared value or a `data-if` was compiled and found to let a sender
leave the field out again, the warning holds that change as a patch for `sml edit --patch`, and says
what it still asks of the field when a sender supplies it. A `data-if` is not offered where it would
hide what the message says of 0, false or blank text. The edit can still be made. `sml contract --against` remains the check that fails.

The local editor shows the same warning before a change is saved, and under Checks while the message
asks for more than it did when it was opened. Compare has a Sender input section for the version it
is set to, whether or not anything a reader sees is different. Each warning opens Source at the place
that reads the field. An entry that does not compile is reported as not
compared.

`inputUses` in `@samva/markup/compiler` lists the places of an HTML message that need a field, and a
trace records the conditions around each value.
