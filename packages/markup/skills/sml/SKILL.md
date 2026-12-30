---
name: sml
description: Create, preview, revise and repair SML email, WhatsApp and SMS messages. Use for email.html, whatsapp.html, sms.txt, shared components, sender inputs, translations and template upgrades.
---

# Author SML messages

Read the project's messages, components, theme and examples before editing. Find the closest
message to the brief and reuse its layout. Match the brand's words and assets. Use invented
example data. Running the local `sml` command needs no account.

## Start with one example

Write `templates/shipped/email.html`. The title is the subject.

```html
<title>Order {{ order.number }} has shipped</title>
<h1>On the way</h1>
<a data-bind-href="order.trackingUrl">Track order</a>
```

Give `templates/shipped/examples/standard.json` a plausible order.

```json
{
  "order": {
    "number": "FW-2841",
    "trackingUrl": "https://example.com/orders/FW-2841"
  }
}
```

Run `sml check shipped --examples --json`. Verify the subject is “Order FW-2841 has shipped”
and the button links to that order. Open `sml dev` to inspect the narrow layout, plain text and
link destination. Review client warnings before calling the email ready. A local browser preview
cannot prove delivery or rendering in a particular inbox.

## Add only what the brief needs

Each `templates/<message>/` can hold `email.html`, `whatsapp.html` and `sms.txt`. They share
`examples/<name>.json`. Use `{{ path }}` for escaped text, `data-bind-href` for a destination,
`data-if` for a condition and `data-each="item in list"` with `data-key="item.id"` for stable rows.
When a second email needs this button, write `components/primary-button.html`.

```html
<a data-bind-href="props.href"><slot></slot></a>
```

Replace the link in `templates/shipped/email.html` with
`<primary-button data-bind-href="order.trackingUrl">Track order</primary-button>`.
Check that the label and destination survive the edit.
See “HTML and text entries” in the package README and the generated reference for supported forms.

- Group, sort, count or format in `templates/<message>/prepare.js` and read the result as `view.*`. It
  is compiled to bounded operations. Use plain loops and list methods.
  For dates, money and plurals, use `import { fmt } from "@samva/markup/fmt"`.
  Avoid `Date`, `fetch` and regular expressions.
- Lay an email out with flex, `gap` and equal grid columns; they become tables. Do not overlap or
  reorder. Read the `adaptations` that `sml inspect` lists.
- The message and its examples say what a sender supplies. State what they cannot in `inputs.json`, one
  field at a time: `{ "order": { "properties": { "note": { "optional": true } } } }`. Where a message
  has a `schema.json`, the whole input is stated there instead, and shared definitions use `$ref`. A
  message never has both. To require even the fields this email leaves unread, write
  `<html data-input-schema="full">` with `schema.json` beside it.
- In an email without a fixed locale, `<html lang="{{ language }}">` can read an enum such as
  `["en", "fr"]`. It sets the document language only.
- Bind a hex color with `data-bind-style-color="order.ink"`. The other properties are
  `background-color`, `border-color`, `border-width` (0–32 pixels), `border-radius` (0–256 pixels)
  and `border-style`. Keep CSS literal and compute whole values in `prepare.js` when needed.
- `email.hi.html` is a language of `email.html`. Put its shared words in `locales/hi.json` and read
  them as `strings.*`. Never fill in a translation you cannot vouch for: leave the finding.
- WhatsApp text is fixed once Meta approves it. Samples for the review go in `whatsapp.review.json`,
  with invented data, and never in `examples/`. Codes are text, so leading zeros survive.

```bash
sml check shipped --examples --json          # findings with file, range and fix; every example's text
sml inspect shipped/email --target action    # where a label or address is written
sml inspect shipped --inputs                 # what a sender supplies, and the places that need it
sml contract --against before.json           # what an edit changed for senders and for Meta
sml edit --patch patch.json --dry-run --json # check an edit, and see what every message would say
```

For a request to rename one button, change its label in the message that fills the slot.
Check which other messages would change before editing a shared component. Send an edit as a patch: `template`, `revision`, `file`
and `replacements` of `{ start, end, before, after }`, as `inspect --json` names them. `sml edit`
writes it only while the revision holds, and answers with every message it reaches. On `stale`,
inspect again; on `refused`, read the findings. Every edit moves the ranges and the revision, so
inspect again before the next one, and run `sml check <message>` when you are done.

### What senders supply

An edit can make a field mandatory even when every example looks identical. Before saving, run
`sml edit` with `--dry-run --json` and check `findings` for `sender-input-changed`.

- If the user wants the new requirement, explain which senders need to change and how.
- Otherwise, inspect `repair.patch` and `repair.remaining`. A patch from a dry run includes the
  requested edit and the proposed repair. It may restore omission while narrowing the allowed
  values. Check the remaining restrictions before applying the patch with `sml edit --patch`.
- If there is no patch, read `fix`. Reuse an existing prepared value when possible. A direct
  `data-if` hides zero, false and blank text. To show “Spots left: 0” when zero is valid, return
  `{ hasSpots: spots != null, spots: spots ?? 0 }` from `prepare.js` and use
  `<p data-if="view.hasSpots">Spots left: {{ view.spots }}</p>`. Reading the raw field inside
  that condition can still make it required.

Use `sml check shipped --examples` to find a generated case that exercises the change. Replace
`<case>` below with its id. Check each channel and any entries listed under `skipped`.

```bash
sml check shipped --replay <case> --json
sml edit shipped --keep <case> --as no-tracking
```

Replay after the repair. Save a useful passing case as a regression example with `--keep`.
Use `sml check shipped --stress --seed 1` for broader coverage. Only tighten `inputs.json` when
the user or sending code confirms the constraint. A new limit can reject previously valid sends.

## Upgrade a project

Follow the diagnostic's `upgrade` recipe in `@samva/markup/contract.json`. For an old TSX project,
record the existing template IDs, example outputs and sender requirements before converting it.
Split each channel into its own file. Move fixtures to `examples/`, shared layouts to `components/`
and sender constraints to `inputs.json` or `schema.json`.

Check the approved WhatsApp name before pinning an ID in `sml.json`. Only one channel can keep
the old ID. If the host derives the name from it, pin the ID to `whatsapp.html` or flag the need
for approval of the new name before switching. Update callers of the other channels.

Compare the rendered examples, including links and hidden sections, with the originals.
Resolve every remaining TSX diagnostic before handing the project back.
