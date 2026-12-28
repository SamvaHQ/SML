---
packages:
  group:authoring:
    type: minor
---

## Write an email as a whole HTML document

`email.html` can be a complete document: a doctype, `<html lang dir>`, `<head>`, `<style>` and
`<body>`. The message keeps the language, direction, class and styles of the document, and the
compiler writes the document around it. Fragments work as before. A component can carry its own
`<style>`. Anything in `<head>` a mail client would ignore or refuse, such as a script or a remote
font, is reported where it is written.
