/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the tests edit, not UI copy. */
import { expect, test, type Page } from "@playwright/test";

// The assistant's sheet on a phone: it leaves the selected part in view, takes the whole height
// when asked or while a keyboard is up, and gives everything back as it was.

const HEADING = "Your parcel is ready";
const PHONES = { phone: { width: 390, height: 844 }, small: { width: 320, height: 640 } } as const;
const KEYBOARD = 300;

/**
 * A keyboard the way iOS shows one: the page keeps its size and less of it is seen. No desktop
 * browser has one, so the page is handed a visual viewport the test can shorten.
 */
const withKeyboard = (page: Page) =>
  page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), {
      scale: 1,
      offsetTop: 0,
      offsetLeft: 0,
      hidden: 0,
    });
    Object.defineProperties(viewport, {
      width: { get: () => document.documentElement.clientWidth / viewport.scale },
      pageTop: { get: () => window.scrollY + viewport.offsetTop },
      height: {
        get: () => (document.documentElement.clientHeight - viewport.hidden) / viewport.scale,
      },
    });
    Object.defineProperty(window, "visualViewport", { value: viewport });
    window.addEventListener("test:viewport", (event) => {
      Object.assign(viewport, (event as CustomEvent).detail);
      viewport.dispatchEvent(new Event("resize"));
    });
  });

const showing = (page: Page, seen: { hidden?: number; offsetTop?: number; scale?: number }) =>
  page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent("test:viewport", { detail })),
    seen,
  );
const raise = (page: Page, hidden: number, offsetTop = 0) => showing(page, { hidden, offsetTop });

const parts = (page: Page) => ({
  sheet: page.getByTestId("side-panel"),
  expand: page.getByTestId("side-panel.expand"),
  words: page.getByTestId("message-demo.words"),
  apply: page.getByTestId("message-demo.apply"),
  answers: page.getByTestId("message-demo.answers"),
  canvas: page.locator("[data-samva-canvas-viewport]"),
  heading: page.locator("iframe").contentFrame().locator("h1"),
  topBar: page.locator("[data-slot=editor-top-bar]"),
});

const openAssistant = async (page: Page, size: keyof typeof PHONES, more = "&chat") => {
  await page.setViewportSize(PHONES[size]);
  await page.goto(`/?demo=message${more}`);
  const { heading, words } = parts(page);
  await expect(heading).toHaveText(HEADING);
  const frame = (await page.locator("iframe").boundingBox())!;
  const scale = frame.width / (await page.locator("iframe").evaluate((one) => one.clientWidth));
  const box = await heading.evaluate((one) => {
    const { x, y, height } = one.getBoundingClientRect();
    return { x, y, height };
  });
  await page.mouse.click(
    frame.x + (box.x + 16) * scale,
    frame.y + (box.y + box.height / 2) * scale,
  );
  await page.getByTestId("shell.show-right").click();
  await page.getByTestId("side-panel.tab.assistant").click();
  await expect(words).toBeVisible();
  await expect(page.getByTestId("message-demo.selected")).toContainText(HEADING);
};

const top = (page: Page, part: "answers" | "canvas") =>
  parts(page)[part].evaluate((element) => element.scrollTop);
const scrollTo = (page: Page, part: "answers" | "canvas", to: number) =>
  parts(page)[part].evaluate((element, at) => {
    element.scrollTop = at;
    return element.scrollTop;
  }, to);

