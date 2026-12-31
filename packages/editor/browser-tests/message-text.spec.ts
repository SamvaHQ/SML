/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the tests edit, not UI copy. */
import { expect, test, type Page } from "@playwright/test";

// A WhatsApp or SMS message in its preview: one message to read, edited where its words stand.

const LONG = "/?demo=message&channel=whatsapp&long";
const SIZES = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
  small: { width: 320, height: 640 },
} as const;

const run = (page: Page, at: number) => page.getByTestId(`whatsapp-workspace.body-preview.${at}`);
const field = (page: Page, at: number) => page.getByTestId(`whatsapp-workspace.body.${at}`);
const body = (page: Page) => page.locator(".samva-editor-workspace [data-message-part=body]");

const open = async (page: Page, size: keyof typeof SIZES, url = LONG) => {
  await page.setViewportSize(SIZES[size]);
  await page.goto(url);
  const tab = page.getByTestId("channel-panes.tab.preview");
  await expect(page.locator("[data-slot=editor-channel-panes]")).toBeVisible();
  if (await tab.isVisible()) await tab.click();
  await expect(run(page, 1)).toBeVisible();
};

for (const size of ["desktop", "phone", "small"] as const)
  test(`a long message with many fields reads as one, ${size}`, async ({ page }) => {
    await open(page, size);
    // One text with its fields in their places and its own line breaks.
    const read = (await body(page).innerText()).replaceAll("\u200b", "").trim();
    expect(read).toBe(
      [
        "Hi {{ name }}, your order {{ order }} left our workshop on {{ sent }} and should reach {{ place }} by {{ due }}.",
        "",
        "What is in it: a trail pack, a rain cover and the replacement buckle you asked for.",
        "Someone has to sign for it. If nobody is in, the courier leaves a card and tries again the next working day.",
        "",
        "Questions? Reply to this message and we will help, {{ name }}.",
      ].join("\n"),
    );
    // The greeting, the name and what follows share a line.
    const line = await body(page).evaluate((element) =>
      [...element.querySelectorAll("[role=textbox], [data-testid$=locked-chip]")]
        .slice(0, 3)
        .map((part) => {
          const { top, bottom } = part.getClientRects()[0]!;
          return (top + bottom) / 2;
        }),
    );
    expect(Math.max(...line) - Math.min(...line)).toBeLessThan(6);
    // Nothing is cut off at a side, and no part scrolls or hides its text.
    const cut = await page
      .locator(".samva-editor-workspace [data-slot=editor-message-text]")
      .evaluateAll((texts) =>
        texts.flatMap((text) => {
          const card = text.parentElement!.parentElement!.getBoundingClientRect();
          return [text, ...text.querySelectorAll("*")].filter((part) =>
            [...part.getClientRects()].some(
              (box) => box.left < card.left - 0.5 || box.right > card.right + 0.5,
            ),
          );
        }),
      );
    expect(cut).toEqual([]);
    // What to add is asked only of a part with nothing in it.
    await expect(page.locator(".samva-editor-workspace [data-placeholder]")).toHaveCount(0);
  });

test("a part with nothing in it asks for words once", async ({ page }) => {
  await open(page, "desktop", "/?demo=message&channel=whatsapp");
  const asked = page.locator(".samva-editor-workspace [data-placeholder]");
  await expect(asked).toHaveCount(1);
  await expect(asked).toHaveAttribute("data-placeholder", "Add footer");
  await asked.click();
  await page.keyboard.type("Reply STOP to hear no more");
  await expect(page.getByTestId("whatsapp-workspace.slot.footer")).toHaveValue(
    "Reply STOP to hear no more",
  );
  await expect(asked).toHaveCount(0);
});

test("words are typed where they stand and the fields beside them stay", async ({ page }) => {
  await open(page, "desktop");
  const fields = body(page).getByTestId("channel-workspace.locked-chip");
  await expect(fields).toHaveCount(6);
  const second = run(page, 3);
  await expect(second).toHaveText(", your order ");
  // From the start of a run, deleting backwards stops at the field.
  await second.evaluate((element) => {
    (element as HTMLElement).focus();
    getSelection()!.collapse(element.firstChild, 0);
  });
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect(fields).toHaveCount(6);
  await expect(field(page, 1)).toHaveValue("Hi ");
  await expect(body(page)).toHaveAttribute("data-selected", "true");
  // Typing in the middle, faster than it saves, leaves the caret where it is.
  await second.evaluate((element) => getSelection()!.collapse(element.firstChild, 7));
  await page.keyboard.type("latest ", { delay: 15 });
  await expect(second).toHaveText(", your latest order ");
  await expect(field(page, 3)).toHaveValue(", your latest order ");
  await expect(second).toBeFocused();
  // A break in the line is a break in the message, and only one.
  await page.keyboard.press("Enter");
  await page.keyboard.type("new ");
  await expect(field(page, 3)).toHaveValue(", your latest\nnew order ");
  await page.getByTestId("topbar.undo").click();
  await expect(second).toHaveText(", your order ");
  await expect(fields).toHaveCount(6);
});

