/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the test edits, not UI copy. */
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer as createHttpServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { samvaEditor } from "@samva/vite";
import { loadProject } from "@samva/vite/project";
import { createServer, type ViteDevServer } from "vite";

import { keepLocal } from "./local-network";

const FIELDWORK = resolve(import.meta.dirname, "../../../examples/fieldwork");
const EMAIL = "templates/shipped/email.html";
const BUTTON = "components/primary-button.html";
const SHELL = "components/brand-email.html";
const STANDARD = "templates/shipped/examples/standard.json";

let root: string;
let origin: string;
let server: ViteDevServer;
let http: Server;
let outside: readonly string[];

const read = (path: string) => readFile(join(root, path), "utf8");

test.beforeEach(async ({ page }) => {
  root = await mkdtemp(join(tmpdir(), "samva-fieldwork-"));
  await cp(FIELDWORK, root, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|dist)(?:\/|$)/.test(path.slice(FIELDWORK.length)),
  });
  server = await createServer({
    root,
    configFile: false,
    logLevel: "error",
    server: { middlewareMode: true, hmr: false },
    plugins: [samvaEditor()],
  });
  http = createHttpServer(server.middlewares);
  await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  outside = await keepLocal(page, origin);
});
test.afterEach(async () => {
  expect(outside).toEqual([]);
  await server?.close();
  http?.closeAllConnections();
  await new Promise<void>((done) => http?.close(() => done()));
  await rm(root, { recursive: true, force: true });
});

const openMessage = async (page: Page, path: string) => {
  await page.goto(origin);
  await page.getByTestId(`template-card.${path}`).click();
  return page.locator("iframe").contentFrame();
};

const showInspector = async (page: Page) => {
  const show = page.getByTestId("shell.show-right");
  if (await show.isVisible()) await show.click();
};

/** The text of the element the inspector is on, in the preview on screen. */
const selectedText = async (page: Page) => {
  const path = await page
    .locator("[data-slot=editor-element-inspector]")
    .getAttribute("data-instance-path");
  return page
    .locator("iframe")
    .contentFrame()
    .locator(`[data-samva-instance="${path}"]`)
    .textContent();
};

test("a button label is edited where the message uses the button", async ({ page }) => {
  const before = { email: await read(EMAIL), button: await read(BUTTON) };
  const frame = await openMessage(page, EMAIL);
  await frame.getByText("Track order").click();
  await showInspector(page);
  const label = page.getByTestId("design-properties.text.children");
  await expect(label).toHaveValue("Track order");
  await label.fill("Follow shipment");
  await label.press("Enter");
  await expect(frame.getByRole("link", { name: "Follow shipment" })).toHaveAttribute(
    "href",
    "https://example.com/t/a93",
  );
  await expect
    .poll(() => read(EMAIL))
    .toBe(before.email.replace(">Track order<", ">Follow shipment<"));
  expect(await read(BUTTON)).toBe(before.button);

  await page.getByTestId("source.undo").click();
  await expect(frame.getByRole("link", { name: "Track order" })).toBeVisible();
  await expect.poll(() => read(EMAIL)).toBe(before.email);
});

test("a link in the message is selected and never followed", async ({ page }) => {
  const frame = await openMessage(page, EMAIL);
  const link = frame.getByRole("link", { name: "Track order" });
  await expect(link).toHaveAttribute("href", "https://example.com/t/a93");
  await showInspector(page);
  const frames = () => page.frames().map((item) => item.url());
  const before = frames();
  for (const follow of [
    () => link.click(),
    () => link.dblclick(),
    async () => {
      await link.focus();
      await page.keyboard.press("Enter");
    },
  ]) {
    await follow();
    await expect.poll(() => selectedText(page)).toBe("Track order");
  }
  // The message is still the document in the frame, and nothing was asked of the link's site.
  await expect(link).toBeVisible();
  expect(frames()).toEqual(before);
  expect(outside).toEqual([]);
});

