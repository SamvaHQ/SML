import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { PREPARE, PREPARED, RAW, walkingClub, WEEK } from "../tests/support/walking-club";
import { projectEditor, type FieldworkEditor } from "./fieldwork-editor";
import { keepLocal } from "./local-network";

// An edit that changes no example and asks more of the sender, made where an author makes it.

let editor: FieldworkEditor;
let outside: readonly string[];

test.beforeEach(async ({ page }) => {
  editor = await projectEditor(walkingClub());
  outside = await keepLocal(page, editor.origin);
});
test.afterEach(async () => {
  expect(outside).toEqual([]);
  await editor?.close();
});

const read = (path: string) => readFile(join(editor.root, path), "utf8");

const openSource = async (page: Page) => {
  await page.goto(editor.origin);
  await page.getByTestId(`template-card.${WEEK}`).click();
  await page.getByTestId("workspace.tab.source").click();
};

const LOOKS = [
  { name: "light", colorScheme: "light", viewport: { width: 1440, height: 900 } },
  { name: "dark", colorScheme: "dark", viewport: { width: 1440, height: 900 } },
  { name: "phone", colorScheme: "light", viewport: { width: 390, height: 844 } },
  { name: "phone-dark", colorScheme: "dark", viewport: { width: 390, height: 844 } },
] as const;

for (const { name, colorScheme, viewport } of LOOKS)
  test(`a shared file says what a sender has to change before it is saved, ${name}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize(viewport);
    await openSource(page);
    await page.getByTestId("source-workspace.file").selectOption(PREPARE);
    const before = await read(PREPARE);
    const field = page.getByTestId("source-workspace.shared");
    await field.fill(before.replace('meeting ?? ""', "meeting.trim()"));
    await expect(page.getByTestId("message-value.warning")).toContainText(
      "Senders must now include meeting.",
    );
    await expect(page.getByTestId("source-workspace.save")).toBeEnabled();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await page.screenshot({ path: info.outputPath(`before-saving-${name}.png`) });
    await page.getByTestId("message-value.why").first().click();
    await expect(page.getByTestId("source-workspace.save")).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`before-saving-why-${name}.png`) });
    await page.getByTestId("source-workspace.cancel").click();
    await expect(page.getByTestId("message-value.warning")).toHaveCount(0);
    expect(await read(PREPARE)).toBe(before);
  });

for (const { name, colorScheme, viewport } of LOOKS)
  test(`the message keeps the warning until the change is undone, ${name}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize(viewport);
    await openSource(page);
    const before = await read(WEEK);
    await page.getByTestId("source-workspace.authored-html").fill(before.replace(PREPARED, RAW));
    await expect.poll(() => read(WEEK)).toContain(RAW);
    const badge = page.getByTestId("statusbar.checks-trigger");
    await expect(page.getByTestId("statusbar.sender-input")).toContainText(
      "Senders must now include meeting.",
    );
    // The announcement leaves the keyboard in the text that is being written.
    await expect(page.getByTestId("source-workspace.authored-html")).toBeFocused();
    await expect(badge).toHaveAccessibleName(/warning/);
    await badge.click();
    const check = page.getByTestId("check.diagnostic:sender-input-changed").first();
    await check.locator("summary").click();
    await expect(check).toContainText("view.hasMeeting");
    await expect(check).toContainText(WEEK);
    await expect(check).not.toContainText("`");
    await page.screenshot({ path: info.outputPath(`checks-${name}.png`) });
    await check.getByTestId("finding.source").click();
    await expect(check).toHaveCount(0);
    expect(
      await page
        .getByTestId("source-workspace.authored-html")
        .evaluate((field: HTMLTextAreaElement) =>
          field.value.slice(field.selectionStart, field.selectionEnd),
        ),
    ).toBe(RAW);
    await page.keyboard.press("Escape");
    const more = page.getByTestId("topbar.more");
    if (await more.isVisible()) await more.click();
    await page.getByTestId("topbar.undo").click();
    await expect.poll(() => read(WEEK)).toBe(before);
    await expect(page.getByTestId("check.diagnostic:sender-input-changed")).toHaveCount(0);
    await expect(badge).not.toHaveAccessibleName(/warning/);
  });

for (const { name, colorScheme, viewport } of LOOKS)
  test(`a comparison says what a sender has to change where nothing looks different, ${name}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize(viewport);
    await openSource(page);
    const before = await read(WEEK);
    await page.getByTestId("source-workspace.authored-html").fill(before.replace(PREPARED, RAW));
    await expect.poll(() => read(WEEK)).toContain(RAW);
    await page.getByTestId("workspace.tab.visual").click();
    await page.getByTestId("preview-bar.compare").click();
    await page.getByTestId("preview-bar.compare.0").click();
    const sender = page.getByTestId("compare.sender");
    await expect(sender).toContainText("Senders must now include meeting.");
    // The field list follows the message, or it would call optional what was just asked for.
    if (viewport.width > 1000)
      await expect(page.locator('[data-variable="meeting"]')).toContainText("required");
    await expect(page.getByTestId("compare")).toContainText("Nothing a reader sees is different");
    await page.screenshot({ path: info.outputPath(`compare-${name}.png`) });
    // A source that does not compile is not one that asks for nothing.
    await writeFile(join(editor.root, WEEK), before.replace(PREPARED, "{{ view.meeting"));
    await expect(sender).toHaveAttribute("data-status", "unknown");
    await writeFile(join(editor.root, WEEK), before.replace(PREPARED, RAW));
    await expect(sender).toHaveAttribute("data-status", "compared");
    await sender.getByTestId("finding.source").click();
    await expect(page.getByTestId("source-workspace.authored-html")).toBeVisible();
  });
