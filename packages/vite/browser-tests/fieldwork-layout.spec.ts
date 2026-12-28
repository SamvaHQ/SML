import { resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { render, type CompiledTemplate } from "@samva/markup/render";
import { compileProject, loadProject, type LoadedProject } from "@samva/vite/project";

import { ASSET_ORIGIN, showEmail, sweepWidths } from "./email-layout";

// Where a delivered Fieldwork email stops fitting. Chromium's layout stands in for a client's: this
// proves the HTML can be laid out at each width, not how an inbox draws it.

const FIELDWORK = resolve(import.meta.dirname, "../../../examples/fieldwork");
const EMAIL = "templates/shipped/email.html";
/** Both sides of every width the theme changes at, and the widths phones and desktops show. */
const WIDTHS = [320, 374, 375, 376, 480, 481, 640, 1280];

let project: LoadedProject;
test.beforeAll(async () => {
  project = await loadProject({ root: FIELDWORK, assetBase: ASSET_ORIGIN });
});

const shipped = (loaded: { readonly templates: LoadedProject["catalog"]["templates"] }) => {
  const entry = loaded.templates.find((item) => item.entryPath === EMAIL);
  expect(entry).toBeDefined();
  return entry!;
};

const sweep = async (page: Page, html: string, widths: readonly number[]) => {
  await showEmail(page, project, html);
  return sweepWidths(page, widths);
};

const html = (compiled: CompiledTemplate, input: unknown) =>
  render(compiled, input, { target: "email" }).html;

test("every example, and a longer order nobody wrote down, fits at every width", async ({
  page,
}) => {
  const entry = shipped(project.catalog);
  const unseen = {
    order: {
      number: "FW-900000000001",
      trackingUrl: "https://example.com/t/unseen",
      items: Array.from({ length: 9 }, (_, index) => ({
        id: `row-${index}`,
        name: `Expedition four-season shelter with vestibule, size ${index + 1}`,
        price: `CHF ${index + 1}2’345’678.90`,
      })),
    },
  };
  expect(await sweep(page, html(entry.compiled, unseen), WIDTHS)).toEqual({});
  for (const { id, channels, compiled, fixtures } of project.catalog.templates)
    if (channels.includes("email"))
      for (const [name, input] of Object.entries(fixtures))
        expect(await sweep(page, html(compiled, input), WIDTHS), `${id} ${name}`).toEqual({});
});

/** One product code with nowhere to wrap, as a shop's own data can hold. */
const UNBROKEN = "UltralightExpeditionPack_2026_Spring_Replacement";

for (const id of ["shipped", "order-confirmed"])
  test(`a product name with nowhere to wrap leaves the price and the button of ${id} on screen`, async ({
    page,
  }) => {
    const entry = project.catalog.templates.find(
      (item) => item.entryPath === `templates/${id}/email.html`,
    )!;
    const given = entry.fixtures["standard"] as {
      readonly order: { readonly items: readonly { readonly name: string }[] };
    };
    const [first, ...rest] = given.order.items;
    const input = {
      ...given,
      order: { ...given.order, items: [{ ...first, name: UNBROKEN }, ...rest] },
    };
    expect(await sweep(page, html(entry.compiled, input), WIDTHS)).toEqual({});
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.locator(".item-name").first()).toContainText(UNBROKEN);
      for (const part of [page.locator(".item-price").first(), page.locator(".action a")]) {
        const box = (await part.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      // The price is one line beside the name, however many lines that takes.
      const lines = await page
        .locator(".item-price")
        .first()
        .evaluate((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return range.getClientRects().length;
        });
      expect(lines).toBe(1);
    }
  });

test("the sweep catches spacing that ends one pixel before the widest phone needs it", async ({
  page,
}) => {
  // The mistake this layout was repaired from: names and prices that never wrap, with the compact
  // spacing that makes them fit ending at 374. A fixed-pitch face keeps the widths the same on
  // every machine.
  const broken = await compileProject({
    files: project.files,
    entries: [EMAIL],
    assetBase: ASSET_ORIGIN,
    theme: {
      path: "theme.css",
      css: `${project.files["theme.css"] as string}
.item-name, .item-price { font-family: "Courier New", "Liberation Mono", monospace; white-space: nowrap; font-size: 14px; }
.item-price { padding-left: 48px; }
@media (max-width: 374px) {
  .item-name, .item-price { font-size: 12px; }
  .item-price { padding-left: 8px; }
}
`,
    },
  });
  const entry = shipped(broken);
  const failing = await sweep(page, html(entry.compiled, entry.fixtures["split"]), WIDTHS);
  expect(Object.keys(failing)).toEqual(["375", "376"]);
});

test("the logo and the button stay legible in both color schemes", async ({ page }) => {
  const entry = shipped(project.catalog);
  await showEmail(page, project, html(entry.compiled, entry.fixtures["standard"]));
  for (const [scheme, shown, hidden] of [
    ["light", "mark-light", "mark-dark"],
    ["dark", "mark-dark", "mark-light"],
  ] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator(`img.${shown}`)).toBeVisible();
    await expect(page.locator(`img.${hidden}`)).toBeHidden();
    expect(
      await page
        .locator(`img.${shown}`)
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    ).toBeGreaterThan(0);
  }
});
