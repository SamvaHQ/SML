# Fieldwork

The transactional messages of an invented outdoor shop, written as an HTML project. Every name,
order and address is made up, and the links go to `example.com`.

| Message                     | What it is                                                      |
| --------------------------- | --------------------------------------------------------------- |
| `templates/welcome`         | One illustration, one short paragraph, one button               |
| `templates/reset`           | A password reset                                                |
| `templates/order-confirmed` | Repeated rows with a detail line, delivery and a total          |
| `templates/shipped`         | The same order on email, WhatsApp and SMS                       |
| `templates/terms`           | A notice that takes no input, so its example is an empty object |

[Add a pickup email](first-message.md) walks through a sixth message. For grouped rows, languages and
more WhatsApp forms, see [the larger project](../fieldwork-full). For one email in one file, see
[the smallest one](../minimal).

```text
theme.css                     colors, fonts and layout, with the dark mode of each color
assets/                       the mark in light and dark, and the welcome illustration
components/brand-email.html   the frame around every email
components/primary-button.html
templates/<message>/          email.html, whatsapp.html, sms.txt
templates/<message>/examples/*.json
```

## Make it yours

Three places hold the brand, and every email follows them:

1. `theme.css`: the colors and fonts in `@theme`, and their dark values in the `@theme` under
   `prefers-color-scheme: dark`.
2. `assets/mark.png` and `assets/mark-dark.png`: your mark, 144 by 144 pixels, shown at 36.
3. `components/brand-email.html`: the name beside the mark, and the reply line and address in the
   footer.

`sml edit <message> --file <path> … --dry-run`, or the editor, says which messages a change reaches
before you make it.

## Install

Use SML 0.25 or later. Copy the project into its own directory. From the repository root, run

```sh
cp -r examples/fieldwork ../fieldwork
cd ../fieldwork
bun add -d @samva/markup@^0.25.0 @samva/vite@^0.25.0 vite@8
```

When testing an unreleased change, follow the local package instructions in the repository README
to install the matching tarballs. Run these commands in your copy.

```sh
bun run dev                                       # edit and preview
bun run templates:check -- shipped --examples     # what each example says on each channel
bunx --no-install sml inspect shipped/email --target action    # where the button's label and address are written
bun run build                                     # every example as files in dist/
```
