---
packages:
  group:authoring:
    type: minor
---

## Replay generated inputs and save useful cases as examples

In HTML projects, `sml check` now tries variations on your examples, including missing fields,
blank text and lists just beyond a limit in `prepare.js`. Generated rows get distinct keys.
Cases stay in memory and do not affect inferred types or exports until you save one.

- `sml inspect <template> --inputs` explains where each sender requirement comes from.
- `sml check --examples` lists case ids, results and gaps in coverage. The default limits are
  12 cases per message and 96 overall. Use `--stress --seed 42` to try repeatable combinations.
- A generated input that passes validation but fails to render produces a warning, or an
  informational finding for a text-only variation. The batch check can still pass.
- `sml check <template> --replay <case>` exits with 1 on rejection, render failure or an error
  in the project or a selected message.
- `sml edit <template> --keep <case> --as <name>` saves a new example. Use `sml undo` to remove it.

In the local editor, select a case under Generated to preview it or see why validation failed.
Hosts embedding `@samva/editor` can provide `cases` on fixtures and `keep` on the project.
