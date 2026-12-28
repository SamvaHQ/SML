import { describe, expect, it } from "@effect/vitest";

import {
  elementsOf,
  literalOf,
  parseHtml,
  type HtmlElement,
  type HtmlNode,
  type HtmlText,
} from "../src/html/parse";

const parse = (source: string) => parseHtml("card.html", source);

const elementAt = (nodes: readonly HtmlNode[], tag: string): HtmlElement => {
  const found = elementsOf(nodes).find((element) => element.tag === tag);
  if (found === undefined) throw new Error(`No <${tag}>`);
  return found;
};

const textsOf = (nodes: readonly HtmlNode[]): readonly HtmlText[] =>
  nodes.flatMap((node) => (node.kind === "text" ? [node] : textsOf(node.children)));

const slices = (source: string, range: { readonly start: number; readonly end: number }) =>
  source.slice(range.start, range.end);

const CRLF = [
  '<div title="Tom &amp; {{ pet.name }}">',
  "  <p data-note='🎉 party' nowrap>🎉 Hi &lt;{{ pet.name }}&gt; 👋🏽</p>",
  '  <img src="./a.png" alt="">',
  "</div>",
  "",
].join("\r\n");

describe("parseHtml offsets", () => {
  it("keeps exact ranges for elements with CRLF, emoji and entities around them", () => {
    const document = parse(CRLF);
    expect(document.findings).toEqual([]);
    const div = elementAt(document.children, "div");
    const p = elementAt(document.children, "p");
    const img = elementAt(document.children, "img");

    expect(slices(CRLF, div)).toBe(CRLF.trimEnd());
    expect(CRLF.slice(div.start, div.openEnd)).toBe('<div title="Tom &amp; {{ pet.name }}">');
    expect(slices(CRLF, p)).toBe(
      "<p data-note='🎉 party' nowrap>🎉 Hi &lt;{{ pet.name }}&gt; 👋🏽</p>",
    );
    expect(CRLF.slice(p.openEnd, p.contentEnd!)).toBe("🎉 Hi &lt;{{ pet.name }}&gt; 👋🏽");
    expect(slices(CRLF, img)).toBe('<img src="./a.png" alt="">');
    expect(img.contentEnd).toBeNull();
    expect(img.openEnd).toBe(img.end);
  });

  it("keeps exact ranges for attributes and the characters between their quotes", () => {
    const document = parse(CRLF);
    const [title] = elementAt(document.children, "div").attributes;
    expect(slices(CRLF, title!)).toBe('title="Tom &amp; {{ pet.name }}"');
    expect(CRLF.slice(title!.valueStart, title!.valueEnd)).toBe("Tom &amp; {{ pet.name }}");

    const [note, nowrap] = elementAt(document.children, "p").attributes;
    expect(slices(CRLF, note!)).toBe("data-note='🎉 party'");
    expect(CRLF.slice(note!.valueStart, note!.valueEnd)).toBe("🎉 party");
    expect(literalOf(note!)).toBe("🎉 party");
    expect(nowrap!.hasValue).toBe(false);
    expect(slices(CRLF, nowrap!)).toBe("nowrap");
  });

  it("keeps exact ranges for placeholders and decodes the text around them", () => {
    const document = parse(CRLF);
    const [title] = elementAt(document.children, "div").attributes;
    expect(title!.parts.map((part) => (part.kind === "text" ? part.text : part.path))).toEqual([
      "Tom & ",
      "pet.name",
    ]);
    expect(title!.parts.map((part) => slices(CRLF, part))).toEqual([
      "Tom &amp; ",
      "{{ pet.name }}",
    ]);
    expect(literalOf(title!)).toBeUndefined();

    const [text] = textsOf(elementAt(document.children, "p").children);
    expect(text!.parts.map((part) => (part.kind === "text" ? part.text : part.path))).toEqual([
      "🎉 Hi <",
      "pet.name",
      "> 👋🏽",
    ]);
    expect(text!.parts.map((part) => slices(CRLF, part))).toEqual([
      "🎉 Hi &lt;",
      "{{ pet.name }}",
      "&gt; 👋🏽",
    ]);
  });

  it("reports 1-based lines and columns in a CRLF file", () => {
    const document = parse(CRLF);
    const p = elementAt(document.children, "p");
    expect(document.at(p)).toMatchObject({ file: "card.html", line: 2, column: 3 });
    expect(document.at(elementAt(document.children, "img"))).toMatchObject({ line: 3, column: 3 });
  });

  it("normalizes CRLF in decoded text while the range covers the authored bytes", () => {
    const source = "<pre>one\r\ntwo &amp; three</pre>";
    const [text] = textsOf(parse(source).children);
    expect(text!.parts).toEqual([
      { kind: "text", text: "one\ntwo & three", start: 5, end: source.indexOf("</pre>") },
    ]);
  });

  it("reads a tag name and attribute names in lowercase", () => {
    const [element] = parse('<DIV Title="Aa">x</DIV>').children;
    expect(element).toMatchObject({ kind: "element", tag: "div" });
    expect((element as HtmlElement).attributes[0]).toMatchObject({ name: "title" });
  });

  it("leaves a comment out of the tree and keeps the offsets after it", () => {
    const source = "<!-- 🎈 note --><p>after</p>";
    const document = parse(source);
    expect(document.children).toHaveLength(1);
    expect(slices(source, document.children[0]!)).toBe("<p>after</p>");
  });
});

