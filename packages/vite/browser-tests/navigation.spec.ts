/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the test edits, not UI copy. */
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { fieldworkEditor, type FieldworkEditor } from "./fieldwork-editor";
import { keepLocal } from "./local-network";

const EMAIL = "templates/shipped/email.html";
const SMS = "templates/shipped/sms.txt";
const SHELL = "components/brand-email.html";

let editor: FieldworkEditor;
let outside: readonly string[];

const read = (path: string) => readFile(join(editor.root, path), "utf8");
const addressOf = (id: string) => `${editor.origin}/#${encodeURIComponent(id)}`;
const words = (page: Page) => page.getByTestId("message-value.input").first();
const dialog = (page: Page) => page.getByTestId("editor.leave-dialog");
const picker = (page: Page) => page.getByTestId(`template-card.${EMAIL}`);

test.beforeEach(async ({ page }) => {
  editor = await fieldworkEditor();
  outside = await keepLocal(page, editor.origin);
  // Somewhere to go back to that is not the editor; Firefox drops a blank first page.
  await page.goto("data:text/html,before");
  await page.goto(editor.origin);
  await picker(page).click();
});
test.afterEach(async () => {
  expect(outside).toEqual([]);
  await editor?.close();
});

/** Type new words for the button's label, and leave them unsaved. */
const typeLabel = async (page: Page) => {
  await page.locator("iframe").contentFrame().getByText("Track order").click();
  const show = page.getByTestId("shell.show-right");
  if (await show.isVisible()) await show.click();
  await words(page).fill("Follow shipment");
  await expect(page.getByTestId("message-value.save")).toBeEnabled();
};

/** Everything the author had before a refused move is as it was. */
const expectUntouched = async (page: Page) => {
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(addressOf(EMAIL));
  await expect(words(page)).toHaveValue("Follow shipment");
  await expect(words(page)).toBeFocused();
  await expect(page.getByTestId("message-value.save")).toBeEnabled();
};

const back = (page: Page) => page.evaluate(() => window.history.back());
const forward = (page: Page) => page.evaluate(() => window.history.forward());

test("Back asks before dropping typed words, and goes only with consent", async ({ page }) => {
  const source = await read(EMAIL);
  await typeLabel(page);
  for (const _ of ["once", "and again"]) {
    await back(page);
    await expect(dialog(page)).toContainText("Follow shipment");
    await expect(page).toHaveURL(addressOf(EMAIL));
    await page.getByTestId("editor.leave-dialog.stay").click();
    await expectUntouched(page);
  }
  // A second Back while the question is open does not get past it.
  await back(page);
  await expect(dialog(page)).toBeVisible();
  await expect(page).toHaveURL(addressOf(EMAIL));
  await back(page);
  await expect(page).toHaveURL(`${editor.origin}/`);
  await expect(page).toHaveURL(addressOf(EMAIL));
  await page.keyboard.press("Escape");
  await expectUntouched(page);

  await back(page);
  await page.getByTestId("editor.leave-dialog.leave").click();
  await expect(picker(page)).toBeVisible();
  await expect(page).toHaveURL(`${editor.origin}/`);
  expect(await read(EMAIL)).toBe(source);

  // Nothing is held now, so the browser's own moves are free, both ways.
  await forward(page);
  await expect(page.locator("iframe").contentFrame().getByText("Track order")).toBeVisible();
  await expect(page).toHaveURL(addressOf(EMAIL));
  await back(page);
  await expect(picker(page)).toBeVisible();
});

