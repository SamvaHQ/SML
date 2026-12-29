import { describe, expect, it } from "@effect/vitest";

import { renderedFooterMarkers, withoutUnsubscribeRow, type EmailBrand } from "../src/email/brand";
import { parseBrandSpecifier, samvaBrandPlugin, type BrandPlugin } from "../src/email/brand-plugin";
import { compileFooter } from "../src/email/footer";
import { render } from "../src/render-template";
import { compileTemplate } from "../src/sml/compile";

const ACME: BrandPlugin = {
  specifier: "acme:brand",
  footerAttribute: "data-acme-footer",
  unsubscribeRowAttribute: "data-acme-unsubscribe",
  unsubscribeUrlPlaceholder: "{{acme.unsubscribe}}",
  noTrackAttribute: "data-acme-no-track",
};

const BRAND: EmailBrand = { slug: "acme", css: "", footer: { companyName: "Acme Inc." } };

const ENTRY = "templates/welcome/email.html";

const compile = (
  body: string,
  theme?: string,
  brandPlugin?: BrandPlugin,
): ReturnType<typeof compileTemplate> =>
  compileTemplate({
    files: {
      [ENTRY]: `<title>Welcome</title>\n${body}\n`,
      ...(theme === undefined ? {} : { "theme.css": theme }),
    },
    entry: ENTRY,
    assetBase: "https://assets.example",
    brand: BRAND,
    brandPlugin,
  });

const errors = (compiled: Awaited<ReturnType<typeof compile>>) =>
  compiled.diagnostics.filter((item) => item.severity === "error").map((item) => item.code);

const FOOTER = "<p>Hi</p><brand-footer></brand-footer>";

describe("a brand plugin", () => {
  it("resolves its own brand import and marks the footer as it names", async () => {
    const compiled = await compile(FOOTER, '@import "acme:brand/acme";', ACME);
    expect(errors(compiled)).toEqual([]);
    const { html } = render(compiled.template!, {}, { target: "email", brandPlugin: ACME });
    expect(html).toContain('data-acme-footer=""');
    expect(html).toContain('<span data-acme-unsubscribe="">');
    expect(html).toContain('href="{{acme.unsubscribe}}" data-acme-no-track');
    expect(html).not.toContain("samva");
    expect(renderedFooterMarkers(html, ACME)).toEqual({ footer: true, unsubscribeLink: true });
    const stripped = withoutUnsubscribeRow({ html }, ACME);
    expect(stripped.html).not.toContain("{{acme.unsubscribe}}");
    expect(stripped.html).toContain("Acme Inc.");
  });

  it("leaves another plugin's brand import unresolved", async () => {
    const compiled = await compile(FOOTER, '@import "acme:brand";');
    expect(errors(compiled)).toContain("css-import-unresolved");
    expect(errors(await compile(FOOTER, '@import "samva:brand";', ACME))).toContain(
      "css-import-unresolved",
    );
  });

  it("reserves its own markers and placeholder for BrandFooter", async () => {
    const plugin: BrandPlugin = { ...ACME, unsubscribeUrlPlaceholder: "%acme:unsubscribe%" };
    // `data-samva-*` is the compiler's own in every build.
    const authored = await compile(
      '<p data-acme-footer="">x</p><a href="%acme:unsubscribe%">Out</a><p data-samva-footer="">y</p>',
      undefined,
      plugin,
    );
    expect(errors(authored)).toEqual(["reserved-attribute", "reserved-url", "reserved-attribute"]);
  });

  it("recognizes a footer whose placeholder the serializer escapes", async () => {
    const plugin: BrandPlugin = { ...ACME, unsubscribeUrlPlaceholder: "{{acme&unsubscribe}}" };
    const { footer } = await compileFooter(BRAND, { brandPlugin: plugin });
    expect(footer?.html).toContain('href="{{acme&amp;unsubscribe}}"');
    expect(renderedFooterMarkers(footer!.html, plugin)).toEqual({
      footer: true,
      unsubscribeLink: true,
    });
  });

  it("renders the fallback footer for the send path", async () => {
    const { footer } = await compileFooter(BRAND, { brandPlugin: ACME });
    expect(footer?.html).toContain('href="{{acme.unsubscribe}}" data-acme-no-track');
    expect(footer?.text).toContain("{{acme.unsubscribe}}");
  });

  it("parses a brand specifier, bare or with a slug", () => {
    expect(parseBrandSpecifier("samva:brand")).toEqual({ slug: undefined });
    expect(parseBrandSpecifier("samva:brand/acme")).toEqual({ slug: "acme" });
    expect(parseBrandSpecifier("acme:brand/news", { brandPlugin: ACME })).toEqual({ slug: "news" });
    expect(parseBrandSpecifier("acme:brand", { brandPlugin: samvaBrandPlugin })).toBeUndefined();
    expect(parseBrandSpecifier("samva:brand/Bad_Slug")).toBeUndefined();
  });
});
