import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import {
  applySourceReplacements,
  classNameEdit,
  editSmsChannel,
  editWhatsAppChannel,
  expressionReplacement,
  inspectSourceElement,
  literalReplacement,
  previewEmail,
  readSmsChannel,
  readWhatsAppChannel,
  structuralReplacements,
  type ChannelEditResult,
  type EmailElementSelection,
  type SmsEdit,
  type SourceElement,
  type SourceReplacement,
  type WhatsAppEdit,
} from "../src/edit";
import { render } from "../src/render";

const ENTRY = "templates/menu/email.html";
const DISH = "components/x-dish.html";

const lines = (...rows: readonly string[]): string => `${rows.join("\r\n")}\r\n`;

const SOURCE = lines(
  "<title>Menu &amp; more {{ ref }}</title>",
  '<h1 class="text-lg">Fish &amp; chips</h1>',
  "<p id='intro' title='Today&#39;s &lt;pick&gt;'>Served at noon &copy; 🎉</p>",
  '<x-dish data-bind-link="link" label="Soup"></x-dish>',
  "<p>{{ ref }}</p>",
  "<p>Ref: {{ ref }}</p>",
  "<div>",
  "  <p>one</p>",
  "  <p>two</p>",
  "</div>",
);
const COMPONENT = lines(
  "<div>",
  '  <a data-bind-href="props.link">{{ props.label }}</a>',
  "</div>",
);
const INPUT = { ref: "R1", other: "R2", link: "https://example.com/soup" };

const compile = async (source = SOURCE, component = COMPONENT) => {
  const result = await compileTemplate({
    files: {
      [ENTRY]: source,
      [DISH]: component,
      "templates/menu/examples/standard.json": JSON.stringify(INPUT),
    },
    entry: ENTRY,
    assetBase: "https://assets.example",
  });
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  return { template: result.template!, trace: result.trace! };
};

const preview = async (source = SOURCE) => {
  const { template, trace } = await compile(source);
  return previewEmail(template, INPUT, { trace });
};

const selectionOf = async (tag: string, at = 0): Promise<EmailElementSelection> => {
  const found = (await preview()).selections.filter(
    (selection) => selection.tag === tag && selection.origins.length > 0,
  )[at];
  if (found === undefined) throw new Error(`No <${tag}> selection`);
  return found;
};

/** The element written as `markup`, read from its file. */
const elementAt = (source: string, markup: string, file = ENTRY): SourceElement => {
  const offset = source.indexOf(markup);
  if (offset < 0) throw new Error(`No ${markup}`);
  const before = source.slice(0, offset).split("\n");
  const element = inspectSourceElement(source, file, {
    fileName: file,
    lineNumber: before.length,
    columnNumber: before.at(-1)!.length + 1,
  });
  if (element === null) throw new Error(`No element at ${markup}`);
  return element;
};

const fieldOf = (element: SourceElement, name: string) => {
  const field = element.properties.find((item) => item.name === name);
  if (field === undefined) throw new Error(`No ${name}`);
  return field;
};

const applied = (
  source: string,
  edits: readonly SourceReplacement[],
  file = ENTRY,
  entry = ENTRY,
): string => {
  const result = applySourceReplacements(source, edits, { profile: { entry, file } });
  if (!result.ok) throw new Error(result.reason);
  return result.source;
};

const loneLineFeed = /(?<!\r)\n/;

describe("inspecting a preview selection", () => {
  it("reads the component's element first, then the call site", async () => {
    const link = await selectionOf("a");
    expect(link.origins.map((origin) => origin.fileName)).toEqual([DISH, ENTRY]);

    const inner = inspectSourceElement(COMPONENT, DISH, link.origins[0]!)!;
    expect(inner).toMatchObject({ tag: "a", language: "html", structural: true });
    expect(COMPONENT.slice(inner.start, inner.end)).toBe(
      '<a data-bind-href="props.link">{{ props.label }}</a>',
    );
    const call = inspectSourceElement(SOURCE, ENTRY, link.origins[1]!)!;
    expect(call.tag).toBe("x-dish");
    expect(SOURCE.slice(call.start, call.end)).toBe(
      '<x-dish data-bind-link="link" label="Soup"></x-dish>',
    );
    expect(call.properties.map(({ name, kind, value }) => [name, kind, value])).toEqual([
      ["link", "binding", "link"],
      ["label", "literal", "Soup"],
    ]);
  });

  for (const newline of ["\n", "\r\n", "\r", "\u2028", "\u2029"])
    it(`resolves a compiled origin across ${JSON.stringify(newline)} line breaks`, async () => {
      const source = ["<title>T</title>", "<div>", "  <p>Hello</p>", "</div>"].join(newline);
      const { selections } = await preview(source);
      const paragraph = selections.find((selection) => selection.tag === "p")!;
      const element = inspectSourceElement(source, ENTRY, paragraph.origins[0]!)!;
      const edit = literalReplacement(source, fieldOf(element, "children"), "World")!;
      expect(applied(source, [edit])).toBe(source.replace(">Hello<", ">World<"));
    });

  it("returns null for an origin of another file", async () => {
    const link = await selectionOf("a");
    expect(inspectSourceElement(SOURCE, ENTRY, link.origins[0]!)).toBeNull();
  });

  it("reads decoded literals, classes and siblings", () => {
    const heading = elementAt(SOURCE, "<h1");
    expect(fieldOf(heading, "className")).toMatchObject({ kind: "literal", value: "text-lg" });
    expect(fieldOf(heading, "children")).toMatchObject({
      kind: "literal",
      value: "Fish & chips",
      syntax: "html-text",
    });
    expect(heading.previous).toBeNull();
    expect(SOURCE.slice(heading.next!.start, heading.next!.start + 2)).toBe("<p");
    expect(fieldOf(elementAt(SOURCE, "<p id"), "title").value).toBe("Today's <pick>");
  });
});

const HOSTILE = [
  "Tea & biscuits",
  "Tea &amp; <b>biscuits</b>",
  "Say \"hi\" & 'bye'",
  "{{ ref }} and }} {{",
  "&copy &#38; {",
] as const;