test("Forward and an address typed by hand ask too, and each goes where it was going", async ({
  page,
}) => {
  await page.getByTestId("topbar.back").click();
  await page.getByTestId(`template-card.${SMS}`).click();
  await expect(page.getByTestId("sms-workspace.body-segment.1")).toBeVisible();
  await back(page);
  await back(page);
  await typeLabel(page);
  await forward(page);
  await page.getByTestId("editor.leave-dialog.stay").click();
  await expectUntouched(page);

  const open = (id: string) =>
    page.evaluate((hash) => {
      window.location.hash = hash;
    }, encodeURIComponent(id));
  await open(SMS);
  await page.getByTestId("editor.leave-dialog.stay").click();
  await expectUntouched(page);
  await open(SMS);
  await page.getByTestId("editor.leave-dialog.leave").click();
  await expect(page.getByTestId("sms-workspace.body-segment.1")).toBeVisible();
  await expect(page).toHaveURL(addressOf(SMS));
  await back(page);
  await expect(page.locator("iframe").contentFrame().getByText("Track order")).toBeVisible();
});

test("Back right after typing in Source takes the text along", async ({ page }) => {
  const source = await read(EMAIL);
  await page.getByTestId("workspace.tab.source").click();
  const next = source.replace(">Track order<", ">Follow shipment<");
  await page.getByTestId("source-workspace.authored-html").fill(next);
  await back(page);
  await expect(picker(page)).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(`${editor.origin}/`);
  expect(await read(EMAIL)).toBe(next);
});

test("Back keeps a shared file's text in Source until its author agrees", async ({ page }) => {
  const shell = await read(SHELL);
  await page.getByTestId("workspace.tab.source").click();
  await page.getByTestId("source-workspace.file").selectOption(SHELL);
  const field = page.getByTestId("source-workspace.shared");
  const next = shell.replace("Reply to this email.", "Write to us.");
  await field.fill(next);
  await back(page);
  await page.getByTestId("editor.leave-dialog.stay").click();
  await expect(field).toHaveValue(next);
  await expect(field).toBeFocused();
  await expect(page).toHaveURL(addressOf(EMAIL));
  await expect(page.getByTestId("source-workspace.save")).toBeEnabled();
  await page.getByTestId("source-workspace.save").click();
  await expect.poll(() => read(SHELL)).toBe(next);
  await expect(page.getByTestId("source-workspace.save")).toHaveCount(0);
  await back(page);
  await expect(picker(page)).toBeVisible();
});

test("a reload asks while something would be lost, and not otherwise", async ({ page }) => {
  const asked: string[] = [];
  let accept = false;
  page.on("dialog", (question) => {
    asked.push(question.type());
    void (accept ? question.accept() : question.dismiss());
  });
  await page.reload();
  expect(asked).toEqual([]);
  await expect(page).toHaveURL(addressOf(EMAIL));

  await typeLabel(page);
  // A refused reload never finishes loading, so it is started and left.
  await page.evaluate(() => setTimeout(() => window.location.reload(), 0));
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  await expectUntouched(page);

  accept = true;
  await page.reload();
  expect(asked).toEqual(["beforeunload", "beforeunload"]);
  await expect(page.locator("iframe").contentFrame().getByText("Track order")).toBeVisible();
  // The history before the reload still leads back to the list.
  await back(page);
  await expect(picker(page)).toBeVisible();
});

test("a move out of the editor altogether asks as a reload does", async ({ page }) => {
  let asked = 0;
  page.on("dialog", (question) => {
    asked += 1;
    void question.dismiss();
  });
  await typeLabel(page);
  // Past the list, to the page the tab showed before the editor.
  await page.evaluate(() => window.history.go(-2));
  await expect.poll(() => asked).toBe(1);
  await expectUntouched(page);
});

test("words typed for a message stay when its file goes, until the author leaves", async ({
  page,
}) => {
  await typeLabel(page);
  const catalog = page.waitForResponse((response) => response.url().endsWith("/api/templates"));
  await rm(join(editor.root, EMAIL));
  await catalog;
  await expect(words(page)).toHaveValue("Follow shipment");
  await page.getByTestId("topbar.back").click();
  await page.getByTestId("editor.leave-dialog.leave").click();
  await expect(page.getByTestId(`template-card.${SMS}`)).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
});
