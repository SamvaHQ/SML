import { describe, expect, it } from "@effect/vitest";

import { checkTemplate } from "../src/compiler";
import {
  applySourceReplacements,
  elementValues,
  fieldValues,
  inspectMarkdownNode,
  literalReplacement,
  previewEmail,
  valueReplacement,
} from "../src/edit";
import { compileIssue } from "../src/issue";
import { render } from "../src/render";
import { compileTemplate } from "../src/sml/compile";

const issue = (body: string, slug = "october") =>
  `---\ntitle: October news\nslug: ${slug}\ntopic: product\npreheader: This month\n---\n${body}\n`;
const CONTENT = "<issue-content></issue-content>";
const TITLE = "<issue-title></issue-title>";
const DATE = "<issue-date></issue-date>";
const layout = (body = CONTENT) =>
  `<!doctype html>
<html lang="en">
  <body>
    <div class="issue">${body}</div>
    <p class="after">After</p>
  </body>
</html>
`;
const DATED = issue("Hello").replace("preheader:", "date: 2026-10-28\npreheader:");

const compile = (body: string, shell = layout(), files: Readonly<Record<string, string>> = {}) =>
  compileIssue({
    entry: "issues/october.md",
    files: { "issues/october.md": issue(body), "layout.html": shell, ...files },
    assetBase: "",
    tailwind: { css: ".issue p { color: #123456; } .after { color: #654321; }" },
  });
const errors = (result: { readonly diagnostics: readonly { readonly severity: string }[] }) =>
  result.diagnostics.filter((item) => item.severity === "error");

