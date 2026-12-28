/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the test edits, not UI copy. */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { fieldworkEditor, type FieldworkEditor } from "./fieldwork-editor";
import { keepLocal } from "./local-network";

// A message of `examples/fieldwork-full` in Hindi, whose words are in `locales/hi.json`.

const EMAIL = "templates/reset/email.hi.html";
const FILES = [
  EMAIL,
  "locales/hi.json",
  "locales/en.json",
  "locales/ar.json",
  "templates/reset/examples/standard.json",
];
const TITLE = "नया पासवर्ड चुनें";

let editor: FieldworkEditor;
let outside: readonly string[];

const files = async (): Promise<Record<string, string>> =>
  Object.fromEntries(
    await Promise.all(
      FILES.map(async (path) => [path, await readFile(join(editor.root, path), "utf8")] as const),
    ),
  );

test.beforeEach(async ({ page }) => {
  editor = await fieldworkEditor("fieldwork-full");
  outside = await keepLocal(page, editor.origin);
});
test.afterEach(async () => {
  expect(outside).toEqual([]);
  await editor?.close();
});

test("words are edited in the message's own language, and compared once the source compiles", async ({
  page,
}) => {
  const before = await files();
  await page.goto(editor.origin);
  await page.getByTestId(`template-card.${EMAIL}`).click();
  const frame = page.locator("iframe").contentFrame();
  await frame.getByRole("heading", { name: TITLE }).click();
  const show = page.getByTestId("shell.show-right");
  if (await show.isVisible()) await show.click();
  const words = page.getByTestId("message-value.input").first();
  await expect(words).toHaveValue(TITLE);
  await words.fill('पासवर्ड "अभी" बदलें');
  await page.getByTestId("message-value.save").click();
  await expect(frame.getByRole("heading", { name: 'पासवर्ड "अभी" बदलें' })).toBeVisible();
  expect(await files()).toEqual({
    ...before,
    "locales/hi.json": before["locales/hi.json"]!.replace(TITLE, 'पासवर्ड \\"अभी\\" बदलें'),
  });

  await page.getByTestId("preview-bar.compare").click();
  await page.getByTestId("preview-bar.compare.0").click();
  const comparison = page.getByTestId("compare");
  await expect(page.getByTestId("compare.changes")).toContainText(TITLE);
  await writeFile(join(editor.root, EMAIL), before[EMAIL]!.replace("</h1>", "</h2>"));
  await expect(page.getByTestId("compare.unknown")).toContainText("The source did not compile");
  await expect(comparison).toContainText("Last good");
  await writeFile(join(editor.root, EMAIL), before[EMAIL]!);
  await expect(page.getByTestId("compare.changes")).toContainText(TITLE);
  await expect(comparison).not.toContainText("Last good");
});
