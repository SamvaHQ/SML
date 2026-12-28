# Fieldwork

The transactional messages of an invented outdoor shop, written as an HTML project. `templates/shipped`
is one message on email, WhatsApp and SMS, and `templates/reset` is an email that shares its frame
and button. Every name, order and address is made up, and the links go to `example.com`.

```text
sml.json                    says the project is written in HTML
theme.css                   colors, fonts and layout, with the dark mode of each color
components/brand-email.html the frame around every email
components/primary-button.html
templates/<message>/        email.html, whatsapp.html, sms.txt
templates/<message>/examples/*.json
```

No published `@samva/vite` reads this profile yet, so the project pins none. From the repository
root, pack the workspace's packages and install them in a copy:

```sh
bun install && bun run pack:local     # prints a file: specifier for each package
cp -r examples/fieldwork ../fieldwork && cd ../fieldwork
bun add --dev vite@8 @samva/markup@file:<path> @samva/vite@file:<path>
```

`@samva/vite` asks for `@samva/markup` by version, so put the same `file:` specifier for
`@samva/markup` under `overrides` in `package.json` as well. Then:

```sh
bun run dev                                       # edit and preview
bun run check -- shipped --examples               # what each example says on each channel
bunx sml inspect shipped/email --target action    # where the button's label and address are written
bun run build                                     # every example as files in dist/
```
