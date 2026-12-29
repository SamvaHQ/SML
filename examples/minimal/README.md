# One email

Start with two files. `templates/hello/email.html` is the message and
`templates/hello/examples/standard.json` is the input its preview shows. The `<title>` is the
subject. You can add a theme, components and assets when a second message needs the same ones,
as [the Fieldwork project](../fieldwork) does.

Follow the [Fieldwork installation steps](../fieldwork#install) with `minimal` in place of `fieldwork`. In your copy, run

```sh
bun run dev              # edit and preview
bun run templates:check  # compile it and render the example
bun run build            # write the email as files in dist/
```
