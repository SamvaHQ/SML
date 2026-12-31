import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import { fallbacksOf, fallbackWordEdit, textEdit, withFallback } from "../src/edit";
import { render } from "../src/render";

const ENTRY = "templates/welcome/email.html";
const PREPARE = "templates/welcome/prepare.js";
const SOURCE =
  "<title>Welcome</title>\n<h1>Hello {{ customer.firstName }}</h1>\n<p>{{ order.id }}</p>\n";
const EXAMPLE = {
  "templates/welcome/examples/standard.json":
    '{"customer":{"firstName":"Asha"},"order":{"id":"A1"}}',
};

const compile = async (files: Readonly<Record<string, string>>, entry = ENTRY) => {
  const result = await compileTemplate({ files, entry, assetBase: "https://assets.example" });
  expect(result.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  return { template: result.template!, trace: result.trace! };
};

const html = (template: Parameters<typeof render>[0], input: unknown): string =>
  render(template, input, { target: "email" }).html;

describe("a word for a missing field", () => {
  it("prepares the field and shows the word when it is left out, null or empty", async () => {
    const files = { [ENTRY]: SOURCE, ...EXAMPLE };
    const { trace } = await compile(files);
    const made = withFallback({ files, trace, path: "customer.firstName", word: 'my "friend"' });
    if (!made.ok) throw new Error(made.reason);
    expect(made).toMatchObject({ view: "view.firstName", adds: [{ file: PREPARE }] });
    const edit = textEdit(
      SOURCE,
      ENTRY,
      { start: SOURCE.indexOf("<h1>") },
      `Hello {{ ${made.view} }}`,
    );
    if (!edit.ok) throw new Error(edit.reason);
    const [change] = edit.edits;
    const next = {
      ...files,
      [ENTRY]: SOURCE.slice(0, change!.start) + change!.after + SOURCE.slice(change!.end),
      [PREPARE]: made.adds[0]!.content,
    };
    const after = await compile(next);
    const order = { id: "A1" };
    expect(html(after.template, { customer: { firstName: "Asha" }, order })).toContain(
      "Hello Asha",
    );
    for (const customer of [undefined, {}, { firstName: null }, { firstName: "" }])
      expect(html(after.template, { customer, order })).toContain('Hello my "friend"');

    const [fallback] = fallbacksOf({ files: next, trace: after.trace });
    expect(fallback).toMatchObject({
      view: "view.firstName",
      path: "customer.firstName",
      word: 'my "friend"',
    });
    const word = fallbackWordEdit(next[PREPARE], fallback!, "there");
    const changed = next[PREPARE].slice(0, word.start) + word.after + next[PREPARE].slice(word.end);
    expect(html((await compile({ ...next, [PREPARE]: changed })).template, { order })).toContain(
      "Hello there",
    );

    // Another place in the message uses the value that is prepared already.
    expect(
      withFallback({
        files: { ...files, [PREPARE]: changed },
        trace,
        path: "customer.firstName",
        word: "you",
      }),
    ).toEqual({ ok: true, view: "view.firstName", word: "there", adds: [] });
  });

  it("reads defaults however the parameter is written, and nothing it would have to interpret", () => {
    const read = (source: string) =>
      fallbacksOf({ files: { [PREPARE]: source }, trace: { entry: ENTRY, values: [] } }).map(
        ({ view, path, word }) => [view, path, word],
      );
    expect(
      read(
        'export function prepare({ customer: c }) { return { name: c?.first ?? "you", n: 1 }; }',
      ),
    ).toEqual([["view.name", "customer.first", "you"]]);
    expect(read('export function prepare({ a }) { a = 1; return { name: a.b || "x" }; }')).toEqual(
      [],
    );
    expect(read('export function prepare({ a }) { return { name: a[0] || "x" }; }')).toEqual([]);
    expect(
      read('const w = "x"; export function prepare({ a }) { return { name: a.b || w }; }'),
    ).toEqual([]);
    expect(read("export function prepare({ a )")).toEqual([]);
  });

  it("leaves other preparations, rows and WhatsApp to their source", async () => {
    const files = { [ENTRY]: SOURCE, ...EXAMPLE };
    const { trace } = await compile(files);
    const refused = (change: Partial<Parameters<typeof withFallback>[0]>) =>
      withFallback({ files, trace, path: "order.id", word: "x", ...change });
    expect(
      refused({
        files: {
          ...files,
          [PREPARE]: 'export function prepare({ a }) { return { b: a || "c" }; }',
        },
      }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining(PREPARE) });
    expect(refused({ path: "item.name" })).toMatchObject({ ok: false });
    expect(refused({ path: "view.total" })).toMatchObject({ ok: false });
    expect(refused({ word: " " })).toMatchObject({ ok: false });
    const counted = await compile({
      ...files,
      "templates/welcome/examples/standard.json":
        '{"customer":{"firstName":"Asha"},"order":{"id":7}}',
      "templates/welcome/inputs.json":
        '{ "order": { "properties": { "id": { "type": "number" } } } }',
    });
    expect(refused({ trace: counted.trace })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("zero"),
    });
    expect(
      refused({ trace: { ...trace, entry: "templates/welcome/whatsapp.html" } }),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining("WhatsApp"),
    });
  });
});
