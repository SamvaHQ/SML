import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { EXAMPLES, PREPARED, RAW, walkingClub, WEEK } from "../tests/support/walking-club";
import { projectEditor, type FieldworkEditor } from "./fieldwork-editor";
import { keepLocal } from "./local-network";
import { closeMenus, openView, view } from "./rendered";

// Inputs no example holds, looked at and kept where an author looks at the examples.

let editor: FieldworkEditor;
let outside: readonly string[];

test.beforeEach(async ({ page }) => {
  // One example: the picker is there for what is generated from it.
  const files = { ...walkingClub({ [WEEK]: source(RAW) }) };
  for (const name of Object.keys(EXAMPLES))
    if (name !== "standard") delete files[`templates/week/examples/${name}.json`];
  editor = await projectEditor(files);
  outside = await keepLocal(page, editor.origin);
});
test.afterEach(async () => {
  expect(outside).toEqual([]);
  await editor?.close();
});

const source = (meeting: string): string =>
  (walkingClub()[WEEK] as string).replace(PREPARED, meeting);

const examples = () => readdir(join(editor.root, "templates/week/examples"));

const picker = (page: Page) => page.getByTestId(/^(?:preview-bar|topbar)\.fixture$/);

/** A phone has no room for the picker, and keeps the examples with what else there is to view. */
const inMenu = async (page: Page) => (await picker(page).count()) === 0;

const choose = async (page: Page, label: RegExp) => {
  await expect(page.locator("iframe, [data-slot=editor-channel-panes]").first()).toBeVisible();
  if (await inMenu(page)) {
    await view(page, "view-menu.example", { radio: label });
    return;
  }
  const option = picker(page).locator("optgroup[label=Generated] option", { hasText: label });
  await expect(option.first()).toBeAttached();
  await picker(page).selectOption((await option.first().getAttribute("value"))!);
};

const expectExample = async (page: Page, name: string) => {
  if (!(await inMenu(page))) return expect(picker(page)).toHaveValue(name);
  await expect
    .poll(async () => {
      await openView(page);
      await page.getByTestId("view-menu.example").click();
      const checked = await page
        .getByRole("menuitemradio", { name, exact: true })
        .getAttribute("aria-checked");
      await closeMenus(page);
      return checked;
    })
    .toBe("true");
};

const LOOKS = [
  { name: "light", colorScheme: "light", viewport: { width: 1440, height: 900 } },
  { name: "dark", colorScheme: "dark", viewport: { width: 1440, height: 900 } },
  { name: "phone", colorScheme: "light", viewport: { width: 390, height: 844 } },
  { name: "phone-dark", colorScheme: "dark", viewport: { width: 390, height: 844 } },
] as const;

for (const { name, colorScheme, viewport } of LOOKS) {
  test(`an input the message refuses is explained in place of a preview, ${name}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize(viewport);
    await page.goto(editor.origin);
    await page.getByTestId(`template-card.${WEEK}`).click();
    await choose(page, /^Without meeting/);
    const refusal = page.getByTestId("generated.refusal");
    await expect(refusal).toContainText("This message doesn’t take this input");
    await expect(refusal).toContainText("meeting");
    await expect(page.locator("iframe")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`refused-${name}.png`) });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await page.getByTestId("generated.back").click();
    await expect(page.locator("iframe").first()).toBeVisible();
    await expectExample(page, "standard");
    await expect(page.getByTestId("generated.refusal")).toHaveCount(0);
  });

  test(`a generated input is shown, kept and taken back, ${name}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize(viewport);
    await page.goto(editor.origin);
    await page.getByTestId(`template-card.${WEEK}`).click();
    await choose(page, /walks/);
    await expect(page.getByTestId("generated.notice")).toContainText("Generated from standard");
    await page.screenshot({ path: info.outputPath(`shown-${name}.png`) });
    expect(await examples()).toEqual(["standard.json"]);
    await page.getByTestId("generated.keep").click();
    await page.getByTestId("generated.keep.name").fill("standard");
    await expect(page.getByTestId("generated.keep.problem")).toBeVisible();
    await page.getByTestId("generated.keep.name").fill("quiet-week");
    await expect(page.getByTestId("generated.keep.content")).toContainText("Alder Ramblers");
    await page.screenshot({ path: info.outputPath(`keep-${name}.png`) });
    expect(await examples()).toEqual(["standard.json"]);
    await page.getByTestId("generated.keep.name").press("Enter");
    await expectExample(page, "quiet-week");
    expect(await examples()).toEqual(["quiet-week.json", "standard.json"]);
    expect(
      JSON.parse(
        await readFile(join(editor.root, "templates/week/examples/quiet-week.json"), "utf8"),
      ),
    ).toMatchObject({ club: "Alder Ramblers" });
    await expect(page.getByTestId("generated.keep")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`kept-${name}.png`) });
    const more = page.getByTestId("topbar.more");
    if (await more.isVisible()) await more.click();
    await page.getByTestId("topbar.undo").click();
    await expect.poll(examples).toEqual(["standard.json"]);
    await expectExample(page, "standard");
  });
}

test("a text message shows a generated input in its own place", async ({ page }, info) => {
  await page.goto(editor.origin);
  await page.getByTestId("template-card.templates/week/sms.txt").click();
  await choose(page, /^Without club/);
  await expect(page.getByTestId("generated.refusal")).toContainText("club");
  await expect(page.getByTestId("sms-workspace.preview-heading")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("refused-sms.png") });
  await page.getByTestId("generated.back").click();
  await expect(page.getByTestId("sms-workspace.preview-heading")).toBeVisible();
});

test("the keyboard reaches the inputs, the way back and the form that keeps one", async ({
  page,
}) => {
  await page.goto(editor.origin);
  await page.getByTestId(`template-card.${WEEK}`).click();
  await choose(page, /walks/);
  await page.getByTestId("generated.keep").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("generated.keep.name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("generated.keep")).toBeFocused();
  await page.getByTestId("generated.back").focus();
  await page.keyboard.press("Enter");
  await expect(picker(page)).toHaveValue("standard");
  await expect(picker(page)).toBeFocused();
});
