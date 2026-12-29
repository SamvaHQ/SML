// oxlint-disable no-await-in-loop -- One page is resized and measured at a time.
import { expect, test, type Page } from "@playwright/test";
import { compileTemplate } from "@samva/markup/compiler";
import { render } from "@samva/markup/render";

// Lays the same body out twice, as the web page keeps its flex and grid and as the email draws it in
// tables, and compares where a browser puts the marked elements. A browser stands in for a mail
// client: this proves the tables say the same as the CSS, not how an inbox draws them.

const ENTRY = "templates/note/email.html";
const WIDTHS = [1000, 375, 320];

/** A PNG header that says 320 by 240, which is all the compiler reads. */
const PNG = new Uint8Array(33);
PNG.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 1, 64, 0, 0, 0, 240]);

const compile = async (body: string, css: string) => {
  const { template, diagnostics } = await compileTemplate({
    files: {
      [ENTRY]: `<title>Note</title>\n<style>${css}</style>\n<div class="max-w-[600px] mx-auto">${body}</div>`,
      "templates/note/pack.png": PNG,
      "templates/note/examples/standard.json": "{}",
    },
    entry: ENTRY,
    assetBase: "https://assets.example.com",
  });
  expect(diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  const web = render(template!, {}, { target: "web" });
  return {
    email: render(template!, {}, { target: "email" }).html,
    web: `<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}${web.headHints.styles}</style>${web.html}`,
  };
};

interface Place {
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

/** Where each element with an id stands, to the pixel. */
const placesIn = async (page: Page, html: string): Promise<Readonly<Record<string, Place>>> => {
  await page.setContent(html);
  const { places, scrolls } = await page.evaluate(() => ({
    scrolls: document.documentElement.scrollWidth > window.innerWidth,
    places: Object.fromEntries(
      [...document.querySelectorAll("[id]")].map((element) => {
        const { left, top, width } = element.getBoundingClientRect();
        return [element.id, { left, top, width }];
      }),
    ),
  }));
  expect(scrolls, "the page scrolls sideways").toBe(false);
  return places;
};

const BUTTON = "background:#000;color:#fff;padding:8px 16px;border-radius:4px";
const link = (id: string, style = "") =>
  `<a id="${id}" href="https://x.example" style="${BUTTON};${style}">Track order</a>`;
const cells = (...ids: readonly string[]) =>
  ids.map((id) => `<div id="${id}" class="c">${id}</div>`).join("");
const IMAGE = '<img id="a" src="./pack.png" width="80" height="60" alt="Pack">';

const CASES: Readonly<Record<string, readonly [body: string, css?: string]>> = {
  "an image, a gap and a growing cell": [
    `<div class="flex gap-4">${IMAGE}<div id="b" class="flex-1">Trail pack</div></div>`,
  ],
  "equal columns with a gap": [
    `<div class="r">${cells("a", "b")}</div>`,
    ".r{display:grid;grid-template-columns:1fr 1fr;gap:24px}",
  ],
  "a fixed column beside a flexible one": [
    `<div class="r">${cells("a", "b")}</div>`,
    ".r{display:grid;grid-template-columns:200px 1fr;gap:16px}",
  ],
  "shares and a gap": [
    '<div class="flex gap-5"><div id="a" style="width:60%">a</div><div id="b" style="width:40%">b</div></div>',
  ],
  "shares that leave room": [
    '<div class="flex"><div id="a" class="w-1/3">a</div><div id="b" class="w-1/3">b</div></div>',
  ],
  "buttons side by side": [
    `<div class="flex gap-3">${link("a")}<span id="b" style="${BUTTON}">Go</span></div><p id="c">After</p>`,
  ],
  "buttons below each other": [
    `<div class="flex flex-col gap-2">${link("a")}${link("b")}</div><p id="c">After</p>`,
  ],
  "a button centered by its margins": [
    `<div class="flex flex-col"><p id="b">Hello</p>${link("a", "margin:0 auto")}</div>`,
  ],
  "columns that a phone stacks": [
    '<div class="sm:flex sm:gap-4"><div id="a" class="flex-1">a</div><div id="b" class="flex-1">b</div></div>',
  ],
  "spans that a phone stacks": [
    '<div class="grid grid-cols-12 gap-4"><div id="a" class="col-span-12 sm:col-span-8">a</div><div id="b" class="col-span-12 sm:col-span-4">b</div></div>',
  ],
  "a full basis on a phone": [
    `<div class="r">${cells("a", "b")}</div>`,
    ".r{display:flex;flex-wrap:wrap}.c{flex:0 0 50%}@media(max-width:600px){.c{flex-basis:100%}}",
  ],
  "an auto margin": [
    `<div class="flex gap-3">${IMAGE}<b id="b">Acme</b><a id="c" class="ml-auto" href="https://x.example">View</a></div>`,
  ],
  "an auto margin, right to left": [
    '<div dir="rtl"><div class="flex gap-3"><b id="a">Acme</b><b id="b" class="ms-auto">View</b></div></div>',
  ],
  "growing cards on two lines": [
    `<div class="r">${cells("a", "b", "c")}</div>`,
    ".r{display:flex;flex-wrap:wrap;gap:16px}.c{flex:1 1 240px}",
  ],
  "five growing cards": [
    `<div class="r">${cells("a", "b", "c", "d", "e")}</div>`,
    ".r{display:flex;flex-wrap:wrap;gap:12px}.c{flex:1 1 170px}@media(max-width:600px){.c{flex-basis:100%}}",
  ],
  "halves less their gap": [
    `<div class="r">${cells("a", "b", "c", "d")}</div>`,
    ".r{display:flex;flex-wrap:wrap;gap:16px}.c{width:calc(50% - 8px)}",
  ],
  "a link whose text is centered": [
    `<a id="z" class="flex justify-center p-4 bg-black text-white" href="https://x.example"><span id="a">Track</span></a>`,
  ],
  "a reversed line": [
    '<div class="inline-flex flex-row-reverse gap-2"><span id="a">one</span><span id="b">two</span></div>',
  ],
  "a line of text, right to left": [
    '<div dir="rtl"><div class="inline-flex gap-4"><span id="a">one</span><span id="b">two</span></div></div>',
  ],
  "a hidden grid cell": [
    `<div class="grid grid-cols-2 gap-4"><div class="hidden">x</div>${cells("a", "b", "c")}</div>`,
  ],
  "cells that span": [
    '<div class="grid grid-cols-3 gap-4"><div id="a" class="col-span-3">a</div><div id="b" class="col-span-2">b</div><div id="c">c</div><div id="d">d</div></div>',
  ],
  "a heading centered in a height": [
    '<div id="z" class="flex items-center justify-center" style="min-height:200px"><h1 id="a">Sale</h1></div><p id="b">After</p>',
  ],
  "a column centered in a height": [
    '<div class="flex flex-col justify-center" style="height:240px"><h1 id="a">Sale</h1><p id="b">Now</p></div>',
  ],
  "a grid with fewer cells than columns": [
    '<div class="grid grid-cols-3 gap-4"><p id="a" class="text-right">a</p></div>',
  ],
  "a half at the end of its line": [
    '<div class="flex justify-end"><div id="a" class="w-1/2">a</div></div>',
  ],
  "a half in the middle of a column": [
    '<div class="flex flex-col items-center"><div id="a" class="w-1/2">a</div><span id="b">b</span></div>',
  ],
  "a box as wide as its text at the end of a column": [
    '<div class="flex flex-col items-end"><div id="a" class="bg-black p-3">Track order</div></div>',
  ],
  "words with the free space between them": [
    '<div class="flex justify-between"><b id="a">Total</b><b id="b">Paid</b><b id="c">$24.00</b></div>',
  ],
  "words with the free space around them": [
    '<div class="flex justify-around"><b id="a">Total</b><b id="b">Paid</b><b id="c">$24.00</b></div>',
  ],
  "words with the free space shared evenly": [
    '<div class="flex justify-evenly"><b id="a">Total</b><b id="b">$24.00</b></div>',
  ],
  "a share beside a few words": [
    '<div class="flex gap-4"><div id="a">Color</div><div id="b" class="w-1/3">Moss</div></div>',
  ],
  "a growing cell with padding between fixed ones": [
    `<div class="flex gap-2">${IMAGE}<div id="b" class="flex-1 p-3">Trail pack</div><div id="c" class="shrink-0 w-[80px]">$180</div></div>`,
  ],
  "a grid as wide as what it holds": [
    '<div class="flex justify-center"><div class="grid grid-cols-2 gap-2"><div id="a">Moss</div><div id="b">Forest</div></div></div>',
  ],
  "a row in text that ends at the right": [
    '<div class="text-right"><div class="flex gap-4"><div id="a">Moss</div><div id="b">Forest</div></div></div>',
  ],
  "a picture in text that ends at the right": [
    `<div class="text-right"><div class="flex flex-wrap">${IMAGE}</div></div>`,
  ],
  "margins that a column keeps apart": [
    '<div class="flex flex-col"><p id="a" style="margin:20px 0">a</p><p id="b" style="margin:20px 0">b</p></div>',
  ],
  "spans that a column sets below each other": [
    '<div class="flex flex-col items-start"><span><b id="a">a</b></span><span><b id="b">b</b></span></div>',
  ],
  "a few pieces that may wrap, and what follows them": [
    '<div class="flex flex-wrap gap-2"><span id="a">Moss</span><span id="b">Forest</span></div><p id="c">After</p>',
  ],
  "a border on a box of a fixed width": [
    '<div class="flex"><div id="a" class="shrink-0 w-[120px] p-3 border"><span id="b">Forty litres and one zip</span></div><div id="c">a</div></div>',
  ],
};

for (const [name, [body, css = ""]] of Object.entries(CASES))
  test(`${name} stands where the web puts it`, async ({ page }) => {
    const { web, email } = await compile(body, css);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      const wanted = await placesIn(page, web);
      const found = await placesIn(page, email);
      expect(Object.keys(found)).toEqual(Object.keys(wanted));
      for (const [id, place] of Object.entries(wanted))
        for (const side of ["left", "top", "width"] as const)
          expect(
            Math.abs(found[id]![side] - place[side]),
            `${side} of ${id} at ${width}: ${found[id]![side]}, on the web ${place[side]}`,
          ).toBeLessThanOrEqual(4);
    }
  });

test("colors fill the cells of a row to one height, and end below each other on a phone", async ({
  page,
}) => {
  const { email } = await compile(
    `<div class="flex flex-col gap-4 sm:flex-row"><div id="a" class="flex-1 bg-black border p-4">a</div><div id="b" class="flex-1 bg-black p-4">b<br>c<br>d</div></div>`,
    "",
  );
  const filled = () =>
    page.evaluate(() =>
      ["a", "b"].map((id) => {
        const { top, bottom, width } = document
          .getElementById(id)!
          .closest("td")!
          .getBoundingClientRect();
        return { top, bottom, width };
      }),
    );
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.setContent(email);
  const [left, right] = await filled();
  expect([left!.top, left!.bottom]).toEqual([right!.top, right!.bottom]);
  await page.setViewportSize({ width: 375, height: 800 });
  const [above, below] = await filled();
  expect(below!.top - above!.bottom).toBe(16);
  expect(below!.width).toBe(above!.width);
});

const PRICE = "$1,234.00";
const LONG = "Forty litres, one zip, and a frame you can leave at home on short trips";
/** Rows whose words and pictures need more than the narrowest phone has, whatever gives way. */
const WIDE: Readonly<Record<string, string>> = {
  "shares beside a fixed width, in a cell that spans a grid": `<div class="grid grid-cols-2 gap-2"><div class="col-span-2"><div class="flex justify-end"><div class="shrink-0 w-[80px]">a</div><p class="flex-1 p-3">${PRICE}</p><p class="w-1/3 p-3">${PRICE}</p><p class="flex-1">${PRICE}</p></div></div></div>`,
  "a row inside a share of a row": `<div class="flex justify-between"><p>${PRICE}</p><span class="w-[120px] p-3">Go</span><div class="w-1/3 border"><div class="flex gap-2 justify-center p-4"><span class="w-1/3">Trail pack</span><span class="shrink-0 w-[80px]">${PRICE}</span></div></div><div>${PRICE}</div></div>`,
  "pictures around a row of shares": `<div class="flex gap-2 justify-end p-4"><div>Go</div>${IMAGE}<div class="w-1/3"><div class="flex justify-between"><span class="w-1/2">${LONG}</span><span class="w-1/3 p-3">${LONG}</span></div></div><img src="./pack.png" width="80" height="60" alt="" class="shrink-0"></div>`,
  "growing cells with padding and a border": `<div class="flex items-center"><span class="flex-1 p-3">${PRICE}</span><div class="grow p-3 border">${PRICE}</div><div>${PRICE}</div><p class="shrink-0 w-[80px]">Go</p></div>`,
  "a row inside a wrapping row": `<div class="flex flex-wrap justify-center"><div class="grow"><div class="flex items-center">${IMAGE}<p class="w-[120px]">${LONG}</p><span class="flex-1 p-3">${PRICE}</span><img src="./pack.png" width="80" height="60" alt=""></div></div><div class="w-[120px]">Go</div></div>`,
};

for (const [name, body] of Object.entries(WIDE))
  test(`${name} fits a phone`, async ({ page }) => {
    const { email } = await compile(body, "");
    await page.setContent(email);
    for (const width of [320, 374, 375, 376, 479, 480, 481, 600, 1000]) {
      await page.setViewportSize({ width, height: 800 });
      const found = await page.evaluate(() => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const cut: string[] = [];
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const { left, right } of range.getClientRects())
            if (left < 0 || right > window.innerWidth) cut.push(node.textContent ?? "");
        }
        return { over: document.documentElement.scrollWidth - window.innerWidth, cut };
      });
      expect(found, `at ${width}`).toEqual({ over: 0, cut: [] });
    }
  });
