# Change what a message asks of its sender

An example shows a message with data that is there. Your application may send less. This page takes
the shop's guided walk, `templates/walk`, and changes what its email and its SMS need, using the
commands that tell you when a sender has to change too. Run them from the root of an installed copy
of this project.

If you're working with an agent, give it this brief.

> In the `walk` email, show the meeting point the sender gives. A walk that has none must still work.
> Keep an example of one, and say what senders have to change, if anything.

## See what the message needs

```sh
bunx --no-install sml inspect walk --inputs
```

Each field says whether a sender must supply it, and which places need it.

```text
  customer.firstName  string, optional, or null  (seen in standard)
  walk.meeting  string, optional, or null  (seen in standard)
  walk.url  string, required, minLength 1  (declared in templates/walk/inputs.json:4:14)
```

- `customer.firstName` is optional because `data-if="customer.firstName"` guards the only sentence
  that shows it.
- `walk.meeting` is optional because `prepare.js` has a default for it, `walk.meeting ?? "the shop"`.
  The email and the SMS both read the result as `view.meeting`.
- `walk.kit` is a plain list. `prepare.js` gathers its rows by who brings them, and the email shows
  the groups as `view.kit`. The SMS reads neither, so it asks for no kit.
- `walk.url` is required, and `inputs.json` says it can't be blank.

## Try an input no example has

```sh
bunx --no-install sml check walk --examples
```

After the example, `check` lists the inputs it made from it: a field left out, no kit, blank text.
Each has an id you can try again on its own.

```sh
bunx --no-install sml check walk --replay 1:standard:22e336fcd8:omit@walk.meeting
```

Both channels render it, and it says to meet at the shop.

## Read a warning

Show the sender's own value in the email instead of the prepared one.

```sh
bunx --no-install sml edit walk/email --replace "Meet at {{ view.meeting }}." --with "Meet at {{ walk.meeting }}." --dry-run
```

The example looks the same, because it has a meeting point. The sender's side does not.

```text
    every example renders the same
    sender input
      breaking  `walk.meeting` is now required.
      breaking  `walk.meeting` no longer accepts null.
  warning sender-input-changed  walk-email  templates/walk/email.html:7:44
    Senders must now include `walk.meeting`. It can’t be null.
```

The warning doesn't block the edit, since you may want the field to be required. `--dry-run` wrote
nothing. Run it again with `--json` in place of `--dry-run`, and it writes the edit and answers with
the fix as a patch, under `repair.patch` in `findings`. Save that object as `patch.json` and apply it.

```sh
bunx --no-install sml edit walk/email --replace "Meet at {{ view.meeting }}." --with "Meet at {{ walk.meeting }}." --json
bunx --no-install sml edit --patch patch.json
```

The email shows `{{ view.meeting }}` again, and `walk.meeting` is optional again. A patch is only
offered when compiling the message with it takes the new requirement away. `sml undo` works too.

## Keep the input as an example

```sh
bunx --no-install sml edit walk --keep 1:standard:22e336fcd8:omit@walk.meeting --as usual-place
```

This writes `templates/walk/examples/usual-place.json`, which is `standard.json` without the meeting
point. Every later check renders it. Try the edit once more.

```sh
bunx --no-install sml edit walk/email --replace "Meet at {{ view.meeting }}." --with "Meet at {{ walk.meeting }}."
```

Now an example fails, so the edit is refused and nothing is written.

```text
  error fixture-invalid  templates/walk/email.html:7:44
    In example "usual-place", `walk.meeting` is absent, and this message always shows it.
```

## Add one constraint

With no kit, the email shows the heading “What to bring” over nothing. If every walk has some, say so
in `templates/walk/inputs.json`. A field you leave out of that file keeps the type its examples and
the message give it.

```json
{
  "walk": {
    "properties": {
      "url": { "minLength": 1 },
      "kit": { "minItems": 1 }
    }
  }
}
```

```sh
bunx --no-install sml check walk/email --replay 1:standard:22e336fcd8:rows.0@walk.kit
```

The email now refuses an empty kit instead of showing half a message.

```text
    `walk.kit` does not match the schema, which asks for 1 or more rows.
```

This asks more of senders as well. Before you publish a change like it, compare the contract with the
one they already rely on, as the [README](README.md) shows.
