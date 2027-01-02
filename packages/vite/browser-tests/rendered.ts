/* oxlint-disable no-await-in-loop -- Menus are opened, pressed and shut one at a time, as a person does. */
import { expect, type Locator, type Page } from "@playwright/test";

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

/** Open what the message can be seen with: its own menu, which a phone keeps in More. */
export const openView = async (page: Page) => {
  const menu = page.getByTestId("canvas-bar.view");
  if (await menu.isVisible()) return menu.click();
  await page.getByTestId("topbar.more").click();
  await page.getByTestId("topbar.view").click();
};

/** Shut the menus an earlier step left open. */
export const closeMenus = async (page: Page) => {
  const menus = page.getByRole("menu");
  // One press shuts the innermost, and one may be shutting by itself already.
  for (let open = await menus.count(); open > 0; open = await menus.count()) {
    await page.keyboard.press("Escape");
    await expect.poll(() => menus.count()).toBeLessThan(open);
  }
};

/** Look at the message another way: as a phone shows it, in the dark, beside an earlier one. */
export const view = async (
  page: Page,
  ...choices: ReadonlyArray<string | { readonly radio: RegExp }>
) => {
  await openView(page);
  for (const choice of choices)
    await (
      typeof choice === "string"
        ? page.getByTestId(choice)
        : page.getByRole("menuitemradio", { name: choice.radio }).first()
    ).click();
  await closeMenus(page);
};

/** The files of the message, as the project holds them. */
export const openSource = async (page: Page) => {
  const tab = page.getByTestId("workspace.tab.source");
  if (await tab.isVisible()) return tab.click();
  await page.getByTestId("topbar.more").click();
  await page.getByTestId("topbar.source").click();
};

export const closeSource = async (page: Page) => {
  const tab = page.getByTestId("workspace.tab.visual");
  if (await tab.isVisible()) return tab.click();
  await page.getByTestId("topbar.more").click();
  await page.getByTestId("topbar.source").click();
};
