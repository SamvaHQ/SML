---
packages:
  group:authoring:
    type: minor
---

## Write a message in more than one language

`email.hi.html`, `whatsapp.hi.html` and `sms.hi.txt` are the Hindi message of a family, and
`locales/hi.json` holds the strings its messages share, with the direction, time zone and date style
of the language. `{{ strings.reset.title }}` reads one in a message or a component, and `prepare.js`
receives them as its second argument. `mark.hi.png` stands in for `mark.png`.

A string the language lacks is an error. When the locale file names a `fallback`, the string reads
in that language with a warning, except in a WhatsApp template, which Meta approves one language at
a time. `selectHtmlEntry` from `@samva/markup/compiler` finds the entry for a language by the same
rules and never guesses one.
