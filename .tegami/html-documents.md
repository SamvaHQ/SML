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

Styles for phones and dark mode, and rules about an element's place such as `:first-child`, are
settled against all of the author's CSS while the message compiles, so they hold after the markup
becomes tables. The text alternative leaves out what the email hides on a desktop in a light theme,
so a logo with a dark version is named once.
