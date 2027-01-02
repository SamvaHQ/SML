/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the tests edit, not UI copy. */
import { expect, test, type Page } from "@playwright/test";

import {
  closePanel,
  message,
  openAssistant,
  openControls,
  selectPart,
  shown,
  sound,
  visit,
} from "./message-page";

// A whole message with blocks, designs and a host's own surfaces, at every width the editor has a
// layout for and on both sides of each line between two.

const WEEKEND = "/?demo=message&versions&weekend";
const TITLE = "Sleep out for first light.";

const LAYOUTS = [
  [320, "phone"],
  [390, "phone"],
  [760, "phone"],
  [761, "narrow"],
  [768, "narrow"],
  [1024, "narrow"],
  [1089, "narrow"],
  [1090, "standard"],
  [1279, "standard"],
  [1280, "wide"],
  [1440, "wide"],
] as const;

const open = async (page: Page, width: number, height = width <= 760 ? 844 : 900) => {
  await visit(page, { width, height }, WEEKEND);
  await expect(headline(page)).toBeVisible();
};
const headline = (page: Page) => message(page).locator("h1").first();
const shell = (page: Page) => page.locator(".samva-editor-shell").first();
/** The ways to add a block that are in view. A side that is shut is inert and keeps its own. */
const addBlock = (page: Page) =>
  page.locator("[data-testid=add-part]:not([inert] *)").filter({ visible: true });
const explore = (page: Page) => page.getByTestId("explore");

/** Choose how the message is worked on, from the top bar or a phone's dock. */
const write = async (page: Page) => {
  const dock = page.getByTestId("dock.write");
  if (await dock.isVisible()) await dock.click();
  else await page.getByRole("tab", { name: "Write" }).click();
  await expect(page.getByTestId("write-pane")).toBeVisible();
};
const design = async (page: Page) => {
  const bar = page.getByTestId("write-bar.design");
  if (await bar.isVisible()) await bar.click();
  else await page.getByRole("tab", { name: "Design" }).click();
  await expect(page.getByTestId("write-pane")).toBeHidden();
};
const showDesigns = async (page: Page) => {
  const dock = page.getByTestId("dock.explore");
  await ((await dock.isVisible()) ? dock : page.getByTestId("canvas-bar.explore")).click();
  await expect(explore(page)).toBeVisible();
};
const blocks = async (page: Page) => {
  const dock = page.getByTestId("dock.blocks");
  if (await dock.isVisible()) return dock.click();
  const toggle = page.getByTestId("shell.show-left");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
};

/** Controls a finger or a pointer cannot reach at their middle. */
const covered = (page: Page) =>
  shell(page).evaluate((root) =>
    [
      ...root.querySelectorAll<HTMLElement>(
        "[data-slot=editor-top-bar] button, [data-slot=editor-canvas-bar] button, [data-slot=editor-dock] button, [data-slot=editor-write-bar] button",
      ),
    ]
      .filter((control) => control.checkVisibility() && control.closest("[inert]") === null)
      .filter((control) => {
        const { x, y, width, height } = control.getBoundingClientRect();
        const there = document.elementFromPoint(x + width / 2, y + height / 2);
        return !(control.contains(there) || there?.contains(control));
      })
      .map((control) => control.getAttribute("aria-label") ?? control.textContent),
  );

for (const [width, layout] of LAYOUTS)
  test(`every way to work on a message is in reach at ${width}px`, async ({ page }) => {
    await open(page, width);
    await expect(shell(page)).toHaveAttribute("data-layout", layout);
    await sound(page);
    expect(await covered(page)).toEqual([]);

    // One way to add a block at a time, wherever Blocks stand.
    await expect(addBlock(page)).toHaveCount(layout === "phone" ? 0 : 1);
    await blocks(page);
    await expect(addBlock(page)).toHaveCount(1);
    await sound(page);
    if (layout === "phone") await closePanel(page);
    // A tablet's Blocks stand over the message.
    if (layout === "narrow") await page.keyboard.press("Escape");

    await selectPart(page, headline(page));
    await openControls(page);
    await sound(page);
    await page.getByTestId("message-inspector.advanced").click();
    await expect(page.getByTestId("block-style")).toBeVisible();
    await sound(page);
    await closePanel(page);

    await write(page);
    await expect(page.getByTestId("manuscript.words").first()).toBeVisible();
    await sound(page);
    expect(await covered(page)).toEqual([]);
    await design(page);

    await showDesigns(page);
    await expect(page.getByTestId("explore.apply")).toBeVisible();
    await sound(page);
    await page.getByTestId("explore.back").click();
    await expect(explore(page)).toHaveCount(0);
  });

