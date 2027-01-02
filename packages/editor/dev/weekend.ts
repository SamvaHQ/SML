import firstLight from "../../../examples/fieldwork/assets/first-light.png?url";
import { BUTTON, FRAME, PARCEL, USUAL } from "../tests/html-host";

// `&weekend`: a message with a headline, artwork, details and a button, which is what the design
// controls and the other designs are for. It borrows its picture from the Fieldwork example.

const ARTWORK = "assets/first-light.png";

const FILES: Readonly<Record<string, string>> = {
  [FRAME]: `<div class="bg-background px-8 pt-8">
  <p class="border-b border-border pb-6 font-heading text-2xl">Fieldwork</p>
</div>
<div class="px-8 pt-6 pb-8"><slot></slot></div>
<div class="px-8 pb-8 text-center text-xs text-muted-foreground">
  <p class="border-t border-border pt-6">Fieldwork, 1 Example Street, Portland, OR 97201</p>
</div>
`,
  [BUTTON]: `<p class="text-center"><a class="inline-block rounded-full bg-primary px-8 py-3.5 font-bold text-primary-foreground no-underline" data-bind-href="props.href"><slot></slot></a></p>
`,
  [PARCEL]: `<title>Two nights under canvas</title>
<meta name="preheader" content="Walk in on Friday, wake up to the lake." />

<brand-frame>
  <h1 class="mb-6 text-center font-heading text-5xl">Sleep out for first light.</h1>
  <img
    class="h-auto w-full"
    src="../../${ARTWORK}"
    width="536"
    height="268"
    alt="A tent under the hills at sunrise"
  />
  <p class="mt-6 mb-4 text-center text-lg">
    Hello {{ customer }}. Walk in on Friday and wake up by Pine Lake. Your place includes the tent, two nights and breakfast by the water.
  </p>
  <p class="mb-6 text-center text-sm">{{ trip.dates }} · From {{ trip.price }} per person</p>
  <primary-button href="https://example.com/weekend">Choose your weekend</primary-button>
</brand-frame>
`,
  [USUAL]: `{
  "customer": "Mina",
  "trip": { "dates": "14–16 May", "price": "$180" }
}
`,
  "templates/parcel/examples/long.json": `{
  "customer": "Alexandria Featherstonehaugh",
  "trip": { "dates": "Friday 28 August to Sunday 6 September", "price": "$1,180.00" }
}
`,
};

/** The same message in a shared card, between a header and a footer of their own. */
const CARD: Readonly<Record<string, string>> = {
  ...FILES,
  "components/page-header.html": `<div class="px-8 pt-8 pb-6"><p class="font-heading text-2xl">Fieldwork</p></div>
`,
  "components/message-card.html": `<table role="presentation" class="w-full"><tbody><tr>
  <td class="rounded-xl border border-border bg-background px-8 py-8"><slot></slot></td>
</tr></tbody></table>
`,
  "components/page-footer.html": `<div class="px-8 py-6 text-center text-xs text-muted-foreground"><p><slot></slot></p></div>
`,
  [PARCEL]: FILES[PARCEL]!.replace(
    "<brand-frame>",
    "<page-header></page-header>\n\n<message-card>",
  ).replace(
    "</brand-frame>",
    "</message-card>\n\n<page-footer>Fieldwork, 1 Example Street, Portland, OR 97201</page-footer>",
  ),
};

export const weekend = async (card: boolean) => ({
  files: card ? CARD : FILES,
  pictures: {
    [ARTWORK]: new Uint8Array(await (await fetch(firstLight)).arrayBuffer()),
  },
  // The dev server finds the example projects' pictures by their digests here. It is as long as the
  // address it stands for, which keeps every place in the message where it was.
  pictureBase: "/example-picture-files",
  name: "A weekend outside",
  designs: true,
});