describe("literal edits", () => {
  for (const value of HOSTILE)
    it(`writes ${JSON.stringify(value)} as text over only its own bytes`, async () => {
      const heading = elementAt(SOURCE, "<h1");
      const field = fieldOf(heading, "children");
      const next = applied(SOURCE, [literalReplacement(SOURCE, field, value)!]);
      expect(next.startsWith(SOURCE.slice(0, field.start))).toBe(true);
      expect(next.endsWith(SOURCE.slice(field.end))).toBe(true);
      expect(next).not.toMatch(loneLineFeed);
      expect(fieldOf(elementAt(next, "<h1"), "children").value).toBe(value);
      const { template } = await compile(next);
      const rendered = render(template, INPUT, { target: "web" }).html;
      const inside = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(rendered)![1]!;
      expect(
        inside
          .replaceAll("&lt;", "<")
          .replaceAll("&gt;", ">")
          .replaceAll("&quot;", '"')
          .replaceAll("&#39;", "'")
          .replaceAll("&amp;", "&"),
      ).toBe(value);
    });

  for (const [name, markup, quote] of [
    ["a single-quoted", "<p id='intro' title='old'>x</p>", "'"],
    ["a double-quoted", '<p id="intro" title="old">x</p>', '"'],
    ["an unquoted", "<p id=intro title=old>x</p>", '"'],
  ] as const)
    it(`writes ${name} attribute without ending it early`, () => {
      const source = lines(markup);
      const value = `a "b" 'c' & <d> {{e}}`;
      const field = fieldOf(elementAt(source, "<p"), "title");
      const next = applied(source, [literalReplacement(source, field, value)!]);
      expect(next.startsWith(source.slice(0, field.start))).toBe(true);
      expect(next.endsWith(source.slice(field.end))).toBe(true);
      expect(next).toContain(`title=${quote}`);
      expect(fieldOf(elementAt(next, "<p"), "title")).toMatchObject({ kind: "literal", value });
    });

  it("refuses a stale replacement", () => {
    const field = fieldOf(elementAt(SOURCE, "<h1"), "children");
    const replacement = literalReplacement(SOURCE, field, "Pie")!;
    const moved = SOURCE.replace("Fish", "Cod!");
    expect(applySourceReplacements(moved, [replacement])).toMatchObject({ ok: false });
  });

  it("has no literal edit for a binding", () => {
    const bound = fieldOf(elementAt(SOURCE, "<p>{{ ref"), "children");
    expect(bound).toMatchObject({ kind: "binding", value: "ref" });
    expect(literalReplacement(SOURCE, bound, "x")).toBeNull();
  });

  it("has no literal edit for an attribute written in parts", () => {
    const source = '<a href="https://example.com/{{ ref }}">Open</a>';
    const href = fieldOf(elementAt(source, "<a"), "href");
    expect(href).toMatchObject({ kind: "computed", value: "https://example.com/{{ ref }}" });
    expect(literalReplacement(source, href, "https://example.com/b")).toBeNull();
  });

  it("edits the text around a placeholder, a comment or an element on its own", () => {
    const source = "<p>Hi {{ who }}, <!-- keep -->welcome <b>back</b> now</p>";
    const element = elementAt(source, "<p");
    expect(element.properties.map((item) => [item.name, item.value])).toEqual([
      ["text.0", "Hi"],
      ["text.2", ","],
      ["text.3", "welcome"],
      ["text.4", "now"],
    ]);
    const next = applied(source, [
      literalReplacement(source, fieldOf(element, "text.0"), "Hello")!,
      literalReplacement(source, fieldOf(element, "text.4"), "again")!,
    ]);
    expect(next).toBe("<p>Hello {{ who }}, <!-- keep -->welcome <b>back</b> again</p>");
  });
});

describe("text beside comments, entities and quotes", () => {
  const SOURCES = [
    "<p title='a &quot;b&quot;'>\n  <!-- one -->\n  Hi &amp; bye\n  <!-- two --></p>",
    "<p><!-- a -->Tea&nbsp;&copy; <b>x</b><!-- b --> and &lt;more&gt;<!-- c --></p>",
    "<p>{{ who }}<!-- a -->, <!-- b -->\u00A0you</p>",
    "<div>\r\n  one &#39;1&#39;<!-- a -->\r\n  <i>two</i>\r\n</div>",
  ];
  for (const source of SOURCES)
    it(`changes only the edited text of ${JSON.stringify(source)}`, () => {
      const element = elementAt(source, source.slice(0, 2));
      const fields = element.properties.filter((item) => item.syntax === "html-text");
      expect(fields.length).toBeGreaterThan(0);
      for (const field of fields) {
        expect(source.slice(field.start, field.end)).not.toContain("<!--");
        const next = applied(source, [literalReplacement(source, field, "New &amp; <text>")!]);
        expect(next).toBe(
          `${source.slice(0, field.start)}New &amp;amp; &lt;text>${source.slice(field.end)}`,
        );
      }
    });

  it("reads and writes a no-break space as part of the text", () => {
    const source = "<p>10&nbsp;kg  of fish</p>";
    const field = fieldOf(elementAt(source, "<p"), "children");
    expect(field.value).toBe("10\u00A0kg of fish");
    expect(applied(source, [literalReplacement(source, field, "10\u00A0kg of cod")!])).toBe(
      "<p>10&nbsp;kg of cod</p>",
    );
  });
});