test("a window narrowed, widened and turned keeps what was typed and what was open", async ({
  page,
}) => {
  await open(page, 1440);
  await openAssistant(page);
  await page.getByTestId("message-demo.words").fill("A warmer opening");
  const words = page.getByTestId("message-demo.words");
  for (const [width, height, layout] of [
    [1100, 800, "standard"],
    [844, 390, "narrow"],
    [390, 844, "phone"],
    [1440, 900, "wide"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(shell(page)).toHaveAttribute("data-layout", layout);
    await expect(words).toHaveValue("A warmer opening");
    await sound(page);
  }
  // The wide layout has both sides open again, as they were.
  await expect(page.getByTestId("outline.inbox")).toBeVisible();
  await expect(words).toBeVisible();
});

test("an editor in a part of a wide window goes by its own width", async ({ page }) => {
  await open(page, 1440);
  const give = (width: number) =>
    shell(page).evaluate((element, px) => {
      element.parentElement!.style.cssText += `;width:${px}px;flex:none`;
    }, width);
  for (const [width, layout] of [
    [1090, "standard"],
    [1089, "narrow"],
    [700, "phone"],
    [390, "phone"],
    [1280, "wide"],
  ] as const) {
    await give(width);
    await expect(shell(page)).toHaveAttribute("data-layout", layout);
    // Nothing of it stands outside the room it was given, whatever the window has.
    expect(
      await shell(page).evaluate((root) => {
        const edge = root.getBoundingClientRect().right + 0.5;
        return [...root.querySelectorAll<HTMLElement>("button")]
          .filter((one) => one.checkVisibility() && one.closest("[inert]") === null)
          .filter((one) => one.getBoundingClientRect().right > edge)
          .map((one) => one.getAttribute("aria-label") ?? one.textContent);
      }),
    ).toEqual([]);
    expect(await covered(page)).toEqual([]);
  }
});

test("another example, width and appearance leave Blocks as they were", async ({ page }) => {
  await open(page, 1440);
  const rows = page.locator("[data-outline-row]");
  const before = await rows.count();
  expect(before).toBeGreaterThan(3);
  for (const option of ["canvas.device.mobile", "preview-bar.dark", "canvas.device.desktop"]) {
    await page.getByTestId("canvas-bar.view").click();
    await page.getByTestId(option).click();
    await page.keyboard.press("Escape");
    await expect(rows).toHaveCount(before);
  }
});

test("the width a recipient is shown at is the author's, through every layout", async ({
  page,
}) => {
  await open(page, 1440);
  const width = () => page.locator("iframe").evaluate((frame) => frame.clientWidth);
  const choose = async (device: "mobile" | "desktop") => {
    await page.getByTestId("canvas-bar.view").click();
    await page.getByTestId(`canvas.device.${device}`).click();
    await page.keyboard.press("Escape");
  };
  const desktop = await width();
  for (const size of [1090, 1089, 768]) {
    await page.setViewportSize({ width: size, height: 900 });
    await expect.poll(width).toBe(desktop);
  }
  await choose("mobile");
  const mobile = await width();
  expect(mobile).toBeLessThan(desktop);
  for (const size of [1089, 1090, 390, 1440]) {
    await page.setViewportSize({ width: size, height: 900 });
    await expect.poll(width).toBe(mobile);
  }
  // A phone starts with the message as a phone shows it, and gives the other width back after.
  await choose("desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(width).toBe(mobile);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(width).toBe(desktop);
});

test("a part picked on a phone stands clear of the sheet that edits it", async ({ page }) => {
  await open(page, 390);
  for (const label of ["Choose your weekend", TITLE]) {
    await blocks(page);
    await page.locator("[data-outline-row]:not([inert] *)").filter({ hasText: label }).click();
    const sheet = page.getByTestId("side-panel");
    await expect(page.getByTestId("side-panel.done")).toBeVisible();
    const part = label === TITLE ? headline(page) : message(page).getByText(label);
    await expect
      .poll(async () => {
        const { top, bottom } = await shown(page, part);
        const bar = (await page.locator("[data-slot=editor-top-bar]").boundingBox())!;
        return top > bar.y + bar.height && bottom < (await sheet.boundingBox())!.y;
      })
      .toBe(true);
    await page.getByTestId("side-panel.done").click();
  }
});

for (const width of [1440, 1090])
  test(`a draft and a version are told apart while one is saved, ${width}`, async ({ page }) => {
    await visit(page, { width, height: 900 }, "/?demo=message&weekend&versions=fails");
    const above = page.getByTestId("topbar.save-note");
    const below = page.getByTestId("statusbar.save-version");
    await expect(above).toHaveText("Draft saved");
    await expect(below).toHaveText("Changes not in a version yet");
    await page.getByTestId("topbar.save-version").click();
    await expect(above).toHaveText("Saving version…");
    await expect(below).toHaveText("Saving version…");
    await expect(above).toContainText("Version not saved");
    await expect(below).toHaveText("Couldn't save: The workspace is out of space.");
    expect(await covered(page)).toEqual([]);
    await sound(page);
    await page.getByTestId("topbar.save-version").click();
    await expect(above).toHaveText("Saving version…");
    await expect(above).toHaveText("Version 1 saved");
    await expect(below).toHaveText("Saved as version 1");
  });

test("blocks are added, moved and taken back with the keyboard alone", async ({ page }) => {
  await open(page, 1440);
  const before = await message(page).locator("body").innerText();
  await page.getByTestId("outline.inbox").focus();
  const row = page.locator("[data-outline-row]").filter({ hasText: TITLE }).first();
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(row).toBeFocused();
  const add = page.getByTestId("block-tools.add");
  await expect(add).toBeVisible();
  await add.focus();
  await expect(add).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByTestId("block-tools.add.text").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => message(page).locator("body").innerText()).not.toBe(before);
  // What was added is the selected one, so its words are a step away.
  await openControls(page);
  await expect(page.getByTestId("message-value.input").first()).toBeVisible();
  await page.getByTestId("topbar.undo").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => message(page).locator("body").innerText()).toBe(before);
  await expect(page.getByTestId("topbar.undo")).toBeFocused();
});

test("words written in the manuscript are the message's, and one step back", async ({ page }) => {
  await open(page, 1440);
  await write(page);
  const field = page.getByTestId("manuscript.words").filter({ hasText: TITLE });
  await field.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Leave before the first light.");
  // Going on to the next words keeps these.
  await page
    .getByTestId("manuscript.words")
    .filter({ hasText: "Walk in on Friday" })
    .last()
    .focus();
  await expect(headline(page)).toHaveText("Leave before the first light.");
  await design(page);
  await expect(headline(page)).toBeInViewport();
  await page.getByTestId("topbar.undo").click();
  await expect(headline(page)).toHaveText(TITLE);
});

/** The message as a mail client gets it, in a window of its own. */
const mail = async (page: Page) => {
  const html = await page
    .locator("iframe")
    .evaluate((frame: HTMLIFrameElement) => frame.contentDocument!.documentElement.outerHTML);
  const client = await page.context().newPage();
  await client.setContent(html);
  return client;
};

test("a phone's own styles show below 480px and nowhere else", async ({ page }) => {
  await open(page, 1440);
  await selectPart(page, headline(page));
  await openControls(page);
  await page.getByTestId("message-inspector.advanced").click();
  await page.getByTestId("block-style.scope.phone").click();
  const size = () =>
    headline(page).evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
  const base = await size();
  for (let times = 0; times < 4; times += 1)
    await page.getByTestId("block-style.fontSize.less").click();
  const chosen = Number.parseFloat((await page.getByTestId("block-style.fontSize").textContent())!);
  expect(chosen).toBeLessThan(base);
  // Choosing the phone's styles shows the phone.
  await expect.poll(size).toBe(chosen);
  const client = await mail(page);
  const at = async (width: number) => {
    await client.setViewportSize({ width, height: 900 });
    return client
      .locator("h1")
      .first()
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
  };
  expect(await at(479)).toBe(chosen);
  expect(await at(481)).toBe(base);
  expect(await at(1000)).toBe(base);
  await client.close();
});

test("two columns stand side by side at a message's full width and stack under it", async ({
  page,
}) => {
  await open(page, 1440);
  await page.getByTestId("add-part").click();
  await page.getByTestId("add-part.columns").click();
  const first = message(page).getByText("Write the first column here.");
  await expect(first).toBeVisible();
  const client = await mail(page);
  const stacked = async (width: number) => {
    await client.setViewportSize({ width, height: 900 });
    const one = (await client.getByText("Write the first column here.").boundingBox())!;
    const two = (await client.getByText("Write the second column here.").boundingBox())!;
    return two.y >= one.y + one.height;
  };
  expect(await stacked(1000)).toBe(false);
  expect(await stacked(601)).toBe(false);
  expect(await stacked(599)).toBe(true);
  expect(await stacked(375)).toBe(true);
  await client.close();
});

test("a message in a shared card is laid out part by part", async ({ page }) => {
  await visit(page, { width: 1440, height: 900 }, `${WEEKEND}&card`);
  await expect(headline(page)).toBeVisible();
  const rows = page.locator("[data-outline-row]");
  await expect(rows.filter({ hasText: TITLE })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Choose your weekend" })).toHaveCount(1);
  // With nothing chosen, a new block goes to the end of the card and not under the footer.
  await page.getByTestId("add-part").click();
  await page.getByTestId("add-part.text").click();
  const added = message(page).getByText("Write your message here.");
  await expect(added).toBeVisible();
  expect(
    await added.evaluate((element) => element.closest("td")?.textContent?.includes("Sleep out")),
  ).toBe(true);
  await page.getByTestId("topbar.undo").click();
  await expect(added).toHaveCount(0);
  await showDesigns(page);
  await page.getByTestId("explore.choice.postcard").click();
  await expect(page.getByTestId("explore.apply")).toBeEnabled();
  await page.getByTestId("explore.apply").click();
  await expect(explore(page)).toHaveCount(0);
  await expect(rows.filter({ hasText: "Two columns" }).first()).toBeVisible();
});

for (const width of [1440, 390])
  test(`a design is tried beside the message, applied and taken back, ${width}`, async ({
    page,
  }) => {
    await open(page, width);
    const words = await message(page).locator("body").innerText();
    await showDesigns(page);
    const back = page.getByTestId("explore.back");
    await expect(back).toBeVisible();
    if (width === 390) await page.getByTestId("explore.settings.open").click();
    await page.getByTestId("explore.fine-tune").click();
    await page.getByTestId("explore.density.airy").click();
    if (width === 390) await page.getByTestId("explore.settings.close").click();
    await expect(page.getByTestId("explore.apply")).toBeEnabled();
    await sound(page);
    await page.getByTestId("explore.apply").click();
    await expect(explore(page)).toHaveCount(0);
    await expect(page.getByTestId("topbar.undo")).toBeEnabled();
    // Every word it had is still there, in whatever order the design gives them.
    const sorted = (text: string) => text.split(/\s+/).filter(Boolean).toSorted().join(" ");
    await expect
      .poll(async () => sorted(await message(page).locator("body").innerText()))
      .toBe(sorted(words));
    await page.getByTestId("topbar.undo").click();
    await expect.poll(() => message(page).locator("body").innerText()).toBe(words);
  });

test("Escape leaves the designs where they were opened from", async ({ page }) => {
  await open(page, 1440);
  await page.getByTestId("canvas-bar.explore").focus();
  await page.keyboard.press("Enter");
  await expect(explore(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(explore(page)).toHaveCount(0);
  await expect(page.getByTestId("canvas-bar.explore")).toBeFocused();
});

test("nothing glides for someone who asked for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, 1440);
  await expect(page.locator("[data-slot=editor-side-panel]")).toHaveCSS(
    "transition-property",
    "none",
  );
  const moves = await shell(page).evaluate((root) =>
    [...root.querySelectorAll("[data-editor-rail]")].map(
      (rail) => getComputedStyle(rail).transitionProperty,
    ),
  );
  expect(new Set(moves)).toEqual(new Set(["none"]));
});
