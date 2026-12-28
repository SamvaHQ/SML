import { describe, expect, it } from "@effect/vitest";

import { checkTemplate, compileTemplate } from "../src/compiler";
import { render } from "../src/render";

const ENTRY = "templates/note/email.html";
type Files = Record<string, string | Uint8Array>;

const compile = (files: Files) =>
  compileTemplate({ files, entry: ENTRY, assetBase: "https://assets.example" });

const project = (entry: string, extra: Files = {}): Files => ({
  [ENTRY]: entry,
  "templates/note/examples/standard.json": '{"name":"Ada"}',
  ...extra,
});

const DOCUMENT = `<!DOCTYPE html>
<html lang="ar" dir="rtl" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>Hello {{ name }}</title>
  <meta name="preheader" content="For {{ name }}">
  <style>
    body { background-color: #f4f1ea; padding: 0; margin: 0 }
    body > .card { color: #123456 }
    @media (max-width: 600px) { body { padding: 8px } .card { color: #654321 } }
  </style>
</head>
<body class="wide" style="line-height: 1.5">
  <div class="card">Hello <b>{{ name }}</b></div>
</body>
</html>
`;

const FRAGMENT = `<title>Hello {{ name }}</title>
<meta name="preheader" content="For {{ name }}">
<div class="card">Hello <b>{{ name }}</b></div>
`;

const outputs = async (files: Files) => {
  const result = await compile(files);
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  const template = result.template!;
  return {
    ...result,
    template,
    email: render(template, { name: "Ada" }, { target: "email" }),
    web: render(template, { name: "Ada" }, { target: "web" }),
  };
};

const tagOf = (html: string, pattern: RegExp): string => pattern.exec(html)?.[0] ?? "";

