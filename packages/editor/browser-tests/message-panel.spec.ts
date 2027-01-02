/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the tests edit, not UI copy. */
import { expect, test, type Page } from "@playwright/test";

import {
  closePanel,
  HEADING,
  MESSAGE,
  message,
  openAssistant,
  openControls,
  selectPart,
  shown,
  sound,
  visit,
} from "./message-page";

// The panel beside an HTML message: the controls of a part, the host's assistant, and what is kept.

const SIZES = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 768, height: 1024 },
  phone: { width: 390, height: 844 },
  small: { width: 320, height: 640 },
  // What a 1280px window at 200% zoom leaves.
  zoomed: { width: 640, height: 400 },
} as const;

const open = (page: Page, size: keyof typeof SIZES, url = MESSAGE) => visit(page, SIZES[size], url);

for (const size of Object.keys(SIZES) as Array<keyof typeof SIZES>)
  test(`the assistant changes the selected part in view and takes it back, ${size}`, async ({
    page,
  }) => {
    await open(page, size);
    const heading = message(page).locator("h1");
    await expect(heading).toHaveText(HEADING);
    await selectPart(page, heading);
    await openControls(page);
    await sound(page);
    await openAssistant(page);
    await expect(page.getByTestId("message-demo.selected")).toContainText(HEADING);
    await page.getByTestId("message-demo.words").fill("Come in");
    // A look at the controls and back leaves what was typed.
    await closePanel(page);
    await selectPart(page, heading);
    await openControls(page);
    await openAssistant(page);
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
    if (SIZES[size].width > 760) expect(part.right).toBeLessThanOrEqual(panel.x);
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
    await openControls(page);
    await page.getByTestId("part.save").click();
    await page.getByTestId("save-section.name").fill("Ready");
    await sound(page);
    await page.getByTestId("save-section.save").click();
    await expect(page.getByTestId("save-section")).toBeHidden();
    // On a phone what is kept is with the blocks, a sheet of their own.
    if (size === "small") {
      await page.getByTestId("side-panel.done").click();
      await page.getByTestId("dock.blocks").click();
    }
    await page.getByTestId("saved-sections.toggle").click();
    await page.getByTestId("saved-sections.add.section_1").click();
    await expect(headings).toHaveCount(2);
    await sound(page);
  });

test("long words in another language wrap in the message and in the panel", async ({ page }) => {
  await open(page, "small");
  const heading = message(page).locator("h1");
  await selectPart(page, heading);
  await openControls(page);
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
  await openAssistant(page);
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