describe("issue layout compilation", () => {
  it.each(["sms.txt", "sms.hi.txt", "whatsapp.html", "whatsapp.hi.html"])(
    "refuses %s as a newsletter layout before compiling the other channel",
    async (file) => {
      const path = `templates/news/${file}`;
      const entry = "issues/october.md";
      const result = await compileIssue({
        entry,
        files: {
          [entry]: issue("Do not lose this paragraph."),
          [path]: file.endsWith(".txt")
            ? "Shipment sent"
            : '<wa-template language="en_US" category="utility"><wa-body>Shipment sent</wa-body></wa-template>',
        },
        layout: path,
        assetBase: "",
      });
      expect(result.template).toBeUndefined();
      expect(result.frontmatter?.slug).toBe("october");
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          code: "issue-layout",
          severity: "error",
          origins: [expect.objectContaining({ fileName: path })],
        }),
      ]);
    },
  );

  it("inserts semantic nodes before styling and retains both source files", async () => {
    const result = await compile(
      '# Hello\n\nMarkdown prose\n\n<Button href="https://example.com" className="text-red-500">Read more</Button>',
    );
    expect(errors(result)).toEqual([]);
    const template = result.template!;
    expect(template.template).toBe("october");
    expect(template.sources).toEqual(["layout.html", "issues/october.md"]);
    expect(result.fixtures).toEqual({ standard: {} });
    const email = render(template, {}, { target: "email" });
    expect(email.subject).toBe("October news");
    expect(email.preheader).toBe("This month");
    expect(email.html).toContain("color:#123456");
    expect(email.html).toContain("color:#654321");
    expect(email.html).toContain("Read more");
    expect(email.html).not.toContain("issue-content");
    const web = render(template, {}, { target: "web" });
    expect(web.html).toContain("<h1");
    expect(web.html).toContain("Hello</h1>");
    expect(web.headHints.styles).toContain("text-red-500");
    expect(web.positions.some((position) => position.tag === "h1" && position.src?.[2] === 1)).toBe(
      true,
    );
    expect(web.positions.some((position) => position.tag === "p" && position.src?.[2] !== 1)).toBe(
      true,
    );
  });

  it("requires a title in email.html only when it is a standalone email", async () => {
    const path = "newsletter/email.html";
    const entry = "issues/october.md";
    const files = { [entry]: issue("First story"), [path]: layout() };
    const result = await compileIssue({ files, entry, layout: path, assetBase: "" });
    expect(errors(result)).toEqual([]);
    const email = render(result.template!, {}, { target: "email" });
    expect(email.subject).toBe("October news");
    expect(email.preheader).toBe("This month");
    expect(email.html).toContain("First story");

    const standalone = { ...files, [path]: "<p>First story</p>" };
    const compiled = await compileTemplate({ files: standalone, entry: path, assetBase: "" });
    expect(compiled.template).toBeUndefined();
    expect(compiled.diagnostics.map(({ code }) => code)).toContain("missing-subject");
    expect(checkTemplate(standalone, { entry: path }).map(({ code }) => code)).toContain(
      "missing-subject",
    );
  });

  it("names the issue by its frontmatter, whatever the layout calls itself", async () => {
    const shell = layout().replace(
      '<html lang="en">',
      '<html lang="en"><head><title>Layout</title><meta name="preheader" content="Layout preview" /></head>',
    );
    const result = await compile("Hello", shell);
    expect(errors(result)).toEqual([]);
    const email = render(result.template!, {}, { target: "email" });
    expect(email.subject).toBe("October news");
    expect(email.preheader).toBe("This month");
  });

  it("inlines escaped title and date text in email and web before styling", async () => {
    const result = await compileIssue({
      entry: "issues/october.md",
      files: {
        "issues/october.md": DATED.replace("October news", "News <&> {{ name }} 🦊"),
        "layout.html": layout(`<h1>${TITLE}</h1><p>${DATE}</p>${CONTENT}`),
      },
      assetBase: "",
      tailwind: { css: "h1 { color: #123456; }" },
    });
    expect(errors(result)).toEqual([]);
    expect(result.frontmatter?.date).toBe("2026-10-28");
    expect(result.template!.email!.subject).toBe("News <&> {{ name }} 🦊");
    for (const target of ["email", "web"] as const) {
      const rendered = render(
        result.template!,
        {},
        { target, locale: "fr-FR", timeZone: "America/Los_Angeles" },
      );
      expect(rendered.html).toContain("News &lt;&amp;&gt; {{ name }} 🦊</h1>");
      expect(rendered.html).toContain("Oct 28, 2026</p>");
      expect(rendered.html).not.toContain("issue-");
    }
    expect(render(result.template!, {}, { target: "email" }).html).toContain("color:#123456");
  });

  it("omits an absent date without omitting the title", async () => {
    const result = await compile(
      "Hello",
      layout(`<h1>${TITLE}</h1><p>Before${DATE}After</p>${CONTENT}`),
    );
    expect(errors(result)).toEqual([]);
    for (const target of ["email", "web"] as const) {
      const rendered = render(result.template!, {}, { target });
      expect(rendered.html).toContain("October news</h1>");
      expect(rendered.html).toContain("BeforeAfter</p>");
    }
  });

  it.each([
    [TITLE, "October news"],
    [DATE, "Oct 28, 2026"],
  ])("draws a button around %s as static text", async (tag, label) => {
    const result = await compileIssue({
      entry: "issue.md",
      files: {
        "issue.md": DATED,
        "layout.html": layout(
          `<a href="https://example.com" style="display:inline-block;padding:12px 20px;background-color:#123456;color:#ffffff">${tag}</a>${CONTENT}`,
        ),
      },
      assetBase: "",
      tailwind: false,
    });
    expect(errors(result)).toEqual([]);
    const email = render(result.template!, {}, { target: "email" });
    expect(email.html).toContain(`<span style="mso-text-raise:9pt">${label}</span>`);
  });

  it("writes the date by its literal format and locale at compile time", async () => {
    const result = await compileIssue({
      entry: "issue.md",
      files: {
        "issue.md": issue("Hello").replace("preheader:", "date: '2024-02-29'\npreheader:"),
        "layout.html": layout(
          `<p><issue-date format="long" locale="en-GB"></issue-date></p>${CONTENT}`,
        ),
      },
      assetBase: "",
      tailwind: false,
    });
    expect(errors(result)).toEqual([]);
    for (const target of ["email", "web"] as const)
      expect(render(result.template!, {}, { target }).html).toContain("29 February 2024</p>");
  });

  it.each([CONTENT, TITLE, DATE])("refuses %s outside an issue layout", async (tag) => {
    const result = await compileTemplate({
      files: {
        "templates/news/email.html": layout(tag).replace(
          '<html lang="en">',
          '<html lang="en"><head><title>News</title></head>',
        ),
      },
      entry: "templates/news/email.html",
      assetBase: "",
      tailwind: false,
    });
    expect(result.template).toBeUndefined();
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "issue-slot",
        origins: [expect.objectContaining({ fileName: "templates/news/email.html" })],
      }),
    );
  });

  it.each([
    ['<issue-title class="extra"></issue-title>', "unknown-prop"],
    ['<issue-date class="extra"></issue-date>', "unknown-prop"],
    ['<issue-date data-bind-format="show"></issue-date>', "unknown-prop"],
    ['<issue-date format="invalid"></issue-date>', "issue-slot"],
    ['<issue-date locale="invalid_locale"></issue-date>', "issue-slot"],
    ['<issue-date format="{{ show }}"></issue-date>', "issue-slot"],
    ["<issue-title>extra</issue-title>", "invalid-slot"],
    ["<issue-date>extra</issue-date>", "invalid-slot"],
    [`<div data-if="show">${TITLE}</div>`, "issue-slot"],
    [`<p data-if="show">${DATE}</p>`, "issue-slot"],
    [`<p data-each="item in items">${DATE}</p>`, "issue-slot"],
    ['<issue-title data-if="show"></issue-title>', "issue-slot"],
  ])("refuses the metadata tag %s even without a date", async (tag, code) => {
    const result = await compile("Hello", layout(`${tag}${CONTENT}`));
    expect(result.template).toBeUndefined();
    expect(result.diagnostics.map((item) => item.code)).toContain(code);
  });

  it.each([CONTENT, TITLE, DATE])("needs the closing tag of %s", async (tag) => {
    const name = /<([a-z-]+)/.exec(tag)![1]!;
    for (const written of [`<${name}>`, `<${name} />`]) {
      const result = await compile(
        "Hello",
        layout(`<p>${written}</p>${tag === CONTENT ? "" : CONTENT}`),
      );
      expect(result.template, written).toBeUndefined();
      expect(errors(result).length, written).toBeGreaterThan(0);
    }
  });

  it.each([
    ["<p>No slot</p>", "issue-slot"],
    [`${CONTENT}${CONTENT}`, "issue-slot"],
    ['<issue-content class="extra"></issue-content>', "unknown-prop"],
    ["<issue-content>extra</issue-content>", "invalid-slot"],
    [`<div data-if="show">${CONTENT}</div>`, "issue-slot"],
    [`<div data-each="item in items">${CONTENT}</div>`, "issue-slot"],
  ])("refuses malformed or non-singleton slot %s", async (body, code) => {
    const result = await compile("Hello", layout(body));
    expect(result.template).toBeUndefined();
    expect(result.diagnostics.map((item) => item.code)).toContain(code);
  });

  it.each([
    ["<div>Discarded</div>", `<issue-wrap>${CONTENT}</issue-wrap>`],
    ["<div><slot></slot><slot></slot></div>", `<issue-wrap>${CONTENT}</issue-wrap>`],
    [
      '<div data-if="props.show"><slot></slot></div>',
      `<issue-wrap data-bind-show="show">${CONTENT}</issue-wrap>`,
    ],
    [
      '<div data-each="item in props.items"><slot></slot></div>',
      `<issue-wrap data-bind-items="items">${CONTENT}</issue-wrap>`,
    ],
  ])("counts and places the slot after %s is expanded", async (component, body) => {
    const result = await compile("Hello", layout(body), {
      "components/issue-wrap.html": component,
    });
    expect(result.template).toBeUndefined();
    expect(errors(result).length).toBeGreaterThan(0);
  });

  it("takes the slot from a component's content and from a component itself", async () => {
    for (const [component, body] of [
      ["<div><slot></slot></div>", `<issue-wrap>${CONTENT}</issue-wrap>`],
      [`<div><h1>${TITLE}</h1>${CONTENT}</div>`, "<issue-wrap></issue-wrap>"],
    ] as const) {
      const result = await compile("Hello", layout(body), {
        "components/issue-wrap.html": component,
      });
      expect(errors(result)).toEqual([]);
      expect(render(result.template!, {}, { target: "email" }).html).toContain("Hello");
    }
  });

  it("reads the input of the examples beside the layout", async () => {
    const shell = layout(`<p>Hi {{ reader.name }}</p>${CONTENT}`);
    const result = await compile("Hello", shell, {
      "examples/standard.json": '{ "reader": { "name": "Ada" } }',
    });
    expect(errors(result)).toEqual([]);
    expect(Object.keys(result.fixtures)).toEqual(["standard"]);
    expect(
      render(result.template!, result.fixtures["standard"], { target: "email" }).html,
    ).toContain("Hi Ada");
  });

  it("traces the title, the preview text and the prose to the issue", async () => {
    const files = {
      "issues/october.md": DATED.replace("October news", '"October: news"'),
      "layout.html": layout(`<h1>${TITLE}</h1><p>${DATE}</p>${CONTENT}`),
    };
    const result = await compileIssue({
      entry: "issues/october.md",
      files,
      assetBase: "",
      tailwind: false,
    });
    expect(errors(result)).toEqual([]);
    const trace = result.trace!;
    const source = files["issues/october.md"];
    for (const [field, written] of [
      ["subject", '"October: news"'],
      ["preheader", "This month"],
    ] as const) {
      const [value] = fieldValues(trace, field);
      expect(value?.source.file).toBe("issues/october.md");
      expect(source.slice(value!.source.start, value!.source.end)).toBe(written);
      const edit = valueReplacement(source, value!, 'A "new" title: today')!;
      const changed = applySourceReplacements(source, [edit], {
        markdown: { file: "issues/october.md" },
      });
      expect(changed.ok).toBe(true);
      const again = await compileIssue({
        entry: "issues/october.md",
        files: { ...files, "issues/october.md": changed.ok ? changed.source : "" },
        assetBase: "",
        tailwind: false,
      });
      expect(again.template?.email?.[field]).toBe('A "new" title: today');
    }
    const preview = previewEmail(result.template!, {}, { trace });
    const heading = preview.selections.find((selection) => selection.tag === "h1")!;
    expect(elementValues(trace, heading, files)).toMatchObject([
      { field: "body", text: "October: news", source: { file: "issues/october.md" } },
    ]);
  });

  it("checks a layout on its own with a sample issue in it", () => {
    const check = (source: string) =>
      checkTemplate({ "layout.html": source }, { entry: "layout.html" });
    expect(check(layout(`<h1>${TITLE}</h1>${CONTENT}`))).toEqual([]);
    expect(check(layout(`${CONTENT}${CONTENT}`)).map(({ code }) => code)).toEqual(["issue-slot"]);
  });

  it("reports a missing layout and missing issue source", async () => {
    const result = await compileIssue({
      files: { "issues/october.md": issue("Hello") },
      entry: "issues/october.md",
      assetBase: "",
    });
    expect(result.template).toBeUndefined();
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["issue-layout"]);
    expect(
      (await compileIssue({ files: {}, entry: "issues/missing.md", assetBase: "" })).diagnostics[0]
        ?.code,
    ).toBe("markdown-syntax");
  });

  it.each([undefined, "layout.tsx"])(
    "says how to move a TSX layout, asked for %s",
    async (path) => {
      const result = await compileIssue({
        files: {
          "issues/october.md": issue("Hello"),
          "layout.tsx":
            'import { Email, IssueContent as Content } from "@samva/markup/email";\nexport default () => <Email><Content /></Email>;',
        },
        entry: "issues/october.md",
        layout: path,
        assetBase: "",
      });
      expect(result.template).toBeUndefined();
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          code: "legacy-tsx-template",
          severity: "error",
          origins: [expect.objectContaining({ fileName: "layout.tsx" })],
        }),
      ]);
    },
  );

  it.each([
    ["beside the missing layout.html", undefined, "layout.tsx", "layout.html"],
    ["as the layout", "layout.tsx", "layout.tsx", "layout.tsx"],
    ["beside a layout of its own", "shell/news.html", "shell/news.tsx", "shell/news.html"],
    ["as a layout of its own", "src/App.tsx", "src/App.tsx", "src/App.tsx"],
  ])("never says to convert an app's React file, %s", async (_, given, path, asked) => {
    const react =
      "export default function Layout({ children }) { return <main>{children}</main>; }";
    for (const source of [react, `import type { Brand } from "@samva/markup/brand";\n${react}`]) {
      const { template, diagnostics } = await compileIssue({
        files: { "issues/october.md": issue("Hello"), [path]: source },
        entry: "issues/october.md",
        layout: given,
        assetBase: "",
      });
      expect(template).toBeUndefined();
      expect(diagnostics).toEqual([
        expect.objectContaining({
          code: "issue-layout",
          origins: [expect.objectContaining({ fileName: asked })],
        }),
      ]);
      expect(diagnostics[0]).not.toHaveProperty("upgrade");
    }
  });
});

