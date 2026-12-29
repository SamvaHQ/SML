import { describe, expect, it } from "@effect/vitest";
import type { EmailElementSelection } from "@samva/markup/edit";

import { elementRole, humanizeName, roleCrumbs, type RoleSource } from "../src/chrome/element-role";
import { friendlyName } from "../src/chrome/friendly";

const FILE = "templates/order/email.html";

/** The origin of the first `snippet` in `source`, as the compiler records it (1-based line and column). */
const originOf = (source: string, snippet: string) => {
  const offset = source.indexOf(snippet);
  expect(offset, `${snippet} is in the source`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, offset).split("\n");
  return { fileName: FILE, lineNumber: before.length, columnNumber: before.at(-1)!.length + 1 };
};

let counter = 0;
const selection = (
  source: string,
  snippet: string,
  tag = "div",
  calls: ReadonlyArray<string> = [],
): EmailElementSelection => {
  counter += 1;
  return {
    instancePath: `0.${counter}`,
    tag,
    authored: true,
    origins: [snippet, ...calls].map((entry) => originOf(source, entry)),
    occurrence: 1,
    occurrences: 1,
    start: 0,
    end: 0,
  } as EmailElementSelection;
};

const roleOf = (source: string, snippet: string, tag?: string, calls?: ReadonlyArray<string>) =>
  elementRole(selection(source, snippet, tag, calls), { file: FILE, source });

describe("elementRole", () => {
  it("names a component by what it is", () => {
    const source = `<body>\n  <order-card total="3">\n    <h1>Hi</h1>\n  </order-card>\n</body>`;
    expect(roleOf(source, "<order-card")).toEqual({ label: "Order card", named: true });
    // An element rendered inside the component is named after the component that placed it.
    expect(roleOf(source, "<h1", "h1", ["<order-card"])).toEqual({
      label: "Order card",
      named: true,
    });
  });

  it("does not count plain elements as names", () => {
    const source = `<body>\n  <div>\n    <h1>Hi</h1>\n  </div>\n</body>`;
    expect(roleOf(source, "<div")).toEqual({ label: "Box", named: false });
    expect(roleOf(source, "<h1", "h1")).toEqual({ label: "Heading", named: false });
  });

  it("reads aria-label, title, id and data-name, humanising ids", () => {
    const source = [
      `<div aria-label="Shipping details">a</div>`,
      `<div id="order-card">b</div>`,
      `<div data-name="priceRow">c</div>`,
      `<div id="{{ order.id }}">d</div>`,
    ].join("\n");
    expect(roleOf(source, `<div aria-label`).label).toBe("Shipping details");
    expect(roleOf(source, `<div id="order-card"`).label).toBe("Order card");
    expect(roleOf(source, `<div data-name`).label).toBe("Price row");
    expect(roleOf(source, `<div id="{{`)).toEqual({ label: "Box", named: false });
  });

  it("gives a coloured block with rounded corners or a border the role of a card", () => {
    const source = [
      `<div class="bg-card rounded-lg p-4">a</div>`,
      `<div class="bg-muted border p-4">b</div>`,
      `<div class="rounded-lg p-4">c</div>`,
      `<div class="bg-card rounded-none">d</div>`,
    ].join("\n");
    expect(roleOf(source, `<div class="bg-card rounded-lg`)).toEqual({
      label: "Card",
      named: true,
    });
    expect(roleOf(source, `<div class="bg-muted border`).label).toBe("Card");
    // A radius or border alone does not make a card, and a square block is not one.
    expect(roleOf(source, `<div class="rounded-lg`).named).toBe(false);
    expect(roleOf(source, `<div class="bg-card rounded-none`).named).toBe(false);
  });

  it("calls a full-width coloured block a band", () => {
    const source = `<div class="bg-primary w-full py-6">a</div>`;
    expect(roleOf(source, "<div")).toEqual({ label: "Band", named: true });
  });

  it("calls a block holding only an image an image", () => {
    const source = [
      `<div class="p-4">\n  <img src="/logo.png" alt="Logo" />\n</div>`,
      `<div class="p-4">\n  <img src="/a.png" alt="" />\n  <p>hi</p>\n</div>`,
    ].join("\n");
    expect(roleOf(source, `<div class="p-4">\n  <img src="/logo`).label).toBe("Image");
    expect(roleOf(source, `<div class="p-4">\n  <img src="/a`).named).toBe(false);
  });

  it("falls back to the friendly tag name when the source cannot be read", () => {
    const source = `<body></body>`;
    const unreadable = selection(source, "<body", "table");
    expect(elementRole(unreadable, { file: "other.html", source })).toEqual({
      label: friendlyName(unreadable, source),
      named: false,
    });
  });
});

describe("roleCrumbs", () => {
  const authored = (source: string): RoleSource => ({ file: FILE, source });

  it("drops a plain block when a named one is in the chain", () => {
    const source = [
      `<div>`,
      `<div aria-label="Order card">`,
      `<h1>Hi</h1>`,
      `</div>`,
      `</div>`,
    ].join("\n");
    const outer = selection(source, "<div>");
    const card = selection(source, "<div aria-label");
    expect(roleCrumbs([outer, card], authored(source), "Heading")).toEqual([
      { instancePath: card.instancePath, label: "Order card" },
    ]);
  });

  it("never shows the same name twice in a row", () => {
    const source = `<div>\n<div>\n<h1>Hi</h1>\n</div>\n</div>`;
    const outer = selection(source, "<div>\n<div");
    const inner = selection(source, "<div>\n<h1");
    const crumbs = roleCrumbs([outer, inner], authored(source), "Heading");
    expect(crumbs.map((crumb) => crumb.label)).toEqual(["Box"]);
    // The nearer one stays, so the crumb selects the block closest to the element.
    expect(crumbs[0]?.instancePath).toBe(inner.instancePath);
  });

  it("drops a block named like the selected element", () => {
    const source = `<div>\n<div>x</div>\n</div>`;
    const outer = selection(source, "<div>\n<div");
    expect(roleCrumbs([outer], authored(source), "Box")).toEqual([]);
  });

  it("keeps at most the nearest two", () => {
    const source = [
      `<order-card>a</order-card>`,
      `<div id="top-band">b</div>`,
      `<div class="bg-card border">c</div>`,
    ].join("\n");
    const crumbs = roleCrumbs(
      [
        selection(source, "<order-card"),
        selection(source, `<div id="top-band"`),
        selection(source, `<div class`),
      ],
      authored(source),
      "Heading",
    );
    expect(crumbs.map((crumb) => crumb.label)).toEqual(["Top band", "Card"]);
  });
});

describe("humanizeName", () => {
  it("reads kebab, snake and camel case as a sentence", () => {
    expect(humanizeName("order-card")).toBe("Order card");
    expect(humanizeName("OrderCard")).toBe("Order card");
    expect(humanizeName("price_row")).toBe("Price row");
  });
});
