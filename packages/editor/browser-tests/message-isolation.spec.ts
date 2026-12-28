import { expect, test } from "@playwright/test";

import { inertDocument } from "../src/canvas/inert-document";

const HOSTILE = `<!doctype html><html><head>
<meta http-equiv="refresh" content="0;url=https://refresh.example/">
<script>parent.ran.push("script")</script>
</head><body>
<i id="handler" onclick="parent.ran.push('handler')">handler</i>
<a id="url" href="javascript:parent.ran.push('url')">url</a>
<iframe src="https://frame.example/"></iframe>
<iframe srcdoc="<script>parent.parent.ran.push('srcdoc')</script>"></iframe>
</body></html>`;

test("a message in a frame that may run scripts runs none and stays where it is", async ({
  page,
}) => {
  const outside: string[] = [];
  await page.route(/(?:refresh|frame)\.example\//, (route) => {
    outside.push(route.request().url());
    return route.abort();
  });
  await page.goto("/");
  const seen = await page.evaluate(async (html) => {
    const ran: string[] = [];
    Object.assign(window, { ran });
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
    // Longer than a refresh or a frame would take to ask for its page.
    await new Promise((done) => setTimeout(done, 1_000));
    return { ran, heard, stayed: frame.contentDocument === inner, mode: inner.compatMode };
  }, inertDocument(HOSTILE));
  expect(seen).toEqual({ ran: [], heard: ["handler", "url"], stayed: true, mode: "CSS1Compat" });
  expect(outside).toEqual([]);
});
