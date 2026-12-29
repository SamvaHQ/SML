/* oxlint-disable samva/no-unsafe-type-assertion -- Boundary tests deliberately submit untrusted compiled artifacts. */
import { createHash } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";

import type { BrandPlugin } from "../src/email/brand-plugin";
import { render, RenderError, type CompiledTemplate, type RenderedPage } from "../src/render";
import manifest from "./fixtures/rendered-email-baseline/manifest.json";
import {
  baselineTemplate,
  compiledTemplate,
  regressionTemplate,
} from "./support/compiled-template";

// Web body and head-hint goldens; email's independently captured fixture files stay immutable.
const WEB_DIGESTS: Readonly<Record<string, string>> = {
  "primitive-defaults/basic": "e7dc2a642286ee506f1e2ac01440781fec9f3c4b4a9d614eb735783348474ccb",
  "primitive-styles/basic": "51c2e7878e24848b8c95e5408aa03e5fc6f3eada8e055a8e72a47a34543aa0e3",
  "outlook-buttons/basic": "fd3e84be476fe74019640fcc9f41530bcf0cd0a95e6117268f5f7c2cbe21f4d6",
  "column-options/empty": "15170e24c049d72e666265e7d537507636b8d535b02a38e9a3b2995f8032998f",
  "column-options/one": "0a6b6b9c97e277a3dbd73e90eaa15cfa6f70e87d9b632ef5239910d3e488c1fe",
  "column-options/odd": "055a991c5e5256dd41a1a44f6c6e1610ccf383176d66bc576ff7dc5a52f197e2",
  "column-options/even": "53d4256f06a98d0d52e6c6d50330daa77f5a26a5ebbc7169a251e515cb6bd74f",
  "brand-full/basic": "a62d5b6e6220cf84e50b453d5529de17573ae7a1af2aa9065232c4c5af1677da",
  "brand-light/basic": "162c165255cee0f0c09ed0b817877475c951e7369b76f68ad5ea9c38458eab34",
  "brand-bare/basic": "b368a9fc7129cfac39c135e7f879003bee2054636129fd9bd2c6b7da996746e0",
  "parity/basic": "1971226beefe2fea15b97f6d74f3c25f8c60992e2670456c7e54cbd5abce746f",
  "starter-welcome/default": "deec9782168c868da95288b69d1ae5ef81726c0b0b06c5dea281952e229fca3c",
  "starter-welcome/team": "237aec5ec2914778c3d8634e90d3cf4ef05ca8d5cfc80b97850dfe57f62e9982",
};
const digest = (page: RenderedPage) =>
  createHash("sha256")
    .update(JSON.stringify({ html: page.html, headHints: page.headHints }))
    .digest("hex");

