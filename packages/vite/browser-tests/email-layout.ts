// oxlint-disable no-await-in-loop -- One page is resized and measured at a time.
import type { Page } from "@playwright/test";
import type { LoadedProject } from "@samva/vite/project";

export const ASSET_ORIGIN = "https://assets.example.com";

/** Shows a delivered email or its web page, with the project's own files behind its asset addresses. */
export const showEmail = async (page: Page, project: LoadedProject, html: string) => {
  await page.route(`${ASSET_ORIGIN}/**`, (route) => {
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

/** What escapes at each width, for the widths where something does. */
export const sweepWidths = async (page: Page, widths: readonly number[]) => {
  const failing: Record<number, readonly string[]> = {};
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    const found = await escaping(page);
    if (found.length > 0) failing[width] = found;
  }
  return failing;
};
