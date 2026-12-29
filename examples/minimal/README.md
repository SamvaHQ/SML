# One email

The smallest HTML project: `templates/hello/email.html` is the message and
`templates/hello/examples/standard.json` is the input its preview shows. The `<title>` is the
subject. It has no theme, components or assets; add them when a second message needs the same ones,
as [the Fieldwork project](../fieldwork) does.

Install it as [Fieldwork](../fieldwork#install) describes, then:

```sh
bun run dev              # edit and preview
bun run templates:check  # compile it and render the example
bun run build            # write the email as files in dist/
```