describe("web target lowerings", () => {
  it("lets a publication shell omit the generated root background without changing email or authored styles", () => {
    const { template, inputs } = baselineTemplate("primitive-styles");
    const input = inputs.basic;
    const email = render(template, input, { target: "email" });
    const page = render(template, input, { target: "web" });
    const transparent = render(template, input, { target: "web", rootBackground: "transparent" });
    expect(page.headHints.styles).toContain("background-color:var(--color-background)");
    expect(transparent.html).toBe(page.html);
    expect(transparent.headHints.styles).toBe(
      page.headHints.styles.replace("background-color:var(--color-background);", ""),
    );
    expect(transparent.headHints.styles).toContain(".bg-card{background-color:var(--color-card)}");
    expect(render(template, input, { target: "web", rootBackground: "template" })).toEqual(page);
    expect(render(template, input, { target: "email", rootBackground: "transparent" })).toEqual(
      email,
    );
  });

  for (const project of manifest.projects)
    it(`pins semantic HTML and CSS for ${project.name}`, () => {
      const { template, inputs } = baselineTemplate(project.name);
      expect(Object.keys(inputs)).toEqual(project.fixtures.map(({ name }) => name));
      for (const [fixture, input] of Object.entries(inputs)) {
        const page = render(template, input, { target: "web" });
        expect(digest(page)).toBe(WEB_DIGESTS[`${project.name}/${fixture}`]);
        expect(page.html).toMatch(/^<main\b/);
        expect(page.html).not.toMatch(
          /<\/?(?:html|head|body|style)\b|<!--|<v:|\sstyle=|preheader|mso-/i,
        );
        // The starter authors two tables directly; semantic lowering must preserve those.
        if (project.name === "starter-welcome")
          expect(page.html.match(/<table\b/g)).toHaveLength(2);
        else expect(page.html).not.toMatch(/<\/?(?:table|tbody|tr|td)\b/);
        expect(page.headHints.styles).not.toMatch(/sml-stack|sml-dark-|mso-|<!--[\s\S]*-->/);
        expect(page.positions.length).toBeGreaterThan(0);
        for (const position of page.positions) {
          expect(page.html.slice(position.start, position.end)).toMatch(
            new RegExp(`^<${position.tag}\\b`),
          );
          expect(position.src).toBeDefined();
        }
      }
    });

  it("maps primitives to semantic tags and keeps navigation links", () => {
    const { template, inputs } = baselineTemplate("primitive-defaults");
    const page = render(template, inputs.basic, { target: "web" });
    expect(page.html).toContain(
      '<main class="sml-web-email sml-email"><section class="sml-web-section">',
    );
    expect(page.html).toContain('<div class="sml-web-columns sml-web-columns-stack');
    expect(page.html).toContain(
      '<a href="https://example.test/open?a=1&amp;b=2" class="sml-web-button',
    );
    expect(page.html).not.toContain('role="button"');
    expect(page.html).toContain('<div aria-hidden="true" class="sml-web-spacer');
    expect(page.html).toContain('<hr class="sml-web-divider sml-divider" />');
    expect(page.html).toContain(
      '<img src="https://assets.example.test/photo.png" alt="Photo &amp; details"',
    );
    expect(page.headHints.styles).toContain("display:grid");
    expect(page.headHints.styles).toContain("@media (max-width:599px)");
    expect(page.headHints.styles).toContain("height:16px");
  });

  it("renders scalar children props, with written children taking precedence", () => {
    const { template, inputs } = compiledTemplate("prop-children");
    const page = render(template, inputs.basic, { target: "web" });
    expect(page.html).toContain(
      '<a href="https://example.test" class="sml-web-link sml-link">Read &amp; more</a>',
    );
    expect(page.html).toContain('<section class="sml-web-section">Bound &lt;&amp;&gt;</section>');
    expect(page.html).toContain(">JSX Bound &lt;&amp;&gt;</a>");
    expect(page.html).not.toContain("Ignored");
  });

  it.each([
    { content: 0, expected: "0" },
    { content: false, expected: "" },
    { content: null, expected: "" },
    { content: "Bound <&>", expected: "Bound &lt;&amp;&gt;" },
  ])("retains scalar child semantics for $content", ({ content, expected }) => {
    const body = {
      type: "component",
      name: "Link",
      props: { href: "https://example.test", children: content },
    };
    for (const children of [content, { bind: "label" }]) {
      const page = render(
        artifact({ ...body, props: { ...body.props, children } }),
        { label: content },
        { target: "web" },
      );
      expect(page.html).toBe(
        `<a href="https://example.test" class="sml-web-link sml-link">${expected}</a>`,
      );
    }
    const overridden = render(artifact({ ...body, children: [false] }), {}, { target: "web" });
    expect(overridden.html).toBe(
      '<a href="https://example.test" class="sml-web-link sml-link"></a>',
    );
  });

  it.each([
    { width: "180", expected: "180px" },
    { width: "180.5", expected: "180.5px" },
    { width: "180px", expected: "180px" },
    { width: "35%", expected: "35%" },
    { width: 180, expected: "180px" },
    { width: 0, expected: "0" },
  ])("normalizes layout width $width", ({ width, expected }) => {
    for (const name of ["Section", "Columns", "Column"]) {
      const body = { type: "component", name, props: { width } };
      for (const bound of [false, true]) {
        const page = render(
          artifact(bound ? { ...body, props: { width: { bind: "width" } } } : body),
          { width },
          { target: "web" },
        );
        expect(page.headHints.styles).toContain(
          `{${name === "Column" ? "width" : "max-width"}:${expected}}`,
        );
      }
    }
    for (const track of [width, { bind: "width" }]) {
      const page = render(
        artifact({
          type: "component",
          name: "Columns",
          children: [{ type: "component", name: "Column", props: { width: track } }],
        }),
        { width },
        { target: "web" },
      );
      expect(page.headHints.styles).toContain(
        `{--sml-web-columns:${width === 0 ? "0px" : expected}}`,
      );
      expect(page.html).toContain('<div class="sml-web-column"></div>');
    }
  });

  it("keeps flexible tracks for absent widths and checks resolved tracks for unsafe CSS", () => {
    const body = {
      type: "component",
      name: "Columns",
      children: [
        { type: "component", name: "Column", props: { width: { bind: "width" } } },
        { type: "component", name: "Column" },
      ],
    };
    for (const input of [{}, { width: null }]) {
      const page = render(artifact(body), input, { target: "web" });
      expect(page.headHints.styles).toContain("{--sml-web-columns:minmax(0,1fr) minmax(0,1fr)}");
    }
    for (const width of ["180px;display:none", "url(javascript:bad)", false, { value: 180 }])
      expect(() => render(artifact(body), { width }, { target: "web" })).toThrow(RenderError);
  });

  it("resolves direct Column tracks from bindings in each loop scope", () => {
    const { template, inputs } = compiledTemplate("bound-widths");
    const page = render(template, inputs.basic, { target: "web" });
    for (const width of ["180px", "35%", "240px"])
      expect(page.headHints.styles).toContain(
        `max-width:${width};--sml-web-columns:${width} minmax(0,1fr)`,
      );
    expect(page.html.match(/class="sml-web-column"/g)).toHaveLength(6);
  });

  it("preserves chunked Columns children once, including partials, empty lists and row indices", () => {
    for (const name of ["partial-static", "partial-each", "partial-per", "direct-per"]) {
      const { template, inputs } = regressionTemplate(name);
      const page = render(template, inputs.basic, { target: "web" });
      expect(page.html.match(/>First</g)).toHaveLength(1);
      expect(page.html.match(/>Second</g)).toHaveLength(1);
      if (name.endsWith("each") || name.endsWith("per")) {
        expect(page.html.match(/>Third</g)).toHaveLength(1);
        const empty = render(template, { items: [] }, { target: "web" });
        expect(empty.html).not.toContain('sml-web-column"');
      }
      if (name.endsWith("per")) expect(page.headHints.styles).toContain("repeat(2,minmax(0,1fr))");
    }
  });

  it("keeps authored tables and attributes rather than treating them as generated layout", () => {
    const page = render(
      artifact({
        type: "block",
        tag: "table",
        attrs: { role: "table", "aria-label": "Results" },
        children: [
          {
            type: "block",
            tag: "tbody",
            children: [
              {
                type: "block",
                tag: "tr",
                children: [
                  { type: "block", tag: "th", children: ["Total"] },
                  { type: "block", tag: "td", children: [{ bind: "total" }] },
                ],
              },
            ],
          },
        ],
      }),
      { total: "<&>" },
      { target: "web" },
    );
    expect(page.html).toBe(
      '<table role="table" aria-label="Results"><tbody><tr><th>Total</th><td>&lt;&amp;&gt;</td></tr></tbody></table>',
    );
  });

  it("returns shell hints and preserves authored selectors, theme tokens, dark mode and fonts", () => {
    const { template, inputs } = baselineTemplate("primitive-styles");
    const page = render(template, inputs.basic, { target: "web" });
    expect(page.headHints).toMatchObject({ title: "Styled & titled", lang: "ar", dir: "rtl" });
    expect(page.headHints.styles).toContain("--color-primary:#075985");
    expect(page.headHints.styles).toContain("--color-primary:#7dd3fc");
    expect(page.headHints.styles).toContain("@media (prefers-color-scheme:dark)");
    expect(page.headHints.styles).toContain(".bg-card{background-color:var(--color-card)}");
    expect(page.headHints.styles).toContain("@media (width>=40rem)");
    expect(page.headHints.styles).not.toMatch(/border-collapse|border-spacing|table-layout/);
    const parity = baselineTemplate("parity");
    const fontPage = render(parity.template, parity.inputs.basic, { target: "web" });
    expect(fontPage.headHints.styles).toContain("@font-face{");
    expect(fontPage.headHints.styles).toContain("https://assets.samva.test/parity/");
    expect(fontPage.headHints.styles).toContain(".panel");
  });

  it("renders snapshot brand details with dark logo CSS and a custom brand plugin", () => {
    const { template } = compiledTemplate("brand-plugin-footer");
    // The compiled plugin remains authoritative even when the render caller does not pass it again.
    const page = render(template, {}, { target: "web" });
    expect(page.html).toContain('<footer data-acme-footer=""');
    expect(page.html).toContain('<span data-acme-row="">');
    expect(page.html).toContain('href="{{acme&amp;unsubscribe}}" data-acme-no-track');
    expect(page.html).toContain("Leave &amp; return");
    expect(page.html).toContain("<address>One Road<br />City, State, 123<br />GB</address>");
    expect(page.html).toContain("sml-web-image sml-web-logo-light");
    expect(page.html).toContain("sml-web-image sml-web-logo-dark");
    expect(page.headHints.styles).toContain(".sml-web-logo-dark{display:block}");
  });

  it("keeps project selectors that customize primitive classes, including theme CSS compiled by Tailwind", () => {
    const { template } = compiledTemplate("class-selectors");
    const page = render(template, {}, { target: "web" });
    expect(page.html).toContain("sml-web-email sml-email");
    expect(page.html).toContain("sml-web-button sml-button");
    expect(page.html).toContain("sml-web-link sml-link");
    expect(page.html).toContain("sml-web-divider sml-divider");
    expect(page.headHints.styles).toContain(".sml-email>p{font-weight:600}");
    expect(page.headHints.styles).toContain(".sml-button{letter-spacing:2px}");
    expect(page.headHints.styles).toContain(".sml-link:hover{text-decoration:none}");
    expect(page.headHints.styles).not.toContain(".sml-stack");
  });

  it("moves an authored HTML shell and parsed head styles into hints, retaining safe declaration bindings", () => {
    const { template, inputs } = compiledTemplate("authored-shell");
    const page = render(template, inputs.basic, { target: "web" });
    expect(page.headHints).toMatchObject({ title: "Authored & title", lang: "de", dir: "auto" });
    expect(page.headHints.styles).toContain("p{color:#123456}");
    expect(page.html).toContain("<p>Authored &amp; title</p>");
    expect(page.html).not.toMatch(/xmlns|<head|<style| style=/);
    expect(() =>
      render(template, { title: "Title", color: "red;}body{display:none" }, { target: "web" }),
    ).toThrow(RenderError);
    const conditional = compiledTemplate("authored-shell-conditional").template;
    expect(
      render(conditional, { title: "Shown", color: "#123456" }, { target: "web" }).headHints.styles,
    ).toContain("p{color:#123456}");
    expect(
      render(conditional, { title: "Hidden", color: "#123456" }, { target: "web" }).headHints
        .styles,
    ).not.toContain("p{color:#123456}");
    const raw = compiledTemplate("authored-shell-bound-style").template;
    expect(() => render(raw, { title: "Raw", color: "p{color:red}" }, { target: "web" })).toThrow(
      RenderError,
    );
  });

  it("preserves bindings, conditions, normalized loop indices and imported source offsets", () => {
    const { template, inputs } = compiledTemplate("dynamic-bindings");
    const original = JSON.stringify(template);
    const page = render(template, inputs.basic, { target: "web" });
    expect(page.headHints).toMatchObject({ title: "<&>", lang: "fr", dir: "ltr" });
    expect(page.html).toContain("Hello &lt;&amp;&gt;");
    expect(page.html).toContain("0:First</span>");
    expect(page.html).toContain("1:Second</span>");
    expect(page.html).toContain("0:Third</span>");
    expect(page.headHints.styles).toContain(".vip>p:hover{color:red}");
    expect(page.headHints.styles).toContain("@media (width<600px)");
    expect(page.headHints.styles).toContain("color:#123456");
    expect(page.headHints.styles).toContain(":is(#sml-web-inline#sml-web-inline,.sml-web-style-");
    const spans = page.positions.filter(
      (position) =>
        position.tag === "span" && position.src?.[2] === template.sources!.indexOf("cell.tsx"),
    );
    expect(spans).toHaveLength(3);
    expect(spans[0]!.src).toEqual(spans[1]!.src);
    expect(new Set(spans.map(({ start }) => start)).size).toBe(3);
    expect(spans.map(({ start, end }) => page.html.slice(start, end))).toEqual([
      "<span>First</span>",
      "<span>Second</span>",
      "<span>Third</span>",
    ]);
    expect(render(JSON.parse(original), inputs.basic, { target: "web" })).toEqual(page);
    expect(JSON.stringify(template)).toBe(original);
    const hidden = render(
      template,
      { ...(inputs.basic as object), show: false, vip: false, items: [] },
      { target: "web" },
    );
    expect(hidden.html).not.toContain("Hello");
    expect(hidden.html).toContain("sml-web-section standard");
  });
});

