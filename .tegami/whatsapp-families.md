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

A body that starts or ends with a variable, quick replies that are not together, a second copy-code
button, and a header, body, footer or button label whose fixed words pass Meta's limit are now
errors in `whatsapp.html`, because Meta refuses them. So is a fixed value no send could carry, such
as `latitude="200"` or `expires="tomorrow"`. The limit of a button label is 40 characters, Meta's
own, instead of 25. A media header's address that is not https, or has a space in it, is refused when it
is rendered, not only when it is sent.

`whatsappSend` refuses a body, header, card or booking note whose variable is blank or only spaces,
in every form and in a TSX template too, because Meta does. It says nothing about spaces and line
breaks inside a value.

A link in `whatsapp.html` that ends in a value, such as
`<wa-url href="https://example.com/t/{{ order.id }}">`, shows that value percent-encoded in a preview
and in the example Meta reviews, as a send carries it. Such a template compiles to version 3, so an
earlier `@samva/markup` refuses it with `unsupported-version` instead of showing another address. One
whose links are all fixed still compiles to version 2, and a TSX template is unchanged.

The editor previews every form. A message with a part its visual form cannot hold is edited in
Source.
