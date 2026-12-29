---
packages:
  group:authoring:
    type: minor
---

## Catch new sender requirements before saving an edit

An edit can make a field required even when every example looks identical. `sml edit`, `sml undo`
and `editProject` now report changes to sender requirements alongside changes to rendered examples.
For a newly required field, look for the read, the condition around it and an input that used
to work without it.

When SML can verify a repair, the warning includes a patch for `sml edit --patch` and lists
any remaining restrictions. A direct `data-if` can hide zero, false and blank text. Check the
suggestion before applying it. Sender warnings let the edit proceed. Use `sml contract --against`
to fail a check on a breaking change.

The editor shows warnings before saving and in Checks relative to the version you opened.
Compare lists sender changes separately and flags entries it could not compare. Open a warning
to see the read in Source.

For tools built on `@samva/markup/compiler`, `inputUses` locates reads in HTML messages and
the trace records the conditions around each value.