describe("class edits", () => {
  it("adds none to a component's call, which only reads the props its file names", () => {
    const call = elementAt(SOURCE, "<x-dish");
    for (const operation of [
      { kind: "add", tokens: "font-bold" },
      { kind: "set", value: "font-bold" },
    ] as const)
      expect(classNameEdit(SOURCE, call, operation)).toEqual({
        ok: false,
        reason: expect.stringContaining("components/x-dish.html"),
      });
    expect(classNameEdit(SOURCE, call, { kind: "remove", tokens: "font-bold" })).toEqual({
      ok: true,
      edits: [],
    });
    // A prop the component does read is still edited at the call.
    const label = literalReplacement(SOURCE, fieldOf(call, "label"), "Broth")!;
    expect(applied(SOURCE, [label])).toBe(SOURCE.replace('"Soup"', '"Broth"'));
  });

  it("rewrites a written class list in place", () => {
    const heading = elementAt(SOURCE, "<h1");
    const result = classNameEdit(SOURCE, heading, { kind: "add", tokens: "font-bold" });
    if (!result.ok) throw new Error(result.reason);
    expect(applied(SOURCE, result.edits)).toBe(
      SOURCE.replace('class="text-lg"', 'class="text-lg font-bold"'),
    );
    const removed = classNameEdit(SOURCE, heading, { kind: "remove", tokens: "text-lg" });
    if (!removed.ok) throw new Error(removed.reason);
    expect(applied(SOURCE, removed.edits)).toBe(SOURCE.replace('class="text-lg"', 'class=""'));
  });

  it("replaces a written class list", () => {
    const heading = elementAt(SOURCE, "<h1");
    const result = classNameEdit(SOURCE, heading, { kind: "set", value: "text-xl" });
    if (!result.ok) throw new Error(result.reason);
    expect(applied(SOURCE, result.edits)).toBe(
      SOURCE.replace('class="text-lg"', 'class="text-xl"'),
    );
  });

  it("adds `class=` where there is none", () => {
    const source = lines("<p id='a'>x</p>");
    const result = classNameEdit(source, elementAt(source, "<p"), {
      kind: "set",
      value: " text-sm  font-bold ",
    });
    if (!result.ok) throw new Error(result.reason);
    expect(applied(source, result.edits)).toBe(lines(`<p class="text-sm font-bold" id='a'>x</p>`));
  });

  it("refuses a class list that reads the input", () => {
    const source = '<p class="a {{ tone }}">x</p>';
    expect(
      classNameEdit(source, elementAt(source, "<p"), { kind: "set", value: "b" }),
    ).toMatchObject({ ok: false });
  });
});

describe("binding edits", () => {
  it("changes a style binding as an expression and preserves static CSS", () => {
    const source = '<title>Menu</title><p style="color:#000" data-bind-style-color="ink">Menu</p>';
    const field = fieldOf(elementAt(source, "<p"), "style-color");
    expect(literalReplacement(source, field, "red")).toBeNull();
    expect(applied(source, [expressionReplacement(source, field, "other")])).toBe(
      source.replace('"ink"', '"other"'),
    );
  });

  it("writes the new path into a data-bind attribute", () => {
    const field = fieldOf(elementAt(COMPONENT, "<a", DISH), "href");
    expect(field).toMatchObject({ kind: "binding", value: "props.link", syntax: "html-binding" });
    expect(literalReplacement(COMPONENT, field, "x")).toBeNull();
    const next = applied(COMPONENT, [expressionReplacement(COMPONENT, field, "props.url")], DISH);
    expect(next).toBe(COMPONENT.replace('"props.link"', '"props.url"'));
  });

  it("writes a new placeholder over a bound text", async () => {
    const field = fieldOf(elementAt(SOURCE, "<p>{{ ref"), "children");
    const next = applied(SOURCE, [expressionReplacement(SOURCE, field, "other")]);
    expect(next).toBe(SOURCE.replace("<p>{{ ref }}</p>", "<p>{{ other }}</p>"));
    const { template } = await compile(next);
    expect(render(template, INPUT, { target: "web" }).html).toContain(">R2</p>");
  });
});

describe("structural edits", () => {
  const block = lines("<div>", "  <p>one</p>", "  <p>two</p>", "</div>");

  it("swaps an element with its neighbour in either direction", () => {
    const swapped = lines("<div>", "  <p>two</p>", "  <p>one</p>", "</div>");
    for (const [markup, direction] of [
      ["<p>one", "after"],
      ["<p>two", "before"],
    ] as const) {
      const edits = structuralReplacements(block, elementAt(block, markup), {
        kind: "reorder",
        direction,
      })!;
      expect(applied(block, edits)).toBe(swapped);
    }
    expect(
      structuralReplacements(block, elementAt(block, "<p>one"), {
        kind: "reorder",
        direction: "before",
      }),
    ).toBeNull();
  });

  it("deletes an element with the line it alone occupies", () => {
    const edits = structuralReplacements(block, elementAt(block, "<p>one"), { kind: "delete" })!;
    expect(applied(block, edits)).toBe(lines("<div>", "  <p>two</p>", "</div>"));
  });

  it("duplicates an element on its own line with its indentation", () => {
    const source = block.replaceAll("\r\n", "\n");
    const edits = structuralReplacements(source, elementAt(source, "<p>one"), {
      kind: "duplicate",
    })!;
    expect(applied(source, edits)).toBe(
      "<div>\n  <p>one</p>\n  <p>one</p>\n  <p>two</p>\n</div>\n",
    );
  });

  it("duplicates with CRLF in a CRLF file", () => {
    const edits = structuralReplacements(block, elementAt(block, "<p>one"), {
      kind: "duplicate",
    })!;
    expect(applied(block, edits)).not.toMatch(loneLineFeed);
  });

  it("moves an element into another, and never into itself", () => {
    const source = lines("<div>", "  <p>one</p>", "</div>", "<section></section>");
    const div = elementAt(source, "<div");
    expect(
      structuralReplacements(source, div, {
        kind: "move",
        destination: elementAt(source, "<p>"),
      }),
    ).toBeNull();
    const edits = structuralReplacements(source, elementAt(source, "<p>"), {
      kind: "move",
      destination: elementAt(source, "<section"),
    })!;
    expect(applied(source, edits)).toBe(lines("<div>", "</div>", "<section><p>one</p></section>"));
  });

  it("has no structural edit for metadata", () => {
    const title = elementAt(SOURCE, "<title");
    expect(title.structural).toBe(false);
    expect(structuralReplacements(SOURCE, title, { kind: "delete" })).toBeNull();
  });
});

