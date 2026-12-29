import { describe, expect, it } from "@effect/vitest";

import { compileIssue } from "../src/issue";
import { render as renderTemplate } from "../src/render-template";
import { compileTemplate } from "../src/sml/compile";
import type { CompileResult } from "../src/sml/compile-result";
import { compiledTemplate } from "./support/compiled-template";

// The design layer through the compiler: the default theme every project compiles beneath its own
// CSS, the dark-mode classes the cascade generates, and the primitives' defaults, which an issue
// reaches through its component tags.

const ENTRY = "templates/design-layer/email.html";
const EXAMPLES = {
  standard: { vip: true, plain: false },
  plain: { vip: false, plain: true },
};

const built = (compiled: CompileResult) => ({
  compiled,
  failures: compiled.diagnostics.filter((item) => item.severity === "error"),
  render: (fixture: keyof typeof EXAMPLES = "standard") =>
    renderTemplate(compiled.template!, compiled.fixtures[fixture] ?? {}, { target: "email" }).html,
});

const themed = (theme: string | undefined): Record<string, string> =>
  theme === undefined ? {} : { "theme.css": theme };

/** An HTML email with `body`. */
const build = async (body: string, theme?: string) =>
  built(
    await compileTemplate({
      files: {
        [ENTRY]: `<title>Design layer</title>\n${body}\n`,
        ...Object.fromEntries(
          Object.entries(EXAMPLES).map(([name, input]) => [
            `templates/design-layer/examples/${name}.json`,
            JSON.stringify(input),
          ]),
        ),
        ...themed(theme),
      },
      entry: ENTRY,
      assetBase: "https://assets.example",
    }),
  );

/** A Markdown issue in a bare layout. */
const buildIssue = async (body: string, theme?: string) =>
  built(
    await compileIssue({
      files: {
        "issue.md": `---\ntitle: Design layer\nslug: design-layer\ntopic: product\n---\n${body}\n`,
        "layout.html": "<!doctype html><html><body><issue-content></issue-content></body></html>",
        ...themed(theme),
      },
      entry: "issue.md",
      assetBase: "https://assets.example",
    }),
  );

const head = (html: string): string => /<head>[\s\S]*<\/head>/.exec(html)?.[0] ?? "";
const darkClassOf = (element: string): string => /sml-dark-[a-z0-9]+/.exec(element)?.[0] ?? "";
const darkRule = (html: string, name: string): string =>
  new RegExp(`\\.${name}\\{([^}]*)\\}`).exec(head(html))?.[1] ?? "";
const paragraph = (html: string, text: string): string =>
  new RegExp(`<p[^>]*>${text}</p>`).exec(html)?.[0] ?? "";

describe("email link decoration", () => {
  it.each([
    ["no-underline", "none", ""],
    ["underline", "underline", ""],
    ["line-through", "line-through", ""],
    ["overline", "overline", ""],
    [
      "no-underline decoration-red-500 decoration-dashed decoration-2",
      "none",
      ";text-decoration-color:#fb2c36;text-decoration-style:dashed;text-decoration-thickness:2px",
    ],
  ])(
    "inlines %s with a shorthand fallback before any decoration longhands",
    async (classes, line, other) => {
      const { compiled, failures, render } = await buildIssue(
        `<Link href="https://example.com" className="${classes}">Read</Link>`,
      );
      expect(failures).toEqual([]);
      expect(render()).toContain(`text-decoration:${line};text-decoration-line:${line}${other}"`);
      const web = renderTemplate(compiled.template!, {}, { target: "web" });
      expect(web.headHints.styles).toContain(
        `.${classes.split(" ")[0]}{text-decoration-line:${line}}`,
      );
    },
  );

  it("keeps an earlier decoration color on a native link", async () => {
    const { failures, render } = await build(
      `<a href="https://example.com" class="no-underline">Read</a>`,
      `@layer base { a { text-decoration-color: #00f; } }`,
    );
    expect(failures).toEqual([]);
    expect(render()).toContain(
      'text-decoration:none;text-decoration-color:#00f;text-decoration-line:none"',
    );
  });

  it("keeps an authored shorthand that overrides the utility", async () => {
    const { failures, render } = await build(
      `<a href="https://example.com" class="no-underline" style="text-decoration: underline dashed #f00">Read</a>`,
    );
    expect(failures).toEqual([]);
    expect(render()).toContain('text-decoration-line:none;text-decoration:underline dashed #f00"');
  });

  it("keeps an earlier all:inherit reset in cascade order", async () => {
    const { failures, render } = await build(
      `<a href="https://example.com" class="underline">Read</a>`,
      `@layer base { a { all: inherit; } }`,
    );
    expect(failures).toEqual([]);
    expect(render()).toContain(
      'text-decoration:underline;all:inherit;text-decoration-line:underline"',
    );
  });

  it("updates the line in a weaker shorthand while keeping its other components", async () => {
    const { failures, render } = await buildIssue(
      `<Link href="https://example.com" className="no-underline">Read</Link>`,
      `@layer components { .sml-link { text-decoration: underline dashed #f00 2px; } }`,
    );
    expect(failures).toEqual([]);
    expect(render()).toContain('text-decoration:none dashed #f00 2px;text-decoration-line:none"');
  });

  it("keeps companion longhands when the line changes in dark mode", async () => {
    const { failures, render } = await build(
      `<p><a href="https://example.com" class="[text-decoration-line:var(--line)] decoration-red-500 decoration-dashed decoration-2">Read</a></p>`,
      `:root { --line: overline; }
       @media (prefers-color-scheme: dark) { :root { --line: underline; } }`,
    );
    expect(failures).toEqual([]);
    const html = render();
    const link = /<a\b[^>]*>Read<\/a>/.exec(html)?.[0] ?? "";
    expect(link).toContain("text-decoration:overline;");
    expect(link).toContain("text-decoration-color:#fb2c36;");
    expect(link).toContain("text-decoration-style:dashed;");
    expect(link).toContain("text-decoration-thickness:2px");
    expect(darkRule(html, darkClassOf(link))).toBe("text-decoration-line:underline!important");
  });
});

