/** @jsxImportSource @samva/markup/email */
import { describe, expect, it } from "@effect/vitest";

import {
  BRAND_COMPONENT_CLASSES,
  brandComponents,
  renderedFooterMarkers,
  withoutUnsubscribeRow,
  type EmailBrand,
} from "../src/email/brand";
import { samvaBrandPlugin } from "../src/email/brand-plugin";
import { compileFooter } from "../src/email/footer";
import { compileEmail } from "../src/email/render";
import { render } from "../src/render";
import { compileTemplate } from "../src/sml/compile";
import { diagnosticCodes } from "./fixtures/email-compile";

const {
  footerAttribute: FOOTER_ATTRIBUTE,
  unsubscribeUrlPlaceholder: UNSUBSCRIBE_URL_PLACEHOLDER,
} = samvaBrandPlugin;

const BRAND: EmailBrand = {
  slug: "acme",
  css: "",
  assets: {
    logoUrl: "https://cdn.acme.test/logo.png",
    logoDarkUrl: "https://cdn.acme.test/logo-dark.png",
  },
  footer: {
    companyName: "Acme Inc.",
    address: {
      street1: "1 Market St",
      city: "San Francisco",
      region: "CA",
      postalCode: "94105",
      country: "US",
    },
    socialLinks: [
      { label: "X", url: "https://x.com/acme" },
      { label: "GitHub", url: "https://github.com/acme" },
    ],
  },
};

describe("BrandFooter", () => {
  it("renders the sign-off, marked as the template's footer, with the unsubscribe placeholder", () => {
    const { BrandFooter } = brandComponents(BRAND);
    const output = compileEmail(<BrandFooter />);
    expect(output.diagnostics).toEqual([]);
    expect(output.html).toContain(`${FOOTER_ATTRIBUTE}=""`);
    expect(output.html).toContain("Acme Inc.");
    expect(output.html).toContain('href="https://github.com/acme"');
    // One line: company, social links and the unsubscribe link; the address on its own below.
    expect(output.html).toContain(
      `GitHub</a><span data-samva-unsubscribe=""> · <a href="${UNSUBSCRIBE_URL_PLACEHOLDER}" data-samva-no-track`,
    );
    expect(output.html).toContain(
      '<p style="margin:0">1 Market St, San Francisco, CA, 94105, US</p>',
    );
    expect(output.text).toContain(`Unsubscribe (${UNSUBSCRIBE_URL_PLACEHOLDER})`);
  });

  it("follows the alignment its className asks for", () => {
    const { BrandFooter } = brandComponents(BRAND);
    const output = compileEmail(<BrandFooter className="text-left" />);
    expect(output.html).toContain(
      '<td align="left" class="text-xs text-muted-foreground text-left"',
    );
    expect(compileEmail(<BrandFooter />).html).toContain(
      '<td align="center" class="text-xs text-muted-foreground text-center"',
    );
  });

  it("omits what the brand does not set", () => {
    const { BrandFooter } = brandComponents({ slug: "bare", css: "" });
    const output = compileEmail(<BrandFooter unsubscribeLabel="Opt out" />);
    expect(output.diagnostics).toEqual([]);
    expect(output.html).not.toContain("<br />");
    expect(output.text.trim()).toBe(`Opt out (${UNSUBSCRIBE_URL_PLACEHOLDER})`);
  });

  it("keeps the footer markers away from author-written elements", () => {
    expect(diagnosticCodes(<div data-samva-footer="">Our footer</div>)).toEqual([
      "reserved-attribute",
    ]);
    expect(diagnosticCodes(<p data-samva-unsubscribe="">x</p>)).toEqual(["reserved-attribute"]);
    expect(
      diagnosticCodes(
        <a href="https://example.com" data-samva-no-track="">
          x
        </a>,
      ),
    ).toEqual(["reserved-attribute"]);
  });

  it("keeps the placeholder exemption away from author-written links", () => {
    expect(diagnosticCodes(<a href={UNSUBSCRIBE_URL_PLACEHOLDER}>Unsubscribe</a>)).toEqual([
      "unsafe-url",
    ]);
  });
});

describe("BrandLogo", () => {
  it("swaps to the dark logo only where the client honors dark mode", () => {
    const { BrandLogo } = brandComponents(BRAND);
    const output = compileEmail(<BrandLogo width={96} />);
    expect(output.diagnostics).toEqual([]);
    expect(output.html).toContain(
      'src="https://cdn.acme.test/logo.png" alt="Acme Inc." width="96"',
    );
    expect(output.html).toContain('class="dark:hidden!"');
    expect(output.html).toContain('class="hidden dark:block!"');
    expect(output.html).toContain("mso-hide:all");
    expect(output.html).toContain('src="https://cdn.acme.test/logo-dark.png"');
  });

  it("renders one image without a dark logo, and nothing without a logo", () => {
    const light = brandComponents({ ...BRAND, assets: { logoUrl: BRAND.assets!.logoUrl } });
    expect(compileEmail(<div>{light.BrandLogo({})}</div>).html.match(/<img /g)).toHaveLength(1);
    expect(brandComponents({ slug: "bare", css: "" }).BrandLogo({})).toBeNull();
  });
});

const ENTRY = "templates/welcome/email.html";
const TAGS = `<title>Welcome</title>
<brand-logo></brand-logo>
<brand-footer></brand-footer>
`;

const compile = (source: string, brand?: EmailBrand) =>
  compileTemplate({
    files: { [ENTRY]: source },
    entry: ENTRY,
    assetBase: "https://assets.samva.test/b",
    brand,
  });