describe("applySourceReplacements on HTML", () => {
  const replace = (source: string, before: string, after: string): SourceReplacement => {
    const start = source.indexOf(before);
    return { start, end: start + before.length, before, after };
  };

  for (const [name, before, after] of [
    ["loses a closing tag", "Fish &amp; chips</h1>", "Fish &amp; chips"],
    ["opens a placeholder and does not close it", "Fish", "{{ Fish"],
    ["writes an expression", "Fish", "{{ a + b }}"],
    ["adds an event handler", "<h1 ", '<h1 onclick="x" '],
    ["adds an unsupported element", "Fish", "<video></video>"],
  ] as const)
    it(`refuses an edit that ${name}`, () => {
      const result = applySourceReplacements(SOURCE, [replace(SOURCE, before, after)], {
        profile: { entry: ENTRY },
      });
      expect(result).toMatchObject({ ok: false });
      expect(!result.ok && result.reason).toContain("does not compile");
    });

  it("refuses an edit that breaks a component's HTML", () => {
    const result = applySourceReplacements(COMPONENT, [replace(COMPONENT, "</div>", "</dvi>")], {
      profile: { entry: ENTRY, file: DISH },
    });
    expect(result).toMatchObject({ ok: false });
  });

  it("refuses a path no example has, and names the one that was meant", () => {
    const source = "<title>T</title>\n<p>{{ name }}</p>";
    const files = { "templates/menu/examples/standard.json": '{"name":"Ada","nickname":"A"}' };
    const read = (path: string) => {
      const start = source.indexOf("name");
      return applySourceReplacements(
        source,
        [{ start, end: start + 4, before: "name", after: path }],
        { profile: { entry: ENTRY, files } },
      );
    };
    expect(read("nmae")).toEqual({
      ok: false,
      reason: expect.stringContaining("Did you mean `name`?"),
    });
    expect(read("nickname")).toEqual({
      ok: true,
      source: source.replace("{{ name }}", "{{ nickname }}"),
    });
  });

  it("allows an edit of a file that already had a finding", () => {
    const source = "<title>T</title>\n<p>x</p>\n<span>open";
    const result = applySourceReplacements(source, [replace(source, "x", "y")], {
      profile: { entry: ENTRY },
    });
    expect(result).toEqual({ ok: true, source: source.replace(">x<", ">y<") });
  });
});

describe("an edit inside a component's call", () => {
  const HEADING = "components/shop-heading.html";
  const PANEL = "components/shop-panel.html";
  const source = [
    "<title>Welcome</title>",
    '<shop-heading copy="Welcome"></shop-heading>',
    "<shop-panel><p>Inside</p></shop-panel>",
    "<div><p>Outside</p></div>",
    "",
  ].join("\n");
  const COMPONENTS = {
    [HEADING]: "<h1>{{ props.copy }}</h1>\n",
    [PANEL]: "<section><slot></slot></section>\n",
  };
  const guards = {
    "with the components at hand": COMPONENTS,
    "without them": undefined,
  };
  const insertInto = (markup: string, added = "<p>New</p>") =>
    structuralReplacements(source, elementAt(source, markup), { kind: "insert", markup: added })!;
  const moveInto = (markup: string) =>
    structuralReplacements(source, elementAt(source, "<p>Outside</p>"), {
      kind: "move",
      destination: elementAt(source, markup),
    })!;
  const apply = (edits: readonly SourceReplacement[], files?: Readonly<Record<string, string>>) =>
    applySourceReplacements(source, edits, { profile: { entry: ENTRY, files } });

  for (const [name, files] of Object.entries(guards)) {
    it(`${name}, puts no content where the component takes none`, () => {
      for (const edits of [insertInto("<shop-heading"), moveInto("<shop-heading")]) {
        const result = apply(edits, files);
        expect(result).toMatchObject({ ok: false });
        expect(!result.ok && result.reason).toContain("shop-heading");
      }
    });

    it(`${name}, still fills a slot and an ordinary element, and changes a label`, () => {
      const label = fieldOf(elementAt(source, "<shop-heading"), "copy");
      for (const [edits, expected] of [
        [insertInto("<shop-panel>"), "<p>Inside</p><p>New</p></shop-panel>"],
        [moveInto("<shop-panel>"), "<p>Inside</p><p>Outside</p></shop-panel>"],
        [insertInto("<div>"), "<p>Outside</p><p>New</p></div>"],
        [[literalReplacement(source, label, "Hello")!], '<shop-heading copy="Hello">'],
      ] as const) {
        const result = apply(edits, files);
        expect(result.ok && result.source).toContain(expected);
      }
    });
  }

  it("names the file that would settle a call it cannot check", () => {
    const missing = insertInto("<div>", "<shop-badge></shop-badge>");
    const result = apply(missing, COMPONENTS);
    expect(!result.ok && result.reason).toContain("components/shop-badge.html");
    const badge = { "components/shop-badge.html": "<b>New</b>\n" };
    expect(apply(missing, { ...COMPONENTS, ...badge }).ok).toBe(true);
    expect(apply(insertInto("<div>", "<shop-heading></shop-heading>")).ok).toBe(false);
  });
});

describe("a file whose markup is damaged", () => {
  const DAMAGED = [
    '<title>T</title>\n<p>x</p>\n<p class="a>Lost</p>\n',
    "<title>T</title>\n<p>x</p>\n<!-- open\n<p>Lost</p>\n",
    '<title>T</title>\n<p>x</p>\n<b id="a>Lost</b> <b id="b">y</b>\n',
  ];
  const replace = (source: string, before: string, after: string): SourceReplacement => {
    const start = source.indexOf(before);
    return { start, end: start + before.length, before, after };
  };

  it("has no element to edit", () => {
    for (const source of DAMAGED)
      expect(
        inspectSourceElement(source, ENTRY, { fileName: ENTRY, lineNumber: 2, columnNumber: 1 }),
      ).toBeNull();
  });

  it("is not written to, unless the edit repairs it", () => {
    for (const source of DAMAGED)
      expect(
        applySourceReplacements(source, [replace(source, ">x<", ">y<")], {
          profile: { entry: ENTRY },
        }),
      ).toMatchObject({ ok: false });
    const [open] = DAMAGED;
    expect(applied(open!, [replace(open!, 'class="a>', 'class="a">')])).toBe(
      open!.replace('"a>', '"a">'),
    );
  });

  it("is never the result of an edit", () => {
    const source = '<title>T</title>\n<p class="a">x</p>\n<p class="b">y</p>\n';
    for (const after of ["<!-- x", "</", "<p", '<b id="', "<!foo>", "<style>"]) {
      const result = applySourceReplacements(source, [replace(source, "x", after)], {
        profile: { entry: ENTRY },
      });
      expect([after, result.ok]).toEqual([after, false]);
    }
    const binding = replace(source, "x", "{{ <!-- }}");
    expect(applySourceReplacements(source, [binding], { profile: { entry: ENTRY } })).toMatchObject(
      { ok: false },
    );
  });
});