test("a button's call takes no classes, and its label still does change", async ({ page }) => {
  const before = { email: await read(EMAIL), button: await read(BUTTON) };
  const frame = await openMessage(page, EMAIL);
  const message = frame.locator("body");
  await frame.getByText("Track order").click();
  await showInspector(page);
  const shown = await message.innerText();
  await page.getByTestId("source.advanced-toggle").click();
  await expect(page.getByTestId("source.class-refusal")).toContainText(BUTTON);
  await expect(page.getByTestId("source.classes")).toHaveCount(0);
  expect(await read(EMAIL)).toBe(before.email);
  expect(await message.innerText()).toBe(shown);

  const label = page.getByTestId("design-properties.text.children");
  await label.fill("Follow shipment");
  await label.press("Enter");
  await expect(frame.getByRole("link", { name: "Follow shipment" })).toBeVisible();
  await expect
    .poll(() => read(EMAIL))
    .toBe(before.email.replace(">Track order<", ">Follow shipment<"));
  expect(await read(BUTTON)).toBe(before.button);
});

test("content goes only into a component that shows it, and the source view takes any draft", async ({
  page,
}) => {
  await writeFile(
    join(root, "components/plain-heading.html"),
    '<h2 class="plain-heading">{{ props.copy }}</h2>\n',
  );
  const call = '<plain-heading copy="Packed with care"></plain-heading>';
  const start = (await read(EMAIL)).replace("<primary-button", `${call}\n  <primary-button`);
  await writeFile(join(root, EMAIL), start);
  const frame = await openMessage(page, EMAIL);
  const message = frame.locator(".sheet");
  const heading = frame.getByRole("heading", { name: "Packed with care" });
  await heading.click();
  await showInspector(page);
  const shown = await message.innerText();
  const reviewInsert = async (html: string) => {
    await page.getByTestId("source.advanced-toggle").click();
    await page.getByTestId("source.structure-toggle").click();
    await page.getByTestId("source.insert").fill(html);
    await page.getByTestId("source.review-insert").click();
  };
  await reviewInsert("<p>Lost</p>");
  await expect(page.getByTestId("source.structure-refusal")).toContainText("plain-heading");
  await expect(page.getByTestId("source.apply-structure")).toBeDisabled();

  // A move has nowhere to go inside the component either: this message does not write its content.
  await frame.getByText("Your gear is on its way").click();
  await page.getByTestId("source.advanced-toggle").click();
  await page.getByTestId("source.structure-toggle").click();
  const target = await heading.getAttribute("data-samva-instance");
  await page.getByTestId("source.destination").selectOption(target);
  await page.getByTestId("source.review-move").click();
  await expect(page.getByRole("alert")).toContainText("components/plain-heading.html");
  await expect(page.getByTestId("source.apply-structure")).toHaveCount(0);
  expect(await read(EMAIL)).toBe(start);
  expect(await message.innerText()).toBe(shown);

  // The button's component has a slot, so its call takes more content.
  await frame.getByText("Track order").click();
  await reviewInsert("<b> today</b>");
  await expect(page.getByTestId("source.structure-refusal")).toHaveCount(0);
  await page.getByTestId("source.apply-structure").click();
  await expect(frame.getByRole("link", { name: "Track order today" })).toBeVisible();
  const slotted = start.replace("Track order</", "Track order<b> today</b></");
  await expect.poll(() => read(EMAIL)).toBe(slotted);

  // Source is where a draft may be wrong for a while.
  await page.getByTestId("workspace.tab.source").click();
  const editor = page.getByTestId("source-workspace.authored-html");
  const draft = slotted.replace(call, call.replace("></", "><p>Draft</p></"));
  await editor.fill(draft);
  await expect.poll(() => read(EMAIL)).toBe(draft);
  await editor.fill(slotted);
  await expect.poll(() => read(EMAIL)).toBe(slotted);
  await page.getByTestId("workspace.tab.visual").click();
  await expect(heading).toBeVisible();
});

