# Add a pickup email to Fieldwork

Start in an installed copy of the Fieldwork starter. You’ll add a message, give it the same header and footer as the rest of the shop’s emails, then change its button without changing any other message.

If you’re working with an agent, give it this brief.

> Add a pickup email called `ready`. Show the order number in the subject, greet the customer by first name and link to directions for their store. Use the shared Fieldwork layout and button. Show me the result for two stores and check that the other messages haven’t changed.

## Start with the message

Create `templates/ready/email.html`.

```html
<title>Your order {{ order.number }} is ready</title>
<h1>Ready for pickup</h1>
<p>Hi {{ customer.firstName }}, your order is waiting at {{ store.name }}.</p>
<a data-bind-href="store.directions">Get directions</a>
```

The title becomes the subject. Use `{{ … }}` for text and `data-bind-href` for the link destination.

Give the preview an order in `templates/ready/examples/standard.json`.

```json
{
  "customer": { "firstName": "Mina" },
  "order": { "number": "FW-2841" },
  "store": { "name": "Fieldwork East", "directions": "https://example.com/east" }
}
```

Run the check from the project root.

```sh
bun run templates:check -- ready --examples
```

Look for “Hi Mina, your order is waiting at Fieldwork East.” The link should end in `/east`. Examples supply preview data. Your application supplies the real order when it renders the email.

## Reuse the shop’s layout

Replace the contents of `templates/ready/email.html` with the following.

```html
<title>Your order {{ order.number }} is ready</title>
<brand-email>
  <h1>Ready for pickup</h1>
  <p>Hi {{ customer.firstName }}, your order is waiting at {{ store.name }}.</p>
  <primary-button data-bind-href="store.directions">Get directions</primary-button>
</brand-email>
```

`components/brand-email.html` places the message in its `<slot>` between the shop’s header and footer. The button works the same way. It receives the destination as `props.href` and the words “Get directions” through its slot.

## Change just this button

```sh
bunx --no-install sml inspect ready/email --target action
```

The result shows where the button reads its link and where the pickup email supplies it. To rename the button, change “Get directions” to “Find the store” in `templates/ready/email.html`. Leave the binding and shared button file alone.

Copy `standard.json` to `templates/ready/examples/second.json`. Change the store to Fieldwork West and the address to `https://example.com/west`.

```sh
bun run templates:check -- ready --examples
bun run build
```

Open `dist/templates/ready-email/standard.html` and `second.html`. Both buttons should say “Find the store”. One should lead east and the other west. The adjacent `.txt` files show the plain-text versions.

If an example is missing `store.directions`, the check points to the binding and names the example. Fix that example and run the check again. Keep the destination tied to the order so customers get directions to the right store.
