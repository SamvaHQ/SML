# Fieldwork, in full

The same invented outdoor shop as [`examples/fieldwork`](../fieldwork), with the messages that need
more than a template with fields. Start with the smaller project; come here for one of these:

| Message                    | Shows                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| `templates/split-shipment` | Rows grouped by parcel in `prepare.js`, three of each and a count of the rest; `schema.json` |
| `templates/walk`           | A default, a guarded sentence and a grouped list, on email and SMS; `inputs.json`            |
| `templates/reset`          | English, Hindi and Arabic on email and SMS, with plurals and local times                     |
| `templates/launch`         | A whole HTML document with its own `<style>`, flex and grid; a WhatsApp carousel             |
| `templates/sign-in`        | A one-time code: Meta's authentication template, whose words are Meta's                      |
| `templates/delivered`      | A WhatsApp image header, a web address with a variable end and a reply that carries a value  |
| `templates/weekend-offer`  | A WhatsApp limited-time offer with a coupon code                                             |
| `templates/fit-survey`     | A button that opens a WhatsApp Flow                                                          |

`schemas/order.json` is one definition that a message's `schema.json` refers to. `locales/*.json`
hold each language's strings, time zone and direction, and `assets/mark.ar.png` takes the place of
`assets/mark.png` in Arabic.

Every name, order, code and address is made up, and the links go to `example.com`. What a
`whatsapp.review.json` holds is only what Meta reviews: its samples are never sent, and the messages
in `examples/` are never submitted for review. The Flow id and the media are placeholders that a real
WhatsApp account replaces.

Follow the [Fieldwork installation steps](../fieldwork#install) with `fieldwork-full` in place of `fieldwork`. In your copy, run

```sh
bunx --no-install sml check split-shipment --examples   # what each example says on each channel
bunx --no-install sml inspect walk --inputs             # what a sender supplies, and the places that need it
bunx --no-install sml inspect split-shipment/email      # what prepare.js computes, and how email draws the layout
bunx --no-install sml types                             # TypeScript types for what each message takes
bunx --no-install sml contract --json > before.json     # what a sender and Meta rely on
bunx --no-install sml contract --against before.json    # what an edit changed about it, by channel
bun run build
```

[Change what a message asks of its sender](sender-input.md) works through `templates/walk`: which
fields a sender must supply, the warning when an edit adds one, and an example that keeps it from
happening again.
