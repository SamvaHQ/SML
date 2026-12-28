import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import { render, RenderError } from "../src/render";

// The text alternative says once what the reader of the email sees.

const SWAP = `.dark{display:none} @media (prefers-color-scheme:dark){.light{display:none} .dark{display:block}}
  .phone{display:none} @media (max-width:600px){.phone{display:block} .desktop{display:none}}
  @media (max-width:6000px){.gone{display:none}}`;

const compile = async (body: string, input: unknown = {}) => {
  const { template, diagnostics } = await compileTemplate({
    files: {
      "templates/a/email.html": `<html><head><title>Hi</title><style>${SWAP}</style></head><body>${body}</body></html>`,
      "templates/a/examples/standard.json": JSON.stringify(input),
      "assets/a.png": "x",
    },
    entry: "templates/a/email.html",
    assetBase: "https://assets.example",
  });
  expect(diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  return { template: template!, text: render(template!, input, { target: "email" }).text };
};

describe("the text alternative", () => {
  it("leaves out what the email hides on a desktop in a light theme", async () => {
    const { template, text } = await compile(
      `<p class="light">Light</p><p class="dark">Dark</p><p class="desktop">Wide</p>
       <p class="phone">Narrow</p><p class="gone">Gone</p><p style="display:none">Hidden</p>
       <p class="sm:hidden">Small</p><p class="hidden sm:block">Large</p>`,
    );
    expect(text).toBe("Light\n\nWide\n\nLarge");
    expect(template).toMatchObject({ sml: 3, requires: ["hidden-text"] });
  });

  it("names one of two marks, whichever comes first", async () => {
    const mark = (name: string) =>
      `<img class="${name}" src="https://assets.example/${name}.png" width="9" height="9" alt="Fieldwork">`;
    for (const pair of [mark("light") + mark("dark"), mark("dark") + mark("light")])
      expect((await compile(`<div>${pair}</div><p>Hi</p>`)).text).toBe("[Fieldwork]\n\nHi");
  });

  it("skips a hidden item of a list and a hidden cell of a table", async () => {
    const { text } = await compile(
      `<ol><li>One</li><li class="dark">Two</li><li>Three</li></ol>
       <table><tr><td>A</td><td class="phone">B</td><td>C</td></tr><tr class="phone"><td>D</td></tr></table>`,
    );
    expect(text).toBe("1. One\n2. Three\n\nA | C");
  });

  it("follows the rows and the conditions it stands in", async () => {
    const { text } = await compile(
      '<div data-each="item in items"><p>{{ item.name }}</p><p class="phone">{{ item.name }} again</p></div>',
      { items: [{ name: "Trail pack" }, { name: "Rain cover" }] },
    );
    expect(text).toBe("Trail pack\n\nRain cover");
  });

  it("stays a version 2 template when what is hidden says nothing", async () => {
    const { template, text } = await compile(
      '<div><img class="dark" src="https://assets.example/a.png" width="9" height="9" alt=""><p>Hi</p></div>',
    );
    expect(text).toBe("Hi");
    expect(template.sml).toBe(2);
    const silent = {
      ...template,
      email: {
        ...template.email!,
        presentation: {
          ...template.email!.presentation!,
          nodes: { ...template.email!.presentation!.nodes, 0: { silent: true as const } },
        },
      },
    };
    expect(() => render(silent, {}, { target: "email" })).toThrow(RenderError);
  });
});