describe("the default theme", () => {
  it("resolves the vocabulary's utilities with no theme.css", async () => {
    const { failures, render } = await build(
      `<p class="bg-background text-primary-foreground rounded font-heading">Hi</p>`,
    );
    expect(failures).toEqual([]);
    const text = paragraph(render(), "Hi");
    expect(text).toContain("background-color:#ffffff");
    expect(text).toContain("color:#fafafa");
    expect(text).toContain("border-radius:8px");
    expect(text).toMatch(/font-family:-apple-system/);
    expect(text).not.toContain("var(");
  });

  it("switches a project theme and its dark-mode block", async () => {
    const theme = `@theme { --color-primary: #e11d48; --radius: 2px; }
@media (prefers-color-scheme: dark) {
  @theme { --color-primary: #fb7185; }
}`;
    const { failures, render } = await build(
      `<p class="bg-primary text-primary-foreground rounded">Hi</p>`,
      theme,
    );
    expect(failures).toEqual([]);
    const html = render();
    const text = paragraph(html, "Hi");
    // The fill's text color is picked per mode from the fill the theme sets.
    expect(text).toContain("background-color:#e11d48");
    expect(text).toContain("color:#ffffff");
    expect(text).toContain("border-radius:2px");
    const rule = darkRule(html, darkClassOf(text));
    expect(rule).toContain("background-color:#fb7185!important");
    expect(rule).toContain("color:#000000!important");
  });
});

describe("dark classes through the static compiler", () => {
  it("gives each branch of a conditional class its own dark class and rule", async () => {
    const { failures, render } = await build(
      `<p data-if="vip" class="bg-primary">Hi</p><p data-if="plain" class="bg-card">Hi</p>`,
    );
    expect(failures).toEqual([]);
    const vip = render("standard");
    const plain = render("plain");
    const vipClass = darkClassOf(paragraph(vip, "Hi"));
    const plainClass = darkClassOf(paragraph(plain, "Hi"));
    expect(vipClass).not.toBe("");
    expect(plainClass).not.toBe("");
    expect(vipClass).not.toBe(plainClass);
    // The head carries both branches' rules, whichever one this input renders.
    expect(darkRule(vip, vipClass)).toBe("background-color:#fafafa!important");
    expect(darkRule(vip, plainClass)).toBe("background-color:#171717!important");
    expect(paragraph(vip, "Hi")).toContain("background-color:#171717");
    expect(paragraph(plain, "Hi")).toContain("background-color:#ffffff");
  });

  it("prints the generated block before an explicit dark: utility, which resolves at the dark value", async () => {
    const { failures, render } = await build(`<p class="bg-primary dark:bg-secondary">Hi</p>`);
    expect(failures).toEqual([]);
    const html = render();
    const styles = head(html);
    // Email names a utility under a media query by a class of its own.
    const own = /sml-at-[a-z0-9]+/.exec(paragraph(html, "Hi"))?.[0] ?? "";
    const generated = styles.indexOf("sml-dark-");
    const explicit = styles.indexOf(
      `@media (prefers-color-scheme:dark){.${own}{background-color:#262626!important}}`,
    );
    expect(generated).toBeGreaterThan(-1);
    expect(explicit).toBeGreaterThan(generated);
  });

  it("adds no dark class to an element whose colors the dark theme leaves alone", async () => {
    const { failures, render } = await build(`<p class="text-red-500">Hi</p>`);
    expect(failures).toEqual([]);
    expect(darkClassOf(paragraph(render(), "Hi"))).toBe("");
  });
});

