---
packages:
  group:authoring:
    type: minor
---

## Plan, write and undo an edit of an HTML project

`editProject` takes `{ dryRun: true }` to check an edit and describe it without writing. Either way
the result names every template the edit reaches and what each example says differently: its subject,
preheader, words, links and images, or only its appearance. `unaffected` names the templates it does
not reach. An edit can now replace an image or a font by its bytes, as well as text in markup, a
theme, an example or a language file.

`undoProjectEdit` and `redoProjectEdit` step through the edits this project's tools made, including
the local editor's saves and from a new process. A step happens only while the file still holds what
the edit wrote, so a newer change from another program is never lost. The journal lives in
`.samva/edits/`.

`compareContent` reports the differences between two renders in the same terms.
