/* oxlint-disable no-await-in-loop -- Each way in is tried only once the one before it has been. */
import { expect, type Locator, type Page } from "@playwright/test";

// What the specs on `?demo=message` share: an HTML message whose host takes new files, keeps
// sections, offers designs and puts its assistant in the panel beside the message.

export const MESSAGE = "/?demo=message";
/** What the message's own heading says, which the tests edit. */
export const HEADING = "Your parcel is ready";

export const message = (page: Page) => page.locator("iframe").contentFrame();

export const visit = async (
  page: Page,
  size: { readonly width: number; readonly height: number },
  url = MESSAGE,
) => {
  await page.setViewportSize(size);
  await page.goto(url);
  await expect(page.locator("[data-editor-harness-ready]")).toBeAttached();
};

/** Where the page shows a part: the preview is scaled to fit. */
export const shown = async (page: Page, part: Locator) => {
  const inside = await part.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  });
  const frame = page.locator("iframe");
  const box = (await frame.boundingBox())!;
  const scale = box.width / (await frame.evaluate((element) => element.clientWidth));
  const left = box.x + inside.x * scale;
  const top = box.y + inside.y * scale;
  return { left, top, right: left + inside.width * scale, bottom: top + inside.height * scale };
};

/** The message has stopped moving, as it does while a panel opens or shuts beside it. */
const still = (page: Page) =>
  page.locator("iframe").evaluate(
    (frame) =>
      new Promise<void>((done) => {
        const look = (before: string) => {
          const { x, y, width } = frame.getBoundingClientRect();
          const now = `${x} ${y} ${width}`;
          if (now === before) done();
          else setTimeout(() => look(now), 60);
        };
        look("");
      }),
  );

/** Press a part of an email where the canvas draws it, which a click through the frame misses. */
export const press = async (page: Page, part: Locator) => {
  await part.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await still(page);
  const { left, top, bottom } = await shown(page, part);
  await page.mouse.click(left + 16, (top + bottom) / 2);
};

/** Press a part of the message, and wait for it to be the selected one. */
export const selectPart = async (page: Page, part: Locator) => {
  await press(page, part);
  // A phone opens the part's controls with it; elsewhere its tools stand beside it.
  await expect(
    page.getByTestId("block-tools").or(page.getByTestId("side-panel.edit")).first(),
  ).toBeVisible();
};

/** Shut what the panel shows. Everything it has shown stays mounted, each with a way to shut it. */
export const closePanel = async (page: Page) => {
  const close = page.getByTestId("side-panel.close").filter({ visible: true });
  if ((await close.count()) > 0) await close.click();
};

/** What the panel shows, while it is open: shut, it is still laid out with no width. */
const openPart = (page: Page, name: "assistant" | "edit") =>
  page
    .locator("[data-slot=editor-side-panel]:not([data-collapsed])")
    .getByTestId(`side-panel.${name}`)
    .filter({ visible: true });

/** The selected part's own controls, which a phone opens over the foot of the message. */
export const openControls = async (page: Page) => {
  const controls = openPart(page, "edit");
  if ((await controls.count()) === 0) await page.getByTestId("block-tools.edit").click();
  await expect(controls).toBeVisible();
};

/** The host's assistant, from wherever this width keeps it. */
export const openAssistant = async (page: Page) => {
  const assistant = openPart(page, "assistant");
  for (const way of ["side-panel.done", "dock.assistant", "side-panel.back", "shell.show-right"]) {
    if ((await assistant.count()) > 0) break;
    const control = page.getByTestId(way).filter({ visible: true });
    if ((await control.count()) > 0) await control.click();
  }
  await expect(assistant).toBeVisible();
};

/** Nothing in the editor is wider than the window, nor any control without a name. */
export const sound = async (page: Page) => {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  expect(
    await page
      .locator(".samva-editor-shell")
      .first()
      .evaluate((shell) =>
        [...shell.querySelectorAll("button, input, select, textarea, [role=tab]")]
          .filter(
            (control) =>
              control.checkVisibility() && control.closest("[aria-hidden=true]") === null,
          )
          .filter(
            (control) =>
              (control.getAttribute("aria-label") ?? control.textContent ?? "").trim() === "" &&
              !control.hasAttribute("aria-labelledby") &&
              !(control as HTMLInputElement).labels?.length,
          )
          .map((control) => control.outerHTML.slice(0, 160)),
      ),
  ).toEqual([]);
};
