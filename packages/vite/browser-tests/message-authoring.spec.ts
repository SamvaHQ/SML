/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the test edits, not UI copy. */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { fieldworkEditor, type FieldworkEditor } from "./fieldwork-editor";
import { keepLocal } from "./local-network";
import { clickRendered, renderedBox, renderedPoint } from "./rendered";

const SHIPPED = "templates/shipped/email.html";
const HEADING = "Your gear is on its way";

let root: string;
let origin: string;
let editor: FieldworkEditor;
let outside: readonly string[];

const read = (path: string) => readFile(join(root, path), "utf8");

test.beforeEach(async ({ page }) => {
  editor = await fieldworkEditor();
  ({ root, origin } = editor);
  outside = await keepLocal(page, origin);
});
test.afterEach(async () => {
  expect(outside).toEqual([]);
  await editor?.close();
});

const openMessage = async (page: Page, path = SHIPPED) => {
  await page.goto(origin);
  await page.getByTestId(`template-card.${path}`).click();
  const frame = page.locator("iframe").contentFrame();
  await frame.locator("h1").waitFor();
  return frame;
};

const selectHeading = async (page: Page) => {
  const frame = await openMessage(page);
  await clickRendered(page, frame.getByText(HEADING));
  const show = page.getByTestId("shell.show-right");
  if (await show.isVisible()) await show.click();
  return frame;
};

/** Whether one string comes before another in the message. */
const inOrder = async (...words: string[]) => {
  const source = await read(SHIPPED);
  const places = words.map((word) => source.indexOf(word));
  return places.every((place, at) => place >= 0 && (at === 0 || place > places[at - 1]!));
};

const typefaceOf = (frame: Awaited<ReturnType<typeof openMessage>>) =>
  frame.getByText(HEADING).evaluate((element) => getComputedStyle(element).fontFamily);

test("a typeface written on one heading shows in the message and undoes in one step", async ({
  page,
}) => {
  const before = await read(SHIPPED);
  const frame = await selectHeading(page);
  const theme = await typefaceOf(frame);
  await page.getByTestId("typeface.fixed").click();
  await page.getByTestId("typeface.font-[Verdana,Geneva,sans-serif]").click();
  await expect(frame.getByText(HEADING)).toHaveCSS("font-family", /Verdana/);
  // The theme sets a typeface for every heading, and the one written here wins over it.
  expect(await read(SHIPPED)).toContain(`<h1 class="font-[Verdana,Geneva,sans-serif]!">${HEADING}`);
  await expect(page.getByTestId("typeface.fallback")).toContainText("Geneva");
  await page.getByTestId("topbar.undo").click();
  await expect(frame.getByText(HEADING)).toHaveCSS("font-family", theme);
  expect(await read(SHIPPED)).toBe(before);
});

for (const { scheme, query } of [
  { scheme: "light", query: "(max-width: 480px)" },
  { scheme: "dark", query: "(prefers-color-scheme: dark)" },
] as const)
  test(`a style shows over the project's own rule for ${query}`, async ({ page }) => {
    // The device says the other scheme, so only the one chosen for the preview counts.
    await page.emulateMedia({ colorScheme: scheme === "dark" ? "light" : "dark" });
    const theme = await read("theme.css");
    await writeFile(
      join(root, "theme.css"),
      `${theme}\n@media ${query} { h1 { text-align: right } }\n`,
    );
    const frame = await openMessage(page);
    await page.getByTestId("canvas.device.mobile").click();
    await page.getByTestId("preview-bar.dark").click();
    const heading = frame.getByText(HEADING);
    await expect(heading).toHaveCSS("text-align", "right");
    await clickRendered(page, heading);
    await page.getByTestId("design-properties.align.center").click();
    await expect.poll(() => read(SHIPPED)).toContain("text-center");
    await expect(heading).toHaveCSS("text-align", "center");
  });

for (const rule of [
  ".note { border-radius: 20px }",
  ".note { border-bottom-right-radius: 20px }",
  "table { .note { @media (min-width: 1px) { border-radius: 20px } } }",
])
  test(`corners show over the project's own ${rule}`, async ({ page }) => {
    const theme = await read("theme.css");
    await writeFile(join(root, "theme.css"), `${theme}\n${rule}\n`);
    const heading = `<h1>${HEADING}</h1>`;
    const note = '<table><tbody><tr><td class="note">Keep this card</td></tr></tbody></table>';
    await writeFile(
      join(root, SHIPPED),
      (await read(SHIPPED)).replace(heading, `${heading}\n  ${note}`),
    );
    const cell = (await openMessage(page)).getByText("Keep this card");
    await clickRendered(page, cell);
    await expect(cell).toHaveCSS("border-bottom-right-radius", "20px");
    await page.getByTestId("design-properties.corners.rounded-none").click();
    await expect.poll(() => read(SHIPPED)).toContain('"note rounded-none!"');
    await expect(cell).toHaveCSS("border-bottom-right-radius", "0px");
  });

test("a section moves by dragging, and by keyboard without losing its place", async ({ page }) => {
  await openMessage(page);
  const row = (words: string) =>
    page.locator("[data-outline-row]").filter({ hasText: words }).first();
  await row(HEADING).dragTo(row("Order FW-2841 has left"), {
    targetPosition: { x: 40, y: 26 },
  });
  await expect.poll(() => inOrder("Thanks,", "has left our workshop", HEADING)).toBe(true);
  await clickRendered(page, page.locator("iframe").contentFrame().getByText(HEADING));
  const up = page.getByTestId("part.move-up");
  await up.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => inOrder("Thanks,", HEADING, "has left our workshop")).toBe(true);
  await expect(up).toBeFocused();
  // The file is written before the editor shows it, and a move waits for that.
  const places = page.locator("[data-outline-row]");
  await expect
    .poll(async () => {
      const rows = await places.allInnerTexts();
      const at = (words: string) => rows.findIndex((text) => text.includes(words));
      return at(HEADING) < at("Order FW-2841 has left");
    })
    .toBe(true);
  await expect(up).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect.poll(() => inOrder(HEADING, "Thanks,", "has left our workshop")).toBe(true);
  await expect(page.getByTestId("message-inspector.name")).toHaveText(HEADING);
});

