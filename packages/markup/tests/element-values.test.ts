import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import {
  elementValues,
  fieldValues,
  jsonReplacement,
  jsonScalar,
  previewEmail,
  previewPage,
  valueReplacement,
  type ElementValue,
} from "../src/edit";

const ENTRY = "templates/shipped/email.html";
const EXAMPLE = "templates/shipped/examples/standard.json";

const SOURCES: Readonly<Record<string, string>> = {
  [ENTRY]: `<title>Order {{ order.number }} has shipped</title>
<x-frame tone="Calm">
  <h1>On its way</h1>
  <p data-if="customer.firstName">Thanks, {{ customer.firstName }}.</p>
  <ul>
    <li data-each="item in order.items" data-key="item.id"><b>{{ item.name }}</b></li>
  </ul>
  <x-button data-bind-href="order.trackingUrl">Track order</x-button>
</x-frame>
`,
  "components/x-frame.html":
    "<div><em>{{ props.tone }}</em><div><slot></slot></div><p>Questions?</p></div>\n",
  "components/x-button.html": '<p><a data-bind-href="props.href"><slot></slot></a></p>\n',
  [EXAMPLE]: `{
  "customer": { "firstName": "Mina" },
  "order": {
    "number": "FW-2841",
    "trackingUrl": "https://example.com/t",
    "items": [
      { "id": "a", "name": "Trail pack" },
      { "id": "b", "name": "Trail pack" }
    ]
  }
}
`,
};

const compiled = async (files: Readonly<Record<string, string>> = SOURCES) => {
  const result = await compileTemplate({
    files,
    entry: ENTRY,
    assetBase: "https://assets.example",
  });
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  const { template, trace, fixtures } = result;
  const preview = previewEmail(template!, fixtures["standard"], { trace: trace! });
  const page = previewPage(template!, fixtures["standard"], { trace: trace! });
  return { trace: trace!, preview, page };
};

const summary = (values: readonly ElementValue[]) =>
  values.map((value) => [
    value.attribute ?? "text",
    value.text ?? value.path ?? value.input,
    value.source.file,
  ]);

describe("the values of one element", () => {
  it("joins a button's label with its address, wherever each was written", async () => {
    const { trace, preview } = await compiled();
    const link = preview.selections.find((item) => item.tag === "a")!;
    expect(summary(elementValues(trace, link, SOURCES))).toEqual([
      ["href", "order.trackingUrl", "components/x-button.html"],
      ["text", "Track order", ENTRY],
    ]);
  });

  it("names the row a repeated element shows, and the loop written on it", async () => {
    const { trace, preview } = await compiled();
    const rows = preview.selections.filter((item) => item.tag === "li");
    expect(rows.map((row) => summary(elementValues(trace, row, SOURCES)))).toEqual([
      [
        ["data-each", "order.items", ENTRY],
        ["text", "order.items.0.name", ENTRY],
      ],
      [
        ["data-each", "order.items", ENTRY],
        ["text", "order.items.1.name", ENTRY],
      ],
    ]);
    const list = preview.selections.find((item) => item.tag === "ul")!;
    // The list shows every row, so no one of them is its value, and the loop is not its own.
    expect(elementValues(trace, list, SOURCES)).toEqual([
      expect.not.objectContaining({ path: expect.anything() }),
    ]);
  });

  it("gives a condition to the element it is written on", async () => {
    const { trace, preview } = await compiled();
    const greeting = preview.selections.find((item) => item.tag === "p")!;
    expect(summary(elementValues(trace, greeting, SOURCES))).toEqual([
      ["data-if", "customer.firstName", ENTRY],
      ["text", "Thanks, ", ENTRY],
      ["text", "customer.firstName", ENTRY],
      ["text", ".", ENTRY],
    ]);
  });

  it("lists what the subject is made of", async () => {
    const { trace } = await compiled();
    expect(summary(fieldValues(trace, "subject"))).toEqual([
      ["text", "Order ", ENTRY],
      ["text", "order.number", ENTRY],
      ["text", " has shipped", ENTRY],
    ]);
  });

  it("finds the same values from the web page", async () => {
    const { trace, page } = await compiled();
    expect(page.html).toMatch(/^<!doctype html><html lang="en" dir="ltr"><head>/);
    const link = page.selections.find((item) => item.tag === "a")!;
    expect(page.html.slice(link.start, link.end)).toMatch(/^<a [^>]*>Track order<\/a>$/);
    expect(summary(elementValues(trace, link, SOURCES))).toEqual([
      ["href", "order.trackingUrl", "components/x-button.html"],
      ["text", "Track order", ENTRY],
    ]);
  });
});