test("a break at the end shows, and what is pasted keeps its lines but no formatting", async ({
  page,
}) => {
  await open(page, "desktop");
  const last = run(page, 13);
  await expect(last).toHaveText(".");
  const paste = (target: typeof last, text: string) =>
    target.evaluate((element, words) => {
      (element as HTMLElement).focus();
      getSelection()!.selectAllChildren(element);
      getSelection()!.collapseToEnd();
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", words);
      clipboardData.setData("text/html", `<b>${words}</b>`);
      const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData });
      // Firefox leaves the data of a made event out.
      if ((event.clipboardData?.types.length ?? 0) === 0)
        Object.defineProperty(event, "clipboardData", { value: clipboardData });
      element.dispatchEvent(event);
    }, text);
  await paste(last, " Thanks,\r\nFieldwork");
  await expect(field(page, 13)).toHaveValue(". Thanks,\nFieldwork");
  expect(await last.evaluate((element) => element.children.length)).toBe(0);
  const height = (await body(page).boundingBox())!.height;
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await body(page).boundingBox())!.height)
    .toBeGreaterThan(height + 10);
  await page.keyboard.type("Portland");
  await expect(field(page, 13)).toHaveValue(". Thanks,\nFieldwork\nPortland");
  // A header is one line, whatever is put in it.
  const header = page.getByTestId("whatsapp-workspace.preview.header");
  await paste(header, "for\nyou ");
  await expect(page.getByTestId("whatsapp-workspace.slot.header")).toHaveValue(
    "Fieldwork order for you ",
  );
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("whatsapp-workspace.slot.header")).toHaveValue(
    "Fieldwork order for you ",
  );
});

test("the form keeps the spaces between words as they are typed", async ({ page }) => {
  await page.setViewportSize(SIZES.phone);
  await page.goto("/?demo=message&channel=whatsapp");
  const footer = page.getByTestId("whatsapp-workspace.slot.footer");
  await footer.click();
  await page.keyboard.type("Reply STOP to end ");
  await expect(footer).toHaveValue("Reply STOP to end ");
  const last = field(page, 3);
  await last.evaluate((element: HTMLTextAreaElement) => {
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  });
  // The space after the last word was never in the message, and leaving shows that.
  await expect(footer).toHaveValue("Reply STOP to end");
  await page.keyboard.type(" Thanks.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Fieldwork");
  await expect(last).toHaveValue(", your order shipped. Thanks.\nFieldwork");
  await page.getByTestId("channel-panes.tab.preview").click();
  await expect(run(page, 3)).toHaveText(", your order shipped. Thanks.\nFieldwork", {
    useInnerText: true,
  });
});

test("a press under the words goes to the end of them", async ({ page }) => {
  await open(page, "phone", "/?demo=message&channel=whatsapp");
  const text = body(page).locator("[data-slot=editor-message-text]");
  const box = (await text.boundingBox())!;
  await page.mouse.click(box.x + box.width - 4, box.y + box.height - 3);
  await page.keyboard.type(" Thanks.");
  await expect(run(page, 3)).toHaveText(", your order shipped. Thanks.");
});

test("an SMS is written the same way", async ({ page }) => {
  await page.setViewportSize(SIZES.phone);
  await page.goto("/?demo=message&channel=sms");
  await page.getByTestId("channel-panes.tab.preview").click();
  const text = page.getByTestId("sms-workspace.preview-segment.3");
  await expect(text).toHaveText(", your code is ");
  await text.evaluate((element) => {
    (element as HTMLElement).focus();
    getSelection()!.collapse(element.firstChild, 0);
  });
  await page.keyboard.press("Enter");
  await page.keyboard.type("hello");
  await expect(page.getByTestId("sms-workspace.body-segment.3")).toHaveValue(
    "\nhello, your code is ",
  );
});

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
  [980, 800],
  [768, 1024],
  [390, 844],
  [320, 640],
] as const)
  test(`the example on show can be read and changed beside a host's actions, ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${LONG}&host`);
    const picker = page.getByTestId("topbar.fixture");
    await expect(picker).toBeVisible();
    await expect(picker).toHaveValue("standard");
    await expect(picker).toHaveAccessibleName("Example");
    const room = await picker.evaluate((select: HTMLSelectElement) => {
      const style = getComputedStyle(select);
      const words = Object.assign(document.createElement("span"), {
        textContent: select.selectedOptions[0]!.textContent,
      });
      words.style.font = style.font;
      document.body.append(words);
      const wanted = words.getBoundingClientRect().width;
      words.remove();
      const given =
        select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return { wanted, given };
    });
    if (width >= 980) expect(room.given).toBeGreaterThanOrEqual(room.wanted);
    else await expect(picker.locator("xpath=../..").locator("svg").first()).toBeVisible();
    const box = (await picker.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await picker.focus();
    await expect(picker).toBeFocused();
  });