// ── Channel forms ────────────────────────────────────────────────────────────

const SMS_FILE = "templates/menu/sms.txt";
const SMS = lines("Hi {{ name }},", "Table {{ table }} is ready. &amp;");

const WHATSAPP_FILE = "templates/menu/whatsapp.html";
const WHATSAPP = lines(
  '<wa-template language="en_US" category="utility">',
  "  <wa-header>Booking {{ ref }}</wa-header>",
  "  <wa-body>",
  "    Hi {{ name }},",
  "    your table &amp; chairs are ready.",
  "  </wa-body>",
  "  <wa-footer>Reply STOP to opt out</wa-footer>",
  '  <wa-url href="https://example.com/b/{{ ref }}">View</wa-url>',
  "  <wa-reply>Cancel</wa-reply>",
  '  <wa-phone number="+15550100123">Call</wa-phone>',
  "  <wa-copy-code>{{ code }}</wa-copy-code>",
  "</wa-template>",
);
const BARE = lines(
  '<wa-template language="en_US" category="utility">',
  "  <wa-body>Ready</wa-body>",
  "</wa-template>",
);

const unwrap = (source: string, file: string, result: ChannelEditResult): string => {
  if (!result.ok) throw new Error(result.reason);
  return applied(source, result.edits, file, file);
};

const reason = (result: ChannelEditResult): string => (result.ok ? "" : result.reason);

const compilesClean = async (file: string, source: string) => {
  const result = await compileTemplate({
    files: { [file]: source },
    entry: file,
    assetBase: "https://assets.example",
  });
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
};

const sms = (source: string, edit: SmsEdit): string =>
  unwrap(source, SMS_FILE, editSmsChannel(source, edit));

describe("sms.txt form", () => {
  it("reads editable text between locked placeholders, entities as written", () => {
    const form = readSmsChannel(SMS)!;
    expect(
      form.segments.map((segment) => (segment.kind === "text" ? segment.text : segment.summary)),
    ).toEqual(["Hi ", "{{ name }}", ",\nTable ", "{{ table }}", " is ready. &amp;"]);
    expect(form.variables).toEqual(["name", "table"]);
  });

  it("writes one segment, in the file's line endings, and keeps the rest", async () => {
    const next = sms(SMS, { kind: "text", segment: 2, text: "!\nYour <b> & table " });
    expect(next).toBe(SMS.replace(",\r\nTable ", "!\r\nYour <b> & table "));
    await compilesClean(SMS_FILE, next);
  });

  it("writes the first and the last segment", () => {
    expect(sms(SMS, { kind: "text", segment: 0, text: "Yo " })).toBe(SMS.replace("Hi ", "Yo "));
    expect(sms(SMS, { kind: "text", segment: 4, text: "." })).toBe(
      SMS.replace(" is ready. &amp;", "."),
    );
  });

  it("writes text beside a placeholder at the end, and into an empty file", () => {
    expect(sms("Code {{ code }}", { kind: "text", segment: 2, text: " now" })).toBe(
      "Code {{ code }} now",
    );
    expect(readSmsChannel("")!.segments).toHaveLength(1);
    expect(sms("", { kind: "text", segment: 0, text: "Hello" })).toBe("Hello");
  });

  it("makes no edit for unchanged text", () => {
    expect(editSmsChannel(SMS, { kind: "text", segment: 0, text: "Hi " })).toEqual({
      ok: true,
      edits: [],
    });
  });

  it("refuses braces and a segment that is not text", () => {
    expect(reason(editSmsChannel(SMS, { kind: "text", segment: 0, text: "{{ x }}" }))).toContain(
      "Source",
    );
    for (const segment of [1, 9])
      expect(editSmsChannel(SMS, { kind: "text", segment, text: "x" })).toMatchObject({
        ok: false,
      });
  });

  it("refuses a brace that would join the placeholder beside it", () => {
    expect(reason(editSmsChannel(SMS, { kind: "text", segment: 0, text: "Hi {" }))).toContain(
      "space",
    );
  });
});

const whatsapp = (source: string, edit: WhatsAppEdit): string => {
  const next = unwrap(source, WHATSAPP_FILE, editWhatsAppChannel(source, edit, WHATSAPP_FILE));
  expect(next).not.toMatch(loneLineFeed);
  return next;
};

const form = (source: string) => readWhatsAppChannel(source, WHATSAPP_FILE)!;

const texts = (segments: ReturnType<typeof form>["body"] | undefined) =>
  segments?.map((segment) => (segment.kind === "text" ? segment.text : segment.summary));

