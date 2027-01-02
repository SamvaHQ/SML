import { expect, test, type Page } from "@playwright/test";

// `?demo=message&host&brand`: a top bar as full as a dashboard makes it, with a long name, a long
// brand and five host actions. The laptop widths are where its controls used to collide.

const TITLE = "Quarterly product announcement for returning customers";
const BAR = `/?demo=message&host&brand&title=${encodeURIComponent(TITLE)}`;

const open = async (page: Page, width: number) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(BAR);
  // The narrow bar has no room for the brand at all.
  await expect(
    page
      .getByTestId(width < 720 ? "topbar.more" : "topbar.brand-pending")
      .or(page.getByTestId("topbar.brand")),
  ).toBeVisible();
  if (width >= 720) await expect(page.getByTestId("topbar.brand")).toBeVisible();
};

/** The top bar's controls that overlap another, or whose middle a click would not reach. */
const collisions = (page: Page) =>
  page.locator("[data-slot=editor-top-bar]").evaluate((bar) => {
    const controls = [
      ...bar.querySelectorAll<HTMLElement>("button, [data-slot=editor-top-bar-name]"),
    ]
      .map((element) => ({
        element,
        name: element.getAttribute("aria-label") ?? element.textContent!.trim(),
        box: element.getBoundingClientRect(),
      }))
      .filter(({ box }) => box.width > 0);
    return controls.flatMap(({ element, name, box }, at) => {
      const over = controls
        .slice(at + 1)
        // The view switch's tabs sit inside its group, and buttons never inside each other.
        .filter(
          (other) =>
            Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left) > 0.5,
        )
        .map((other) => `${name} overlaps ${other.name}`);
      const reached = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      const blocked =
        !(element as HTMLButtonElement).disabled && !element.contains(reached)
          ? [`${name} cannot be clicked`]
          : [];
      const outside = box.right > window.innerWidth + 0.5 ? [`${name} is off screen`] : [];
      return [...over, ...blocked, ...outside];
    });
  });

for (const width of [1440, 1366, 1297, 1280, 1279, 1100, 800, 390])
  test(`no top bar control covers another at ${width}px`, async ({ page }) => {
    await open(page, width);
    await expect.poll(() => collisions(page)).toEqual([]);
  });

test("a crowded bar folds its labels, keeps their names, and unfolds with room", async ({
  page,
}) => {
  await open(page, 1297);
  const send = page.getByTestId("message-demo.send");
  const back = page.getByTestId("topbar.back");
  await expect(send).toHaveText("✉");
  await expect(send).toHaveAccessibleName("Send a test");
  await expect(back).toHaveText("");
  await expect(back).toHaveAccessibleName("Back to templates");

  await page.setViewportSize({ width: 1720, height: 900 });
  await expect(send).toContainText("Send a test");
  await expect(back).toHaveText("Templates");
  await expect.poll(() => collisions(page)).toEqual([]);

  await page.setViewportSize({ width: 1297, height: 900 });
  await expect(send).toHaveText("✉");
  await expect.poll(() => collisions(page)).toEqual([]);
});

test("the brand menu opens from the middle of its button and from the keyboard", async ({
  page,
}) => {
  await open(page, 1297);
  const brand = page.getByTestId("topbar.brand");
  await expect(brand).toHaveAccessibleName("Brand: Northwind Seasonal Collection");
  await brand.click();
  const current = page.getByTestId("topbar.brand-option.northwind");
  await expect(current).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  await expect(brand).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(current).toBeVisible();
});
