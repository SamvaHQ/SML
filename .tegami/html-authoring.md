---
packages:
  group:authoring:
    type: minor
---

## Breaking change · Move TSX messages to HTML and text

SML no longer compiles TSX templates. Remove `defineTemplate` and the authoring imports for JSX,
email, SMS, WhatsApp, formatters and brand components. Import the compiler and renderer from
`@samva/markup/compiler` and `@samva/markup/render`.

Move `templates/shipped.tsx` to `templates/shipped/email.html`, `sms.txt` or `whatsapp.html`.
Give each fixture a JSON file under `templates/shipped/examples/`. Keep shared elements in
`components/`. Use `<brand-logo></brand-logo>` and `<brand-footer></brand-footer>` for a host’s
brand. A newsletter uses `layout.html` with a single `<issue-content></issue-content>` slot.

Check sender IDs when splitting channels. Pin a previous ID to one path in `sml.json` and give
each other channel its own ID. Run `sml check --examples` and compare the results with your saved
messages. The `legacy-tsx-template` diagnostic includes a migration recipe.