describe("Markdown source replacements", () => {
  it.each(["\n", "\r\n"])("round-trips prose with %j newlines and Unicode", (newline) => {
    const source = issue("# Hi 👋\n\nPlain prose").replaceAll("\n", newline);
    const target = inspectMarkdownNode(source, "issues/october.md", {
      fileName: "issues/october.md",
      lineNumber: 9,
      columnNumber: 1,
    })!;
    expect(target).not.toBeNull();
    const field = target.properties.find((item) => item.name === "children")!;
    expect(source.slice(field.start, field.end)).toBe("Plain prose");
    const replacement = literalReplacement(source, field, "Changed *literal* <text> {safe}")!;
    const result = applySourceReplacements(source, [replacement], {
      markdown: { file: "issues/october.md" },
    });
    expect(result.ok).toBe(true);
    expect(
      inspectMarkdownNode(result.ok ? result.source : "", "issues/october.md", {
        fileName: "issues/october.md",
        lineNumber: 9,
        columnNumber: 1,
      })?.properties[0]?.value,
    ).toBe("Changed *literal* <text> {safe}");
  });

  it.each(["Line one\nLine two", "    Indented", "First\n\nSecond"])(
    "preserves a selected prose node for %j",
    (value) => {
      const source = issue("# Before");
      const target = inspectMarkdownNode(source, "issues/october.md", {
        fileName: "issues/october.md",
        lineNumber: 7,
        columnNumber: 1,
      })!;
      const edit = literalReplacement(source, target.properties[0]!, value)!;
      const changed = applySourceReplacements(source, [edit], {
        markdown: { file: "issues/october.md" },
      });
      expect(changed.ok).toBe(true);
      if (changed.ok) {
        const selected = inspectMarkdownNode(changed.source, "issues/october.md", {
          fileName: "issues/october.md",
          lineNumber: 7,
          columnNumber: 1,
        });
        expect(selected?.properties[0]?.value).toBe(value);
        expect(changed.source.split("\n").length).toBe(source.split("\n").length);
      }
    },
  );

  it.each(["[label](https://example.com)", "[label][ref]\n\n[ref]: https://example.com"])(
    "keeps a link when its destination gains spaces",
    (body) => {
      const source = issue(body);
      const target = inspectMarkdownNode(source, "issues/october.md", {
        fileName: "issues/october.md",
        lineNumber: 7,
        columnNumber: 1,
      })!;
      const field = target.properties.find((property) => property.name === "href")!;
      const edit = literalReplacement(source, field, "https://example.com/a b")!;
      const changed = applySourceReplacements(source, [edit], {
        markdown: { file: "issues/october.md" },
      });
      expect(changed.ok).toBe(true);
      if (changed.ok)
        expect(
          inspectMarkdownNode(changed.source, "issues/october.md", {
            fileName: "issues/october.md",
            lineNumber: 7,
            columnNumber: 1,
          })?.properties.find((property) => property.name === "href")?.value,
        ).toBe("https://example.com/a b");
    },
  );

  it("round-trips escaped component props and refuses injected HTML", () => {
    const source = issue('<Button href="https://example.com">Read</Button>');
    const target = inspectMarkdownNode(source, "issues/october.md", {
      fileName: "issues/october.md",
      lineNumber: 7,
      columnNumber: 1,
    })!;
    const field = target.properties.find((item) => item.name === "href")!;
    const replacement = literalReplacement(source, field, "https://example.com/?a=1&b=2")!;
    const result = applySourceReplacements(source, [replacement], {
      markdown: { file: "issues/october.md" },
    });
    expect(result.ok).toBe(true);
    expect(result.ok && result.source).toContain("&amp;");
    expect(
      applySourceReplacements(
        source,
        [
          {
            start: source.length,
            end: source.length,
            before: "",
            after: "\n<script>alert(1)</script>",
          },
        ],
        { markdown: { file: "issues/october.md" } },
      ).ok,
    ).toBe(false);
    expect(
      applySourceReplacements(` ${source}`, [replacement], {
        markdown: { file: "issues/october.md" },
      }).ok,
    ).toBe(false);
  });
});
