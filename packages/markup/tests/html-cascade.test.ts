import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import { render } from "../src/render";

// Styles that hold on a phone or in dark mode only, and rules about an element's place, are settled
// against the author's whole cascade while the message compiles.

const compile = async (body: string, css: string, input: unknown = {}) => {
  const { template, diagnostics } = await compileTemplate({
    files: {
      "templates/a/email.html": `<html><head><title>Hi</title><style>${css}</style></head><body>${body}</body></html>`,
      "templates/a/examples/standard.json": JSON.stringify(input),
    },
    entry: "templates/a/email.html",
    assetBase: "https://assets.example",
  });
  expect(diagnostics).toEqual([]);
  const { html } = render(template!, input, { target: "email" });
  const head = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
    .map((match) => match[1]!)
    .join("");
  const tag = (id: string) => new RegExp(`<[a-z0-9]+[^>]*\\sid="${id}"[^>]*>`).exec(html)![0];
  /** The at-rules and declarations of the element's generated class, in order. */
  const conditional = (id: string): readonly string[] => {
    const name = /sml-at-\w+/.exec(tag(id))?.[0];
    if (name === undefined) return [];
    return [...head.matchAll(/((?:@[^{}]+\{)+)((?:\.[\w-]+\{[^}]*\})+)/g)].flatMap((match) => {
      const block = new RegExp(`\\.${name}\\{([^}]*)\\}`).exec(match[2]!)?.[1];
      return block === undefined ? [] : [`${match[1]!.slice(0, -1)} ${block}`];
    });
  };
  const style = (id: string) => /style="([^"]*)"/.exec(tag(id))?.[1] ?? "";
  return { head, conditional, style };
};

describe("a conditional rule", () => {
  it("holds only where it wins against the author's other rules", async () => {
    const { conditional, style } = await compile(
      `<div id="page" class="container">x</div><p class="box"><span id="text" class="t">x</span></p>
       <p id="pad" class="tight sm:p-8">x</p>`,
      `.container{max-width:600px} .box .t{color:#0000ff}
       @media (max-width:600px){.t{color:#ff0000}} .tight{padding:4px}`,
    );
    expect(style("page")).toContain("max-width:600px");
    expect(["page", "text", "pad"].map(conditional)).toEqual([[], [], []]);
  });

  it("keeps the longhand that beats part of it", async () => {
    const { conditional } = await compile(
      '<p id="a" class="a">x</p>',
      "p.a{margin-top:9px} @media (max-width:600px){.a{margin:1px}}",
    );
    expect(conditional("a")).toEqual([
      "@media (max-width:600px) margin:1px!important;margin-top:9px!important",
    ]);
  });

  it("overrides an important inline style it outranks", async () => {
    const { conditional, style } = await compile(
      '<p id="a" class="a b">x</p>',
      ".a{color:#0000ff!important} @media (max-width:600px){.a.b{color:#ff0000!important}}",
    );
    expect(style("a")).toContain("color:#0000ff");
    expect(style("a")).not.toContain("important");
    expect(conditional("a")).toEqual(["@media (max-width:600px) color:#ff0000!important"]);
  });

  it("applies several conditions in the order of the cascade", async () => {
    const { conditional } = await compile(
      '<p id="a" class="a">x</p>',
      `@media (max-width:400px){.a{padding:1px}} @media (max-width:600px){.a{padding:2px}}
       @media (max-width:300px){.a{padding:3px}}`,
    );
    expect(conditional("a")).toEqual([
      "@media (max-width:400px) padding:1px!important",
      "@media (max-width:600px) padding:2px!important",
      "@media (max-width:300px) padding:3px!important",
    ]);
  });

  it("leaves a state and a pseudo-element to the client", async () => {
    const { head } = await compile(
      '<a class="a" href="https://example.com">x</a>',
      ".a:hover{color:#ff0000} .a::before{content:'-'}",
    );
    expect(head).toMatch(/\.a:hover\{color:#ff0000!important\}/);
    expect(head).toMatch(/\.a::before\{/);
  });
});

describe("a rule about an element's place", () => {
  it("is part of the element's own style", async () => {
    const { style, head } = await compile(
      `<div class="row"><p id="a">A</p><p id="b">B</p><p id="c">C</p></div>`,
      `.row > p{padding:3px} .row > :first-child{color:#111111} p + p{margin-top:5px}
       .row > :not(:last-child){border-bottom:1px solid #222222} p:nth-child(2n+1){font-size:9px}`,
    );
    expect(style("a")).toMatch(/color:#111111/);
    expect(style("b")).toMatch(/margin-top:5px/);
    expect(["a", "b", "c"].map((id) => /border-bottom/.test(style(id)))).toEqual([
      true,
      true,
      false,
    ]);
    expect(["a", "b", "c"].map((id) => /font-size:9px/.test(style(id)))).toEqual([
      true,
      false,
      true,
    ]);
    expect(head).not.toMatch(/first-child|last-child|nth-child/);
  });

  it("is left to the client where the input decides it", async () => {
    const { head, style } = await compile(
      `<div><h1 id="t">T</h1><p data-each="row in rows" data-key="row.id" id="r">{{ row.id }}</p></div>`,
      "p:last-child{color:#111111} p + p{margin-top:5px} h1:first-child{color:#222222} p:first-child{color:#333333}",
      { rows: [{ id: "1" }, { id: "2" }] },
    );
    expect(head).toMatch(/p:last-child\{color:#111111!important\}/);
    expect(head).toMatch(/p\+p\{margin-top:5px!important\}/);
    expect(head).not.toMatch(/:first-child/);
    expect(style("t")).toMatch(/color:#222222/);
  });
});

it("a sized box holds its own padding, as it does on the web", async () => {
  const { style } = await compile(
    '<div id="a" class="w-full p-6">x</div><div id="b" class="p-6">x</div><div id="c" class="w-full">x</div>',
    "",
  );
  expect(["a", "b", "c"].map((id) => style(id).includes("box-sizing:border-box"))).toEqual([
    true,
    false,
    false,
  ]);
});
