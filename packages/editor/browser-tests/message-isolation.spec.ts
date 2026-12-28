import { expect, test, type Page } from "@playwright/test";

import { inertDocument } from "../src/canvas/inert-document";

declare global {
  interface Window {
    /** What a message managed to run. Every script in these messages adds its name here. */
    ran: string[];
    hostMessage?: string;
  }
}

const SCRIPT = `<script>parent.ran.push("early")</script>`;
const HOSTILE = `<html><head>
<meta http-equiv="refresh" content="0;url=https://refresh.example/plain">
<meta http-equiv="&#114;efr&#x65;sh" content="0;url=https://refresh.example/encoded">
<meta " http-equiv=refresh content="0;url=https://refresh.example/quote">
<script>parent.ran.push("script")</script>
</head><body>
<i id="handler" onclick="parent.ran.push('handler')">handler</i>
<a id="url" href="javascript:parent.ran.push('url')">url</a>
<iframe src="https://frame.example/"></iframe>
<iframe srcdoc="<script>parent.parent.ran.push('srcdoc')</script>"></iframe>
</body></html>`;

/** What a message can put before its content, and whether it still selects standards mode. */
const OPENINGS: readonly (readonly [name: string, html: string, standards: boolean])[] = [
  ["a doctype", "<!doctype html>", true],
  [
    "the doctype of an email",
    '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">',
    true,
  ],
  ["a comment that ends at once", `<!-->${SCRIPT}--><!doctype html>`, false],
  ["a comment that ends after a dash", `<!--->${SCRIPT}--><!doctype html>`, false],
  ["a comment that ends with a bang", `<!-- a --!>${SCRIPT}--><!doctype html>`, false],
  ["a byte order mark", `\uFEFF<!doctype html>${SCRIPT}`, false],
  ["a no-break space", `\u00A0<!doctype html>${SCRIPT}`, false],
  ["a doctype that ends inside its name", `<!doctype html public ">${SCRIPT}">`, false],
];

const watchOutside = async (page: Page): Promise<readonly string[]> => {
  const outside: string[] = [];
  await page.route(/(?:refresh|frame)\.example\//, (route) => {
    outside.push(route.request().url());
    return route.abort();
  });
  await page.addInitScript(() => (window.ran = []));
  return outside;
};

test("a message in a frame that may run scripts runs none and stays where it is", async ({
  page,
}) => {
  const outside = await watchOutside(page);
  await page.goto("/");
  const seen = await page.evaluate(
    async (messages) => {
      const frames = messages.map((html) => {
        const frame = document.createElement("iframe");
        frame.setAttribute("sandbox", "allow-same-origin allow-scripts");
        document.body.append(frame);
        const inner = frame.contentDocument!;
        inner.open();
        inner.write(html);
        inner.close();
        const heard: string[] = [];
        inner.addEventListener("click", (event) => heard.push((event.target as Element).id));
        for (const id of ["handler", "url"]) inner.getElementById(id)!.click();
        return { frame, inner, heard };
      });
      // Longer than a refresh or a frame would take to ask for its page.
      await new Promise((done) => setTimeout(done, 1_000));
      return {
        ran: window.ran,
        frames: frames.map(({ frame, inner, heard }) => ({
          heard,
          stayed: frame.contentDocument === inner,
          standards: inner.compatMode === "CSS1Compat",
        })),
      };
    },
    OPENINGS.map(([, opening]) => inertDocument(`${opening}${HOSTILE}`)),
  );
  expect(seen.ran).toEqual([]);
  expect(OPENINGS.map(([name], index) => [name, seen.frames[index]])).toEqual(
    OPENINGS.map(([name, , standards]) => [
      name,
      { heard: ["handler", "url"], stayed: true, standards },
    ]),
  );
  expect(outside).toEqual([]);
});

for (const prepare of [false, true])
  test(`a host's message is held the same way ${prepare ? "after" : "without"} preparation`, async ({
    page,
  }) => {
    const outside = await watchOutside(page);
    await page.addInitScript((html) => {
      window.hostMessage = html;
    }, `\uFEFF<!-->${SCRIPT}--><!doctype html>${HOSTILE}`);
    await page.goto(`/preview-document.html${prepare ? "" : "?prepare=off"}`);
    const canvas = page.locator("iframe").first().contentFrame();
    await expect(canvas.locator("#handler")).toBeVisible();
    await canvas.locator("#handler").click();
    await page.getByTestId("topbar.preview").click();
    const preview = page.locator("iframe").nth(1).contentFrame();
    await expect(preview.locator("#handler")).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(canvas.locator("#handler")).toBeVisible();
    await expect(preview.locator("#handler")).toBeVisible();
    expect(await page.evaluate(() => window.ran)).toEqual([]);
    expect(outside).toEqual([]);
  });
