// The parity corpus. This package and Samva's hosted runtime compile exactly these
// files with exactly these options, and both must produce the digests below: the
// hosted runtime keeps its own copy of this corpus and asserts the same golden
// values against the `@samva/markup` it installs. A compiler change that alters
// published output changes these digests deliberately, and the hosted copy moves
// with the release that carries it.

const PARITY_THEME = `@import "./starter.css";
@import "samva:brand";
@theme {
  --color-accent: #0f766e;
}
`;

/** The brand `samva:brand` resolves to in a parity build. Every host passes it. */
const PARITY_BRAND = {
  slug: "parity",
  css: `@font-face {
  font-family: "Parity Display";
  src: url("https://fonts.samva.test/parity-display.woff2") format("woff2");
}
@theme {
  --color-primary: #be123c;
  --font-heading: "Parity Display", Georgia, serif;
}
@media (prefers-color-scheme: dark) {
  @theme {
    --color-primary: #fda4af;
  }
}
`,
  assets: {
    logoUrl: "https://assets.samva.test/parity/logo.png",
    logoDarkUrl: "https://assets.samva.test/parity/logo-dark.png",
  },
  footer: {
    companyName: "Parity Ltd",
    address: {
      street1: "1 Parity Way",
      city: "London",
      region: "",
      postalCode: "EC1A 1AA",
      country: "GB",
    },
    socialLinks: [{ label: "GitHub", url: "https://github.com/parity" }],
  },
} as const;

/** Where a parity build serves assets from, its theme, and its brand. Every host passes this. */
export const PARITY_COMPILE_OPTIONS = {
  assetBase: "https://assets.samva.test/parity",
  tailwind: { css: PARITY_THEME },
  brand: PARITY_BRAND,
} as const;

export const PARITY_ENTRY = "templates/receipt/email.html";

/**
 * One project exercising every construct the two hosts have to agree on: a linked stylesheet with
 * a media-query override and a project font, a theme over a starter theme and a brand, Tailwind
 * utilities, a component with a slot, the brand's logo and footer, a condition, a loop, a planned
 * row of columns, a button, and the input the example implies.
 */
export const PARITY_PROJECT: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify({ name: "parity", private: true }),
  "theme.css": PARITY_THEME,
  "starter.css":
    "@theme {\n  --color-primary: #4f46e5;\n  --color-accent: #4338ca;\n  --color-muted-foreground: #71717a;\n}\n",
  "fonts/parity-sans.woff2": "wOF2 parity font bytes",
  "styles.css":
    "@font-face{font-family:'Parity Sans';src:url(./fonts/parity-sans.woff2) format('woff2');font-weight:400}.panel{padding:16px;background-color:#f6f6f6;font-family:'Parity Sans', Helvetica, sans-serif}@media (width>=40rem){.panel{padding:32px}}",
  "components/total-badge.html": `<p>
  {{ props.label }} <span class="font-bold text-red-500"><slot></slot></span>
</p>
`,
  "templates/receipt/examples/standard.json": JSON.stringify({
    name: "Ada Lovelace",
    total: "$42.00",
    url: "https://example.com/order",
    items: [
      { id: "tea", name: "Tea & toast", price: "$12.00" },
      { id: "cake", name: "Cake", price: "$30.00" },
    ],
  }),
  [PARITY_ENTRY]: `<!doctype html>
<html lang="en">
  <head>
    <title>Receipt for {{ name }}</title>
    <meta name="preheader" content="Your order is confirmed" />
    <link rel="stylesheet" href="../../styles.css" />
  </head>
  <body>
    <div style="max-width: 600px; margin: 0 auto; padding: 24px">
      <brand-logo width="96"></brand-logo>
      <h1 class="panel font-heading text-primary">Thanks, {{ name }}</h1>
      <p class="text-muted-foreground">Starter-themed copy</p>
      <p class="text-accent">Project-themed copy</p>
      <div data-each="item in items" data-key="item.id" style="display: flex; gap: 16px">
        <p style="flex: 1">{{ item.name }}</p>
        <p style="width: 96px; text-align: right">{{ item.price }}</p>
      </div>
      <total-badge label="Total">{{ total }}</total-badge>
      <a
        data-if="url"
        data-bind-href="url"
        class="bg-primary rounded"
        style="display: inline-block; padding: 12px 24px; color: #ffffff"
        >View order</a
      >
    </div>
    <brand-footer></brand-footer>
  </body>
</html>
`,
};

/**
 * SHA-256 of each rendered part. A change here is a change to published output:
 * regenerate deliberately, never to make a test pass.
 */
export const PARITY_DIGESTS = {
  subject: "57d08cb8284aa1a977674a5cbd235e563cfa08817ef31e71adf0b76301792a4d",
  html: "b54db6339666ec1400b1c23a3eddb89c93a51ba1d81776b8e87ebd88ca9cd8db",
  text: "be48ac3bda33b1d48e3f04d978eaa779df55b81ac578c2cd67d8331b2e3ed472",
} as const;

/**
 * SHA-256 of the compiler's whole output for this project: the compiled template and the asset manifest. Both
 * hosts compute it from the same call, so a compile that reaches one host and not the other fails
 * on one side.
 */
export const PARITY_COMPILE_DIGEST =
  "1ac8d360364046261d03a168991309661daf924aa6f246bd368f50caaf950e37";

const hex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** Digest one rendered part exactly as both hosts must. */
export const parityDigest = async (value: string): Promise<string> =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));

/** Canonical text for a whole project compile, so both hosts digest one thing. */
export const parityCompileText = (compiled: {
  readonly template: unknown;
  readonly assets: readonly { readonly path: string; readonly digest: string }[];
}): string =>
  JSON.stringify([compiled.template, compiled.assets.map((asset) => [asset.path, asset.digest])]);

/** Every part of a render, digested, ready to compare against the golden values. */
export const parityDigests = async (rendered: {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}): Promise<Record<keyof typeof PARITY_DIGESTS, string>> => ({
  subject: await parityDigest(rendered.subject),
  html: await parityDigest(rendered.html),
  text: await parityDigest(rendered.text),
});
