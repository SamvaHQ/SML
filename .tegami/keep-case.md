---
packages:
  group:authoring:
    type: minor
---

## Keep a generated input as an example

`sml edit <template> --keep <case> --as <name>` writes an input that `sml check` tried as a new
example, and `editProject` takes the same edit. It checks every message that reads the example,
refuses a name that is taken, and can be undone. In the local editor, choose the generated input and
then Keep as example, which shows the file before it adds it.