interface Refusal {
  readonly name: string;
  readonly source: string;
  readonly code: string;
  readonly slice: string;
  readonly message: RegExp;
}

const STRUCTURE: readonly Refusal[] = [
  {
    name: "an element closed by its parent",
    source: "<div><p>hi</div>",
    code: "html-structure",
    slice: "<p>",
    message: /never closed/,
  },
  {
    name: "an element open at the end of the file",
    source: '<section class="a">tail',
    code: "html-structure",
    slice: '<section class="a">',
    message: /never closed/,
  },
  {
    name: "a closing tag that closes nothing",
    source: "<p>hi</p></span>",
    code: "html-structure",
    slice: "</span>",
    message: /closes nothing/,
  },
  {
    name: "a closing tag for a void element",
    source: "<p>a</br>b</p>",
    code: "html-structure",
    slice: "</br>",
    message: /no closing tag/,
  },
  {
    name: "a self-closed element that is not void",
    source: "<p><span/>after</p>",
    code: "html-structure",
    slice: "<span/>",
    message: /ignores the slash/,
  },
  {
    name: "a doctype",
    source: "<!doctype html>\n<p>x</p>",
    code: "html-structure",
    slice: "<!doctype html>",
    message: /doctype/,
  },
];

describe("parseHtml structure findings", () => {
  for (const refusal of STRUCTURE)
    it(`refuses ${refusal.name} at its source`, () => {
      const { findings } = parse(refusal.source);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ code: refusal.code });
      expect(findings[0]!.message).toMatch(refusal.message);
      expect(findings[0]!.fix).not.toBe("");
      expect(slices(refusal.source, findings[0]!)).toBe(refusal.slice);
    });

  it("accepts a self-closed void element", () => {
    expect(parse("<p>a<br/>b<hr /></p>").findings).toEqual([]);
  });

  it("keeps the content after a self-closed element as its sibling", () => {
    const [p] = parse("<p><span/>after</p>").children;
    expect((p as HtmlElement).children.map((node) => node.kind)).toEqual(["element", "text"]);
  });

  it("refuses a duplicate attribute and keeps the first one", () => {
    const source = '<a href="/one" href="/two">x</a>';
    const document = parse(source);
    expect(document.findings).toHaveLength(1);
    expect(document.findings[0]).toMatchObject({ code: "duplicate-attribute" });
    const [a] = document.children;
    expect((a as HtmlElement).attributes).toHaveLength(1);
    expect(literalOf((a as HtmlElement).attributes[0]!)).toBe("/one");
  });

  it("locates a duplicate attribute inside the second writing of it", () => {
    const source = '<a href="/one" href="/two">x</a>';
    const [finding] = parse(source).findings;
    expect(finding!.start).toBeGreaterThanOrEqual(source.indexOf('href="/two"'));
    expect(finding!.end).toBeLessThanOrEqual(source.indexOf(">x"));
  });

  it("gives a duplicate attribute a range that holds the offending source", () => {
    const source = '<a href="/one" href="/two">x</a>';
    const [finding] = parse(source).findings;
    expect(slices(source, finding!)).toContain("href");
  });
});