describe("a whole HTML document", () => {
  it("compiles to one document that keeps its language, direction and styles", async () => {
    const { email, web, trace } = await outputs(project(DOCUMENT));
    for (const tag of [/<!doctype/gi, /<html\b/g, /<head\b/g, /<body\b/g, /<title\b/g])
      expect([String(tag), email.html.match(tag)?.length]).toEqual([String(tag), 1]);
    expect(tagOf(email.html, /<html[^>]*>/)).toMatch(/lang="ar" dir="rtl"/);
    expect(email.subject).toBe("Hello Ada");
    expect(email.preheader).toBe("For Ada");
    const cell = tagOf(email.html, /<td[^>]*class="sml-email[^>]*>/);
    expect(cell).toMatch(/background-color:#f4f1ea/);
    expect(cell).toMatch(/padding(?:-left)?:0/);
    expect(cell).toMatch(/line-height:1\.5/);
    expect(cell).toMatch(/class="sml-email wide/);
    expect(tagOf(email.html, /<div class="card"[^>]*>/)).toMatch(/color:#123456/);
    expect(email.html).toMatch(/@media[^{]*max-width:\s*600px[^{]*\{[^}]*\.sml-at-\w+\{/);
    expect(web.html).not.toMatch(/<(?:html|head|body|title|meta)\b/);
    expect(web.html).toMatch(/lang="ar"/);
    expect(JSON.stringify(web.headHints)).toMatch(/main:where\(\.sml-email\)/);
    expect(web.html).toMatch(/dir="rtl"/);
    const [root] = trace!.nodes;
    expect(DOCUMENT.slice(root!.source.start, root!.source.end)).toMatch(/^<body[\s\S]*<\/body>$/);
  });

  it("paints the whole page with the background of the body", async () => {
    const { email } = await outputs(project(DOCUMENT));
    expect(tagOf(email.html, /<body[^>]*>/)).toMatch(/background-color:#f4f1ea/);
    expect(tagOf(email.html, /<table[^>]*bgcolor[^>]*>/)).toMatch(/bgcolor="#f4f1ea"/);
  });

  it("says the same as the message written alone", async () => {
    const whole = await outputs(project(DOCUMENT));
    const alone = await outputs(project(FRAGMENT));
    expect(whole.email.text).toBe(alone.email.text);
    expect(whole.email.subject).toBe(alone.email.subject);
    expect(whole.template.schema).toEqual(alone.template.schema);
  });

  it("takes a head or a body without the html around it", async () => {
    const head = "<title>A</title><style>.x { color: #010203 }</style>";
    const page = await outputs(project(`<head>${head}</head><body><p class="x">Hi</p></body>`));
    const body = await outputs(project(`${head}<body><p class="x">Hi</p></body>`));
    expect(page.email.html).toMatch(/<p class="x" style="[^"]*color:#010203/);
    expect(body.email.html).toBe(page.email.html);
  });

  it("applies linked and written stylesheets in the order they appear", async () => {
    const files = project(
      `<head><title>A</title><link rel="stylesheet" href="./a.css"><style>.x{color:#000002}</style></head>
       <body><p class="x">Hi</p><my-note></my-note></body>`,
      {
        "templates/note/a.css": ".x{color:#000001}",
        "components/my-note.html":
          "<style>.x{color:#000003}.note{color:#000004}</style><p class='note'>Note</p>",
      },
    );
    const { email } = await outputs(files);
    expect(email.html).toMatch(/<p class="x" style="[^"]*color:#000002/);
    expect(email.html).toMatch(/<p class="note" style="[^"]*color:#000004/);
  });

  it("serves a font a style block names by its path from the entry", async () => {
    const { email, assets } = await outputs(
      project(
        `<head><title>A</title><style>
           @font-face { font-family: "Mark"; src: url("./mark.woff2") format("woff2") }
           p { font-family: Mark, sans-serif }
         </style></head><body><p>Hi</p></body>`,
        { "templates/note/mark.woff2": new Uint8Array([119, 79, 70, 50, 1]) },
      ),
    );
    expect(assets.map((asset) => asset.path)).toEqual(["templates/note/mark.woff2"]);
    expect(email.html).toContain(assets[0]!.fileName);
  });
});

const shell = (head: string, body = "<p>x</p>"): string =>
  `<!doctype html><html><head><title>A</title>${head}</head><body>${body}</body></html>`;

const REFUSED: readonly (readonly [name: string, source: string, code: string, slice: string])[] = [
  ["a script", shell("<script>go()</script>"), "unsupported-head", "<script>"],
  ["a base", shell('<base href="https://x.example/">'), "unsupported-head", "<base"],
  [
    "a refresh",
    shell('<meta http-equiv="refresh" content="0;url=https://x.example">'),
    "unsupported-head",
    "<meta http-equiv",
  ],
  [
    "a content security policy",
    shell('<meta http-equiv="Content-Security-Policy" content="default-src *">'),
    "unsupported-head",
    "<meta http-equiv",
  ],
  ["another charset", shell('<meta charset="latin1">'), "unsupported-head", "<meta charset"],
  [
    "a single color scheme",
    shell('<meta name="color-scheme" content="light">'),
    "unsupported-head",
    "<meta name",
  ],
  [
    "a web font service",
    shell('<link rel="stylesheet" href="https://fonts.example/css">'),
    "unsupported-head",
    'href="https://fonts',
  ],
  ["content in the head", shell("<p>x</p>"), "html-structure", "<p>"],
  [
    "content beside the body",
    "<html><title>A</title><p>a</p><body><p>b</p></body></html>",
    "html-structure",
    "<p>",
  ],
  [
    "content outside the html",
    "<html><title>A</title><body><p>b</p></body></html><p>a</p>",
    "html-structure",
    "<p>",
  ],
  [
    "two bodies",
    "<title>A</title><body><p>a</p></body><body><p>b</p></body>",
    "html-structure",
    "<body>",
  ],
  [
    "a body that reads the input",
    shell("").replace("<body>", '<body class="{{ name }}">'),
    "binding-syntax",
    'class="{{',
  ],
  [
    "a script on the body",
    shell("").replace("<body>", '<body onload="go()">'),
    "unsupported-attribute",
    "onload",
  ],
  ["a direction", shell("").replace("<html>", '<html dir="up">'), "html-structure", 'dir="up"'],
  ["CSS that does not parse", shell("<style>p { color red }</style>"), "css-parse-error", ""],
  [
    "CSS that reads the input",
    shell("<style>p { color: {{ name }} }</style>"),
    "binding-syntax",
    "{{ name }}",
  ],
  ["an import", shell('<style>@import "./a.css";</style>'), "css-import-unresolved", "@import"],
  [
    "a style for something else",
    shell('<style type="text/less">p{color:red}</style>'),
    "unsupported-attribute",
    "type=",
  ],
  ["a title in the body", shell("", "<title>B</title><p>x</p>"), "misplaced-metadata", "<title>B"],
];

describe("what a document cannot say in a message", () => {
  for (const [name, source, code, slice] of REFUSED)
    it(`refuses ${name} where it is written`, async () => {
      const { template, diagnostics } = await compile(project(source));
      expect(template).toBeUndefined();
      const finding = diagnostics.find((item) => item.code === code);
      expect(diagnostics.map((item) => item.code)).toContain(code);
      expect(source.slice(finding!.span!.start)).toMatch(
        new RegExp(`^${slice.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
      );
      expect(
        checkTemplate(project(source) as Record<string, string>, { entry: ENTRY }).map(
          (item) => item.code,
        ),
      ).toContain(code);
    });

  it("warns that page metadata is left behind, and compiles", async () => {
    const { diagnostics } = await outputs(
      project(shell('<meta name="format-detection" content="telephone=no">')),
    );
    expect(diagnostics).toMatchObject([{ code: "unsupported-head", severity: "warning" }]);
  });

  it("refuses a whole document as a component", async () => {
    const { template, diagnostics } = await compile(
      project("<title>A</title><my-note></my-note>", {
        "components/my-note.html": "<!doctype html><html><body><p>x</p></body></html>",
      }),
    );
    expect(template).toBeUndefined();
    expect(diagnostics.map((item) => item.code)).toEqual(["html-structure", "unsupported-element"]);
  });
});
