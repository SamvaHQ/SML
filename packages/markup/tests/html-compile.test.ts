import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import { samvaBrandPlugin } from "../src/email/samva-brand-plugin";
import { render, RenderError } from "../src/render";

const ENTRY = "templates/note/email.html";
const EXAMPLE = "templates/note/examples/standard.json";
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const OTHER_PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9, 8, 7]);

type Files = Record<string, string | Uint8Array>;

const compile = (files: Files, entry = ENTRY) =>
  compileTemplate({ files, entry, assetBase: "https://assets.example" });

/** A note with one example; `extra` adds components, assets and stylesheets. */
const note = (body: string, example: unknown = {}, extra: Files = {}): Files => ({
  [ENTRY]: `<title>Note</title>\n${body}\n`,
  [EXAMPLE]: JSON.stringify(example),
  ...extra,
});

const usable = async (files: Files) => {
  const result = await compile(files);
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  expect(result.template).toBeDefined();
  return { ...result, template: result.template! };
};

const bodyOf = (html: string): string =>
  html.slice(html.indexOf("<body")).replace(/<!--[\s\S]*?-->/g, "");

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

/** The words a reader sees: tags add nothing, so a missing space stays missing. */
const wordsOf = (html: string): string =>
  html
    .replace(/<\/(?:p|h1|h2|li|div|td|tr|table|pre)>/g, " ")
    .replace(/<br\s*\/?>/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&[#a-z0-9]+;/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, " ")
    .trim();

/** The words of the delivered email and of the web page of one input. */
const rendered = async (files: Files, input: unknown) => {
  const { template } = await usable(files);
  return {
    email: render(template, input, { target: "email" }),
    web: render(template, input, { target: "web" }),
  };
};

const shown = async (files: Files, input: unknown): Promise<string> =>
  wordsOf((await rendered(files, input)).web.html);

describe("subject, preheader, body and text", () => {
  const files = note(
    "<p>Hello {{ pet.name }}, the vet is at {{ time }}.</p>",
    { pet: { name: "Miso" }, time: "noon" },
    {
      [ENTRY]: [
        "<title>",
        "  Visit for",
        "  {{ pet.name }}",
        "</title>",
        '<meta name="preheader" content="  At {{ time }}  today ">',
        "<p>Hello {{ pet.name }}, the vet is at {{ time }}.</p>",
      ].join("\n"),
    },
  );

  it("renders every part of the email from the input", async () => {
    const { email } = await rendered(files, { pet: { name: "Pebble" }, time: "9am" });
    expect(email.subject).toBe("Visit for Pebble");
    expect(email.preheader).toBe("At 9am today");
    expect(wordsOf(bodyOf(email.html))).toContain("Hello Pebble, the vet is at 9am.");
    expect(email.text).toContain("Hello Pebble, the vet is at 9am.");
  });

  it("names the template from its family and keeps the authored file as a source", async () => {
    const { template, fixtures } = await usable(files);
    expect(template.template).toBe("note-email");
    expect(template.sources?.[0]).toBe(ENTRY);
    expect(fixtures).toEqual({ standard: { pet: { name: "Miso" }, time: "noon" } });
  });
});

describe("hostile input", () => {
  const files = note(
    '<p data-bind-title="label">{{ words }}</p>\n<a data-bind-href="link">Open</a>',
    { label: "a", words: "b", link: "https://example.com/a" },
  );
  const hostile = "\"><script>alert(1)</script> & {{ words }} '";

  it("escapes text and attribute values", async () => {
    const { email, web } = await rendered(files, {
      label: hostile,
      words: hostile,
      link: 'https://example.com/?q="><img>',
    });
    for (const html of [email.html, web.html]) {
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("<img>");
      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(html).toContain('title="&quot;&gt;&lt;script&gt;');
    }
    expect(wordsOf(web.html)).toContain("{{ words }}");
  });

  for (const link of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x"])
    for (const target of ["email", "web"] as const)
      it(`refuses the destination ${link} in the ${target} render`, async () => {
        const { template } = await usable(files);
        expect(() => render(template, { label: "a", words: "b", link }, { target })).toThrow(
          RenderError,
        );
      });

  it("keeps a javascript: string from the input inside the path of a literal site", async () => {
    const { template } = await usable(
      note('<a href="https://example.com/t/{{ id }}">Open</a>', { id: "1" }),
    );
    const { html } = render(template, { id: "javascript:alert(1)" }, { target: "web" });
    expect(html).toContain('href="https://example.com/t/javascript:alert(1)"');
  });
});

describe("data-if", () => {
  const files = note('<p>Start</p>\n<p data-if="extra">Extra: {{ extra }}</p>', {
    extra: "gift",
  });

  it("shows the element when the field has a value", async () => {
    expect(await shown(files, { extra: "bow" })).toBe("Start Extra: bow");
  });

  for (const [name, input] of [
    ["absent", {}],
    ["null", { extra: null }],
    ["an empty string", { extra: "" }],
  ] as const)
    it(`hides the element when the field is ${name}`, async () => {
      expect(await shown(files, input)).toBe("Start");
    });
});

describe("data-each", () => {
  it("repeats in the order of the input, with a data-key per row", async () => {
    const files = note(
      '<ul><li data-each="toy in toys" data-key="toy.sku">{{ toy.label }}</li></ul>',
      { toys: [{ sku: "a", label: "Ball" }] },
    );
    const input = {
      toys: [
        { sku: "z", label: "Rope" },
        { sku: "a", label: "Ball" },
        { sku: "m", label: "Mouse" },
      ],
    };
    expect(await shown(files, input)).toBe("Rope Ball Mouse");
    const { template } = await usable(files);
    expect(JSON.stringify(template)).not.toContain("data-key");
  });

  it("nests loops over the rows of an outer row", async () => {
    const files = note(
      [
        "<ul>",
        '  <li data-each="room in rooms">',
        "    <b>{{ room.name }}:</b>",
        '    <p data-each="bed in room.beds">{{ bed.label }}</p>',
        "  </li>",
        "</ul>",
      ].join("\n"),
      { rooms: [{ name: "A", beds: [{ label: "1" }] }] },
    );
    const input = {
      rooms: [
        { name: "A", beds: [{ label: "1" }, { label: "2" }] },
        { name: "B", beds: [{ label: "3" }] },
      ],
    };
    expect((await shown(files, input)).replace(/\s/g, "")).toBe("A:12B:3");
  });

  for (const body of [
    '<p data-each="toy in toys">again</p>',
    '<p data-each="toy in toys">{{ who }}</p>',
  ])
    it(`repeats ${body}, which reads nothing of its row`, async () => {
      const files = note(body, { toys: ["a", "b"], who: "me" });
      const result = await compile(files);
      expect(result.diagnostics).toEqual([]);
      expect(result.template!.schema).toMatchObject({ properties: { toys: { type: "array" } } });
    });

  it("gives loops with the same row name their own variables", async () => {
    const files = note(
      [
        '<ul><li data-each="item in cats">{{ item.name }}</li></ul>',
        '<ul><li data-each="item in dogs">{{ item.name }}</li></ul>',
      ].join("\n"),
      { cats: [{ name: "c" }], dogs: [{ name: "d" }] },
    );
    expect(await shown(files, { cats: [{ name: "Miso" }], dogs: [{ name: "Rex" }] })).toBe(
      "Miso Rex",
    );
    const { template } = await usable(files);
    const serialized = JSON.stringify(template.email!.body);
    expect(serialized).toContain('"as":"$item"');
    expect(serialized).toContain('"as":"$item_2"');
  });

  it("keeps a slot's loop apart from a same-named loop inside the component", async () => {
    const files = note(
      [
        '<x-list data-bind-rows="outer">',
        '  <p data-each="row in inner">{{ row.v }}</p>',
        "</x-list>",
      ].join("\n"),
      { outer: [{ v: "o" }], inner: [{ v: "i" }] },
      {
        "components/x-list.html":
          '<div data-each="row in props.rows"><p>{{ row.v }}</p><slot></slot></div>\n',
      },
    );
    expect(await shown(files, { outer: [{ v: "1" }, { v: "2" }], inner: [{ v: "a" }] })).toBe(
      "1 a 2 a",
    );
  });

  it("lets slot content read the row of the caller's loop", async () => {
    const files = note(
      '<div data-each="pet in pets"><x-frame><b>{{ pet.name }}</b></x-frame></div>',
      { pets: [{ name: "Miso" }] },
      { "components/x-frame.html": "<p>[<slot></slot>]</p>\n" },
    );
    expect(await shown(files, { pets: [{ name: "A" }, { name: "B" }] })).toBe("[A] [B]");
  });
});

const BADGE = [
  '<p><a data-bind-href="props.trackHref">{{ props.label }}</a>',
  '<b data-if="props.loud">LOUD</b>',
  "<i>{{ props.note }}</i></p>",
  "",
].join("\n");

describe("component props", () => {
  const files = note(
    [
      '<x-badge label="Plain" data-bind-track-href="first" note="for {{ who }}" loud></x-badge>',
      '<x-badge data-bind-label="name" data-bind-track-href="second" note="n"></x-badge>',
    ].join("\n"),
    { first: "https://example.com/1", second: "https://example.com/2", who: "me", name: "x" },
    { "components/x-badge.html": BADGE },
  );
  const input = {
    first: "https://example.com/first",
    second: "https://example.com/second",
    who: "Miso",
    name: "Bound",
  };

  it("passes literal, bound, interpolated and valueless props, with kebab as camel", async () => {
    const { web } = await rendered(files, input);
    expect(wordsOf(web.html)).toBe("Plain LOUD for Miso Bound n");
    const hrefs = [...web.html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
    expect(hrefs).toEqual([input.first, input.second]);
  });

  it("reads slot content in the caller's scope", async () => {
    const slotted = note(
      '<x-box title="T">{{ secret }}</x-box>',
      { secret: "s" },
      { "components/x-box.html": "<div><b>{{ props.title }}</b> <slot></slot></div>\n" },
    );
    expect(await shown(slotted, { secret: "Treat" })).toBe("T Treat");
  });

  it("shows the slot's own content when the caller writes none", async () => {
    const fallback = note(
      "<x-box>\n  </x-box>",
      {},
      {
        "components/x-box.html": "<p><slot>Nothing here</slot></p>\n",
      },
    );
    expect(await shown(fallback, {})).toBe("Nothing here");
  });

  it("passes a prop on through a second component", async () => {
    const nested = note(
      '<x-outer data-bind-name="pet.name"></x-outer>',
      { pet: { name: "a" } },
      {
        "components/x-outer.html": '<x-inner data-bind-who="props.name"></x-inner>\n',
        "components/x-inner.html": "<p>Hi {{ props.who }}</p>\n",
      },
    );
    expect(await shown(nested, { pet: { name: "Pebble" } })).toBe("Hi Pebble");
  });
});

interface Refusal {
  readonly name: string;
  readonly files: Files;
  readonly code: string;
  /** The file the finding is in, and the characters it is about. */
  readonly file?: string;
  readonly slice: string;
  readonly message?: RegExp;
  readonly fix?: RegExp;
}

const CARD = "components/x-card.html";
const card = (entry: string, component: string): Files =>
  note(entry, { pet: "Miso", title: "t" }, { [CARD]: component });

const COMPONENT_REFUSALS: readonly Refusal[] = [
  {
    name: "a component reading the input",
    files: card("<x-card></x-card>", "<p>{{ pet }}</p>\n"),
    code: "component-scope",
    file: CARD,
    slice: "{{ pet }}",
    message: /reads only its props/,
  },
  {
    name: "an unknown prop, with the one that was meant",
    files: card('<x-card titl="Hi"></x-card>', "<p>{{ props.title }}</p>\n"),
    code: "unknown-prop",
    slice: 'titl="Hi"',
    fix: /Did you mean `title`/,
  },
  {
    name: "an unknown bound prop, with the one that was meant",
    files: card('<x-card data-bind-titl="title"></x-card>', "<p>{{ props.title }}</p>\n"),
    code: "unknown-prop",
    slice: 'data-bind-titl="title"',
    fix: /Did you mean `data-bind-title`/,
  },
  {
    name: "a missing prop at the invocation",
    files: card("<p>x</p>\n<x-card></x-card>", "<p>{{ props.title }}</p>\n"),
    code: "missing-prop",
    slice: "<x-card></x-card>",
    message: /needs `title`/,
  },
  {
    name: "a slot in the entry",
    files: note("<div><slot></slot></div>"),
    code: "invalid-slot",
    slice: "<slot></slot>",
  },
  {
    name: "a slot with an attribute",
    files: card("<x-card>a</x-card>", '<p><slot name="a"></slot></p>\n'),
    code: "invalid-slot",
    file: CARD,
    slice: 'name="a"',
  },
  {
    name: "a second slot",
    files: card("<x-card>a</x-card>", "<p><slot></slot></p><div><slot> </slot></div>\n"),
    code: "invalid-slot",
    file: CARD,
    slice: "<slot> </slot>",
    message: /two slots/,
  },
  {
    name: "content for a component with no slot",
    files: card("<x-card>lost</x-card>", "<p>fixed</p>\n"),
    code: "invalid-slot",
    slice: "<x-card>lost</x-card>",
    message: /no <slot>/,
  },
  {
    name: "an unknown component, with the one the entry also uses",
    files: card("<x-card></x-card><x-crad></x-crad>", "<p>fixed</p>\n"),
    code: "unknown-component",
    slice: "<x-crad>",
    fix: /Did you mean <x-card>/,
  },
  {
    name: "a component that contains itself",
    files: note(
      "<x-ping></x-ping>",
      {},
      {
        "components/x-ping.html": "<div><x-pong></x-pong></div>\n",
        "components/x-pong.html": "<div><x-ping></x-ping></div>\n",
      },
    ),
    code: "recursive-partial",
    file: "components/x-pong.html",
    slice: "<x-ping>",
    message: /contains itself/,
  },
];

const METADATA_REFUSALS: readonly Refusal[] = [
  {
    name: "two subjects",
    files: { [ENTRY]: "<title>A</title>\n<title>B</title>\n<p>x</p>" },
    code: "misplaced-metadata",
    slice: "<title>B</title>",
    message: /two subjects/,
  },
  {
    name: "two preheaders",
    files: note('<meta name="preheader" content="a">\n<meta name="preheader" content="b"><p>x</p>'),
    code: "misplaced-metadata",
    slice: '<meta name="preheader" content="b">',
    message: /two preheaders/,
  },
  {
    name: "another meta",
    files: note('<meta name="viewport" content="x">\n<p>x</p>'),
    code: "unsupported-head",
    slice: '<meta name="viewport" content="x">',
  },
  {
    name: "a preheader without content",
    files: note('<meta name="preheader">\n<p>x</p>'),
    code: "missing-attribute",
    slice: '<meta name="preheader">',
  },
  {
    name: "a link that names no stylesheet",
    files: note('<link rel="icon" href="./a.png">\n<p>x</p>'),
    code: "misplaced-metadata",
    slice: '<link rel="icon" href="./a.png">',
  },
  {
    name: "a stylesheet the project does not hold",
    files: note('<link rel="stylesheet" href="./nope.css">\n<p>x</p>'),
    code: "unresolved-asset",
    slice: 'href="./nope.css"',
  },
  {
    name: "an attribute a title does not take",
    files: { [ENTRY]: '<title lang="en">A</title>\n<p>x</p>' },
    code: "unsupported-attribute",
    slice: 'lang="en"',
  },
  {
    name: "no subject",
    files: { [ENTRY]: "<p>x</p>" },
    code: "missing-subject",
    slice: "",
  },
  {
    name: "an empty subject",
    files: { [ENTRY]: "<title>  </title>\n<p>x</p>" },
    code: "missing-subject",
    slice: "<title>  </title>",
  },
  {
    name: "metadata inside the content",
    files: note("<div><title>Late</title></div>"),
    code: "misplaced-metadata",
    slice: "<title>Late</title>",
  },
  {
    name: "an email with nothing to show",
    files: { [ENTRY]: "<title>A</title>\n" },
    code: "missing-body",
    slice: "<title>A</title>\n",
  },
];

const ELEMENT_REFUSALS: readonly Refusal[] = [
  {
    name: "a class that reads the input",
    files: note('<p class="a-{{ tone }}">x</p>', { tone: "b" }),
    code: "dynamic-class",
    slice: 'class="a-{{ tone }}"',
  },
  {
    name: "a bound class",
    files: note('<p data-bind-class="tone">x</p>', { tone: "b" }),
    code: "dynamic-class",
    slice: 'data-bind-class="tone"',
  },
  {
    name: "a style that reads the input",
    files: note('<p style="color: {{ tone }}">x</p>', { tone: "red" }),
    code: "invalid-style",
    slice: 'style="color: {{ tone }}"',
  },
  {
    name: "a style that is not declarations",
    files: note('<p style="color">x</p>'),
    code: "invalid-style",
    slice: 'style="color"',
  },
  {
    name: "an event handler",
    files: note('<p onclick="go()">x</p>'),
    code: "event-handler",
    slice: 'onclick="go()"',
  },
  {
    name: "a bound event handler",
    files: note('<p data-bind-onclick="code">x</p>', { code: "a" }),
    code: "event-handler",
    slice: 'data-bind-onclick="code"',
  },
  {
    name: "a reserved attribute",
    files: note('<p data-samva-instance="0">x</p>'),
    code: "reserved-attribute",
    slice: 'data-samva-instance="0"',
  },
  {
    name: "a script",
    files: note("<div><script>if (a < b) {}</script></div>"),
    code: "unsupported-element",
    slice: "<script>",
  },
  {
    name: "a style element inside the content",
    files: note("<div><style>p { color: red }</style><p>x</p></div>"),
    code: "unsupported-element",
    slice: "<style>",
    fix: /<head>/,
  },
  {
    name: "a document shell element",
    files: note("<div><body><p>x</p></body></div>"),
    code: "unsupported-element",
    slice: "<body>",
  },
  {
    name: "an attribute the element does not take",
    files: note('<p hreff="x">x</p>'),
    code: "unsupported-attribute",
    slice: 'hreff="x"',
  },
  {
    name: "an image with no alt",
    files: note('<img src="https://example.com/a.png">'),
    code: "missing-attribute",
    slice: '<img src="https://example.com/a.png">',
    message: /alt/,
  },
  {
    name: "a destination whose site comes from the input",
    files: note('<a href="https://{{ host }}/x">x</a>', { host: "a.example" }),
    code: "unsafe-url",
    slice: 'href="https://{{ host }}/x"',
  },
  {
    name: "data-key without data-each",
    files: note('<p data-key="row.id">x</p>'),
    code: "invalid-directive",
    slice: 'data-key="row.id"',
  },
  {
    name: "a data-key of another object",
    files: note('<p data-each="row in rows" data-key="other.id">{{ row }}</p>', { rows: ["a"] }),
    code: "invalid-directive",
    slice: 'data-key="other.id"',
  },
  {
    name: "a malformed data-each",
    files: note('<p data-each="rows">x</p>', { rows: ["a"] }),
    code: "invalid-directive",
    slice: 'data-each="rows"',
  },
  {
    name: "a nested loop reusing its row name",
    files: note(
      '<div data-each="row in rows">{{ row.id }}<p data-each="row in row.parts">x</p></div>',
      { rows: [{ id: "1", parts: ["a"] }] },
    ),
    code: "invalid-directive",
    slice: 'data-each="row in row.parts"',
  },
  {
    name: "a directive holding braces",
    files: note('<p data-if="{{ a }}">x</p>', { a: "1" }),
    code: "binding-syntax",
    slice: 'data-if="{{ a }}"',
  },
  {
    name: "a WhatsApp element",
    files: note("<wa-body>x</wa-body>"),
    code: "wrong-channel",
    slice: "<wa-body>",
  },
];

const ASSET_REFUSALS: readonly Refusal[] = [
  {
    name: "an image the project does not hold",
    files: note('<img src="./missing.png" alt="">'),
    code: "unresolved-asset",
    slice: 'src="./missing.png"',
    message: /templates\/note\/missing\.png/,
  },
  {
    name: "a path that leaves the project",
    files: note('<img src="../../../up.png" alt="">'),
    code: "unresolved-asset",
    slice: 'src="../../../up.png"',
    message: /leaves the project/,
  },
  {
    name: "an image a component names and does not have",
    files: card("<x-card></x-card>", '<img src="./gone.png" alt="">\n'),
    code: "unresolved-asset",
    file: CARD,
    slice: 'src="./gone.png"',
    message: /components\/gone\.png/,
  },
];

const table = (title: string, refusals: readonly Refusal[]) =>
  describe(title, () => {
    for (const refusal of refusals)
      it(`refuses ${refusal.name}`, async () => {
        const result = await compile(refusal.files);
        const errors = result.diagnostics.filter((item) => item.severity === "error");
        expect(errors.map((item) => item.code)).toEqual([refusal.code]);
        expect(result.template).toBeUndefined();
        const [finding] = errors;
        const file = refusal.file ?? ENTRY;
        const source = String(refusal.files[file]);
        expect(finding!.origins[0]!.fileName).toBe(file);
        expect(source.slice(finding!.span!.start, finding!.span!.end)).toBe(refusal.slice);
        const before = source.slice(0, finding!.span!.start).split("\n");
        expect(finding!.origins[0]).toMatchObject({
          lineNumber: before.length,
          columnNumber: before.at(-1)!.length + 1,
        });
        expect(finding!.message).not.toBe("");
        expect(finding!.fix ?? "").not.toBe("");
        if (refusal.message !== undefined) expect(finding!.message).toMatch(refusal.message);
        if (refusal.fix !== undefined) expect(finding!.fix).toMatch(refusal.fix);
      });
  });

table("component refusals", COMPONENT_REFUSALS);
table("metadata refusals", METADATA_REFUSALS);
table("element, class and style refusals", ELEMENT_REFUSALS);
table("asset refusals", ASSET_REFUSALS);

describe("findings through a component", () => {
  it("lists the invocations around a finding, innermost first", async () => {
    const result = await compile(
      note(
        "<x-outer></x-outer>",
        {},
        {
          "components/x-outer.html": "<div><x-inner></x-inner></div>\n",
          "components/x-inner.html": '<p onclick="x">x</p>\n',
        },
      ),
    );
    expect(result.diagnostics.map((item) => item.origins.map((origin) => origin.fileName))).toEqual(
      [["components/x-inner.html", "components/x-outer.html", ENTRY]],
    );
  });

  it("reports one authored mistake once however often the component is used", async () => {
    const result = await compile(
      note(
        "<x-bad></x-bad><x-bad></x-bad>",
        {},
        {
          "components/x-bad.html": '<p onclick="x">x</p>\n',
        },
      ),
    );
    expect(result.diagnostics.map((item) => item.code)).toEqual(["event-handler"]);
  });

  it("locates a javascript: destination at its attribute, with a fix", async () => {
    const source = note('<a href="javascript:alert(1)">x</a>');
    const result = await compile(source);
    expect(result.template).toBeUndefined();
    const [finding] = result.diagnostics;
    const entry = String(source[ENTRY]);
    expect(finding!.message).not.toBe("");
    expect(finding!.origins[0]!.fileName).toBe(ENTRY);
    expect(entry.slice(finding!.span!.start, finding!.span!.end)).toBe(
      'href="javascript:alert(1)"',
    );
  });

  it("gives a javascript: destination a fix", async () => {
    const result = await compile(note('<a href="javascript:alert(1)">x</a>'));
    expect(result.diagnostics[0]!.fix ?? "").not.toBe("");
  });
});

describe("damaged markup", () => {
  for (const [name, body, slice] of [
    [
      "a paragraph after an open quote",
      '<p>Hi</p>\n<p class="quiet>Not you? Contact support.</p>',
      '<p class="quiet>',
    ],
    ["the text of an open comment", "<p>Hi</p>\n<!-- note\n<p>Bye</p>", "<!-- note"],
    [
      "an image an open quote swallows",
      '<a href="https://example.com>one</a> <img src="https://example.com/a.png" alt="A">',
      'href="https://example.com>',
    ],
  ] as const)
    it(`refuses to lose ${name}, with one finding`, async () => {
      const files = note(body);
      const { template, diagnostics } = await compile(files);
      expect(template).toBeUndefined();
      expect(diagnostics.map((item) => [item.code, item.severity])).toEqual([
        ["html-structure", "error"],
      ]);
      const { start, end } = diagnostics[0]!.span!;
      expect(String(files[ENTRY]).slice(start, end)).toBe(slice);
    });

  it("refuses a damaged component at its own file", async () => {
    const result = await compile(card("<x-card></x-card>", '<p>a</p><p class="b>c</p>\n'));
    expect(result.template).toBeUndefined();
    expect(result.diagnostics.map((item) => [item.code, item.origins[0]!.fileName])).toEqual([
      ["html-structure", CARD],
    ]);
  });
});

describe("addresses written in parts", () => {
  const COMPONENT = "components/my-link.html";
  const link = (call: string, component: string): Files =>
    note(call, { id: "7", host: "h", url: "https://example.com/u" }, { [COMPONENT]: component });
  const hrefOf = async (call: string, component: string): Promise<string | undefined> => {
    const { web } = await rendered(link(call, component), { id: "a b", host: "evil.example" });
    return / href="([^"]*)"/.exec(web.html)?.[1];
  };
  const BASE = '<my-link base="https://example.com"></my-link>';

  it("joins a literal prop and the text around it", async () => {
    expect(await hrefOf(BASE, '<a href="{{ props.base }}/help">x</a>')).toBe(
      "https://example.com/help",
    );
    expect(await hrefOf(BASE, '<a href="{{ props.base }}/t/{{ props.base }}">x</a>')).toBe(
      "https://example.com/t/https://example.com",
    );
  });

  it("joins the literal site in front of a dynamic part", async () => {
    expect(
      await hrefOf(
        '<my-link base="https://example.com" data-bind-id="id"></my-link>',
        '<a href="{{ props.base }}/t/{{ props.id }}">x</a>',
      ),
    ).toBe("https://example.com/t/a b");
  });

  it("joins a prop that is itself written in parts, through placeholder and data-bind", async () => {
    for (const component of [
      '<a href="{{ props.base }}/x">x</a>',
      '<a href="{{ props.base }}{{ props.base }}">x</a>',
      '<a data-bind-href="props.base">x</a>',
    ])
      expect(
        await hrefOf('<my-link base="https://example.com/{{ id }}"></my-link>', component),
      ).toMatch(/^https:\/\/example\.com\/a b/);
  });

  for (const [name, call, component] of [
    ["a variable straight after the host", BASE, "{{ props.base }}{{ props.id }}"],
    ["a variable straight after a written host", BASE, "https://example.com{{ props.id }}"],
    ["a variable as the host", BASE, "https://{{ props.id }}/x"],
    [
      "a variable after an empty prop",
      '<my-link base=""></my-link>',
      "{{ props.base }}{{ props.id }}",
    ],
    ["a user name before the site", BASE, "{{ props.base }}@evil.example/{{ props.id }}"],
    ["a literal user name before the site", BASE, "{{ props.base }}@evil.example/x"],
    ["a backslash after the host", BASE, "{{ props.base }}\\@evil.example/{{ props.id }}"],
    ["a script in two parts", '<my-link base="java"></my-link>', "{{ props.base }}script:alert(1)"],
    ["a data address", '<my-link base="data:"></my-link>', "{{ props.base }}text/html,x"],
    [
      "a data address with a variable",
      '<my-link base="data:"></my-link>',
      "{{ props.base }}{{ props.id }}",
    ],
    ["plain http", '<my-link base="http"></my-link>', "{{ props.base }}://example.com/"],
    [
      "a site without a scheme",
      '<my-link base="/"></my-link>',
      "{{ props.base }}/evil.example/{{ props.id }}",
    ],
  ] as const)
    it(`refuses ${name}`, async () => {
      const files = link(
        call.replace("></my-link>", ' data-bind-id="id"></my-link>'),
        `<a href="${component}">{{ props.base }}{{ props.id }}</a>`,
      );
      const { template, diagnostics } = await compile(files);
      expect(template).toBeUndefined();
      expect(diagnostics.map((item) => item.code)).toEqual(["unsafe-url"]);
      expect(diagnostics[0]!.origins.map((origin) => origin.fileName)).toEqual([COMPONENT, ENTRY]);
    });

  it("refuses a literal site without a scheme and the unsubscribe placeholder", async () => {
    const codes = async (call: string, component: string) =>
      (await compile(link(call, component))).diagnostics.map((item) => item.code);
    expect(
      await codes('<my-link base="/"></my-link>', '<a href="{{ props.base }}/evil.example">x</a>'),
    ).toEqual(["unresolved-asset"]);
    const placeholder = samvaBrandPlugin.unsubscribeUrlPlaceholder;
    expect(
      await codes(
        `<my-link base="${placeholder.slice(0, 4)}"></my-link>`,
        `<a href="{{ props.base }}${placeholder.slice(4)}">x</a>`,
      ),
    ).toEqual(["reserved-url"]);
  });

  it("traces each part to where it was written", async () => {
    const files = link(BASE, '<a href="{{ props.base }}/help">x</a>');
    const { trace } = await usable(files);
    const parts = trace!.values.filter((value) => value.attribute === "href");
    expect(
      parts.map(({ source, text }) => [
        source.file,
        text,
        String(files[source.file]).slice(source.start, source.end),
      ]),
    ).toEqual([
      [ENTRY, "https://example.com", "https://example.com"],
      [COMPONENT, "/help", "/help"],
    ]);
  });
});

describe("unknown component suggestions", () => {
  it("suggests a component file the misspelling never reached", async () => {
    const result = await compile(card("<x-crad></x-crad>", "<p>fixed</p>\n"));
    expect(result.diagnostics[0]!.fix).toContain("<x-card>");
  });
});

describe("assets", () => {
  const assets: Files = {
    "assets/logo.png": PNG,
    "templates/note/hero.png": OTHER_PNG,
  };
  const sourcesOf = (html: string) =>
    [...html.matchAll(/ src="([^"]*)"/g)].map((match) => match[1]!);

  it("resolves a relative path from the file that wrote it", async () => {
    const files = note(
      '<x-logo></x-logo>\n<img src="./hero.png" alt="">',
      {},
      {
        ...assets,
        "components/x-logo.html": '<img src="../assets/logo.png" alt="">\n',
      },
    );
    const result = await usable(files);
    expect(result.assets.map((asset) => asset.path).toSorted()).toEqual([
      "assets/logo.png",
      "templates/note/hero.png",
    ]);
    const [logo, hero] = sourcesOf(render(result.template, {}, { target: "web" }).html);
    expect(logo).toMatch(/^https:\/\/assets\.example\/.*\.png$/);
    expect(hero).toMatch(/^https:\/\/assets\.example\/.*\.png$/);
    expect(logo).not.toBe(hero);
  });

  const art = (component: string): Files =>
    note(
      '<x-art art="./hero.png"></x-art>',
      {},
      {
        ...assets,
        "components/x-art.html": component,
      },
    );

  it("resolves a literal src passed as a bound prop from the caller", async () => {
    const result = await usable(art('<img data-bind-src="props.art" alt="">\n'));
    expect(result.assets.map((asset) => asset.path)).toEqual(["templates/note/hero.png"]);
  });

  it("keeps the caller's directory through a second component", async () => {
    const result = await usable(
      note(
        '<x-outer art="./hero.png"></x-outer>',
        {},
        {
          ...assets,
          "components/x-outer.html": '<x-inner data-bind-art="props.art"></x-inner>\n',
          "components/x-inner.html": '<img data-bind-src="props.art" alt="">\n',
        },
      ),
    );
    expect(result.assets.map((asset) => asset.path)).toEqual(["templates/note/hero.png"]);
  });

  it("resolves a literal src passed as a placeholder prop from the caller", async () => {
    const result = await compile(art('<img src="{{ props.art }}" alt="">\n'));
    expect(result.diagnostics).toEqual([]);
    expect(result.assets.map((asset) => asset.path)).toEqual(["templates/note/hero.png"]);
  });
});

describe("assets named in parts", () => {
  const picture = (call: string, component: string): Files =>
    note(
      call,
      {},
      {
        "templates/note/art/hero.png": PNG,
        "components/art/hero.png": OTHER_PNG,
        "components/x-pic.html": component,
      },
    );
  const pathsOf = async (files: Files) => (await usable(files)).assets.map((asset) => asset.path);

  it("resolves the path from the file its beginning is written in", async () => {
    expect(
      await pathsOf(
        picture('<x-pic dir="./art"></x-pic>', '<img src="{{ props.dir }}/hero.png" alt="">\n'),
      ),
    ).toEqual(["templates/note/art/hero.png"]);
    expect(
      await pathsOf(
        picture('<x-pic name="hero"></x-pic>', '<img src="./art/{{ props.name }}.png" alt="">\n'),
      ),
    ).toEqual(["components/art/hero.png"]);
  });

  it("keeps that file when the parts are joined on the way", async () => {
    const files = {
      ...picture('<x-frame name="hero"></x-frame>', '<img data-bind-src="props.art" alt="">\n'),
      "components/x-frame.html": '<x-pic art="./art/{{ props.name }}.png"></x-pic>\n',
    };
    expect(await pathsOf(files)).toEqual(["components/art/hero.png"]);
  });
});

describe("whitespace", () => {
  it("keeps the spaces around inline elements and drops the indentation", async () => {
    const files = note(
      [
        "<div>",
        "  <p>",
        "    Feed <b>the</b> <i>cat</i>",
        '    and <a href="https://example.com">then</a>.',
        "  </p>",
        "</div>",
      ].join("\n"),
    );
    const { web } = await rendered(files, {});
    expect(wordsOf(web.html)).toBe("Feed the cat and then.");
    expect(web.html).not.toMatch(/\n {2,}/);
    expect(web.html).toMatch(/>Feed </);
    expect(web.html).toMatch(/<\/a>\.<\/p>/);
  });

  for (const [name, markup] of [
    ["inside the hidden element", '<p>Hello <span data-if="vip">dear </span>friend</p>'],
    ["outside the hidden element", '<p>Hello <span data-if="vip">dear</span> friend</p>'],
    ["before the hidden element", '<p>Hello<span data-if="vip"> dear</span> friend</p>'],
  ] as const)
    it(`never loses the space when it sits ${name}`, async () => {
      const files = note(markup, { vip: "y" });
      expect(await shown(files, { vip: "y" })).toBe("Hello dear friend");
      expect(await shown(files, {})).toBe("Hello friend");
    });

  it("keeps the spaces between the rows of an inline loop", async () => {
    const files = note('<p>Pets: <span data-each="pet in pets">{{ pet }} </span>done</p>', {
      pets: ["a"],
    });
    expect(await shown(files, { pets: ["cat", "dog"] })).toBe("Pets: cat dog done");
    expect(await shown(files, { pets: [] })).toBe("Pets: done");
  });

  for (const [name, markup, expected] of [
    ["a shown data-if", '<p>Hello <span data-if="vip">dear</span></p>', "Hello dear"],
    ["a data-if reading the input", '<p>Hello <b data-if="vip">{{ vip }}</b></p>', "Hello y"],
    [
      "a placeholder and a data-if",
      '<p>{{ who }} <span data-if="vip">{{ vip }}</span></p>',
      "Jo y",
    ],
    [
      "an inline loop with trailing spaces",
      '<p><b>Pets:</b> <span data-each="pet in pets">{{ pet }} </span></p>',
      "Pets: cat dog",
    ],
  ] as const)
    it(`keeps the space before ${name} at the end of a block`, async () => {
      const files = note(markup, { vip: "y", who: "Jo", pets: ["cat"] });
      expect(await shown(files, { vip: "y", who: "Jo", pets: ["cat", "dog"] })).toBe(expected);
    });

  it("keeps the text of <pre>", async () => {
    const files = note("<pre>a   b\n    c</pre>");
    const { web } = await rendered(files, {});
    expect(web.html).toContain("a   b\n    c</pre>");
  });
});

describe("web and email", () => {
  it("carry the same words", async () => {
    const files = note(
      [
        "<h1>Walk day</h1>",
        "<p>Bring <b>{{ pet }}</b> &amp; a leash.</p>",
        '<ul><li data-each="stop in stops">{{ stop }}</li></ul>',
        '<p data-if="rain">Rain: {{ rain }}</p>',
        '<x-sign name="Jo"></x-sign>',
      ].join("\n"),
      { pet: "Miso", stops: ["park"], rain: "yes" },
      { "components/x-sign.html": "<p>From {{ props.name }}</p>\n" },
    );
    const { email, web } = await rendered(files, { pet: "Rex", stops: ["pond", "hill"] });
    const expected = "Walk day Bring Rex & a leash. pond hill From Jo";
    expect(wordsOf(web.html)).toBe(expected);
    expect(wordsOf(bodyOf(email.html))).toBe(expected);
  });
});