const PLACEHOLDERS: readonly Refusal[] = [
  {
    name: "an expression",
    source: "<p>{{ count + 1 }}</p>",
    code: "binding-syntax",
    slice: "{{ count + 1 }}",
    message: /computes nothing/,
  },
  {
    name: "a filter",
    source: "<p>{{ name | upper }}</p>",
    code: "binding-syntax",
    slice: "{{ name | upper }}",
    message: /not an input path/,
  },
  {
    name: "an index",
    source: "<p>{{ rows[0] }}</p>",
    code: "binding-syntax",
    slice: "{{ rows[0] }}",
    message: /not an input path/,
  },
  {
    name: "an empty placeholder",
    source: "<p>{{   }}</p>",
    code: "binding-syntax",
    slice: "{{   }}",
    message: /empty/,
  },
  {
    name: "an opening brace pair with no close",
    source: "<p>Hi {{ name</p>",
    code: "binding-syntax",
    slice: "{{",
    message: /no matching `}}`/,
  },
  {
    name: "a closing brace pair with no open",
    source: "<p>Hi name }}</p>",
    code: "binding-syntax",
    slice: "}}",
    message: /no matching `{{`/,
  },
  {
    name: "a __proto__ segment",
    source: "<p>{{ pet.__proto__ }}</p>",
    code: "binding-syntax",
    slice: "{{ pet.__proto__ }}",
    message: /not an input path/,
  },
  {
    name: "a constructor segment",
    source: "<p>{{ constructor }}</p>",
    code: "binding-syntax",
    slice: "{{ constructor }}",
    message: /not an input path/,
  },
  {
    name: "a prototype segment in an attribute",
    source: '<p title="{{ a.prototype.b }}">x</p>',
    code: "binding-syntax",
    slice: "{{ a.prototype.b }}",
    message: /not an input path/,
  },
];

describe("parseHtml placeholder syntax", () => {
  for (const refusal of PLACEHOLDERS)
    it(`refuses ${refusal.name}`, () => {
      const { findings } = parse(refusal.source);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ code: refusal.code });
      expect(findings[0]!.message).toMatch(refusal.message);
      expect(findings[0]!.fix).not.toBe("");
      expect(slices(refusal.source, findings[0]!)).toBe(refusal.slice);
    });

  it("reads a dotted path with any spacing, and single braces as text", () => {
    const source = "<p>{a} {{order.line-items.x0}} {{\r\n  b_c\r\n}}</p>";
    const document = parse(source);
    expect(document.findings).toEqual([]);
    const [text] = textsOf(document.children);
    expect(text!.parts.flatMap((part) => (part.kind === "path" ? [part.path] : []))).toEqual([
      "order.line-items.x0",
      "b_c",
    ]);
    expect(text!.parts[0]).toMatchObject({ kind: "text", text: "{a} " });
  });

  it("reads braces written as entities as literal text", () => {
    const document = parse("<p>&#123;&#123; not.a.path &#125;&#125;</p>");
    expect(document.findings).toEqual([]);
    const [text] = textsOf(document.children);
    expect(text!.parts).toMatchObject([{ kind: "text", text: "{{ not.a.path }}" }]);
  });
});
