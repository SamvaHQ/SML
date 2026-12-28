---
packages:
  group:authoring:
    type: minor
---

## Write every WhatsApp template family as HTML

`whatsapp.html` covers media, location and product headers, named variables, authentication
templates, Flows, calls, contact requests, bookings, limited-time offers, carousels, catalogs and
product lists. Each form is checked against Meta's documented rules, with a finding where the
mistake is written. The reference lists every supported form with an example and its sources, and
every form that is left out with the reason. Whether an account or a host can register a form is
always reported as unknown.

What Meta reviews is separate from what a send fills. A compile returns a `registration` with the
fixed text, examples from `whatsapp.review.json` and review samples; render examples never reach it.
`whatsappSend`, `whatsappBindings` and `whatsappRegistrationRequest` from `@samva/markup/render`
project a template to a send's parameters, the input behind each of them, and the creation request.

A body that starts or ends with a variable, quick replies that are not together, and a second
copy-code button are now errors in `whatsapp.html`, because Meta refuses them. The warning for a
long button label starts at 40 characters, Meta's limit, instead of 25.

The editor previews every form. A message with a part its visual form cannot hold is edited in
Source.
