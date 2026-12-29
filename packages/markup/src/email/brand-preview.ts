import { render, RenderError } from "../render-template";
import { compileTemplate } from "../sml/compile";
import type { EmailBrand } from "./brand";
import type { BrandPlugin } from "./brand-plugin";
import type { TemplateDiagnostic } from "./diagnostics";
import { samvaBrandPlugin } from "./samva-brand-plugin";

// A sample email in a brand, for previewing a brand before it is saved. The sample is an ordinary
// message that shows the brand, compiled and rendered the way any message is, so the preview shows
// what such a message sends.

const ENTRY = "templates/brand-preview/email.html";

const SAMPLE = `<!doctype html>
<html>
  <head>
    <title>Your order is on its way</title>
  </head>
  <body class="bg-background font-sans">
    <div style="padding: 32px 24px">
      <brand-logo></brand-logo>
      <h1 class="text-2xl font-semibold text-foreground font-heading">Your order is on its way</h1>
      <p class="text-base text-foreground font-sans">
        Thanks for your order. Here is a quick summary, and a link to follow it to your door.
      </p>
      <div class="p-4 rounded bg-card text-card-foreground">
        <p class="inline-block px-2 py-1 text-sm font-semibold rounded bg-accent text-accent-foreground">
          Order 1042
        </p>
        <p class="text-sm text-muted-foreground">2 items, arriving Thursday</p>
      </div>
      <p>
        <a
          href="https://example.com/orders/1042"
          class="inline-block px-6 py-3 font-semibold no-underline rounded bg-primary text-primary-foreground"
          >Track your order</a
        >
      </p>
    </div>
    <brand-footer></brand-footer>
  </body>
</html>
`;

/** The preview's HTML, or `undefined` when a finding blocks it. */
export interface BrandPreview {
  readonly html: string | undefined;
  readonly diagnostics: readonly TemplateDiagnostic[];
}

export const previewBrand = async (
  brand: EmailBrand,
  options: { readonly brandPlugin?: BrandPlugin | undefined } = {},
): Promise<BrandPreview> => {
  const plugin = options.brandPlugin ?? samvaBrandPlugin;
  const compiled = await compileTemplate({
    files: { [ENTRY]: SAMPLE },
    entry: ENTRY,
    // The sample imports no project files, so no asset is addressed against this base.
    assetBase: "/",
    tailwind: { css: `@import ${JSON.stringify(plugin.specifier)};` },
    brand,
    brandPlugin: plugin,
  });
  if (compiled.template === undefined)
    return { html: undefined, diagnostics: compiled.diagnostics };
  // The brand reaches the compiled sample as data (logo and social URLs), so the render can refuse
  // it; those refusals are findings about the brand, returned like the compile's.
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- render signals a refused render by throwing RenderError; this API returns findings instead.
  try {
    const { html } = render(compiled.template, {}, { target: "email", brandPlugin: plugin });
    return { html, diagnostics: compiled.diagnostics };
  } catch (cause) {
    // oxlint-disable-next-line samva/no-try-catch-or-throw -- Anything but a RenderError is a defect, not a finding about the brand.
    if (!RenderError.is(cause)) throw cause;
    return {
      html: undefined,
      diagnostics: [
        ...compiled.diagnostics,
        ...cause.diagnostics.map((finding) => ({
          code: finding.code,
          severity: "error" as const,
          message: finding.message,
          origins: [],
        })),
      ],
    };
  }
};