describe("whatsapp.html form", () => {
  it("reads every part of a CRLF file", () => {
    const read = form(WHATSAPP);
    expect(read.language).toEqual({ kind: "literal", value: "en_US" });
    expect(read.category).toEqual({ kind: "literal", value: "utility" });
    expect(texts(read.header)).toEqual(["Booking ", "{{ ref }}", ""]);
    expect(texts(read.body)).toEqual(["Hi ", "{{ name }}", ",\nyour table & chairs are ready."]);
    expect(texts(read.footer)).toEqual(["Reply STOP to opt out"]);
    expect(read.buttons).toMatchObject([
      { kind: "editable", type: "url", text: "View", url: { kind: "expression" } },
      { kind: "editable", type: "quick-reply", text: "Cancel", url: { kind: "absent" } },
      { kind: "editable", type: "phone", phone: { kind: "literal", value: "+15550100123" } },
      { kind: "locked", summary: "<wa-copy-code>{{ code }}</wa-copy-code>" },
    ]);
    expect(read.variables).toEqual(["code", "name", "ref"]);
  });

  it("has no form without a template or a body", () => {
    expect(readWhatsAppChannel("<p>x</p>", WHATSAPP_FILE)).toBeUndefined();
    expect(readWhatsAppChannel("<wa-template></wa-template>", WHATSAPP_FILE)).toBeUndefined();
    expect(
      editWhatsAppChannel("<p>x</p>", { kind: "buttonAdd", type: "url" }, WHATSAPP_FILE),
    ).toMatchObject({ ok: false });
  });

  it("has no form for a template with a part it would leave out", () => {
    const added = (markup: string) => BARE.replace("</wa-template>", `${markup}</wa-template>`);
    for (const source of [
      BARE.replace("<wa-body>", '<wa-header type="image" src="{{ photo }}"></wa-header><wa-body>'),
      added('<wa-flow flow="survey">Start</wa-flow>'),
      added("<wa-carousel></wa-carousel>"),
    ]) {
      expect(readWhatsAppChannel(source, WHATSAPP_FILE)).toBeUndefined();
      expect(
        editWhatsAppChannel(source, { kind: "buttonAdd", type: "url" }, WHATSAPP_FILE),
      ).toMatchObject({ ok: false });
    }
    expect(
      form(BARE.replace("<wa-body>", '<wa-header type="text">A</wa-header><wa-body>')),
    ).toBeDefined();
  });

  it("keeps a button's kind when another would drop what is written on it", () => {
    const source = BARE.replace(
      "</wa-body>",
      '</wa-body><wa-reply payload="{{ id }}">Cancel</wa-reply>',
    );
    expect(
      reason(
        editWhatsAppChannel(source, { kind: "buttonType", button: 0, type: "url" }, WHATSAPP_FILE),
      ),
    ).toContain("payload");
  });

  it("writes body lines at the body's indentation and encodes what HTML would read", async () => {
    const source = WHATSAPP.replace("  <wa-reply>Cancel</wa-reply>\r\n", "");
    const next = whatsapp(source, {
      kind: "text",
      part: "body",
      segment: 2,
      text: ",\nA <b> & {{x}}\nbye.",
    });
    expect(next).toBe(
      source.replace(
        ",\r\n    your table &amp; chairs are ready.",
        ",\r\n    A &lt;b> & &#123;&#123;x&#125;&#125;\r\n    bye.",
      ),
    );
    expect(texts(form(next).body)![2]).toBe(",\nA <b> & {{x}}\nbye.");
    await compilesClean(WHATSAPP_FILE, next);
  });

  it("writes the header and footer on one line", () => {
    expect(whatsapp(WHATSAPP, { kind: "text", part: "header", segment: 0, text: "Table " })).toBe(
      WHATSAPP.replace("Booking ", "Table "),
    );
    expect(
      whatsapp(WHATSAPP, { kind: "text", part: "footer", segment: 0, text: "Stop\nany time" }),
    ).toBe(WHATSAPP.replace("Reply STOP to opt out", "Stop any time"));
  });

  it("adds a missing header before the body and a footer after it", async () => {
    const headed = whatsapp(BARE, { kind: "text", part: "header", segment: 0, text: "News" });
    const both = whatsapp(headed, { kind: "text", part: "footer", segment: 0, text: "Bye" });
    expect(both).toBe(
      lines(
        '<wa-template language="en_US" category="utility">',
        "  <wa-header>News</wa-header>",
        "  <wa-body>Ready</wa-body>",
        "  <wa-footer>Bye</wa-footer>",
        "</wa-template>",
      ),
    );
    await compilesClean(WHATSAPP_FILE, both);
  });

  it("removes a footer that is emptied, with its line", () => {
    expect(whatsapp(WHATSAPP, { kind: "text", part: "footer", segment: 0, text: "" })).toBe(
      WHATSAPP.replace("  <wa-footer>Reply STOP to opt out</wa-footer>\r\n", ""),
    );
  });

  it("removes a header that is emptied, with its line", () => {
    const source = BARE.replace("  <wa-body>", "  <wa-header>News</wa-header>\r\n  <wa-body>");
    expect(whatsapp(source, { kind: "text", part: "header", segment: 0, text: "" })).toBe(BARE);
  });

  it("sets the language and the category", () => {
    expect(whatsapp(WHATSAPP, { kind: "attribute", name: "language", value: "pt_BR" })).toBe(
      WHATSAPP.replace("en_US", "pt_BR"),
    );
    expect(whatsapp(WHATSAPP, { kind: "attribute", name: "category", value: "marketing" })).toBe(
      WHATSAPP.replace('"utility"', '"marketing"'),
    );
  });

  it("adds an attribute that is missing", () => {
    const source = BARE.replace(' language="en_US"', "");
    const result = editWhatsAppChannel(
      source,
      { kind: "attribute", name: "language", value: "de" },
      WHATSAPP_FILE,
    );
    expect(unwrap(source, WHATSAPP_FILE, result)).toBe(
      source.replace("<wa-template", '<wa-template language="de"'),
    );
  });

  it("refuses an unknown category and a locked button", () => {
    const refusal = (edit: WhatsAppEdit) => editWhatsAppChannel(WHATSAPP, edit, WHATSAPP_FILE).ok;
    expect(refusal({ kind: "attribute", name: "category", value: "promo" })).toBe(false);
    expect(refusal({ kind: "buttonText", button: 3, text: "x" })).toBe(false);
    expect(refusal({ kind: "buttonType", button: 3, type: "quick-reply" })).toBe(false);
    expect(refusal({ kind: "buttonRemove", button: 4 })).toBe(false);
  });

  for (const [type, markup] of [
    ["quick-reply", "<wa-reply>Reply</wa-reply>"],
    ["url", '<wa-url href="https://example.com">Visit site</wa-url>'],
    ["phone", '<wa-phone number="+15555550100">Call us</wa-phone>'],
    ["copy-code", "<wa-copy-code>CODE</wa-copy-code>"],
  ] as const)
    it(`adds a ${type} button on its own line`, async () => {
      const next = whatsapp(BARE, { kind: "buttonAdd", type });
      expect(next).toBe(BARE.replace("</wa-body>\r\n", `</wa-body>\r\n  ${markup}\r\n`));
      await compilesClean(WHATSAPP_FILE, next);
    });

  it("edits a button's label, address and number", () => {
    expect(whatsapp(WHATSAPP, { kind: "buttonText", button: 1, text: "No <thanks>" })).toBe(
      WHATSAPP.replace(">Cancel<", ">No &lt;thanks><"),
    );
    const linked = whatsapp(BARE, { kind: "buttonAdd", type: "url" });
    expect(
      whatsapp(linked, {
        kind: "buttonAttribute",
        button: 0,
        name: "url",
        value: "https://example.com/a?b=1&c=2",
      }),
    ).toContain('href="https://example.com/a?b=1&amp;c=2"');
    expect(
      whatsapp(WHATSAPP, {
        kind: "buttonAttribute",
        button: 2,
        name: "phone",
        value: "+4930123456",
      }),
    ).toBe(WHATSAPP.replace("+15550100123", "+4930123456"));
    expect(
      editWhatsAppChannel(
        WHATSAPP,
        { kind: "buttonAttribute", button: 0, name: "url", value: "https://example.com" },
        WHATSAPP_FILE,
      ),
    ).toMatchObject({ ok: false });
  });

  it("changes a button's type and keeps its label", async () => {
    const next = whatsapp(WHATSAPP, { kind: "buttonType", button: 1, type: "url" });
    expect(next).toBe(
      WHATSAPP.replace(
        "<wa-reply>Cancel</wa-reply>",
        '<wa-url href="https://example.com">Cancel</wa-url>',
      ),
    );
    await compilesClean(WHATSAPP_FILE, next);
  });

  it("adds a button after the last one", () => {
    const next = whatsapp(WHATSAPP, { kind: "buttonAdd", type: "quick-reply" });
    expect(next).toBe(
      WHATSAPP.replace(
        "</wa-copy-code>\r\n",
        "</wa-copy-code>\r\n  <wa-reply>Reply</wa-reply>\r\n",
      ),
    );
  });

  it("removes a button with its line", () => {
    expect(whatsapp(WHATSAPP, { kind: "buttonRemove", button: 3 })).toBe(
      WHATSAPP.replace("  <wa-copy-code>{{ code }}</wa-copy-code>\r\n", ""),
    );
  });

  const body = (content: string): string =>
    BARE.replace("<wa-body>Ready</wa-body>", `<wa-body>${content}</wa-body>`);
  const deliver = async (source: string, input: unknown) => {
    const result = await compileTemplate({
      files: { [WHATSAPP_FILE]: source },
      entry: WHATSAPP_FILE,
      assetBase: "https://assets.example",
    });
    return render(result.template!, input, { target: "whatsapp" });
  };

  it("locks a comment and writes the text on either side of it", async () => {
    const source = body("<!-- approved --> Hi {{ name }}, <!-- keep --> shipped &amp; packed.");
    expect(texts(form(source).body)).toEqual([
      "",
      "<!-- approved -->",
      "Hi ",
      "{{ name }}",
      ", ",
      "<!-- keep -->",
      " shipped & packed.",
    ]);
    expect(form(source).body.map((segment) => segment.kind)).toEqual([
      "text",
      "locked",
      "text",
      "locked",
      "text",
      "locked",
      "text",
    ]);
    for (const [segment, before, text] of [
      [0, "", "Now: "],
      [2, "Hi ", "Dear "],
      [4, ", <", "; "],
      [6, " shipped &amp; packed.", " sent."],
    ] as const) {
      const next = whatsapp(source, { kind: "text", part: "body", segment, text });
      const expected =
        segment === 0
          ? source.replace("<!-- approved", "Now: <!-- approved")
          : source.replace(before, segment === 4 ? `${text}<` : text);
      expect(next).toBe(expected);
      await compilesClean(WHATSAPP_FILE, next);
    }
    const { body: sent } = await deliver(source, { name: "Ada" });
    expect(sent).toBe("Hi Ada,  shipped & packed.");
  });

  it("leaves the layout around a comment on its own line alone", async () => {
    const source = body(
      "\r\n    <!-- approved -->\r\n    Hi {{ name }}.\r\n    <!-- end -->\r\n  ",
    );
    expect(texts(form(source).body)).toEqual([
      "",
      "<!-- approved -->",
      "Hi ",
      "{{ name }}",
      ".",
      "<!-- end -->",
      "",
    ]);
    expect(whatsapp(source, { kind: "text", part: "body", segment: 2, text: "Dear\n" })).toBe(
      source.replace("Hi ", "Dear\r\n    "),
    );
    expect(whatsapp(source, { kind: "text", part: "body", segment: 4, text: "!" })).toBe(
      source.replace("}}.", "}}!"),
    );
    expect((await deliver(source, { name: "Ada" })).body).toBe("Hi Ada.");
  });

  it("locks an element or a malformed placeholder inside the text", () => {
    const source = body("a <b>bold</b> c {{ x + y }} d");
    expect(texts(form(source).body)).toEqual(["a ", "<b>bold</b>", " c ", "{{ x + y }}", " d"]);
    expect(whatsapp(source, { kind: "text", part: "body", segment: 2, text: " C " })).toBe(
      source.replace(" c ", " C "),
    );
  });

  it("keeps the comments of a header and a footer that are edited or emptied", async () => {
    const source = lines(
      '<wa-template language="en_US" category="utility">',
      "  <wa-header><!-- h -->News &lt;1&gt;</wa-header>",
      "  <wa-body>Ready</wa-body>",
      "  <wa-footer>Bye<!-- f --></wa-footer>",
      "</wa-template>",
    );
    expect(whatsapp(source, { kind: "text", part: "header", segment: 2, text: "Hey" })).toBe(
      source.replace("News &lt;1&gt;", "Hey"),
    );
    const bare = whatsapp(
      whatsapp(source, { kind: "text", part: "footer", segment: 0, text: "" }),
      { kind: "text", part: "header", segment: 2, text: "" },
    );
    expect(bare).toBe(source.replace("News &lt;1&gt;", "").replace("Bye", ""));
    await compilesClean(WHATSAPP_FILE, bare);
    expect(await deliver(bare, {})).toMatchObject({ body: "Ready" });
  });

  it("locks a button that holds a comment", () => {
    const source = WHATSAPP.replace(">Cancel<", "><!-- legal -->Cancel<");
    expect(form(source).buttons[1]).toEqual({
      kind: "locked",
      summary: "<wa-reply><!-- legal -->Cancel</wa-reply>",
    });
    for (const edit of [
      { kind: "buttonText", button: 1, text: "No" },
      { kind: "buttonType", button: 1, type: "url" },
    ] as const)
      expect(editWhatsAppChannel(source, edit, WHATSAPP_FILE)).toMatchObject({ ok: false });
  });

  it("keeps a label as it is written when the button's type changes", () => {
    const source = WHATSAPP.replace(">Cancel<", ">Yes &amp;&nbsp;no &#39;ok&#39;<").replace(
      "  <wa-copy-code>{{ code }}</wa-copy-code>\r\n",
      "",
    );
    expect(whatsapp(source, { kind: "buttonType", button: 1, type: "copy-code" })).toBe(
      source.replace(
        "<wa-reply>Yes &amp;&nbsp;no &#39;ok&#39;</wa-reply>",
        "<wa-copy-code>Yes &amp;&nbsp;no &#39;ok&#39;</wa-copy-code>",
      ),
    );
  });

  it("locks the malformed placeholder of an sms.txt", () => {
    const source = "Hi {{ a + b }} there";
    const { segments } = readSmsChannel(source)!;
    expect(texts(segments)).toEqual(["Hi ", "{{ a + b }}", " there"]);
    expect(sms(source, { kind: "text", segment: 2, text: " you" })).toBe("Hi {{ a + b }} you");
  });

  it("has no form and no edit for a damaged file", () => {
    for (const source of [
      `${BARE}<!-- open`,
      BARE.replace("Ready", 'Ready <b id="x>lost</b>'),
      BARE.replace('category="utility"', 'category="utility'),
    ]) {
      expect(readWhatsAppChannel(source, WHATSAPP_FILE)).toBeUndefined();
      for (const edit of [
        { kind: "text", part: "body", segment: 0, text: "x" },
        { kind: "buttonAdd", type: "url" },
        { kind: "attribute", name: "language", value: "de" },
      ] as const) {
        const result = editWhatsAppChannel(source, edit, WHATSAPP_FILE);
        expect(result.ok).toBe(false);
        expect(reason(result)).not.toBe("The WhatsApp template is not editable here.");
      }
    }
  });

  it("keeps a placeholder readable after text ending in a brace", () => {
    const next = whatsapp(WHATSAPP, { kind: "text", part: "body", segment: 0, text: "Hi {" });
    expect(form(next).variables).toContain("name");
  });
});

