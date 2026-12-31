/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the tests edit, not UI copy. */
import { expect, test, type Locator, type Page } from "@playwright/test";

// `?demo=message`: an HTML message whose host takes new files, keeps sections and puts its
// assistant in the panel beside the message.

const MESSAGE = "/?demo=message";
const HEADING = "Your parcel is ready";
const SIZES = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 768, height: 1024 },
  phone: { width: 390, height: 844 },
  small: { width: 320, height: 640 },
  // What a 1280px window at 200% zoom leaves.
  zoomed: { width: 640, height: 400 },
} as const;

const message = (page: Page) => page.locator("iframe").contentFrame();

const open = async (page: Page, size: keyof typeof SIZES, url = MESSAGE) => {
  await page.setViewportSize(SIZES[size]);
  await page.goto(url);
  await expect(page.locator("[data-editor-harness-ready]")).toBeAttached();
};

/** Where the page shows a part: the preview is scaled to fit. */
const shown = async (page: Page, part: Locator) => {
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

const selectPart = async (page: Page, part: Locator) => {
  await part.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const { left, top, bottom } = await shown(page, part);
  await page.mouse.click(left + 16, (top + bottom) / 2);
};

const openPanel = async (page: Page) => {
  const show = page.getByTestId("shell.show-right");
  if (await show.isVisible()) await show.click();
  await expect(page.getByTestId("side-panel")).toBeVisible();
};

/** Nothing in the editor is wider than the window, nor any control without a name. */
const sound = async (page: Page) => {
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

for (const size of Object.keys(SIZES) as Array<keyof typeof SIZES>)
  test(`the assistant changes the selected part in view and takes it back, ${size}`, async ({
    page,
  }) => {
    await open(page, size);
    const heading = message(page).locator("h1");
    await expect(heading).toHaveText(HEADING);
    await selectPart(page, heading);
    await openPanel(page);
    await sound(page);
    await page.getByTestId("side-panel.tab.assistant").click();
    await expect(page.getByTestId("message-demo.selected")).toContainText(HEADING);
    await page.getByTestId("message-demo.words").fill("Come in");
    // A look at the controls and back leaves what was typed.
    await page.getByTestId("side-panel.tab.edit").click();
    await page.getByTestId("side-panel.tab.assistant").click();
    await expect(page.getByTestId("message-demo.words")).toHaveValue("Come in");
    await sound(page);
    await page.getByTestId("message-demo.apply").click();
    await expect(heading).toHaveText("Come in");
    // The change is on show: neither the panel nor a jump of the preview hides it, and the notice
    // leaves the prompt clear.
    const panel = (await page.getByTestId("side-panel").boundingBox())!;
    const pane = (await page.locator("[data-samva-canvas-viewport]").boundingBox())!;
    const part = await shown(page, heading);
    expect(part.top).toBeGreaterThanOrEqual(pane.y);
    expect(part.top).toBeLessThan(pane.y + pane.height - 16);
    if (SIZES[size].width >= 720) expect(part.right).toBeLessThanOrEqual(panel.x);
    const notice = (await page.getByTestId("editor.notice").boundingBox())!;
    const words = (await page.getByTestId("message-demo.words").boundingBox())!;
    expect(notice.y + notice.height <= words.y || notice.x + notice.width <= words.x).toBe(true);
    await page.getByTestId("message-demo.undo").click();
    await expect(heading).toHaveText(HEADING);
  });

for (const size of ["desktop", "small"] as const)
  test(`a section is kept and used again, ${size}`, async ({ page }) => {
    await open(page, size);
    const headings = message(page).locator("h1");
    await selectPart(page, headings.first());
    await openPanel(page);
    await page.getByTestId("part.save").click();
    await page.getByTestId("save-section.name").fill("Ready");
    await sound(page);
    await page.getByTestId("save-section.save").click();
    await expect(page.getByTestId("save-section")).toBeHidden();
    // On a phone what is kept is with the outline, a tab of the same sheet.
    const sections = page.getByTestId("side-panel.tab.sections");
    if (await sections.isVisible()) await sections.click();
    await page.getByTestId("saved-sections.add.section_1").click();
    await expect(headings).toHaveCount(2);
    await sound(page);
  });

test("long words in another language wrap in the message and in the panel", async ({ page }) => {
  await open(page, "small");
  const heading = message(page).locator("h1");
  await selectPart(page, heading);
  await openPanel(page);
  const long = "Benachrichtigungseinstellungen für Ihre Lieferung wurden soeben aktualisiert";
  await page.getByTestId("message-value.input").first().fill(long);
  await page.getByTestId("message-value.save").first().click();
  await expect(heading).toHaveText(long);
  await sound(page);
  await expect(page.getByTestId("message-inspector.name")).toHaveText(long);
});

test("a slow render leaves the message readable and the prompt in place", async ({ page }) => {
  await open(page, "phone", `${MESSAGE}&slow`);
  const heading = message(page).locator("h1");
  await selectPart(page, heading);
  await openPanel(page);
  await page.getByTestId("side-panel.tab.assistant").click();
  await page.getByTestId("message-demo.words").fill("Come in");
  await page.getByTestId("message-demo.apply").click();
  await expect(heading).toHaveText(HEADING);
  await page.getByTestId("message-demo.words").fill("Come in today");
  await expect(heading).toHaveText("Come in");
  await expect(page.getByTestId("message-demo.words")).toHaveValue("Come in today");
  await expect(page.getByTestId("message-demo.words")).toBeFocused();
});

for (const channel of ["whatsapp", "sms"] as const)
  for (const size of Object.keys(SIZES) as Array<keyof typeof SIZES>)
    test(`a ${channel} form, its preview and the assistant are all in reach, ${size}`, async ({
      page,
    }) => {
      await open(page, size, `${MESSAGE}&channel=${channel}`);
      await expect(page.locator("[data-slot=editor-channel-panes]")).toBeVisible();
      await sound(page);
      const words = page.getByTestId("message-demo.words");
      const tab = page.getByTestId("channel-panes.tab.assistant");
      if (await tab.isVisible()) {
        await expect(words).toBeHidden();
        await tab.click();
        await sound(page);
        await words.fill("Shorter");
        await page.getByTestId("channel-panes.tab.preview").click();
        await expect(words).toBeHidden();
        await tab.click();
        await expect(words).toHaveValue("Shorter");
      }
      await expect(words).toBeVisible();
    });
