import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import { previewEmail } from "../src/edit";
import { render } from "../src/render";

const ENTRY = "templates/note/email.html";

/** A PNG header that says 320 by 240. */
const PNG = new Uint8Array(33);
PNG.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 1, 64, 0, 0, 0, 240]);

const compile = (body: string, input: unknown = {}, css = "") =>
  compileTemplate({
    files: {
      [ENTRY]: `<title>Note</title>\n${css === "" ? "" : `<style>${css}</style>\n`}${body}`,
      "templates/note/pack.png": PNG,
      "templates/note/examples/standard.json": JSON.stringify(input),
    },
    entry: ENTRY,
    assetBase: "https://assets.example",
  });

const show = async (body: string, input: unknown = {}, css = "") => {
  const result = await compile(body, input, css);
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  const template = result.template!;
  const email = render(template, input, { target: "email" });
  const inside = email.html.slice(email.html.indexOf('<td class="sml-email'));
  return {
    ...result,
    template,
    email,
    html: inside.slice(
      inside.indexOf(">") + 1,
      inside.lastIndexOf("</td></tr></tbody></table></body>"),
    ),
    web: render(template, input, { target: "web" }),
  };
};

/** The table as rows of cells: what each holds, and the attributes that place it. */
const rowsOf = (html: string): readonly (readonly string[])[] =>
  html
    .split(/<tr[^>]*>/)
    .slice(1)
    .filter((row) => /<\/td>/.test(row))
    .map((row) =>
      [...row.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map(
        ([, attributes, content]) =>
          `${/(?:^| )width="([^"]*)"/.exec(attributes!)?.[1] ?? "auto"}:${content!
            .replace(/<img[^>]*>/g, "[img]")
            .replace(/<[^>]*>/g, " ")
            .replace(/\u200b/g, "_")
            .replace(/\s+/g, " ")
            .trim()}`,
      ),
    );

const GAP = "font-size:1px;line-height:1px";

const MEDIA =
  '<div class="flex items-center gap-4"><img class="w-24" src="./pack.png" alt="Trail pack"><div><h2>Trail pack</h2><p>Forty litres and one zip</p></div></div>';

describe("a flex row", () => {
  it("becomes a table with a sized image, spacing and a stacked phone view", async () => {
    const { template, html, email, web, adaptations } = await show(MEDIA);
    expect(template.sml).toBe(3);
    expect(template.requires).toEqual(["email-layout"]);
    expect(rowsOf(html)).toEqual([
      ["96:[img]", "16:_", "auto:Trail pack Forty litres and one zip"],
    ]);
    expect(html).toContain('role="presentation"');
    expect(html).toMatch(/<img [^>]*width="96" height="72"/);
    expect(html.match(/<td class="sml-stack"/g)).toHaveLength(3);
    expect(html).toContain('valign="middle"');
    expect(html).not.toMatch(/display:flex|gap:/);
    expect(email.html).toMatch(/max-width:599px\)\{\.sml-stack\{display:block!important/);
    expect(email.text).toBe("[Trail pack]\nTrail pack\n\nForty litres and one zip");
    expect(web.html).toBe(web.html.replace(/<table|sml-stack/, "never"));
    expect(web.html).toContain('class="flex items-center gap-4');
    expect(JSON.stringify(web.headHints)).toMatch(/display:flex/);
    expect(adaptations).toMatchObject([{ kind: "fallback", feature: "flex" }]);
    expect(adaptations![0]!.source).toMatchObject({ file: ENTRY, line: 2, column: 1 });
  });

  it("draws the desktop layout of a row that is a column on a phone", async () => {
    const { html, email } = await show(
      '<div class="flex flex-col gap-2 sm:flex-row sm:gap-6"><div class="w-full sm:w-1/3">a</div><div class="w-full sm:w-2/3">b</div></div>',
    );
    expect(rowsOf(html)).toEqual([["32.9%:a", "24:_", "65.81%:b"]]);
    expect(html).toContain(`width:24px;min-width:24px;height:8px;${GAP}`);
    expect(html).not.toMatch(/sm:(?:flex-row|w-|gap)/);
    expect(email.html).toContain("sml-stack");
  });

  it("keeps a row the author fixed as a row", async () => {
    for (const layout of ["flex flex-nowrap", "flex justify-between", "inline-flex"])
      expect(
        (await show(`<div class="${layout}"><div>a</div><div>b</div></div>`)).html,
      ).not.toMatch(/sml-stack/);
  });

  const SWAP =
    ".dark-mark{display:none}@media (prefers-color-scheme:dark){.light-mark{display:none}.dark-mark{display:block}}";
  const mark = (name: string, attributes = "") =>
    `<img class="${name}" src="./pack.png" width="36" height="36" alt="${name}"${attributes}>`;

  it.each([
    ["after", `${mark("light-mark")}${mark("dark-mark")}`],
    ["before", `${mark("dark-mark")}${mark("light-mark")}`],
  ])("keeps a mark that is hidden %s the one it replaces in its cell", async (_, marks) => {
    const { html, web } = await show(
      `<div class="flex items-center gap-3">${marks}<span>{{ name }}</span></div>`,
      { name: "Fieldwork" },
      SWAP,
    );
    expect(rowsOf(html)).toEqual([["36:[img][img]", "12:_", "auto:Fieldwork"]]);
    expect(html).toMatch(/<img [^>]*class="dark-mark[^>]*style="[^"]*display:none/);
    expect(html).not.toContain("sml-stack");
    expect(web.html.match(/<img/g)).toHaveLength(2);
  });

  it("leaves a hidden piece of a column or of a line of text hidden", async () => {
    for (const layout of ["flex flex-col gap-2", "flex flex-col", "inline-flex gap-2"]) {
      const { html } = await show(
        `<div class="${layout}"><span>One</span><span class="dark-mark">Two</span><span>Three</span></div>`,
        {},
        SWAP,
      );
      expect(html).toMatch(/<span [^>]*class="dark-mark[^>]*style="[^"]*display:none/);
      expect(html).not.toMatch(/dark-mark[^>]*display:(?:block|inline-block)/);
    }
  });

  it("pushes the ends apart, in the direction of the text", async () => {
    const row = '<div class="flex justify-between"><div>Total</div><div>$24</div></div>';
    expect((await show(row)).html).toMatch(/<td align="right"[^>]*><div>\$24/);
    expect((await show(`<div dir="rtl">${row}</div>`)).html).toMatch(
      /<td align="left"[^>]*><div>\$24/,
    );
    expect(
      (await show('<div class="flex justify-end"><div>a</div><div>b</div></div>')).html,
    ).toMatch(/^<div[^>]*><table[^>]*width="100%"[^>]*><tbody><tr><td align="right"><table/);
  });

  it("gives a growing cell the rest of the row, and shares it between several", async () => {
    expect(
      rowsOf(
        (
          await show(
            '<div class="flex"><div class="w-10">a</div><div class="flex-1">b</div><div>$9</div></div>',
          )
        ).html,
      ),
    ).toEqual([["40:a", "100%:b", "auto:$9"]]);
    expect(
      rowsOf(
        (
          await show(
            '<div class="flex"><div class="flex-1">a</div><div class="flex-2">b</div></div>',
          )
        ).html,
      ),
    ).toEqual([["33.33%:a", "66.66%:b"]]);
  });

  it("does not squeeze a value beside a growing cell whose length it cannot know", async () => {
    const { html } = await show(
      '<div class="flex"><div class="flex-1">Total</div><div>{{ total }}</div></div>',
      { total: "$9" },
    );
    expect(rowsOf(html)).toEqual([["auto:Total", "auto:$9"]]);
    expect(html).not.toContain("nowrap");
  });

  it("runs a reversed row against the text and reads it in source order", async () => {
    const { html, email } = await show(
      '<div class="flex flex-row-reverse gap-2"><div>first</div><div>second</div></div>',
    );
    expect(html).toMatch(/<table[^>]*dir="rtl"/);
    expect(html.match(/dir="ltr"/g)).toHaveLength(2);
    expect(email.text).toBe("first\nsecond");
  });

  it("spaces only the cells that show", async () => {
    const row =
      '<div class="flex gap-2"><div data-if="a">{{ a }}</div><div data-if="b">{{ b }}</div><div data-each="n in list">{{ n }}</div></div>';
    const cells = async (input: Record<string, unknown>) =>
      rowsOf(
        render((await compile(row, { a: "a", b: "b", list: ["x"] })).template!, input, {
          target: "email",
        }).html.replace(/^[\s\S]*?class="sml-email/, ""),
      ).map((line) => line.map((cell) => cell.replace(/^\w+:/, "")));
    expect(await cells({ a: "a", b: "b", list: ["x", "y"] })).toEqual([
      ["a", "_", "b", "_", "x", "_", "y"],
    ]);
    expect(await cells({ b: "b", list: ["x", "y"] })).toEqual([["b", "_", "x", "_", "y"]]);
    expect(await cells({ list: ["x", "y"] })).toEqual([["x", "_", "y"]]);
    expect(await cells({ a: "a", list: [] })).toEqual([["a"]]);
  });

  it("shares a row of a known width exactly, and keeps its gaps and its fixed cells", async () => {
    const row = async (attributes: string, cells: string) =>
      rowsOf(
        (await show(`<div style="width:600px"><div ${attributes}>${cells}</div></div>`)).html,
      )[0];
    const two = "<div>a</div><div>b</div>";
    expect(await row('style="display:grid;grid-template-columns:1fr 1fr;gap:24px"', two)).toEqual([
      "48%:a",
      "24:_",
      "48%:b",
    ]);
    expect(await row('style="display:grid;grid-template-columns:150px 1fr;gap:30px"', two)).toEqual(
      ["150:a", "30:_", "70%:b"],
    );
    expect(
      await row(
        'class="flex gap-6"',
        '<div style="width:60%">a</div><div style="width:40%">b</div>',
      ),
    ).toEqual(["57.6%:a", "24:_", "38.4%:b"]);
    const { html } = await show(MEDIA);
    expect(html).toContain("width:96px;min-width:96px");
    expect(html).toContain("width:16px;min-width:16px");
  });

  it("makes blocks of the phrases it lays out, so buttons keep their padding", async () => {
    const link = (classes: string) =>
      `<a href="https://x.example" class="bg-black text-white px-4 py-2 ${classes}">Go</a>`;
    const display = async (body: string, input?: unknown) =>
      [...(await show(body, input)).html.matchAll(/<a [^>]*style="([^"]*)"/g)].map(
        ([, style]) => /display:([\w-]+)/.exec(style!)?.[1],
      );
    expect(await display(`<div class="flex gap-3">${link("")}${link("")}</div>`)).toEqual([
      "block",
      "block",
    ]);
    expect(await display(`<div class="flex flex-col gap-3">${link("")}${link("")}</div>`)).toEqual([
      "block",
      "block",
    ]);
    // In a cell wider than itself a button is as wide as its text.
    expect(
      await display(
        `<div class="flex justify-between"><p>{{ n }}</p>${link("").replace("Go", "{{ n }}")}</div>`,
        { n: "a" },
      ),
    ).toEqual(["inline-block"]);
    const centered = await show(`<div class="flex flex-col">${link("mx-auto")}</div>`);
    expect(centered.html).toMatch(/<td align="center"><a [^>]*display:inline-block/);
    expect(centered.html).not.toContain("margin");
    expect(centered.html).toContain("mso-font-width");
  });

  it("gives the free space to an auto margin", async () => {
    const cells = async (end: string, name: string) =>
      (
        await show(
          `<div class="flex gap-3"><img src="./pack.png" width="40" alt=""><b class="${name}">Acme</b><a href="https://x.example" class="${end}">View</a></div>`,
        )
      ).html;
    for (const html of [await cells("ml-auto", ""), await cells("", "mr-auto")]) {
      expect(rowsOf(html)).toEqual([["40:[img]", "12:_", "auto:Acme", "12:_", "100%:View"]]);
      expect(html).toMatch(/<td align="right"[^>]*width="100%"/);
      expect(html).not.toContain("auto;");
    }
    expect(
      (
        await show(
          `<div dir="rtl">${'<div class="flex"><b>a</b><i class="ms-auto">b</i></div>'}</div>`,
        )
      ).html,
    ).toMatch(/<td align="left"[^>]*width="100%"/);
  });

  const PHONE = "@media(max-width:600px)";
  it.each([
    ["blocks", '<div class="row"><p>', `.row{display:flex}p{flex:1}${PHONE}{.row{display:block}}`],
    [
      "a grid that becomes blocks",
      '<div class="row"><p>',
      `.row{display:grid;grid-template-columns:1fr 1fr}${PHONE}{.row{display:block}}`,
    ],
    ["flex from a breakpoint up", '<div class="sm:flex"><p class="flex-1">', ""],
    [
      "full width items",
      '<div class="row"><p>',
      `.row{display:flex}p{width:50%}${PHONE}{.row{flex-wrap:wrap}p{width:100%}}`,
    ],
    [
      "a full basis",
      '<div class="row"><p>',
      `.row{display:flex;flex-wrap:wrap}p{flex:0 0 50%}${PHONE}{p{flex-basis:100%}}`,
    ],
    ["full spans", '<div class="grid grid-cols-12"><p class="col-span-12 sm:col-span-6">', ""],
  ])("stacks what a phone stacks: %s", async (_, open, css) => {
    const { html, adaptations } = await show(
      `${open}{{ a }}</p>${open.slice(open.indexOf("<p"))}{{ b }}</p></div>`,
      { a: "a", b: "b" },
      css,
    );
    expect(rowsOf(html)).toEqual([["50%:a", "50%:b"]]);
    expect(html.match(/<td class="sml-stack"/g)).toHaveLength(2);
    expect(html).not.toContain("min-width");
    expect(adaptations!.map((item) => item.kind)).toEqual(["fallback"]);
  });

  const losses = async (body: string, css = "", input: unknown = {}) =>
    (await show(body, input, css)).adaptations!.flatMap((item) =>
      item.kind === "loss" ? [item.feature] : [],
    );

  it("says where a phone gets another layout than on the web", async () => {
    const four = "<div>a</div><div>b</div><div>c</div><div>d</div>";
    expect(await losses(`<div class="grid grid-cols-2 sm:grid-cols-4">${four}</div>`)).toEqual([
      "phone columns",
    ]);
    expect(
      await losses(`<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-6">${four}</div>`),
    ).toEqual(["gap"]);
    expect(
      await losses(
        '<div class="flex flex-col sm:flex-row"><div class="flex-1">a</div><div>{{ b }}</div></div>',
        "",
        { b: "b" },
      ),
    ).toEqual(["phone alignment"]);
  });

  it("breaks a wrapping row where a browser does", async () => {
    const wrapped = async (item: string, count: number, outer = "") => {
      const { html } = await show(
        `<div style="width:600px"><div class="flex flex-wrap" style="gap:16px;${outer}">${`<div style="${item}">x</div>`.repeat(count)}</div></div>`,
      );
      return rowsOf(html).filter((cells) => cells.join() !== "auto:_");
    };
    const half = ["48.66%:x", "16:_", "48.66%:x"];
    expect(await wrapped("width:calc(50% - 8px)", 4)).toEqual([half, half]);
    expect(await wrapped("flex:1 1 240px", 3)).toEqual([half, ["100%:x"]]);
    expect(await wrapped("flex:1;min-width:260px", 3)).toEqual([half, ["100%:x"]]);
    const fixed = ["280:x", "16:_", "280:x"];
    expect(await wrapped("width:280px", 4)).toEqual([fixed, fixed]);
    // Two halves and the gap between them do not fit on a line.
    expect(await wrapped("width:50%", 2)).toEqual([["auto:x"], ["auto:x"]]);
  });

  it("sets boxes that break differently in each window side by side as blocks", async () => {
    const body = `<div class="flex flex-wrap gap-4">${'<div style="width:200px">x</div>'.repeat(6)}</div>`;
    const { html } = await show(body);
    expect(html).not.toContain("<table");
    expect(html.match(/display:inline-block/g)).toHaveLength(6);
    expect(await losses(body)).toEqual(["flex-wrap"]);
  });

  it("pushes against the direction of a reversed row", async () => {
    const { html } = await show(
      '<div class="flex flex-row-reverse"><b>first</b><b class="mr-auto">second</b></div>',
    );
    expect(html).toMatch(/<td align="left"[^>]*width="100%"[^>]*><b [^>]*>second/);
  });

  it("holds the text of a link or a line where justify-content puts it", async () => {
    const link = await show(
      '<a href="https://x.example" class="flex justify-center bg-black text-white p-4">Go</a>',
    );
    expect(link.html).toMatch(/^<a [^>]*display:block;text-align:center"/);
    expect(link.html).toContain("mso-font-width");
    const end = '<div class="flex justify-end">Total</div>';
    expect((await show(end)).html).toContain("text-align:right");
    expect((await show(`<div dir="rtl">${end}</div>`)).html).toContain("text-align:left");
    expect(
      (await show('<div dir="rtl"><div class="inline-flex gap-4"><i>a</i><i>b</i></div></div>'))
        .html,
    ).toContain("margin-left:16px");
    expect(
      (
        await show(
          '<div class="inline-flex flex-row-reverse gap-2"><i>first</i><i>second</i></div>',
        )
      ).html,
    ).toMatch(/<table[^>]*dir="rtl"/);
  });

  it("centers a layout in the height of its container", async () => {
    for (const [body, count] of [
      ['<div style="display:flex;align-items:center;min-height:200px"><h1>a</h1></div>', 1],
      [
        '<div style="display:flex;flex-direction:column;justify-content:center;height:240px;padding:20px"><h1>a</h1><p>b</p></div>',
        2,
      ],
      ['<div class="grid" style="place-items:center;height:200px"><p>a</p></div>', 1],
    ] as const) {
      const { html } = await show(body);
      expect(html).toMatch(/^<div[^>]*><table[^>]*><tbody><tr><td valign="middle" height="200"/);
      expect(html.match(/<h1|<p/g)).toHaveLength(count);
    }
    expect(await losses('<div class="flex items-center min-h-screen"><h1>a</h1></div>')).toEqual([
      "height",
    ]);
  });

  it("fills cells of one row to the same height, in light and in dark", async () => {
    const { html, email, web } = await show(
      '<div class="flex"><div class="flex-1 bg-white dark:bg-black border rounded p-4">a</div><div class="flex-1 bg-black">b<br>c</div></div>',
    );
    const [cell, box] = [
      /<td ([^>]*)>/.exec(html)![1]!,
      /<div class="flex-1 ([^>]*)>/.exec(html)![1]!,
    ];
    expect(cell).toMatch(/border-radius.*background-color:#fff.*box-sizing:border-box/);
    expect(cell).toMatch(/border-width:1px/);
    expect(box).not.toMatch(/style="[^"]*(?:background|border-width)/);
    const [, dark] = /class="(sml-at-\w+)"/.exec(cell)!;
    expect(email.html).toMatch(new RegExp(`dark\\)\\{[^@]*\\.${dark}\\{background-color:#000`));
    expect(web.html).toContain("dark:bg-black");
    expect(
      await losses(
        '<div class="flex"><div class="flex-1 m-2 bg-black">a</div><div class="flex-1">b</div></div>',
      ),
    ).toEqual(["equal height"]);
  });

  it("says that a selector about a place among repeated items does not reach a cell", async () => {
    expect(
      await losses(
        '<div class="flex flex-col gap-2"><p class="item" data-each="n in list">{{ n }}</p></div>',
        ".item:not(:last-child){color:red}",
        { list: ["a", "b"] },
      ),
    ).toEqual(["selector"]);
    const row = (css: string) =>
      losses(
        '<div class="flex flex-col gap-2"><div class="item" data-each="n in list"><ul><li data-each="m in list"><b>{{ m }}</b></li></ul></div></div>',
        css,
        { list: ["a", "b"] },
      );
    expect(await row(".item:last-child b{color:red}")).toEqual(["selector"]);
    // A list inside the cell keeps its own items beside each other.
    expect(await row(".item li:last-child b{color:red}")).toEqual([]);
  });

  it("keeps a row hidden where a condition hides it", async () => {
    const { email } = await show(
      '<div class="flex dark:hidden max-sm:hidden gap-2"><p>a</p><p>b</p></div>',
    );
    expect(email.html.match(/display:none!important/g)).toHaveLength(2);
    expect(email.html).not.toMatch(/display:flex/);
  });

  it("sets a wrapping row of small pieces as text", async () => {
    const { template, html } = await show(
      '<div class="flex flex-wrap gap-2">\n<span>one</span>\n<span>two</span>\n</div>',
    );
    expect(template.sml).toBe(2);
    expect(html).not.toContain("<table");
    expect(
      html.match(/display:inline-block;vertical-align:top;margin-right:8px;margin-bottom:8px/g),
    ).toHaveLength(2);
  });
});

describe("a flex column", () => {
  it("keeps its gaps and its alignment", async () => {
    const { html } = await show(
      '<div class="flex flex-col items-center gap-3"><p>a</p><p>b</p></div>',
    );
    expect(rowsOf(html).map((row) => row.join())).toEqual(["auto:a", "auto:_", "auto:b"]);
    expect(html.match(/<td align="center">/g)).toHaveLength(2);
    expect(html).toContain(`height:12px;${GAP}`);
  });

  it("is ordinary blocks when it has neither", async () => {
    const { template, html } = await show('<div class="flex flex-col"><p>a</p><p>b</p></div>');
    expect(template.sml).toBe(2);
    expect(html).toBe('<div class="flex flex-col"><p>a</p><p>b</p></div>');
  });
});

describe("a grid", () => {
  const CARDS =
    '<div class="grid grid-cols-1 sm:grid-cols-2 gap-4"><div data-each="item in items" data-key="item.id">{{ item.name }}</div></div>';
  const items = (count: number) =>
    Array.from({ length: count }, (_, at) => ({ id: `i${at}`, name: `n${at}` }));

  it("breaks a repeated element into rows and fills the last", async () => {
    const { template } = await show(CARDS, { items: items(3) });
    const rows = (count: number) =>
      rowsOf(
        render(template, { items: items(count) }, { target: "email" }).html.replace(
          /^[\s\S]*?class="sml-email/,
          "",
        ),
      );
    expect(rows(3)).toEqual([
      ["49.57%:n0", "16:_", "49.57%:n1"],
      ["auto:_"],
      ["49.57%:n2", "16:_", "49.57%:_"],
    ]);
    expect(rows(4)[2]).toEqual(["49.57%:n2", "16:_", "49.57%:n3"]);
    expect(rows(1)).toEqual([["49.57%:n0", "16:_", "49.57%:_"]]);
    expect(rows(0)).toEqual([]);
  });

  it("keeps every item at its own place in the input", async () => {
    const { template, trace } = await show(CARDS, { items: items(5) });
    const { selections } = previewEmail(template, { items: items(5) }, { trace: trace! });
    const rows = Object.values(selections).flatMap(({ row }) => (row === undefined ? [] : [row]));
    expect(rows).toMatchObject(
      items(5).map((item, index) => ({ key: JSON.stringify([item.id]), input: `items.${index}` })),
    );
  });

  it("lays fixed cells out by its tracks and their spans", async () => {
    const { html } = await show(
      '<div style="display:grid;grid-template-columns:80px 1fr 2fr;gap:10px 4px"><p>a</p><p>b</p><p>c</p><p style="grid-column:span 2">d</p><p>e</p></div>',
    );
    expect(rowsOf(html)).toEqual([
      ["80:a", "4:_", "31.77%:b", "4:_", "63.55%:c"],
      ["auto:_"],
      ["36.22%:d", "4:_", "63.55%:e"],
    ]);
    expect(html).toContain('height="10"');
    expect(html).not.toContain("sml-stack");
  });
});

describe("the cells of a grid", () => {
  it("leaves out one that is hidden, which shares the cell beside it", async () => {
    const { html } = await show(
      '<div class="grid grid-cols-2" style="width:600px"><p class="hidden">x</p><p>a</p><p>b</p><p>c</p></div>',
    );
    expect(rowsOf(html)).toEqual([
      ["50%:x a", "50%:b"],
      ["50%:c", "50%:_"],
    ]);
  });

  it("gives a cell that spans columns the width of all of them", async () => {
    const { html } = await show(
      '<div class="grid grid-cols-12 gap-4" style="width:600px"><p class="col-span-8">a</p><p class="col-span-4">b</p></div>',
    );
    expect(rowsOf(html)).toEqual([["65.77%:a", "16:_", "31.55%:b"]]);
  });
});

describe("paint and links", () => {
  it("puts a solid color behind a gradient", async () => {
    const { html, web } = await show(
      '<p style="background-image:linear-gradient(to right, #112233, #445566)">a</p>',
    );
    expect(html).toContain("background-color:#112233");
    expect(JSON.stringify(web)).not.toContain("background-color:#112233");
  });

  it("keeps the color the author set, and shows gradient text in a color", async () => {
    expect(
      (
        await show(
          '<p style="background:linear-gradient(#112233, #445566);background-color:#778899">a</p>',
        )
      ).html,
    ).toMatch(/background-color:#778899/);
    const { html } = await show(
      '<p class="bg-linear-to-r from-black to-white bg-clip-text text-transparent">a</p>',
    );
    expect(html).toMatch(/color:#000/);
    expect(html).not.toMatch(/-gradient\(|background-clip|color:transparent/);
  });

  it("gives a filled, padded link its space in Outlook, and leaves other links alone", async () => {
    const filled = await show(
      '<a href="https://x.example" class="inline-block bg-black text-white px-4 py-2">Track <b>order</b></a>',
    );
    expect(filled.html).toMatch(
      /mso-font-width:100%;mso-text-raise:12pt[\s\S]*mso-text-raise:6pt">Track <b>/,
    );
    expect(filled.email.text).toBe("Track order (https://x.example)");
    expect(filled.adaptations).toMatchObject([{ kind: "unknown", feature: "button" }]);
    for (const link of ["underline", "inline-block bg-black", "px-4 py-2", "bg-black px-4 py-2"]) {
      const { template, html } = await show(`<a href="https://x.example" class="${link}">Go</a>`);
      expect([link, template.sml, html.includes("mso")]).toEqual([link, 2, false]);
    }
  });

  it("centers the letter of a badge by its height", async () => {
    const { html } = await show(
      '<div class="flex items-center justify-center w-12 h-12 bg-black text-white">A</div>',
    );
    expect(html).toMatch(/text-align:center;line-height:48px/);
  });

  it("names what no client may draw", async () => {
    const { adaptations } = await show(
      '<p class="rotate-3 blur-sm">a</p>',
      {},
      "p{transform:rotate(3deg)}",
    );
    expect(adaptations).toContainEqual(
      expect.objectContaining({ kind: "loss", feature: "transform" }),
    );
  });
});

const REFUSED: readonly (readonly [
  name: string,
  body: string,
  code: string,
  slice: string,
  input?: unknown,
])[] = [
  ["an overlap", '<div><p class="absolute top-0">x</p></div>', "layout-overlap", "<p "],
  ["an offset", '<p class="relative -top-2">x</p>', "layout-overlap", "<p "],
  [
    "an order",
    '<div class="flex"><p>a</p><p class="order-first">b</p></div>',
    "layout-unsupported",
    '<p class="order',
  ],
  [
    "a reversed column",
    '<div class="flex flex-col-reverse"><p>a</p><p>b</p></div>',
    "layout-unsupported",
    "<div",
  ],
  [
    "a row that a phone reverses",
    '<div class="flex flex-col-reverse sm:flex-row"><p>a</p><p>b</p></div>',
    "layout-unsupported",
    "<div",
  ],
  [
    "a link that spreads its pieces apart",
    '<a href="https://x.example" class="flex justify-between"><i>a</i><i>b</i></a>',
    "layout-unsupported",
    "<a",
  ],
  [
    "growing items whose lines depend on the window",
    '<div class="flex flex-wrap"><p style="flex:1 1 400px">a</p><p style="flex:1 1 400px">b</p></div>',
    "layout-unsupported",
    "<div",
  ],
  [
    "a list laid out as a row",
    '<ul class="flex"><li>a</li><li>b</li></ul>',
    "layout-unsupported",
    "<ul",
  ],
  [
    "a grid that fits the screen",
    '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(100px,1fr))"><p>a</p></div>',
    "layout-unsupported",
    "<div",
  ],
  [
    "a cell placed by line",
    '<div class="grid grid-cols-2"><p>a</p><p class="col-start-1">b</p></div>',
    "layout-unsupported",
    '<p class="col',
  ],
  [
    "a grid with a cell that may be missing",
    '<div class="grid grid-cols-2"><p data-if="x">a</p><p>b</p></div>',
    "layout-unsupported",
    "<div",
    { x: "x" },
  ],
  [
    "a grid of two lists",
    '<div class="grid grid-cols-2"><p data-each="n in x">{{ n }}</p><p>b</p></div>',
    "layout-unsupported",
    "<div",
    { x: ["x"] },
  ],
  [
    "a page laid out with flex",
    '<body class="flex"><p>a</p></body>',
    "layout-unsupported",
    "<body",
  ],
];

describe("what a table cannot draw", () => {
  for (const [name, body, code, slice, input] of REFUSED)
    it(`refuses ${name} where it is written`, async () => {
      const { template, diagnostics } = await compile(body, input);
      expect(template).toBeUndefined();
      expect(diagnostics.map((item) => item.code)).toEqual([code]);
      const source = `<title>Note</title>\n${body}`;
      expect(source.slice(diagnostics[0]!.span!.start).startsWith(slice)).toBe(true);
      expect(diagnostics[0]!.fix).not.toBe("");
    });

  it("warns of a negative margin, and compiles", async () => {
    const { diagnostics, template } = await compile('<p class="-mt-2">a</p>');
    expect(template).toBeDefined();
    expect(diagnostics).toMatchObject([{ code: "layout-overlap", severity: "warning" }]);
  });
});
