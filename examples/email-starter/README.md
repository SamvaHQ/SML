# Your first SML email

Start with a welcome email for two workspaces. Change the copy once, then check how it reads
for Maya at Northwind and Sam on the Design team. Everything runs locally with Bun and Node.js.
You can preview both emails without a Samva account.

## Open Studio

From the directory containing this README, run

```sh
bun install --frozen-lockfile
bun run dev
```

Open the URL Studio prints. Select the welcome email and switch between the `standard` and
`team` examples. The subject, greeting, workspace details and links follow the example you pick.

## Try a revision

Give your agent the following brief, or edit `templates/welcome/email.html` yourself.

> Change “Open your workspace” to “Go to workspace”. Keep the invite link, subject and trial
> date intact. Show me both examples at phone width and check the plain text.

The words sit inside `<primary-button>` in the message. Leave `data-bind-href="ctaUrl"` in place
so the button still opens the right workspace. The separate “Invite teammates” link reads
`membersUrl`. For Sam it should lead to `https://app.example.com/team/settings/members`.

```sh
bun run verify
```

This runs `bun run templates:check` and `bun run build`. Open `standard.html` and `team.html`
under `dist/templates/welcome-email/` and compare their matching `.txt` files. Make edits in
`templates/` or `components/`. The next build replaces the generated files.

## Make it yours

| What you want to change                              | Where to edit                                                                                                  |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Subject, inbox preview and body                      | `templates/welcome/email.html`                                                                                 |
| Product name, initial, sender address and guide link | The `<page-header>`, `<page-footer>` and “Read the guide” link in the message                                  |
| Color and type                                       | Override the defaults from `starter.css` in the `@theme` block of `theme.css`. Check both light and dark mode. |
| Button style across emails                           | `components/primary-button.html`. Its `<slot>` takes the label from each message.                              |
| Example names, dates and destinations                | `templates/welcome/examples/standard.json` and `team.json`                                                     |
| How the trial end date is displayed                  | `templates/welcome/prepare.js` formats `trialEndsAt` for `{{ view.trialEnds }}`.                               |

## Connect a sender

The template ID is `welcome-email`. Run `bunx --no-install sml inspect welcome --inputs` to
see what the sender supplies. Start from one of the JSON examples and replace the example data.
Use `workspaceUrl` for the displayed address and pass complete HTTPS destinations for `ctaUrl`
and `membersUrl`. Pass a date such as `2026-11-02` for `trialEndsAt`. The starter’s `inputs.json`
rejects empty strings for both links and the date.

To add another message, create a sibling such as `templates/reset/email.html` with its own
`templates/reset/examples/standard.json`. Reuse `<page-header>`, `<message-card>` and
`<page-footer>`. Run `bun run verify` again to check both messages together.