// ── Row identity ─────────────────────────────────────────────────────────────

const ROWS = "templates/rows/email.html";

const rowKeys = async (body: string, input: unknown, tag = "li") => {
  const result = await compileTemplate({
    files: {
      [ROWS]: `<title>Rows</title>\n${body}\n`,
      "components/x-rows.html":
        '<ul><li data-each="row in props.rows" data-key="row.id">{{ row.name }}</li></ul>\n',
    },
    entry: ROWS,
    assetBase: "https://assets.example",
  });
  const { html, selections } = previewEmail(result.template!, input, { trace: result.trace! });
  return selections
    .filter((selection) => selection.tag === tag)
    .map((selection) => ({
      // The text right after the element's opening tag names the row on screen.
      name: />([^<]*)</.exec(html.slice(selection.start))![1]!,
      key: selection.row?.key,
    }));
};

const LIST = '<ul><li data-each="row in rows" data-key="row.id">{{ row.name }}</li></ul>';
const ada = { id: "a", name: "Ada" };
const bea = { id: 2, name: "Bea" };

describe("preview row identity", () => {
  it("keeps each row's key when the input is reordered", async () => {
    const before = await rowKeys(LIST, { rows: [ada, bea] });
    const after = await rowKeys(LIST, { rows: [bea, ada] });
    expect(before.map((row) => row.name)).toEqual(["Ada", "Bea"]);
    expect(before.every((row) => row.key !== undefined)).toBe(true);
    expect(before[0]!.key).not.toBe(before[1]!.key);
    expect(after).toEqual([before[1], before[0]]);
  });

  it("names rows placed by a component", async () => {
    const rows = await rowKeys('<x-rows data-bind-rows="rows"></x-rows>', { rows: [ada, bea] });
    expect(rows).toEqual([
      { name: "Ada", key: '["a"]' },
      { name: "Bea", key: "[2]" },
    ]);
  });

  it("gives no key to rows that share one, and keeps the others", async () => {
    const rows = await rowKeys(LIST, { rows: [ada, { id: "a", name: "Twin" }, bea] });
    expect(rows.map((row) => row.key)).toEqual([undefined, undefined, "[2]"]);
  });

  it("gives no key to a row without one", async () => {
    const rows = await rowKeys(LIST, { rows: [{ name: "Nameless" }, ada] });
    expect(rows.map((row) => row.key)).toEqual([undefined, '["a"]']);
  });

  it("gives no key to a loop with no data-key", async () => {
    const rows = await rowKeys('<ul><li data-each="row in rows">{{ row.name }}</li></ul>', {
      rows: [ada],
    });
    expect(rows).toEqual([{ name: "Ada", key: undefined }]);
  });

  it("names a nested row by every row around it", async () => {
    const nested = [
      '<div data-each="group in groups" data-key="group.id">{{ group.id }}',
      '<ul><li data-each="row in group.rows" data-key="row.id">{{ row.name }}</li></ul></div>',
    ].join("\n");
    const rows = await rowKeys(nested, {
      groups: [
        { id: "g1", rows: [ada] },
        { id: "g2", rows: [ada] },
      ],
    });
    expect(rows.map((row) => row.key)).toEqual(['["g1","a"]', '["g2","a"]']);
  });
});
