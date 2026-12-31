import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import {
  applySourceReplacements,
  blockMarkup,
  boxHolding,
  extractSection,
  imageMarkup,
  insertBeside,
  moveBeside,
  planSection,
  sectionAround,
  type PortableSection,
  type SectionPlan,
  type SectionProject,
  type SourceReplacement,
} from "../src/edit";
import { render } from "../src/render";

const EXAMPLES = resolve(import.meta.dirname, "../../../examples");

type Files = Readonly<Record<string, string | Uint8Array>>;

const readProject = (name: string): Files => {
  const root = join(EXAMPLES, name);
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile() && !item.parentPath.includes("node_modules"))
      .map((item) => {
        const path = join(item.parentPath, item.name);
        return [
          relative(root, path),
          path.endsWith(".png") ? new Uint8Array(readFileSync(path)) : readFileSync(path, "utf8"),
        ];
      }),
  );
};

const texts = (files: Files): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(files).filter((item): item is [string, string] => typeof item[1] === "string"),
  );
const digests = (files: Files): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(files).flatMap(([path, content]) =>
      typeof content === "string"
        ? []
        : [[path, Buffer.from(content).toString("base64").slice(-40)]],
    ),
  );

const compile = async (files: Files, entry: string) => {
  const result = await compileTemplate({ files, entry, assetBase: "https://assets.example" });
  return { ...result, errors: result.diagnostics.filter(({ severity }) => severity === "error") };
};

const project = async (files: Files, entry: string): Promise<SectionProject> => ({
  files: texts(files),
  assets: digests(files),
  trace: (await compile(files, entry)).trace!,
});

const applied = (source: string, edits: readonly SourceReplacement[]): string => {
  const result = applySourceReplacements(source, edits);
  if (!result.ok) throw new Error(result.reason);
  return result.source;
};

const rangeOf = (source: string, file: string, markup: string) => {
  const range = sectionAround(source, file, { start: source.indexOf(markup) });
  if (range === undefined) throw new Error(`${markup} is in no section`);
  return range;
};

const insert = (files: Files, plan: SectionPlan, from: Files): Files => {
  if (!plan.ok) throw new Error(JSON.stringify(plan));
  return {
    ...files,
    ...Object.fromEntries(plan.adds.map(({ file, content }) => [file, content])),
    ...Object.fromEntries(plan.assets.map((asset) => [asset.to, from[asset.from]!])),
    [plan.file]: applied(String(files[plan.file]), plan.replacements),
  };
};

const FILE = "templates/a/email.html";

describe("sections of a message", () => {
  const source = [
    "<title>T</title>",
    "<x-frame>",
    "  <h1>One <em>word</em></h1>",
    '  <p>See <a href="https://example.com">this</a></p>',
    '  <img src="a.png" alt="">',
    '  <p class="c"><a href="https://example.com">Go</a></p>',
    "  <table><tbody><tr><td>Total</td><td><p>9</p></td></tr></tbody></table>",
    "  <ul><li>First</li></ul>",
    "  <div><p>In</p></div>",
    "</x-frame>",
    "",
  ].join("\n");
  const sectionOf = (markup: string): string | undefined => {
    const range = sectionAround(source, FILE, { start: source.indexOf(markup) });
    return range && source.slice(range.start, range.end).slice(0, 12);
  };

  it("finds the block that holds one part alone, and none for a link in a sentence", () => {
    const holding = (markup: string): string | undefined => {
      const box = boxHolding(source, FILE, { start: source.indexOf(markup) });
      return box && source.slice(box.start, box.end).slice(0, 12);
    };
    expect(holding('<a href="https://example.com">Go')).toBe('<p class="c"');
    expect(holding('<a href="https://example.com">this')).toBeUndefined();
    expect(holding("<h1>")).toBeUndefined();
  });

  it("names the whole part an element belongs to", () => {
    expect(sectionOf("<em>")).toBe("<h1>One <em>");
    expect(sectionOf('<a href="https://example.com">this')).toBe("<p>See <a hr");
    expect(sectionOf('<a href="https://example.com">Go')).toBe('<p class="c"');
    expect(sectionOf("<img")).toBe('<img src="a.');
    expect(sectionOf("<td>Total")).toBe("<table><tbod");
    expect(sectionOf("<p>9")).toBe("<p>9</p>");
    expect(sectionOf("<li>")).toBe("<ul><li>Firs");
    expect(sectionOf("<p>In")).toBe("<div><p>In</");
    expect(sectionOf("<title>")).toBeUndefined();
  });

  it("finds none in the frame a whole message is written in", () => {
    const start = source.indexOf("<x-frame>");
    expect(sectionAround(source, FILE, { start })).toBeUndefined();
    const only = "<title>T</title>\n<p>One <b>line</b></p>\n";
    expect(sectionAround(only, FILE, { start: only.indexOf("<p>") })).toEqual({
      start: only.indexOf("<p>"),
      end: only.length - 1,
    });
  });

  it("finds none in the layout that holds a component's content", () => {
    const layout = '<table><tbody><tr><td class="x"><slot></slot></td></tr></tbody></table>';
    for (const markup of ["<table>", "<td", "<slot>"])
      expect(
        sectionAround(layout, "components/x-frame.html", { start: layout.indexOf(markup) }),
      ).toBeUndefined();
  });

  it("moves a part before and after any other, and back", () => {
    const heading = rangeOf(source, FILE, "<h1>");
    const list = rangeOf(source, FILE, "<ul>");
    const down = applied(source, moveBeside(source, heading, list, "after")!);
    expect(down).toContain("  <ul><li>First</li></ul>\n  <h1>One <em>word</em></h1>\n  <div>");
    const up = applied(
      down,
      moveBeside(down, rangeOf(down, FILE, "<h1>"), rangeOf(down, FILE, "<p>See"), "before")!,
    );
    expect(up).toBe(source);
    expect(moveBeside(source, heading, rangeOf(source, FILE, "<p>See"), "before")).toEqual([]);
    const box = rangeOf(source, FILE, "<div>");
    const inside = source.indexOf("<p>In</p>");
    expect(
      moveBeside(source, box, { start: inside, end: inside + "<p>In</p>".length }, "after"),
    ).toBeNull();
  });

  it("follows the indentation and line endings of where a part goes", () => {
    const windows = "<title>T</title>\r\n<div>\r\n\t<p>a</p>\r\n</div>\r\n";
    const next = applied(
      windows,
      insertBeside(windows, rangeOf(windows, FILE, "<p>a"), "after", "<div>\n  <p>b</p>\n</div>"),
    );
    expect(next).toBe(
      "<title>T</title>\r\n<div>\r\n\t<p>a</p>\r\n\t<div>\r\n\t  <p>b</p>\r\n\t</div>\r\n</div>\r\n",
    );
  });

  it("starts parts that compile without a finding", async () => {
    const image = imageMarkup({ src: "./a.png", alt: 'A "b"', width: 560, height: 280 });
    const markup = [
      ...(["heading", "text", "button", "note", "divider"] as const).map(blockMarkup),
      image,
    ];
    const png = readProject("fieldwork")["assets/first-light.png"]!;
    const result = await compile(
      { [FILE]: `<title>T</title>\n${markup.join("\n")}\n`, "templates/a/a.png": png },
      FILE,
    );
    expect(result.diagnostics).toEqual([]);
    const { html } = render(result.template!, {}, { target: "email" });
    for (const text of ["New heading", "Write your message", "Open the page", "short note", "<hr"])
      expect(html).toContain(text);
  });
});