test("the editor and a check name the same revision, before and after an outside edit", async ({
  page,
}) => {
  const revisionOf = async (path: string) => {
    const project = await loadProject({ root, assetBase: "https://assets.example.com" });
    return project.catalog.templates.find((entry) => entry.entryPath === path)?.trace?.revision;
  };
  const shown = async (path: string) => {
    const response = await page.request.get(
      `${origin}/api/document?id=${encodeURIComponent(path)}`,
    );
    return ((await response.json()) as { readonly rev: string }).rev;
  };
  const frame = await openMessage(page, EMAIL);
  await expect(frame.getByText("Questions? Reply to this email.")).toBeVisible();
  const first = await revisionOf(EMAIL);
  expect(await shown(EMAIL)).toBe(first);

  const shell = await read(SHELL);
  await writeFile(
    join(root, SHELL),
    shell.replace("Questions? Reply to this email.", "Questions? We’re here."),
  );
  await expect(frame.getByText("Questions? We’re here.")).toBeVisible();
  for (const path of [EMAIL, "templates/reset/email.html"])
    expect(await shown(path)).toBe(await revisionOf(path));
  expect(await revisionOf(EMAIL)).not.toBe(first);
});

test("a selected row stays selected when the input is reordered, and is dropped when it leaves", async ({
  page,
}) => {
  const frame = await openMessage(page, EMAIL);
  await frame.getByText("Rain cover").click();
  await showInspector(page);
  await expect.poll(() => selectedText(page)).toBe("Rain cover");

  const example = JSON.parse(await read(STANDARD)) as {
    readonly order: { readonly items: readonly { readonly name: string }[] };
  };
  const withItems = (items: readonly unknown[]) =>
    writeFile(
      join(root, STANDARD),
      JSON.stringify({ ...example, order: { ...example.order, items } }, null, 2),
    );
  await withItems(example.order.items.toReversed());
  await expect(
    frame
      .locator(".item-name, td")
      .filter({ hasText: /^(Rain cover|Trail pack)$/ })
      .first(),
  ).toHaveText("Rain cover");
  await expect.poll(() => selectedText(page)).toBe("Rain cover");

  await withItems(example.order.items.filter((item) => item.name !== "Rain cover"));
  await expect(frame.getByText("Rain cover")).toHaveCount(0);
  await expect(page.locator("[data-slot=editor-element-inspector]")).toHaveCount(0);
});

test("WhatsApp and SMS files are edited as text around their placeholders", async ({ page }) => {
  const sms = await read("templates/shipped/sms.txt");
  await openMessage(page, "templates/shipped/sms.txt");
  const body = page.getByTestId("sms-workspace.body-segment.1");
  await expect(body).toHaveValue("Fieldwork order ");
  await expect(page.getByTestId("sms-workspace.category")).toHaveCount(0);
  await body.fill("Your Fieldwork order ");
  await expect
    .poll(() => read("templates/shipped/sms.txt"))
    .toBe(sms.replace("Fieldwork order", "Your Fieldwork order"));

  const whatsapp = await read("templates/shipped/whatsapp.html");
  await openMessage(page, "templates/shipped/whatsapp.html");
  const greeting = page.getByTestId("whatsapp-workspace.body.1");
  await expect(greeting).toHaveValue("Hi ");
  await greeting.fill("Hello ");
  await expect
    .poll(() => read("templates/shipped/whatsapp.html"))
    .toBe(whatsapp.replace("Hi {{", "Hello {{"));
  // Its link ends in a value, so the preview reads the message's whole form.
  await expect(page.locator(".samva-editor-workspace").getByText("Track order")).toBeVisible();
});

test("a WhatsApp comment outlives an edit beside it, and a file that loses text is not edited", async ({
  page,
}) => {
  const path = "templates/shipped/whatsapp.html";
  const plain = await read(path);
  const noted = plain.replace(/(<wa-body>\s*)/, "$1<!-- approved --> ");
  expect(noted).not.toBe(plain);
  await writeFile(join(root, path), noted);
  await openMessage(page, path);
  const greeting = page.getByTestId("whatsapp-workspace.body.3");
  await expect(greeting).toHaveValue("Hi ");
  await greeting.fill("Hello ");
  await expect.poll(() => read(path)).toBe(noted.replace("Hi {{", "Hello {{"));

  const broken = plain.replace("</wa-body>", "<!-- never closed </wa-body>");
  await writeFile(join(root, path), broken);
  await expect(page.getByText("This comment is never closed")).toBeVisible();
  await expect(greeting).toHaveCount(0);
  expect(await read(path)).toBe(broken);
});
