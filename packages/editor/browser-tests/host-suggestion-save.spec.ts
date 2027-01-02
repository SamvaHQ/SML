/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the test edits, not UI copy. */
import { expect, test, type Page } from "@playwright/test";

// `?demo=message&hostApply`: the assistant writes its words through the project itself, as a
// dashboard's own assistant does, so the editor learns of them only from the change stream.

const SUGGESTED = "/?demo=message&versions&hostApply";

const message = (page: Page) => page.locator("iframe").contentFrame();

/** Click the part where the scaled preview draws it. */
const selectHeading = async (page: Page) => {
  const inside = await message(page)
    .getByRole("heading")
    .evaluate((element) => {
      const { x, y, height } = element.getBoundingClientRect();
      return { x, y, height };
    });
  const frame = page.locator("iframe");
  const box = (await frame.boundingBox())!;
  const scale = box.width / (await frame.evaluate((element) => element.clientWidth));
  await page.mouse.click(
    box.x + inside.x * scale + 16,
    box.y + (inside.y + inside.height / 2) * scale,
  );
};

for (const panel of ["assistant", "edit"] as const)
  test(`an applied suggestion is saved as version 2 from the ${panel} panel`, async ({ page }) => {
    await page.setViewportSize({ width: 1297, height: 900 });
    await page.goto(SUGGESTED);
    const status = page.getByTestId("statusbar.save-version");
    const save = page.getByTestId("topbar.save-version");
    await save.click();
    await expect(status).toHaveText("Saved as version 1");

    await selectHeading(page);
    await page.getByTestId("side-panel.tab.assistant").click();
    await page.getByTestId("message-demo.words").fill("Come in");
    await page.getByTestId("message-demo.apply").click();
    await expect(message(page).getByRole("heading")).toHaveText("Come in");
    await expect(status).toHaveText("Changes not in a version yet");

    await page.getByTestId(`side-panel.tab.${panel}`).click();
    await save.click();
    await expect(status).toHaveText("Saved as version 2");
    await expect(save).toBeHidden();
    await expect(message(page).getByRole("heading")).toHaveText("Come in");
  });