describe("portable sections", () => {
  const WELCOME = "templates/welcome/email.html";
  const ORDER = "templates/order-confirmed/email.html";

  it("goes to another message of its project with the files that are there", async () => {
    const files = readProject("fieldwork");
    const from = await project(files, ORDER);
    const order = from.files[ORDER]!;
    const taken = extractSection({
      ...from,
      file: ORDER,
      range: rangeOf(order, ORDER, "<primary-button"),
    });
    if (!taken.ok) throw new Error(taken.reason);
    expect(taken.section).toMatchObject({
      version: 1,
      markup: '<primary-button data-bind-href="order.url">View your order</primary-button>',
      inputs: [{ path: "order.url", uses: ["attribute"] }],
      components: [{ path: "components/primary-button.html" }],
      assets: [],
      theme: [],
    });
    const to = await project(files, WELCOME);
    const place = {
      ...to,
      file: WELCOME,
      beside: rangeOf(to.files[WELCOME]!, WELCOME, "<p>We make"),
      side: "after" as const,
    };
    expect(planSection(taken.section, place)).toMatchObject({
      ok: false,
      kind: "inputs",
      missing: [{ path: "order.url" }],
    });
    const plan = planSection(taken.section, {
      ...place,
      inputs: { "order.url": { text: 'https://example.com/?a="1"' } },
    });
    expect(plan).toMatchObject({ ok: true, adds: [], assets: [], missingTheme: [] });
    const next = insert(files, plan, files);
    expect(next[WELCOME]).toContain(
      '  <primary-button href="https://example.com/?a=&quot;1&quot;">View your order</primary-button>\n',
    );
    expect(next[WELCOME]).not.toContain("<style>");
    expect((await compile(next, WELCOME)).errors).toEqual([]);
  });

  it("carries its image, component and styles to another project, and leaves what is there alone", async () => {
    const files = readProject("fieldwork");
    const from = await project(files, WELCOME);
    const picture = extractSection({
      ...from,
      file: WELCOME,
      range: rangeOf(from.files[WELCOME]!, WELCOME, "<img"),
    });
    const button = extractSection({
      ...from,
      file: WELCOME,
      range: rangeOf(from.files[WELCOME]!, WELCOME, "<primary-button"),
    });
    if (!picture.ok || !button.ok) throw new Error("refused");
    expect(picture.section.assets.map(({ path }) => path)).toEqual(["assets/first-light.png"]);
    expect(picture.section.css).toContain(".scene {");

    const other: Files = {
      [FILE]: "<title>T</title>\n<p>Hello</p>\n",
      "theme.css": ".action { color: red }\n",
      "components/primary-button.html": '<b class="action"><slot></slot></b>\n',
      "assets/first-light.png": files["assets/mark.png"]!,
    };
    const place = async (now: Files) => {
      const to = await project(now, FILE);
      return {
        ...to,
        file: FILE,
        beside: rangeOf(to.files[FILE]!, FILE, "<p>Hello"),
        side: "after" as const,
      };
    };
    const first = insert(other, planSection(picture.section, await place(other)), files);
    const second = insert(first, planSection(button.section, await place(first)), files);
    expect(second["components/primary-button.html"]).toBe(other["components/primary-button.html"]);
    expect(second["theme.css"]).toBe(other["theme.css"]);
    expect(second["assets/first-light.png"]).toBe(other["assets/first-light.png"]);
    expect(second["assets/first-light-2.png"]).toBe(files["assets/first-light.png"]);
    expect(second[FILE]).toContain('src="../../assets/first-light-2.png"');
    expect(second[FILE]).toContain("<primary-button-2 ");
    expect(second[FILE]).toContain("</primary-button-2>");
    expect(second["components/primary-button-2.html"]).toContain('class="action-2"');
    expect(second[FILE]).toContain(".action-2");
    const result = await compile(second, FILE);
    expect(result.errors).toEqual([]);
    expect(render(result.template!, {}, { target: "email" }).html).toContain("Find your pack");

    // The same section again adds no second copy of anything.
    for (const { section } of [button, picture]) {
      const again = planSection(section, await place(second));
      expect(again).toMatchObject({ ok: true, adds: [], assets: [] });
      expect(again.ok && again.replacements).toHaveLength(1);
    }
  });

  /** A project whose message is one line, with a component of the section's name that differs. */
  const placed = async (files: Files, line = "<p>Hello</p>") => {
    const all = { ...files, [FILE]: files[FILE] ?? `<title>T</title>\n<div>${line}</div>\n` };
    const at = await project(all, FILE);
    return {
      all,
      at: {
        ...at,
        file: FILE,
        beside: rangeOf(at.files[FILE]!, FILE, line),
        side: "after" as const,
      },
    };
  };
  const stored = (change: Partial<PortableSection>): PortableSection => ({
    version: 1,
    markup: "<p>x</p>",
    inputs: [],
    components: [],
    css: "",
    theme: [],
    assets: [],
    ...change,
  });

  it("renames a component without touching the tags around it, or another it brings", async () => {
    const section = stored({
      markup: '<div class="x"><my-card>One</my-card><my-card-2>Two</my-card-2></div>',
      components: [
        { path: "components/my-card.html", source: "<b><slot></slot></b>\n" },
        { path: "components/my-card-2.html", source: "<my-card><slot></slot></my-card>\n" },
      ],
    });
    const { all, at } = await placed({ "components/my-card.html": "<i><slot></slot></i>\n" });
    const next = insert(all, planSection(section, at), {});
    expect(next[FILE]).toContain(
      '<div class="x"><my-card-3>One</my-card-3><my-card-2>Two</my-card-2></div>',
    );
    expect(next["components/my-card-2.html"]).toBe("<my-card-3><slot></slot></my-card-3>\n");
    expect(next["components/my-card-3.html"]).toBe("<b><slot></slot></b>\n");
    const result = await compile(next, FILE);
    expect(result.errors).toEqual([]);
    // Pasted again, it uses what the first one brought.
    const again = planSection(section, (await placed(next)).at);
    expect(again).toMatchObject({ ok: true, adds: [] });
  });

  it.each([
    {
      name: "one class",
      line: '<p class="promo">Sale</p>',
      rules: [".promo { color: #a00000 }", ".promo { color: #0000a0 }"],
    },
    {
      name: "two classes of one element",
      line: '<p class="promo loud">Sale</p>',
      rules: [".promo { margin: 0; color: #a00000 }", ".loud { color: #0000a0 }"],
    },
  ])(
    "keeps which rule wins for $name where the other message has them the other way",
    async (item) => {
      const theme = `${item.rules.join("\n")}\n`;
      const other = `${item.rules.toReversed().join("\n")}\n`;
      const from = await placed({ "theme.css": theme }, item.line);
      const taken = extractSection({ ...from.at, range: from.at.beside });
      if (!taken.ok) throw new Error(taken.reason);
      const to = await placed({ "theme.css": other });
      const next = insert(to.all, planSection(taken.section, to.at), {});
      expect(next["theme.css"]).toBe(other);
      const result = await compile(next, FILE);
      expect(result.errors).toEqual([]);
      const { html } = render(result.template!, {}, { target: "email" });
      expect(/<p[^>]*>Sale/.exec(html)![0]).toMatch(/color:\s*#0000a0/);
      // The next copy uses what this one brought, and one where the order is the same brings nothing.
      const again = insert(next, planSection(taken.section, (await placed(next)).at), {});
      const styles = (files: Files) => /<style>[^]*?<\/style>/.exec(String(files[FILE]))?.[0];
      expect(styles(again)).toBe(styles(next));
      const same = await placed({ "theme.css": theme });
      expect(insert(same.all, planSection(taken.section, same.at), {})[FILE]).not.toContain(
        "<style>",
      );
    },
  );

  it.each([
    {
      name: "an import before the theme's own rules",
      css: {
        "theme.css": '@import "./styles/base.css";\n.promo { color: #0000a0 }\n',
        "styles/base.css": ".promo { color: #a00000 }\n",
      },
    },
    {
      name: "one import after another",
      css: {
        "theme.css": '@import "./z.css";\n@import "./a.css";\n',
        "z.css": ".promo { color: #a00000 }\n",
        "a.css": ".promo { color: #0000a0 }\n",
      },
    },
    {
      name: "a sheet imported again",
      css: {
        "theme.css": '@import "./a.css";\n@import "./b.css";\n@import "./a.css";\n',
        "a.css": ".promo { color: #0000a0 }\n",
        "b.css": ".promo { color: #a00000 }\n",
      },
    },
    {
      name: "a linked sheet after a style block",
      head: '<style>\n.promo { color: #a00000 }\n</style>\n<link rel="stylesheet" href="../../a.css">',
      css: { "a.css": ".promo { color: #0000a0 }\n" },
    },
    {
      name: "linked sheets in their own order",
      head: '<link rel="stylesheet" href="../../z.css">\n<link rel="stylesheet" href="../../a.css">',
      css: {
        "a.css": ".promo { color: #0000a0 }\n",
        "theme.css": ".promo { color: #a0a000 }\n",
        "z.css": ".promo { color: #a00000 }\n",
      },
    },
  ])("carries the winning rule of $name, however the files are listed", async (item) => {
    const line = '<p class="promo">Sale</p>';
    const message = `<title>T</title>\n${item.head ?? ""}\n<div>${line}</div>\n`;
    const listed = Object.entries({ ...item.css, [FILE]: message });
    const color = async (files: Files) => {
      const result = await compile(files, FILE);
      expect(result.errors).toEqual([]);
      const { html } = render(result.template!, {}, { target: "email" });
      return /<p[^>]*color:\s*(#\w+)[^>]*>Sale/.exec(html)?.[1];
    };
    for (const entries of [listed, listed.toReversed()]) {
      const from = await placed(Object.fromEntries(entries), line);
      expect(await color(from.all)).toBe("#0000a0");
      const taken = extractSection({ ...from.at, range: from.at.beside });
      if (!taken.ok) throw new Error(taken.reason);
      const to = await placed({});
      expect(await color(insert(to.all, planSection(taken.section, to.at), {}))).toBe("#0000a0");
    }
  });

  const RED_IN_RED = ".red .promo { color: #a00000 }\n.blue .promo { color: #0000a0 }\n";
  it.each([
    { name: "the box around it", css: RED_IN_RED, open: '<div class="red">', close: "</div>" },
    {
      name: "a box its layout draws",
      css: RED_IN_RED,
      open: "<x-frame>",
      close: "</x-frame>",
      frame: '<div class="blue"><p>Top</p></div><div class="red"><slot></slot></div>\n',
    },
    {
      name: "the box right around it, not one further out",
      css: ".red > .promo { color: #a00000 }\n.blue > .promo { color: #0000a0 }\n",
      open: '<div class="blue"><div class="red">',
      close: "</div></div>",
    },
    {
      name: "the part before it",
      css: ".red + .promo { color: #a00000 }\n.blue + .promo { color: #0000a0 }\n",
      open: '<div><p class="blue">One</p><p class="red">Two</p>',
      close: "</div>",
    },
    {
      name: "a box by its tag",
      css: "blockquote .promo { color: #a00000 }\nsection .promo { color: #0000a0 }\n",
      open: "<blockquote>",
      close: "</blockquote>",
    },
    {
      name: "a box without another class",
      css: ".promo { color: #a00000 }\n.red:not(.off) .promo { color: #0000a0 }\n",
      open: '<div class="red off">',
      close: "</div>",
    },
    {
      name: "a box with either class, that is not under a pointer",
      css: ":is(.red, .green) .promo { color: #a00000 }\n.red:hover .promo { color: #0000a0 }\n",
      open: '<div class="red">',
      close: "</div>",
    },
    {
      name: "the second box of three",
      css: ".red:nth-child(2n) .promo { color: #a00000 }\n.red:last-child .promo { color: #0000a0 }\n",
      open: '<div><p>One</p><div class="red">',
      close: "</div><p>Three</p></div>",
    },
    {
      name: "a part without a class it does not have",
      css: ".promo:not(.small) { color: #a00000 }\n",
      open: "<div>",
      close: "</div>",
    },
    {
      name: "a box that has one of its own classes",
      css: ".red .promo { color: #a00000 }\n.blue .promo { color: #0000a0 }\n",
      open: '<div class="red">',
      close: "</div>",
      line: '<p class="promo">Sale <b class="red">now</b></p>',
    },
  ])("carries what a rule for $name says, and no rule for another", async (item) => {
    const line = item.line ?? '<p class="promo">Sale</p>';
    const files: Files = {
      "theme.css": item.css,
      ...(item.frame === undefined ? {} : { "components/x-frame.html": item.frame }),
      [FILE]: `<title>T</title>\n${item.open}${line}<p>Other</p>${item.close}\n<p>Last</p>\n`,
    };
    const colors = async (all: Files) => {
      const result = await compile(all, FILE);
      expect(result.errors).toEqual([]);
      const { html } = render(result.template!, {}, { target: "email" });
      return [...html.matchAll(/<p([^>]*)>Sale/g)].map(
        ([, attributes]) => /(?:^|[;"\s])color:\s*(#\w+)/.exec(attributes!)?.[1],
      );
    };
    expect(await colors(files)).toEqual(["#a00000"]);
    const from = await placed(files, line);
    const taken = extractSection({ ...from.at, range: from.at.beside });
    if (!taken.ok) throw new Error(taken.reason);
    expect(taken.section.css).not.toContain("#0000a0");
    const other = await placed({});
    expect(await colors(insert(other.all, planSection(taken.section, other.at), {}))).toEqual([
      "#a00000",
    ]);
    // Out of its box in the same message, where the rule it had says nothing.
    const outside = insert(
      files,
      planSection(taken.section, {
        ...from.at,
        beside: rangeOf(from.at.files[FILE]!, FILE, "<p>Last"),
      }),
      {},
    );
    expect(await colors(outside)).toEqual(["#a00000", "#a00000"]);
  });

  it("uses the styles that are there where the same box is around it", async () => {
    const line = '<p class="promo">Sale</p>';
    const from = await placed(
      {
        "theme.css": RED_IN_RED,
        [FILE]: `<title>T</title>\n<div class="red">${line}<p>Other</p></div>\n`,
      },
      line,
    );
    const taken = extractSection({ ...from.at, range: from.at.beside });
    if (!taken.ok) throw new Error(taken.reason);
    const next = String(insert(from.all, planSection(taken.section, from.at), {})[FILE]);
    expect(next).not.toContain("<style>");
    expect(next.split(line)).toHaveLength(3);
  });

  it("carries what the layout around it styles, and leaves the layout behind", async () => {
    const line = '<p class="promo">Sale</p>';
    const from = await placed(
      {
        "components/x-frame.html":
          "<style>\n.promo { color: #a00000 }\n</style>\n<div><slot></slot></div>\n",
        [FILE]: `<title>T</title>\n<x-frame>${line}<p>Other</p></x-frame>\n`,
      },
      line,
    );
    const taken = extractSection({ ...from.at, range: from.at.beside });
    if (!taken.ok) throw new Error(taken.reason);
    expect(taken.section).toMatchObject({ components: [], css: ".promo { color:#a00000; }" });
    // Beside the one it came from, the layout styles it already.
    expect(insert(from.all, planSection(taken.section, from.at), {})[FILE]).not.toContain(
      "<style>",
    );
  });

  it("keeps the styles two components write for one class apart", async () => {
    const card = (color: string) =>
      `<style>\n.card { color: ${color} }\n@media (max-width: 600px) { .card { margin: 0 } }\n</style>\n<p class="card"><slot></slot></p>\n`;
    const taken = await (async () => {
      const line = "<x-card>New</x-card>";
      const from = await placed({ "components/x-card.html": card("#a00000") }, line);
      return extractSection({ ...from.at, range: from.at.beside });
    })();
    if (!taken.ok) throw new Error(taken.reason);
    const to = await placed({ "components/x-card.html": card("#0000a0") }, "<x-card>Old</x-card>");
    const next = insert(to.all, planSection(taken.section, to.at), {});
    expect(next["components/x-card.html"]).toBe(card("#0000a0"));
    const result = await compile(next, FILE);
    expect(result.errors).toEqual([]);
    const { html } = render(result.template!, {}, { target: "email" });
    expect(/<p[^>]*>Old/.exec(html)![0]).toContain("#0000a0");
    expect(/<p[^>]*>New/.exec(html)![0]).toContain("#a00000");
    // Where the component is the same, it is used as it is.
    const same = await placed(
      { "components/x-card.html": card("#a00000") },
      "<x-card>Old</x-card>",
    );
    expect(planSection(taken.section, same.at)).toMatchObject({ ok: true, adds: [] });
  });

  it("refuses a component whose own styles load a file", async () => {
    const line = "<x-card>New</x-card>";
    const from = await placed(
      {
        "components/x-card.html":
          '<style>\n.card { background: url(https://example.com/a.png) }\n</style>\n<p class="card"><slot></slot></p>\n',
      },
      line,
    );
    expect(extractSection({ ...from.at, range: from.at.beside })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("load a file"),
    });
  });

  const taking = async (files: Files, line: string) => {
    const from = await placed(files, line);
    const taken = extractSection({ ...from.at, range: from.at.beside });
    if (!taken.ok) throw new Error(taken.reason);
    return { ...from, section: taken.section };
  };
  const styleOf = async (files: Files) => {
    const result = await compile(files, FILE);
    expect(result.errors).toEqual([]);
    const { html } = render(result.template!, {}, { target: "email" });
    return /<p([^>]*)>Sale/.exec(html)?.[1];
  };

  it.each([
    {
      name: "one layer",
      css: "@layer components { .promo { color: #a00000 } }\n",
      wins: "color:#a00000",
    },
    {
      name: "a later layer over an earlier one written after it",
      css: "@layer components { .promo { color: #a00000 } }\n@layer base { p.promo { color: #0000a0 } }\n",
      wins: "color:#a00000",
    },
    {
      name: "no layer over one written after it",
      css: ".promo { color: #a00000 }\n@layer components { p.promo { color: #0000a0 } }\n",
      wins: "color:#a00000",
    },
    {
      name: "a utility class over the layer below it",
      css: "@layer components { .promo { text-align: left } }\n",
      line: '<p class="promo text-center">Sale</p>',
      wins: "text-align:center",
    },
    {
      name: "two classes over a tag around it and one class",
      css: ".promo.special { color: #a00000 }\ndiv .promo { color: #0000a0 }\n",
      line: '<p class="promo special">Sale</p>',
      wins: "color:#a00000",
    },
    {
      name: "a tag around it over the same class written after it",
      css: "div .promo { color: #a00000 }\n.promo { color: #0000a0 }\n",
      wins: "color:#a00000",
    },
    {
      name: "a tag around it over the tag it is on",
      css: "body div .promo { color: #a00000 }\np.promo { color: #0000a0 }\n",
      wins: "color:#a00000",
    },
    {
      name: "an id around it over the same class written after it",
      css: "#top .promo { color: #a00000 }\n.promo { color: #0000a0 }\n",
      wins: "color:#a00000",
    },
    {
      name: "a rule inside a rule",
      css: ".red { .promo { color: #a00000 } }\n.blue { .promo { color: #0000a0 } }\n",
      wins: "color:#a00000",
    },
  ])("keeps $name", async (item) => {
    const line = item.line ?? '<p class="promo">Sale</p>';
    const message = {
      [FILE]: `<title>T</title>\n<div id="top" class="red">${line}<p>Other</p></div>\n`,
    };
    const from = await taking({ "theme.css": item.css, ...message }, line);
    expect((await styleOf(from.all))?.replaceAll(": ", ":")).toContain(item.wins);
    // The other message has a style block of its own, with its layers the other way around.
    const to = await placed({
      [FILE]:
        "<title>T</title>\n<style>\n@layer utilities, components, base;\n</style>\n<div><p>Hello</p></div>\n",
    });
    const next = insert(to.all, planSection(from.section, to.at), {});
    expect((await styleOf(next))?.replaceAll(": ", ":")).toContain(item.wins);
    const again = planSection(from.section, from.at);
    expect(insert(from.all, again, {})[FILE]).not.toContain("<style>");
  });

  it.each([
    { css: ".promo { color: red; @apply font-bold sm:mt-2 w-1/2 mt-[3px] }\n", reason: "@apply" },
    { css: "@layer brand { .promo { color: #a00000 } }\n", reason: "@layer brand" },
  ])("says why styles that need $reason stay in their project", async ({ css, reason }) => {
    const line = '<p class="promo">Sale</p>';
    const from = await taking({ "theme.css": css }, line);
    expect(planSection(from.section, from.at)).toMatchObject({ ok: true, replacements: [{}] });
    expect(planSection(from.section, (await placed({})).at)).toMatchObject({
      ok: false,
      kind: "refused",
      reason: expect.stringContaining(reason),
    });
  });

  it.each([
    {
      name: "an id over more classes",
      css: "#top .promo { color: #a00000 }\n.promo.promo.promo { color: #0000a0 }\n",
    },
    {
      name: "three tags over two",
      css: "html body div .promo { color: #a00000 }\np b.promo { color: #0000a0 }\n",
    },
  ])("refuses when $name around it is all that says which style wins", async ({ css }) => {
    const line = '<p>A <b class="promo">Sale</b></p>';
    const range = async (theme: string) => {
      const { at } = await placed(
        {
          "theme.css": theme,
          [FILE]: `<title>T</title>\n<div id="top">${line}<p>Other</p></div>\n`,
        },
        line,
      );
      return extractSection({ ...at, range: at.beside });
    };
    expect(await range(css)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("which wins"),
    });
    // Rules that set different things have nothing to win.
    expect(await range(css.replace("color", "padding"))).toMatchObject({ ok: true });
  });

  it("says which variables another project lacks, wherever they are set", async () => {
    const theme = [
      ":root { --sale-color: #a00000; --sale-color-2: red; --unused: red }",
      "@media (prefers-color-scheme: dark) { .night { --sale-dark: #0000a0 } }",
      ".promo { --own: 4px; padding: var(--own); color: var( --sale-color, red); border-color: var(--sale-dark) }",
    ].join("\n");
    const from = await taking({ "theme.css": theme }, '<p class="promo">Sale</p>');
    expect(from.section.theme).toEqual(["--sale-color", "--sale-dark"]);
    expect(planSection(from.section, from.at)).toMatchObject({ missingTheme: [] });
    const to = await placed({ "theme.css": ":root { --sale-color: #00a000 }\n" });
    expect(planSection(from.section, to.at)).toMatchObject({ missingTheme: ["--sale-dark"] });
  });

  it("reads styles nobody can parse without following them forever", async () => {
    const section = stored({
      markup: '<p class="y">x</p>',
      css: ".y { {{{ } .y { color: #a00000 }",
    });
    expect(planSection(section, (await placed({})).at)).toHaveProperty("ok");
  });

  it("says which of the project's own utilities another theme lacks", async () => {
    const theme = "@utility glow { color: #a00000 }\n@utility unused { color: #a00000 }\n";
    const from = await taking({ "theme.css": theme }, '<p class="sm:glow!">Sale</p>');
    expect(from.section.theme).toEqual(["@utility glow"]);
    expect(planSection(from.section, from.at)).toMatchObject({ missingTheme: [] });
    expect(planSection(from.section, (await placed({})).at)).toMatchObject({
      missingTheme: ["@utility glow"],
    });
  });

  it("puts the styles it brings after a stylesheet the message links last", async () => {
    const files: Files = {
      "a.css": "p { color: #a00000 }\n",
      [FILE]:
        '<title>T</title>\n<style>\n.x { margin: 0 }\n</style>\n<link rel="stylesheet" href="../../a.css">\n<div><p>Hello</p></div>\n',
    };
    const { all, at } = await placed(files);
    const section = stored({ markup: '<p class="y">x</p>', css: ".y { color: #0000a0; }" });
    const next = String(insert(all, planSection(section, at), {})[FILE]);
    expect(next.indexOf(".y {")).toBeGreaterThan(next.indexOf("<link"));
  });

  it("carries the styles of the message, whatever a stylesheet it does not load says", async () => {
    const files: Files = {
      [FILE]: '<title>T</title>\n<p class="promo a:b">Sale</p>\n',
      "theme.css": ".promo { color: #a00000 }\n.a\\:b { font-weight: 700 }\n",
    };
    const from = await project(files, FILE);
    const range = rangeOf(from.files[FILE]!, FILE, "<p");
    const taken = extractSection({ ...from, file: FILE, range });
    if (!taken.ok) throw new Error(taken.reason);
    const { all, at } = await placed({ "old/unused.css": ".promo { color: #a00000 }\n" });
    const next = insert(all, planSection(taken.section, at), {});
    expect(next[FILE]).toContain(".promo {");
    expect(next[FILE]).toContain(".a\\:b {");
  });

  it("keeps every space of preformatted text", async () => {
    const files: Files = {
      [FILE]:
        "<title>T</title>\n<div>\n    <div>\n<pre>      one\n        two</pre>\n    </div>\n</div>\n",
    };
    const from = await project(files, FILE);
    const start = from.files[FILE]!.indexOf("<div>\n<pre>");
    const end = from.files[FILE]!.indexOf("</div>") + "</div>".length;
    const taken = extractSection({ ...from, file: FILE, range: { start, end } });
    if (!taken.ok) throw new Error(taken.reason);
    const { all, at } = await placed({});
    expect(insert(all, planSection(taken.section, at), {})[FILE]).toContain(
      "<pre>      one\n        two</pre>",
    );
  });

  it("refuses to keep a section whose styles load something from elsewhere", async () => {
    const files: Files = {
      [FILE]: '<title>T</title>\n<p class="q">Sale</p>\n',
      "theme.css": '.q { background-image: url("https://example.com/a.png") }\n',
    };
    const from = await project(files, FILE);
    const range = rangeOf(from.files[FILE]!, FILE, "<p");
    expect(extractSection({ ...from, file: FILE, range })).toMatchObject({ ok: false });
  });

  it("asks where every field comes from, inside rows too", async () => {
    const files = readProject("fieldwork");
    const from = await project(files, ORDER);
    const table = extractSection({
      ...from,
      file: ORDER,
      range: rangeOf(from.files[ORDER]!, ORDER, "<table"),
    });
    if (!table.ok) throw new Error(table.reason);
    expect(table.section.inputs).toEqual([
      { path: "order.items", uses: ["list"], fields: ["detail", "id", "name", "price"] },
    ]);
    const to = await project(files, "templates/shipped/email.html");
    const shipped = to.files["templates/shipped/email.html"]!;
    const plan = planSection(table.section, {
      ...to,
      file: "templates/shipped/email.html",
      beside: rangeOf(shipped, "templates/shipped/email.html", "<table"),
      side: "after",
    });
    // This message sends no detail for a row, so the list is not assumed to fit.
    expect(plan).toMatchObject({ ok: false, kind: "inputs", missing: [{ path: "order.items" }] });
    expect(
      planSection(table.section, {
        ...to,
        file: "templates/shipped/email.html",
        beside: rangeOf(shipped, "templates/shipped/email.html", "<table"),
        side: "after",
        inputs: { "order.items": { text: "no" } },
      }),
    ).toMatchObject({ ok: false, kind: "inputs" });
  });

  it("marks a value of a row, a preparation or a language as one that needs a new source", async () => {
    const source =
      '<title>T</title>\n<h1>Rows</h1>\n<div data-each="row in rows"><p>{{ row.name }} {{ view.total }} {{ order.id }}</p></div>\n';
    const files = {
      [FILE]: source,
      "templates/a/prepare.js":
        "export function prepare({ rows }) { return { total: rows.length }; }\n",
      "templates/a/examples/standard.json": '{"rows":[{"name":"a"}],"order":{"id":"1"}}',
    };
    const from = await project(files, FILE);
    const taken = extractSection({ ...from, file: FILE, range: rangeOf(source, FILE, "<p>") });
    if (!taken.ok) throw new Error(taken.reason);
    expect(taken.section.inputs).toEqual([
      { path: "order.id", uses: ["text"] },
      { path: "row.name", uses: ["text"], scope: "row" },
      { path: "view.total", uses: ["text"], scope: "computed" },
    ]);
    const plan = planSection(taken.section, {
      ...from,
      file: FILE,
      beside: rangeOf(source, FILE, "<div"),
      side: "after",
    });
    expect(plan).toMatchObject({
      ok: false,
      missing: [{ path: "row.name" }, { path: "view.total" }],
    });
  });

  describe("an image that reaches its place through a component", () => {
    const PIXEL = new Uint8Array(readFileSync(join(EXAMPLES, "fieldwork/assets/mark.png")));
    const OTHER = new Uint8Array(readFileSync(join(EXAMPLES, "fieldwork/assets/first-light.png")));
    const SOURCE = "templates/from/email.html";
    /** What a message with this section holds, and what saving it says. */
    const saved = async (markup: string, components: Readonly<Record<string, string>>) => {
      const files: Files = {
        [SOURCE]: `<title>T</title>\n<div>${markup}</div>\n`,
        "templates/from/hero.png": PIXEL,
        "templates/from/art/hero.png": PIXEL,
        "components/art/hero.png": PIXEL,
        ...Object.fromEntries(
          Object.entries(components).map(([tag, source]) => [`components/${tag}.html`, source]),
        ),
      };
      const from = await project(files, SOURCE);
      const start = from.files[SOURCE]!.indexOf(markup);
      return {
        files,
        compiled: await compile(files, SOURCE),
        kept: extractSection({
          ...from,
          file: SOURCE,
          range: { start, end: start + markup.length },
        }),
      };
    };
    const targets: Readonly<Record<string, Files>> = {
      "that has no such image": {},
      "that has another image of that name": {
        "templates/a/hero.png": OTHER,
        "templates/a/art/hero.png": OTHER,
        "templates/from/hero.png": OTHER,
        "templates/section/hero.png": OTHER,
        "components/art/hero.png": OTHER,
        "hero.png": OTHER,
      },
    };

    const lost: readonly (readonly [string, string, Readonly<Record<string, string>>])[] = [
      [
        "a bound prop",
        '<x-art art="./hero.png"></x-art>',
        { "x-art": '<img data-bind-src="props.art" alt="">\n' },
      ],
      [
        "a prop in braces",
        '<x-art art="/templates/from/hero.png"></x-art>',
        { "x-art": '<img src="{{ props.art }}" alt="">\n' },
      ],
      [
        "two components",
        '<x-outer art="./hero.png"></x-outer>',
        {
          "x-outer": '<p>Look</p><x-inner data-bind-pic="props.art"></x-inner>\n',
          "x-inner": '<img data-bind-src="props.pic" alt="">\n',
        },
      ],
      [
        "a component that is handed it by another",
        "<x-outer></x-outer>",
        {
          "x-outer": '<x-inner pic="./art/hero.png"></x-inner>\n',
          "x-inner": '<img data-bind-src="props.pic" alt="">\n',
        },
      ],
      [
        "a directory the message names",
        '<x-art dir="./art"></x-art>',
        { "x-art": '<img src="{{ props.dir }}/hero.png" alt="">\n' },
      ],
      [
        "a name the message gives",
        '<x-art name="hero"></x-art>',
        { "x-art": '<img src="./art/{{ props.name }}.png" alt="">\n' },
      ],
      [
        "content in a component's slot",
        '<x-box><x-art art="./hero.png"></x-art></x-box>',
        {
          "x-box": "<div><slot></slot></div>\n",
          "x-art": '<img data-bind-src="props.art" alt="">\n',
        },
      ],
      [
        "a component beside one that names the same image itself",
        '<div><img src="./hero.png" alt=""><x-art art="./hero.png"></x-art></div>',
        { "x-art": '<img data-bind-src="props.art" alt="">\n' },
      ],
      [
        "a row that reads the input",
        '<div data-each="pet in pets"><x-art art="./hero.png" data-bind-alt="pet.name"></x-art></div>',
        {
          "x-art":
            '<img data-if="props.alt" data-bind-src="props.art" data-bind-alt="props.alt">\n',
        },
      ],
    ];

    for (const [name, markup, components] of lost) {
      it(`is refused through ${name}, when it is saved`, async () => {
        const { compiled, kept } = await saved(markup, components);
        // The message itself is right, and shows the image.
        expect(compiled.errors).toEqual([]);
        expect(compiled.assets.length).toBeGreaterThan(0);
        expect(kept).toEqual({
          ok: false,
          reason: expect.stringContaining("hero.png cannot go with this section"),
        });
      });

      for (const [target, files] of Object.entries(targets))
        it(`is refused through ${name}, when a stored section is added to a message ${target}`, async () => {
          const { at } = await placed(files);
          const section = {
            markup,
            components: Object.entries(components).map(([tag, source]) => ({
              path: `components/${tag}.html`,
              source,
            })),
          };
          const inputs = { pets: { path: "pets" } };
          // Neither a list that leaves the image out nor one that claims it changes that.
          for (const assets of [
            [],
            Object.keys(targets["that has another image of that name"]!).map((path) => ({
              path,
              digest: "x",
            })),
          ])
            expect(planSection(stored({ ...section, assets }), { ...at, inputs })).toMatchObject({
              ok: false,
              kind: "refused",
              reason: expect.stringMatching(
                /cannot go with this section|^The section came without/,
              ),
            });
        });
    }

    it("refuses a stored section whose own image is not in its list", async () => {
      for (const files of Object.values(targets)) {
        const { at } = await placed(files);
        for (const section of [
          { markup: '<img src="/hero.png" alt="">' },
          { markup: '<img src="./hero.png" alt="">' },
          {
            markup: "<x-art></x-art>",
            components: [
              { path: "components/x-art.html", source: '<img src="./art/hero.png" alt="">\n' },
            ],
          },
        ])
          expect(planSection(stored(section), at)).toMatchObject({
            ok: false,
            kind: "refused",
            reason: expect.stringMatching(/^The section came without .*hero\.png\.$/),
          });
      }
    });

    it("refuses words given for a field when they would name a file here", async () => {
      const { at } = await placed(targets["that has another image of that name"]!);
      const image = stored({
        markup: '<img data-bind-src="hero" alt="">',
        inputs: [{ path: "hero", uses: ["attribute"] }],
      });
      const plan = (text: string) => planSection(image, { ...at, inputs: { hero: { text } } });
      expect(plan("./hero.png")).toMatchObject({ ok: false, kind: "refused" });
      expect(plan("./hero.png?v=1")).toMatchObject({ ok: false, kind: "refused" });
      expect(plan("https://example.com/hero.png")).toMatchObject({ ok: true });
    });

    const working: readonly (readonly [string, string, Readonly<Record<string, string>>])[] = [
      [
        "a prop called src",
        '<x-art src="./hero.png"></x-art>',
        { "x-art": '<img data-bind-src="props.src" alt="">\n' },
      ],
      [
        "a prop called src, through two components",
        '<x-outer src="./hero.png"></x-outer>',
        {
          "x-outer": '<x-inner data-bind-src="props.src"></x-inner>\n',
          "x-inner": '<img src="{{ props.src }}" alt="">\n',
        },
      ],
      ["its own markup", "<x-art></x-art>", { "x-art": '<img src="./art/hero.png" alt="">\n' }],
    ];
    for (const [name, markup, components] of working)
      it(`goes along through ${name}, whatever the other project holds`, async () => {
        const { files, kept } = await saved(markup, components);
        if (!kept.ok) throw new Error(kept.reason);
        expect(kept.section.assets).toHaveLength(1);
        for (const target of Object.values(targets)) {
          const { all, at } = await placed(target);
          const next = insert(all, planSection(kept.section, at), files);
          const result = await compile(next, FILE);
          expect(result.errors).toEqual([]);
          expect(result.assets.map(({ path }) => next[path])).toEqual([PIXEL]);
        }
      });

    it("does not stand in the way of props that name no file", async () => {
      const { files, kept } = await saved(
        '<x-card art="https://example.com/hero.png" note="./hero.png" to="https://example.com/{{ id }}" mail="mailto:a@example.com"></x-card>',
        {
          "x-card": [
            '<div><img data-bind-src="props.art" alt=""><p>{{ props.note }}</p>',
            '<a data-bind-href="props.to">Go</a><a data-bind-href="props.mail">Write</a>',
            '<img data-if="props.extra" data-bind-src="props.extra" alt=""></div>\n',
          ].join(""),
        },
      );
      if (!kept.ok) throw new Error(kept.reason);
      expect(kept.section.assets).toEqual([]);
      const { all, at } = await placed({});
      const next = insert(
        all,
        planSection(kept.section, { ...at, inputs: { id: { path: "id" } } }),
        files,
      );
      expect((await compile(next, FILE)).errors).toEqual([]);
    });
  });

  it("refuses scripts, private addresses and layouts, stored or taken", async () => {
    const files = readProject("fieldwork");
    const base = await project(files, WELCOME);
    const welcome = base.files[WELCOME]!;
    const place = {
      ...base,
      file: WELCOME,
      beside: rangeOf(welcome, WELCOME, "<h1>"),
      side: "after" as const,
    };
    expect(planSection(stored({}), place).ok).toBe(true);
    for (const change of [
      { markup: "<p>x<script>alert(1)</script></p>" },
      { markup: '<p onclick="x()">x</p>' },
      { markup: '<a href="javascript:x()">x</a>' },
      { markup: '<img alt="" src="https://b.s3.amazonaws.com/a.png?X-Amz-Signature=abc">' },
      { markup: '<a href="https://user:pass@example.com/">x</a>' },
      { markup: "<p>x</p><p>y</p>" },
      { markup: "<p>x" },
      { markup: "<slot></slot>" },
      { markup: "<not-there></not-there>" },
      { css: "p{}</style><script>x</script>" },
      { css: '.a { background: url("https://example.com/x.png") }' },
      { css: ".a { background: URL(https://example.com/x.gif) }" },
      { css: ".a { background: url( 'https://example.com/x.gif' ) }" },
      { css: ".a { background: image-set('https://example.com/x.gif' 1x) }" },
      { css: ".a { --x: url(https://example.com/x.gif); background: var(--x) }" },
      { css: ".a { background: u\\72l(https://example.com/x.gif) }" },
      { markup: "<p>x</p> stray {{ secret.field }}" },
      { components: [{ path: "../evil.html", source: "x" }] },
      { components: [{ path: "components/x-y.html", source: "<script>x</script>" }] },
      { assets: [{ path: "../../secret.png", digest: "x" }] },
      { assets: [{ path: ".env", digest: "x" }] },
    ])
      expect(planSection(stored(change), place), JSON.stringify(change)).toMatchObject({
        ok: false,
        kind: "refused",
      });

    const component = "components/primary-button.html";
    const source = base.files[component]!;
    expect(
      extractSection({
        ...base,
        file: component,
        range: { start: 0, end: source.lastIndexOf(">") + 1 },
      }),
    ).toMatchObject({ ok: false });
  });
});
