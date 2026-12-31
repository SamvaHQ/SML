import type { Locator, Page } from "@playwright/test";

/** Where an element of the message is on the page, through the fit transform of the preview. */
export const renderedBox = async (page: Page, target: Locator) => {
  const rect = await target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  });
  const frame = page.locator("iframe");
  const box = await frame.boundingBox();
  const width = await frame.evaluate((element) => element.clientWidth);
  const scale = box!.width / width;
  return {
    x: box!.x + rect.x * scale,
    y: box!.y + rect.y * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  };
};

export const renderedPoint = async (page: Page, target: Locator) => {
  // Centre the element first: the canvas floats its zoom control over the bottom of the pane.
  await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const { x, y, width, height } = await renderedBox(page, target);
  return { x: x + width / 2, y: y + height / 2 };
};

export const clickRendered = async (page: Page, target: Locator) => {
  const { x, y } = await renderedPoint(page, target);
  await page.mouse.click(x, y);
};