describe("primitive defaults", () => {
  it("paints the page and sets the gutter on Email", async () => {
    const { failures, render } = await build("x");
    expect(failures).toEqual([]);
    const html = render();
    expect(html).toMatch(/<body[^>]*background-color:#ffffff/);
    expect(html).toMatch(/<table[^>]*bgcolor="#ffffff"[^>]*background-color:#ffffff/);
    expect(html).toMatch(
      /<td class="sml-email[^"]*" style="color:#0a0a0a;font-family:[^"]*padding-left:16px;padding-right:16px"/,
    );
    // The page background and text color switch in dark mode.
    expect(head(html)).toMatch(/background-color:#0a0a0a!important/);
    expect(head(html)).toMatch(/color:#fafafa!important/);
  });

  it("takes an explicit backgroundColor and gutter inline", () => {
    const { template, inputs } = compiledTemplate("email-page-props");
    const { html } = renderTemplate(template, inputs.vip, { target: "email" });
    expect(html).toMatch(/<body[^>]*background-color:#fafafa/);
    expect(html).toContain('bgcolor="#fafafa"');
    expect(html).toContain("padding-left:24px;padding-right:24px");
    expect(html).not.toContain("padding-left:16px");
  });

  it("keeps a Section with a pixel width fluid below it", async () => {
    const { failures, render } = await buildIssue('<Section width="600">x</Section>');
    expect(failures).toEqual([]);
    expect(render()).toMatch(/width="600" style="width:100%;max-width:600px"/);
  });

  it('stacks columns by default and keeps the row with stack="false"', async () => {
    const stacking = await buildIssue("<Columns><Column>a</Column><Column>b</Column></Columns>");
    expect(stacking.failures).toEqual([]);
    const html = stacking.render();
    expect(html.match(/<td class="sml-stack">/g)).toHaveLength(2);
    expect(head(html)).toMatch(/@media only screen and \(max-width:\d+px\)\{\.sml-stack\{/);

    const row = await buildIssue(
      '<Columns stack="false"><Column>a</Column><Column>b</Column></Columns>',
    );
    expect(row.failures).toEqual([]);
    expect(row.render()).not.toContain('class="sml-stack"');
    expect(row.render()).toContain("<td>a</td><td>b</td>");
  });

  it("styles a Button, Divider and Link from the theme", async () => {
    const { failures, render } = await buildIssue(
      `<Button href="https://example.com" height="44">Go</Button>

<Divider />

<Link href="https://example.com">More</Link>`,
    );
    expect(failures).toEqual([]);
    const html = render();
    // Every variable is resolved, in the Outlook shape too.
    expect(html).not.toContain("var(");
    expect(html).toContain('fillcolor="#171717"');
    expect(html).toMatch(
      /<a class="sml-button[^"]*" href="https:\/\/example.com"[^>]*style="background-color:#171717;color:#fafafa;font-family:[^"]*border-radius:8px/,
    );
    expect(html).toMatch(/<td class="sml-divider[^"]*" style="border-top:1px solid #e5e5e5/);
    expect(html).toMatch(
      /<a class="sml-link[^"]*" href="https:\/\/example.com"[^>]*style="color:#171717;text-decoration:underline"/,
    );
  });

  it("lets explicit props override the Button and Divider defaults inline", async () => {
    const { failures, render } = await buildIssue(
      `<Button href="https://example.com" height="44" backgroundColor="#e11d48" color="#ffffff" fontFamily="Georgia, serif" borderRadius="4">Go</Button>

<Divider color="#cccccc" thickness="3" />`,
    );
    expect(failures).toEqual([]);
    const html = render();
    expect(html).toContain("background-color:#e11d48;color:#ffffff;border-radius:4px");
    expect(html).toContain("font-family:Georgia, serif");
    expect(html).toContain("border-top:3px solid #cccccc");
    // The Outlook shape draws the same colors.
    expect(html).toContain('fillcolor="#e11d48"');
  });

  it("lets an author class override a primitive's default", async () => {
    const { failures, render } = await buildIssue(
      '<Button href="https://example.com" height="44" className="bg-accent">Go</Button>',
    );
    expect(failures).toEqual([]);
    const anchor = /<a class="sml-button[^>]*>/.exec(render())?.[0] ?? "";
    expect(anchor).toContain("background-color:#f5f5f5");
    expect(anchor).not.toContain("background-color:#171717");
  });
});