describe("the brand tags of an HTML email", () => {
  it("compiles the components' own classes even though no project file names them", async () => {
    const compiled = await compile(TAGS, BRAND);
    expect(compiled.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
    const { html } = render(compiled.template!, {}, { target: "email" });
    expect(html).toMatch(
      /<td[^>]*class="text-xs text-muted-foreground text-center[^"]*"[^>]*style="[^"]*font-size:0\.75rem;[^"]*color:#737373/,
    );
    expect(html).toMatch(/<a [^>]*class="text-muted-foreground underline[^"]*"[^>]*style="/);
    expect(BRAND_COMPONENT_CLASSES).toContain("text-muted-foreground");
  });

  it("refuses a brand tag the build has no brand for, where it is written", async () => {
    const compiled = await compile(TAGS);
    expect(compiled.template).toBeUndefined();
    expect(
      compiled.diagnostics.map(({ code, origins }) => [
        code,
        origins[0]?.fileName,
        origins[0]?.lineNumber,
      ]),
    ).toEqual([
      ["brand-unavailable", ENTRY, 2],
      ["brand-unavailable", ENTRY, 3],
    ]);
  });
});

describe("the send path's view of a footer", () => {
  it("compiles the fallback footer from the brand, which a send strips of its unsubscribe row", async () => {
    const compiled = await compileFooter(BRAND);
    expect(compiled.diagnostics).toEqual([]);
    const withLink = compiled.footer!;
    expect(withLink.html).toContain(`${FOOTER_ATTRIBUTE}=""`);
    expect(withLink.html).toContain("Acme Inc.");
    // Styled by the compiled utilities, inline.
    expect(withLink.html).toMatch(
      /<td[^>]*class="text-xs text-muted-foreground text-center[^"]*"[^>]*style="[^"]*font-size:/,
    );
    expect(renderedFooterMarkers(withLink.html)).toEqual({ footer: true, unsubscribeLink: true });
    expect(withLink.text).toContain(`Unsubscribe (${UNSUBSCRIBE_URL_PLACEHOLDER})`);

    const withoutLink = withoutUnsubscribeRow(withLink);
    expect(renderedFooterMarkers(withoutLink.html ?? "")).toEqual({
      footer: true,
      unsubscribeLink: false,
    });
    expect(withoutLink.text).not.toContain(UNSUBSCRIBE_URL_PLACEHOLDER);
    expect(withoutLink.text).toContain("Acme Inc.");
  });

  it("lets a brand's theme restyle the footer's own utilities", async () => {
    const themed = await compileFooter({
      ...BRAND,
      css: "@theme {\n  --color-muted-foreground: #123456;\n}",
    });
    expect(themed.footer?.html).toContain("color:#123456");
  });

  it("returns diagnostics, and no footer, for a brand theme outside the grammar", async () => {
    const compiled = await compileFooter({ ...BRAND, css: ".brand { color: red; }" });
    expect(compiled.footer).toBeUndefined();
    expect(compiled.diagnostics.length).toBeGreaterThan(0);
    for (const diagnostic of compiled.diagnostics) {
      expect(diagnostic.severity).toBe("error");
      expect(diagnostic.message).toContain("samva:brand");
    }
  });

  it("strips the unsubscribe row from a rendered template when no group resolved", () => {
    const { BrandFooter } = brandComponents(BRAND);
    const rendered = compileEmail(<BrandFooter />);
    const stripped = withoutUnsubscribeRow(rendered);
    expect(stripped.html).not.toContain("data-samva-unsubscribe");
    expect(stripped.html).toContain("Acme Inc.");
    expect(stripped.html).toContain("GitHub</a></p>");
    expect(stripped.text).not.toContain(UNSUBSCRIBE_URL_PLACEHOLDER);
    // Only the link's segment goes: the company and social links share its line.
    expect(stripped.text).toContain("Acme Inc.");
    expect(stripped.text).toContain("GitHub (https://github.com/acme)");
    expect(stripped.text).not.toMatch(/·\s*$/m);
  });

  it("strips the unsubscribe link whatever its label says", () => {
    const { BrandFooter } = brandComponents(BRAND);
    for (const unsubscribeLabel of ["", "Unsubscribe · preferences"]) {
      const stripped = withoutUnsubscribeRow(
        compileEmail(<BrandFooter unsubscribeLabel={unsubscribeLabel} />),
      );
      expect(stripped.html).not.toContain(UNSUBSCRIBE_URL_PLACEHOLDER);
      expect(stripped.text).not.toContain(UNSUBSCRIBE_URL_PLACEHOLDER);
      expect(stripped.text).not.toContain("preferences");
      expect(stripped.text).toContain("GitHub (https://github.com/acme)");
      expect(stripped.text).not.toMatch(/·\s*$/m);
    }
  });

  it("strips the unsubscribe row of a footer compiled before the single line", () => {
    const html = `<table data-samva-footer=""><tbody><tr data-samva-unsubscribe=""><td><a href="${UNSUBSCRIBE_URL_PLACEHOLDER}">Unsubscribe</a></td></tr></tbody></table>`;
    const stripped = withoutUnsubscribeRow({
      html,
      text: `Acme Inc.\nUnsubscribe (${UNSUBSCRIBE_URL_PLACEHOLDER})`,
    });
    expect(stripped.html).toBe('<table data-samva-footer=""><tbody></tbody></table>');
    expect(stripped.text).toBe("Acme Inc.");
  });

  it("does not take a marker without the placeholder link for a footer that carries one", () => {
    expect(renderedFooterMarkers('<div data-samva-footer="">fake</div>')).toEqual({
      footer: true,
      unsubscribeLink: false,
    });
  });
});