for (const size of ["phone", "small"] as const) {
  test(`the assistant takes the whole height from the keyboard and gives it back, ${size}`, async ({
    page,
  }) => {
    await openAssistant(page, size);
    const { sheet, expand, words, canvas, answers, heading, topBar } = parts(page);
    await words.fill("Come in");
    const message = await scrollTo(page, "canvas", 40);
    const place = await scrollTo(page, "answers", 60);
    expect([message, place]).toEqual([40, 60]);
    const split = (await sheet.boundingBox())!;
    const shown = (await canvas.boundingBox())!;
    const talk = (await answers.boundingBox())!;
    expect(shown.height).toBeGreaterThan(100);

    await expand.focus();
    await page.keyboard.press("Enter");
    const full = (await sheet.boundingBox())!;
    const bar = (await topBar.boundingBox())!;
    expect(full.y).toBeCloseTo(bar.y + bar.height, 0);
    expect(full.y + full.height).toBeCloseTo(split.y + split.height, 0);
    expect((await answers.boundingBox())!.height).toBeGreaterThan(talk.height + 100);
    await expect(expand).toBeFocused();
    await expect(expand).toHaveAccessibleName("Show the message");
    await expect(words).toHaveValue("Come in");
    // Nothing behind it can be reached.
    expect(await canvas.evaluate((element) => element.closest("[inert]") !== null)).toBe(true);

    await page.keyboard.press("Enter");
    await expect(expand).toBeFocused();
    expect(await sheet.boundingBox()).toEqual(split);
    expect(await canvas.boundingBox()).toEqual(shown);
    expect(await top(page, "canvas")).toBe(message);
    expect(await top(page, "answers")).toBe(place);
    await expect(words).toHaveValue("Come in");
    await expect(page.getByTestId("message-demo.selected")).toContainText(HEADING);
    // The part it was about is still the one that changes.
    await page.getByTestId("message-demo.apply").click();
    await expect(heading).toHaveText("Come in");
  });

  test(`writing stays above a keyboard, ${size}`, async ({ page }) => {
    await withKeyboard(page);
    await openAssistant(page, size);
    const { sheet, words, apply, answers, canvas, topBar } = parts(page);
    const split = (await sheet.boundingBox())!;
    const message = await scrollTo(page, "canvas", 40);
    const end = await scrollTo(page, "answers", 10_000);
    await words.fill("Come in");
    await raise(page, KEYBOARD);
    const seen = PHONES[size].height - KEYBOARD;
    // The bars give way: all of what is seen is the conversation's.
    await expect(topBar).toBeHidden();
    const full = (await sheet.boundingBox())!;
    expect(full.y).toBeCloseTo(0, 0);
    expect(full.y + full.height).toBeCloseTo(seen, 0);
    await expect(words).toBeFocused();
    await expect(words).toHaveValue("Come in");
    const send = (await apply.boundingBox())!;
    expect(send.y + send.height).toBeLessThanOrEqual(seen);
    const talk = (await answers.boundingBox())!;
    expect(talk.height).toBeGreaterThan(60);
    // The latest answer stays the one in view.
    const last = (await answers.locator("li").last().boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(talk.y + talk.height + 1);

    // A browser that scrolls what it shows leaves the sheet in what is seen.
    await raise(page, KEYBOARD, 120);
    const moved = (await sheet.boundingBox())!;
    expect(moved.y).toBeCloseTo(120, 0);
    expect(moved.y + moved.height).toBeCloseTo(120 + seen, 0);

    await raise(page, 0);
    await expect(topBar).toBeVisible();
    expect(await sheet.boundingBox()).toEqual(split);
    expect(await top(page, "canvas")).toBe(message);
    expect(await top(page, "answers")).toBe(end);
    await expect(words).toHaveValue("Come in");
    await expect(canvas).toBeVisible();
  });
}

test("a keyboard that shortens the page itself gets the same room", async ({ page }) => {
  await openAssistant(page, "small");
  const { sheet, words, apply, topBar } = parts(page);
  const split = (await sheet.boundingBox())!;
  await words.fill("Come in");
  await page.setViewportSize({ width: 320, height: 340 });
  await expect(topBar).toBeHidden();
  const full = (await sheet.boundingBox())!;
  expect([full.y, full.height]).toEqual([0, 340]);
  const send = (await apply.boundingBox())!;
  expect(send.y + send.height).toBeLessThanOrEqual(340);
  await page.setViewportSize(PHONES.small);
  await expect(topBar).toBeVisible();
  await expect.poll(() => sheet.boundingBox()).toEqual(split);
});

test("the message can be asked for while a keyboard is up", async ({ page }) => {
  await withKeyboard(page);
  await openAssistant(page, "phone");
  const { expand, words, canvas } = parts(page);
  await words.fill("Come in");
  await raise(page, KEYBOARD);
  await expect(expand).toHaveAccessibleName("Show the message");
  await expand.click();
  await expect(words).not.toBeFocused();
  await expect(expand).toHaveAccessibleName("Expand the assistant");
  await expect(canvas).toBeVisible();
  // It holds for this keyboard; the next one gets the room again.
  await raise(page, 0);
  await words.focus();
  await raise(page, KEYBOARD);
  await expect(expand).toHaveAccessibleName("Show the message");
});

test("a keyboard for another field, or a zoom, leaves the message in view", async ({ page }) => {
  await withKeyboard(page);
  await openAssistant(page, "phone");
  const { expand, topBar } = parts(page);
  await expand.focus();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await raise(page, KEYBOARD);
  await expect(expand).toHaveAccessibleName("Expand the assistant");
  await expect(topBar).toBeVisible();
  await raise(page, 0);
  await page.getByTestId("message-demo.words").focus();
  await showing(page, { scale: 2 });
  await expect(expand).toHaveAccessibleName("Expand the assistant");
});

test("tabs, Escape and closing each keep or return the room", async ({ page }) => {
  await openAssistant(page, "phone");
  const { sheet, expand, words, canvas } = parts(page);
  const split = (await sheet.boundingBox())!;
  await words.fill("Come in");
  const place = await scrollTo(page, "answers", 60);
  await expand.click();
  const full = (await sheet.boundingBox())!;
  // The other tabs are about the part, so they show it.
  await page.getByTestId("side-panel.tab.edit").click();
  expect(await sheet.boundingBox()).toEqual(split);
  await expect(expand).toBeHidden();
  expect(await canvas.evaluate((element) => element.closest("[inert]") === null)).toBe(true);
  await page.getByTestId("side-panel.tab.assistant").click();
  expect(await sheet.boundingBox()).toEqual(full);
  await expect(words).toHaveValue("Come in");

  await words.focus();
  await page.keyboard.press("Escape");
  expect(await sheet.boundingBox()).toEqual(split);
  expect(await top(page, "answers")).toBe(place);
  await expect(words).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId("shell.show-right")).toBeFocused();

  // It opens with the message in view again.
  await page.getByTestId("shell.show-right").click();
  await page.getByTestId("side-panel.tab.assistant").click();
  expect(await sheet.boundingBox()).toEqual(split);
  await expand.click();
  await page.getByTestId("side-panel.close").click();
  await expect(page.getByTestId("shell.show-right")).toBeFocused();
});

for (const size of ["phone", "small"] as const)
  test(`what a change came to is said clear of the conversation, ${size}`, async ({ page }) => {
    await openAssistant(page, size);
    const { expand, words, apply, answers, heading } = parts(page);
    await expand.click();
    await words.fill("Come in");
    await apply.click();
    await expect(heading).toHaveText("Come in");
    const notice = page.getByTestId("editor.notice");
    await expect(notice).toBeVisible();
    const said = (await notice.boundingBox())!;
    const talk = (await answers.boundingBox())!;
    const tabs = (await page.getByTestId("side-panel.tab.edit").boundingBox())!;
    expect(said.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
    expect(said.y + said.height).toBeLessThanOrEqual(talk.y);
    // Back on the message, it stands over the message and not over the prompt.
    await expand.click();
    await expect(notice).toBeVisible();
    const over = (await notice.boundingBox())!;
    const sheet = (await parts(page).sheet.boundingBox())!;
    expect(over.y + over.height).toBeLessThanOrEqual(sheet.y);
  });
