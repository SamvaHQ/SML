import { resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { render, type CompiledTemplate } from "@samva/markup/render";
import { compileProject, loadProject, type LoadedProject } from "@samva/vite/project";

// Where a delivered Fieldwork email stops fitting. Chromium's layout stands in for a client's: this
// proves the HTML can be laid out at each width, not how an inbox draws it.

const FIELDWORK = resolve(import.meta.dirname, "../../../examples/fieldwork");
const ORIGIN = "https://assets.example.com";
const EMAIL = "templates/shipped/email.html";
/** Both sides of every width the theme changes at, and the widths phones and desktops show. */
const WIDTHS = [320, 374, 375, 376, 480, 481, 640, 1280];

let project: LoadedProject;
test.beforeAll(async () => {
  project = await loadProject({ root: FIELDWORK, assetBase: ORIGIN });
});

const shipped = (loaded: { readonly templates: LoadedProject["catalog"]["templates"] }) => {
  const entry = loaded.templates.find((item) => item.entryPath === EMAIL);
  expect(entry).toBeDefined();
  return entry!;
};

const show = async (page: Page, html: string) => {
  await page.route(`${ORIGIN}/**`, (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    const asset = project.catalog.assets.find((item) => item.fileName === name);
    const bytes = asset === undefined ? undefined : project.files[asset.path];
    return asset === undefined || typeof bytes !== "object"
      ? route.abort()
      : route.fulfill({ contentType: asset.contentType, body: Buffer.from(bytes) });
  });
  await page.setContent(html, { waitUntil: "load" });
};

/** Text and images that leave the viewport, or that a container cuts off. */
const escaping = (page: Page): Promise<readonly string[]> =>
  page.evaluate(() => {
    const found: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth)
      found.push(`page scrolls to ${document.documentElement.scrollWidth}`);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? "";
      const parent = node.parentElement;
      if (text === "" || parent === null || !parent.checkVisibility()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects())
        if (box.left < 0 || box.right > window.innerWidth + 0.5)
          found.push(`${text} ends at ${Math.round(box.right)}`);
      for (let around: Element | null = parent; around !== null; around = around.parentElement)
        if (
          getComputedStyle(around).overflowX !== "visible" &&
          around.scrollWidth > around.clientWidth
        )
          found.push(`${text} is cut off by <${around.tagName.toLowerCase()}>`);
    }
    return found;
  });

const sweep = async (page: Page, html: string, widths: readonly number[]) => {
  await show(page, html);
  const failing: Record<number, readonly string[]> = {};
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    const found = await escaping(page);
    if (found.length > 0) failing[width] = found;
  }
  return failing;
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
  for (const input of [...Object.values(entry.fixtures), unseen])
    expect(await sweep(page, html(entry.compiled, input), WIDTHS)).toEqual({});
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
    assetBase: ORIGIN,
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
  await show(page, html(entry.compiled, entry.fixtures["standard"]));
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