const artifact = (body: unknown, web?: unknown): CompiledTemplate =>
  ({
    sml: 2,
    template: "unsafe",
    schema: {},
    email: { subject: "Subject", body, ...(web === undefined ? {} : { web }) },
  }) as CompiledTemplate;
const element = (extra: object = {}) => ({
  type: "block",
  tag: "p",
  children: [{ bind: "text" }],
  ...extra,
});

describe("untrusted web render boundary", () => {
  it.each([
    { raw: ["<script>alert(1)</script>"] },
    { type: "block", tag: "script" },
    { type: "block", tag: "style", children: ["body{display:none}"] },
    element({ attrs: { onload: "alert(1)" } }),
    element({ attrs: { style: "color:red" } }),
    { type: "component", name: "Image", props: { src: { bind: "url" }, alt: "Image" } },
    { type: "component", name: "Link", props: { href: { bind: "url" } } },
    element({ style: [["color", { bind: "color" }]] }),
    element({ style: "background:url('javascript:alert(1)')" }),
    element({ style: [["color;display", "red"]] }),
    { type: "component", name: "Email", props: { style: { bind: "color" } } },
    { type: "component", name: "Email", props: { dir: "sideways" } },
    {
      type: "component",
      name: "Link",
      props: { href: "https://example.test", children: { object: { label: "Bad" } } },
    },
    {
      type: "component",
      name: "Link",
      props: { href: "https://example.test", children: { bind: "object" } },
    },
    {
      type: "component",
      name: "Columns",
      children: [{ type: "component", name: "Column", props: { width: { bind: "object" } } }],
    },
  ])("rejects unsafe body IR with RenderError: %j", (body) => {
    expect(() =>
      render(
        artifact(body),
        {
          text: "<&>",
          url: "javascript:alert(1)",
          color: "red;display:none",
          object: { label: "Bad" },
        },
        { target: "web" },
      ),
    ).toThrow(RenderError);
  });

  it.each([
    { selector: "p{}body", style: [["color", "red"]] },
    { selector: "</style><script>bad()</script>", style: [] },
    { at: 'import "https://example.test/x.css"' },
    { selector: "p", style: [["color", "red;display:none"]] },
    { at: "font-face", style: [["src", 'url("javascript:alert(1)")']] },
    { selector: "p", style: [["background", 'u\\72l("javascript:alert(1)")']] },
    { selector: "p", style: [["background", 'url("javascript:bad"']] },
  ])("rejects CSS structure and URL injection with RenderError: %j", (rule) => {
    expect(() => render(artifact(element(), { rules: [rule] }), {}, { target: "web" })).toThrow(
      RenderError,
    );
  });

  it("escapes text and attributes and moves checked dynamic styles into head hints", () => {
    const page = render(
      artifact({
        type: "inline",
        tag: "a",
        attrs: { href: { bind: "url" }, title: { bind: "text" } },
        style: [["color", { bind: "color" }]],
        children: [{ bind: "text" }],
      }),
      { url: 'https://example.test/?x="&y=2', text: '<&"', color: "#123456" },
      { target: "web" },
    );
    expect(page.html).toContain('href="https://example.test/?x=&quot;&amp;y=2"');
    expect(page.html).toContain('title="&lt;&amp;&quot;"');
    expect(page.html).toContain('&lt;&amp;"</a>');
    expect(page.html).not.toContain(" style=");
    expect(page.headHints.styles).toContain("color:#123456");
  });

  it("bounds malformed, cyclic and oversized artifacts and dynamic iterations", () => {
    const cyclic = { type: "block", tag: "p", children: [] as unknown[] };
    cyclic.children.push(cyclic);
    expect(() => render(artifact(cyclic), {}, { target: "web" })).toThrow(RenderError);
    const css = { at: "media screen", children: [] as unknown[] };
    css.children.push(css);
    expect(() => render(artifact(element(), { rules: [css] }), {}, { target: "web" })).toThrow(
      RenderError,
    );
    expect(() =>
      render(
        artifact(element(), { rules: Array(10_001).fill({ selector: "p" }) }),
        {},
        { target: "web" },
      ),
    ).toThrow(RenderError);
    expect(() =>
      render(
        artifact({ each: { bind: "items" }, as: "item", children: [element()] }),
        { items: Array(10_001).fill(1) },
        { target: "web" },
      ),
    ).toThrow(RenderError);
  });

  it("rejects forged plugin attributes and unsafe unsubscribe URLs", () => {
    const body = { type: "component", name: "BrandFooter", brand: { slug: "brand" } };
    for (const plugin of [
      { noTrackAttribute: 'data-x onclick="bad()"' },
      { unsubscribeUrlPlaceholder: "javascript:bad()" },
    ]) {
      const brandPlugin = {
        specifier: "test:brand",
        footerAttribute: "data-test-footer",
        unsubscribeRowAttribute: "data-test-row",
        noTrackAttribute: "data-test-no-track",
        unsubscribeUrlPlaceholder: "{{test.unsubscribe}}",
        ...plugin,
      } as BrandPlugin;
      expect(() => render(artifact(body), {}, { target: "web", brandPlugin })).toThrow(RenderError);
    }
  });

  it("keeps plain-message targets separate and removes the channel option", () => {
    const sms: CompiledTemplate = { sml: 2, template: "sms", schema: {}, sms: { body: ["Text"] } };
    expect(render(sms, {}, { target: "sms" }).text).toBe("Text");
    expect(() => render(sms, {}, { target: "web" })).toThrow(RenderError);
    expect(() => render(artifact(element()), {}, { target: "sms" })).toThrow(RenderError);
    // @ts-expect-error Render options name the lowering target, with no channel compatibility alias.
    expect(() => render(artifact(element()), {}, { channel: "email" })).toThrow(RenderError);
  });
});
