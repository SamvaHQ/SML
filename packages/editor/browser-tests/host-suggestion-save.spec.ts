/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the test edits, not UI copy. */
import { expect, test } from "@playwright/test";

import { message, openAssistant, openControls, selectPart } from "./message-page";

// `?demo=message&hostApply`: the assistant writes its words through the project itself, as a
// dashboard's own assistant does, so the editor learns of them only from the change stream.

const SUGGESTED = "/?demo=message&versions&hostApply";

for (const panel of ["assistant", "edit"] as const)
  test(`an applied suggestion is saved as version 2 from the ${panel} panel`, async ({ page }) => {
    await page.setViewportSize({ width: 1297, height: 900 });
    await page.goto(SUGGESTED);
    const status = page.getByTestId("statusbar.save-version");
    const save = page.getByTestId("topbar.save-version");
    await save.click();
    await expect(status).toHaveText("Saved as version 1");

    await selectPart(page, message(page).getByRole("heading"));
    await openAssistant(page);
    await page.getByTestId("message-demo.words").fill("Come in");
    await page.getByTestId("message-demo.apply").click();
    await expect(message(page).getByRole("heading")).toHaveText("Come in");
    await expect(status).toHaveText("Changes not in a version yet");

    if (panel === "edit") await openControls(page);
    await save.click();
    await expect(status).toHaveText("Saved as version 2");
    await expect(save).toBeHidden();
    await expect(message(page).getByRole("heading")).toHaveText("Come in");
  });
