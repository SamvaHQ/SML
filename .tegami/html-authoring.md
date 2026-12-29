---
packages:
  group:authoring:
    type: minor
---

## Breaking change · Move TSX messages to HTML and text

SML no longer compiles TSX templates. Remove `defineTemplate` and the authoring imports for JSX,
email, SMS, WhatsApp and brand components. Import the compiler and renderer from
`@samva/markup/compiler` and `@samva/markup/render`. You can still import `fmt` from
`@samva/markup/fmt` in `prepare.js`.

Give `templates/shipped.tsx` its own directory, `templates/shipped/`. Write an `email.html`,
`sms.txt` or `whatsapp.html` for each channel you use.
Give each fixture a JSON file under `templates/shipped/examples/`. Keep shared elements in
`components/`. Use `<brand-logo></brand-logo>` and `<brand-footer></brand-footer>` for a host’s
brand. A newsletter uses `layout.html` with a single `<issue-content></issue-content>` slot.

Check the approved WhatsApp name before splitting channels. Only one path in `sml.json` can
keep the old sender ID. If your host derives the name from that ID, pin it to `whatsapp.html`
or get the new name approved before switching. Update callers for each ID that changes.

Run `sml check --examples` and compare the results with your saved
messages. The `legacy-tsx-template` diagnostic includes a migration recipe.

The HTML starter’s welcome email uses the ID `welcome-email`. If your sender uses `welcome`,
update the ID or pin it in `sml.json`. Supply `membersUrl` for “Invite teammates” alongside
`ctaUrl` for the main button. Each link takes a complete destination.

### Update a host or integration

- The authoring reference at `@samva/markup/contract.json` now has `contract: 2`. Read
  `project`, `html`, `issue`, `prepare` and `channels` for the file formats and supported operations.
  This version describes the reference itself. Renderers still read compiled templates at versions 2 and 3.
- In `@samva/markup/edit` use `SourceLocation` in place of `JsxSourceLocation`. Remove SMS
  `category` and WhatsApp `headerType` edit operations. Choose an SMS category when sending.
- Build editor hosts against `contractVersion` `2026-12-29.1`. The mock welcome message is
  `NIMBUS_WELCOME_HTML`. The Vite host uses the entry path as the document ID for every channel.
  Remove `#sms` and `#whatsapp` suffixes.
- If your brand resolver calls `projectBrandSpecifier`, pass `issueShowsBrand` to distinguish
  indented Markdown code samples from real brand components. The Vite guide shows how to use
  `parseIssue` for this check.
- In `@samva/vite` remove uses of `sourceKind`, `discoverEntries`, `LoadedProject.profile` and
  `CompiledProject.helpers`. Set `theme: false` to build without the project theme.

The email parity test now uses `templates/receipt/email.html` and the `standard` example.
The compiled output, HTML and plain-text digests change with the new source. The subject digest
stays the same. Hosts that run this test should update their fixture and expected digests together.
