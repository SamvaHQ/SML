import { resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { render } from "@samva/markup/render";
import { loadProject, type LoadedProject } from "@samva/vite/project";

import { ASSET_ORIGIN, showEmail, sweepWidths } from "./email-layout";

// The layouts the compiler writes as tables for `examples/fieldwork-full`: columns that stack, rows
// that stay together, a mirrored language and a logo per color scheme. A browser's layout stands in
// for a client's: this proves the HTML can be laid out, not how an inbox draws it.

const ROOT = resolve(import.meta.dirname, "../../../examples/fieldwork-full");
const WIDTHS = [320, 375, 480, 481, 599, 600, 640, 1280];

let project: LoadedProject;
test.beforeAll(async () => {
  project = await loadProject({ root: ROOT, assetBase: ASSET_ORIGIN });
});

const show = async (
  page: Page,
  id: string,
  example = "standard",
  input?: unknown,
  target: "email" | "web" = "email",
) => {
  const entry = project.catalog.templates.find((item) => item.id === id);
  expect(entry, id).toBeDefined();
  const { compiled, fixtures } = entry!;
  const values = input ?? fixtures[example];
  if (target === "email")
    return showEmail(page, project, render(compiled, values, { target }).html);
  const { html, headHints } = render(compiled, values, { target });
  return showEmail(
    page,
    project,
    `<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}${headHints.styles}</style>${html}`,
  );
};
const box = async (page: Page, selector: string) => {
  const found = await page.locator(selector).first().boundingBox();
  expect(found, selector).not.toBeNull();
  return found!;
};
/** The lines an element's words take. Its own box may be taller: a row stretches what it holds. */
const textLines = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return [...range.getClientRects()].map(({ left, right, top }) => ({ left, right, top }));
    });

test("every email and its web page fit at every width, in every language and with every example", async ({
  page,
}) => {
  for (const { id, channels, fixtures } of project.catalog.templates.filter(({ id: name }) =>
    name.includes("-email"),
  )) {
    expect(channels).toContain("email");
    for (const example of Object.keys(fixtures))
      for (const target of ["email", "web"] as const) {
        await show(page, id, example, undefined, target);
        expect(await sweepWidths(page, WIDTHS), `${id} ${example} ${target}`).toEqual({});
      }
  }
});

test("a long price keeps its place beside a long name", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await show(page, "split-shipment-email", "standard", {
    order: {
      number: "FW-1",
      trackingUrl: "https://example.com/t",
      items: [
        {
          id: "a",
          shipment: "A",
          name: "Expedition four-season shelter with vestibule",
          price: "CHF 12’345’678.90",
        },
      ],
    },
  });
  expect(await sweepWidths(page, [320, 375])).toEqual({});
  const price = await box(page, ".item-price");
  const name = await box(page, ".item span:not(.item-price)");
  expect(price.x).toBeGreaterThanOrEqual(name.x + name.width);
  expect(price.height).toBeLessThan(name.height);
});

/** The widths around which a phone, a tablet and the project's own breakpoint change the layout. */
const EDGES = [320, 374, 375, 376, 479, 480, 481, 600, 1000];

test("a name of any length breaks before it widens the message, and keeps its price", async ({
  page,
}) => {
  const { fixtures } = project.catalog.templates.find(({ id }) => id === "split-shipment-email")!;
  const standard = fixtures["standard"] as {
    readonly order: { readonly items: readonly object[] };
  };
  for (const change of [
    { name: "ThermoLite™ 850-Performance-Shell" },
    { name: "Alpenüberquerungsrucksack" },
    { name: "ST2000DM0080021216137990117729" },
    { name: "https://example.com/shop/expedition/backpack/straps" },
    { price: "IDR 12.345.678.900,00" },
  ]) {
    const [first, ...rest] = standard.order.items;
    const items = [{ ...first, ...change }, ...rest];
    const input = { ...standard, order: { ...standard.order, items } };
    const { name, price } = items[0] as { readonly name: string; readonly price: string };
    for (const target of ["email", "web"] as const) {
      await show(page, "split-shipment-email", "standard", input, target);
      expect(await sweepWidths(page, EDGES), `${name}, ${target}`).toEqual({});
      for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 900 });
        const said = await textLines(page, `.item span:text-is("${name}")`);
        const cost = await textLines(page, `.item-price:text-is("${price}")`);
        // The price of this row, on one line and beside its name.
        expect(cost).toHaveLength(1);
        expect(cost[0]!.left).toBeGreaterThanOrEqual(Math.max(...said.map(({ right }) => right)));
        expect(Math.abs(cost[0]!.top - said[0]!.top)).toBeLessThan(4);
        expect(cost[0]!.right).toBeLessThanOrEqual(width);
      }
    }
  }
});

test("columns share a line on a desktop and stack on a phone", async ({ page }) => {
  await show(page, "launch-email");
  await page.setViewportSize({ width: 1000, height: 900 });
  const [picture, words] = [await box(page, "img"), await box(page, "h1")];
  expect(words.x).toBeGreaterThan(picture.x + picture.width);
  await page.setViewportSize({ width: 375, height: 900 });
  const [above, below] = [await box(page, "img"), await box(page, "h1")];
  expect(below.y).toBeGreaterThanOrEqual(above.y + above.height);
});

test("the masthead keeps the logo beside the name, mirrored in Arabic", async ({ page }) => {
  for (const width of [375, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    await show(page, "reset-email");
    const [mark, name] = [await box(page, "img.mark-light"), await box(page, ".wordmark")];
    expect(name.x).toBeGreaterThan(mark.x);
    expect(Math.abs(name.y + name.height / 2 - mark.y - mark.height / 2)).toBeLessThan(6);
    await show(page, "reset-email-ar");
    expect((await box(page, ".wordmark")).x).toBeLessThan((await box(page, "img.mark-light")).x);
  }
});

test("one logo shows in each color scheme", async ({ page }) => {
  for (const id of ["split-shipment-email", "reset-email-ar"]) {
    await show(page, id);
    for (const [scheme, shown, hidden] of [
      ["light", "mark-light", "mark-dark"],
      ["dark", "mark-dark", "mark-light"],
    ] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator(`img.${shown}`)).toBeVisible();
      await expect(page.locator(`img.${hidden}`)).toBeHidden();
    }
  }
});