test("an image comes in with the part that shows it, is cropped, and both undo", async ({
  page,
}) => {
  const before = { email: await read(SHIPPED), assets: await readdir(join(root, "assets")) };
  const frame = await selectHeading(page);
  await page.getByTestId("insert-part").click();
  const choosing = page.waitForEvent("filechooser");
  await page.getByTestId("insert-part.image").click();
  await (await choosing).setFiles(join(root, "assets/first-light.png"));
  const image = frame.getByRole("img", { name: "first light" });
  await expect(image).toBeVisible();
  const [added] = (await readdir(join(root, "assets"))).filter(
    (name) => !before.assets.includes(name),
  );
  await expect(page.getByTestId("image-crop")).toBeVisible();
  await page.getByTestId("image-crop.square").click();
  await page.getByTestId("image-crop.apply").click();
  await expect
    .poll(async () => (await readdir(join(root, "assets"))).length)
    .toBe(before.assets.length + 2);
  await expect
    .poll(() =>
      image.evaluate((element) => {
        const { naturalWidth, naturalHeight } = element as HTMLImageElement;
        return naturalWidth > 0 && naturalWidth === naturalHeight;
      }),
    )
    .toBe(true);
  expect(await readdir(join(root, "assets"))).toContain(added);
  await page.getByTestId("topbar.undo").click();
  await expect
    .poll(async () => (await readdir(join(root, "assets"))).length)
    .toBe(before.assets.length + 1);
  await page.getByTestId("topbar.undo").click();
  await expect.poll(() => read(SHIPPED)).toBe(before.email);
  expect(await readdir(join(root, "assets"))).toEqual(before.assets);
});

test("a missing name shows other words, as the preview without it proves", async ({ page }) => {
  const frame = await openMessage(page);
  await clickRendered(page, frame.getByText("Thanks, Mina."));
  await page.getByTestId("when-missing.choice").selectOption("word");
  await page.getByTestId("when-missing.word").fill("friend");
  await page.getByTestId("when-missing.save").click();
  await expect.poll(() => read("templates/shipped/prepare.js").catch(() => "")).toContain("friend");
  // It was left out without a name before, and the words can only show in its place.
  await expect.poll(() => read(SHIPPED)).not.toContain("data-if");
  await page.getByTestId("when-missing.see").click();
  await expect(frame.getByText("Thanks, friend.")).toBeVisible();
  await page.getByTestId("when-missing.back").click();
  await expect(frame.getByText("Thanks, Mina.")).toBeVisible();
});

for (const width of [390, 320]) {
  test.describe(`on a phone ${width}px wide`, () => {
    test.use({ viewport: { width, height: 760 }, hasTouch: true });

    test("a heading is tapped, changed under the message and undone", async ({ page }) => {
      const before = await read(SHIPPED);
      const frame = await openMessage(page);
      const { x, y } = await renderedPoint(page, frame.getByText(HEADING));
      await page.touchscreen.tap(x, y);
      await page.getByTestId("shell.show-right").tap();
      const sheet = page.getByTestId("side-panel");
      await expect(sheet).toBeVisible();
      // The part stays in view above the sheet that edits it.
      const top = (await sheet.boundingBox())!.y;
      await expect
        .poll(async () => (await renderedBox(page, frame.getByText(HEADING))).y)
        .toBeLessThan(top - 24);
      await page.getByTestId("message-value.input").first().fill("On its way");
      await page.getByTestId("message-value.save").tap();
      await expect(frame.getByText("On its way", { exact: true })).toBeVisible();
      await page.getByTestId("design-properties.align.center").tap();
      await expect.poll(() => read(SHIPPED)).toContain('<h1 class="text-center">On its way');
      await page.getByTestId("side-panel.close").tap();
      await expect(sheet).toBeHidden();
      for (const wanted of ["<h1>On its way", before]) {
        await page.getByTestId("topbar.more").tap();
        // The next step to undo is the one the editor hears of once this one is done.
        const heard = page.waitForResponse(
          (response) =>
            response.request().method() === "GET" &&
            new URL(response.url()).pathname.endsWith("/project"),
        );
        await page.getByTestId("topbar.undo").tap();
        await expect.poll(() => read(SHIPPED)).toContain(wanted);
        await heard;
      }
    });

    test("the message keeps its name in the bar, and the whole of it in the menu", async ({
      page,
    }) => {
      await openMessage(page);
      const name = page.getByTestId("topbar.name");
      expect(await name.evaluate((text) => text.scrollWidth - text.clientWidth)).toBeLessThan(1);
      const channel = page.getByTestId("message-switch.channel");
      await expect(channel).toHaveValue("email");
      await expect(channel).toHaveAccessibleName("Channel");
      await page.getByTestId("topbar.more").tap();
      await expect(page.getByTestId("topbar.full-name")).toHaveText(await name.innerText());
    });

    test("sections move from the sheet without a drag", async ({ page }) => {
      await openMessage(page);
      await page.getByTestId("shell.show-left").tap();
      const row = page.locator("[data-slot=editor-outline-part]").filter({ hasText: HEADING });
      await row.getByTestId("outline.move-down").tap();
      await expect.poll(() => inOrder("Thanks,", HEADING)).toBe(true);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
    });
  });
}
