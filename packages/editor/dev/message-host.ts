import type { AsyncEditorHost, SavedVersion } from "@samva/editor/host";

import { FRAME, htmlProjectEditor } from "../tests/html-host";
import { markupEditor } from "../tests/markup-host";
import { dashboard } from "./message-demo";
import { weekend } from "./weekend";

// `?demo=message` runs on the project the component tests edit, with the real compiler behind it.
// It takes new files and keeps sections, so every control a full host offers is on show.
// `&slow` gives each change the wait of a slow render. `&channel=sms` and `&channel=whatsapp` open
// a message of that channel, and `&long` a WhatsApp message of some length. `&versions` numbers
// saved versions, `&versions=slow` takes its time over one and `&versions=fails` fails the first.
// `&title=` names the message. `&weekend` opens a richer message with other designs of it, and
// `&card` puts that one in a shared card.

const THEME = `@theme {
  --color-background: #f7f2e4;
  --color-foreground: #193833;
  --color-primary: #193833;
  --color-primary-foreground: #f7f2e4;
  --color-muted-foreground: #4f655f;
  --color-border: #d5ccb4;
  --font-sans: "Avenir Next", "Helvetica Neue", Arial, sans-serif;
  --font-heading: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
}

@media (prefers-color-scheme: dark) {
  @theme {
    --color-background: #10211e;
    --color-foreground: #f1ead8;
    --color-primary: #e9dfc4;
    --color-primary-foreground: #193833;
    --color-muted-foreground: #a9b8b1;
    --color-border: #35504a;
  }
}
`;

const HEADER = `<div class="px-8 pt-8 font-heading text-2xl"><p>Fieldwork</p></div>`;
const FOOTER = `<div class="px-8 pb-8 text-sm text-muted-foreground"><p>Reply to this email.</p></div>`;

/** A WhatsApp message whose examples for Meta's review are there, so nothing is left to mend. */
const REVIEWED = {
  file: "templates/order/whatsapp.html",
  beside: {
    "templates/order/examples/standard.json": `{ "name": "Ada", "orderId": "NW-1" }`,
    "templates/order/whatsapp.review.json": `{ "name": "Alex", "orderId": "NW-1001" }`,
  },
};

const LONG_WHATSAPP = `<wa-template language="en_US" category="utility">
  <wa-header>Fieldwork order {{ order }}</wa-header>
  <wa-body>
    Hi {{ name }}, your order {{ order }} left our workshop on {{ sent }} and should reach {{ place }} by {{ due }}.

    What is in it: a trail pack, a rain cover and the replacement buckle you asked for.
    Someone has to sign for it. If nobody is in, the courier leaves a card and tries again the next working day.

    Questions? Reply to this message and we will help, {{ name }}.
  </wa-body>
  <wa-footer>You ordered from Fieldwork. Reply STOP to hear no more.</wa-footer>
  <wa-url href="https://example.com/track">Track order</wa-url>
  <wa-reply>Stop</wa-reply>
</wa-template>
`;

const LONG_INPUT = JSON.stringify({
  name: "Ada",
  order: "FW-2841",
  sent: "Monday",
  place: "Portland",
  due: "Friday",
});

/** The same, with fields all through its words and line breaks between them. */
const LONG = {
  file: "templates/order/whatsapp.html",
  beside: {
    "templates/order/examples/standard.json": LONG_INPUT,
    "templates/order/examples/returning.json": LONG_INPUT.replace("Ada", "Grace"),
    "templates/order/whatsapp.review.json": LONG_INPUT,
  },
};

export const createMessageHost = async (): Promise<AsyncEditorHost> => {
  const query = new URLSearchParams(window.location.search);
  const channel = query.get("channel");
  if (channel === "sms") return markupEditor(channel).host;
  if (channel === "whatsapp")
    return query.has("long")
      ? {
          ...markupEditor(channel, LONG_WHATSAPP, LONG).host,
          // Two examples to pick from; both read the same here.
          fixtures: { status: "ready", api: { view: async () => {} } },
        }
      : markupEditor(channel, undefined, REVIEWED).host;
  const title = query.get("title");
  const richer = query.has("weekend") ? await weekend(query.has("card")) : undefined;
  const { host } = await htmlProjectEditor({
    ...richer,
    adds: true,
    sections: true,
    ...(query.has("slow") ? { slow: 1500 } : {}),
    ...(title === null ? {} : { name: title }),
    files: {
      "theme.css": THEME,
      [FRAME]: `${HEADER}\n<div class="px-8"><slot></slot></div>\n${FOOTER}\n`,
      ...richer?.files,
    },
  });
  if (host.project?.status === "ready") dashboard.project = host.project.api;
  return query.has("versions")
    ? { ...host, versions: numberedVersions(query.get("versions")) }
    : host;
};

/** Versions a dashboard numbers, kept for as long as the page is. */
const numberedVersions = (how: string | null): NonNullable<AsyncEditorHost["versions"]> => {
  let saved: SavedVersion | null = null;
  let failed = false;
  return {
    status: "ready",
    api: {
      save: async (revision) => {
        if (how !== "") await new Promise((resolve) => setTimeout(resolve, 1200));
        if (how === "fails" && !failed) {
          failed = true;
          // oxlint-disable-next-line samva/no-error-constructor -- the harness stands in for a host whose save rejects with an Error
          return Promise.reject(new Error("The workspace is out of space."));
        }
        return (saved = { revision, number: (saved?.number ?? 0) + 1 });
      },
      savedRevision: async () => saved,
    },
  };
};