const applied = (source: string, edit: ReturnType<typeof jsonReplacement>): string => {
  expect(source.slice(edit!.start, edit!.end)).toBe(edit!.before);
  return source.slice(0, edit!.start) + edit!.after + source.slice(edit!.end);
};

describe("changing one value", () => {
  it("rewrites a caller's label and leaves the component alone", async () => {
    const { trace, preview } = await compiled();
    const link = preview.selections.find((item) => item.tag === "a")!;
    const label = elementValues(trace, link, SOURCES).find((value) => value.text !== undefined)!;
    const source = SOURCES[label.source.file]!;
    expect(applied(source, valueReplacement(source, label, "Track <it> & {{ go }}"))).toBe(
      source.replace("Track order", "Track &lt;it> & &#123;&#123; go &#125;&#125;"),
    );
  });

  it("rewrites a literal passed to a component where the caller wrote it", async () => {
    const { trace, preview } = await compiled();
    const tone = preview.selections.find((item) => item.tag === "em")!;
    const [value] = elementValues(trace, tone, SOURCES);
    expect(value?.text).toBe("Calm");
    expect(applied(SOURCES[ENTRY]!, valueReplacement(SOURCES[ENTRY]!, value!, "Clear"))).toBe(
      SOURCES[ENTRY]!.replace('tone="Calm"', 'tone="Clear"'),
    );
  });

  it("refuses to write text over a value the input supplies", async () => {
    const { trace } = await compiled();
    const number = fieldValues(trace, "subject")[1]!;
    expect(valueReplacement(SOURCES[ENTRY]!, number, "1")).toBeNull();
  });
});

describe("changing one value of an example", () => {
  const source = SOURCES[EXAMPLE]!;

  it("changes the second of two rows with one name", () => {
    expect(jsonScalar(source, "order.items.1.name")).toEqual({
      type: "string",
      text: "Trail pack",
    });
    const next = applied(source, jsonReplacement(source, "order.items.1.name", 'The "big" one'));
    expect(JSON.parse(next)).toEqual({
      ...JSON.parse(source),
      order: {
        ...JSON.parse(source).order,
        items: [
          { id: "a", name: "Trail pack" },
          { id: "b", name: 'The "big" one' },
        ],
      },
    });
  });

  it("keeps the kind of value it is", () => {
    const typed = '{ "count": 2, "gift": false, "list": [1] }';
    expect(applied(typed, jsonReplacement(typed, "count", " 3.50 "))).toBe(
      '{ "count": 3.5, "gift": false, "list": [1] }',
    );
    expect(jsonReplacement(typed, "count", "three")).toBeNull();
    expect(jsonReplacement(typed, "count", "")).toBeNull();
    expect(jsonReplacement(typed, "gift", "yes")).toBeNull();
    expect(applied(typed, jsonReplacement(typed, "gift", "true"))).toContain('"gift": true');
  });

  it("refuses a path that names nothing, a list, or a key written twice", () => {
    expect(jsonReplacement(source, "order.items.2.name", "x")).toBeNull();
    expect(jsonReplacement(source, "order.missing", "x")).toBeNull();
    expect(jsonReplacement(source, "order.items", "x")).toBeNull();
    expect(jsonReplacement('{ "a": "1", "a": "2" }', "a", "3")).toBeNull();
    expect(jsonReplacement("{", "a", "3")).toBeNull();
  });
});
