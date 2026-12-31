/* oxlint-disable samva/no-copy-string-selector -- The words are the message the project holds and the test edits, not UI copy. */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { loadProject } from "@samva/vite/project";

import { fieldworkEditor, type FieldworkEditor } from "./fieldwork-editor";
import { keepLocal } from "./local-network";

const EMAIL = "templates/shipped/email.html";
const BUTTON = "components/primary-button.html";
const SHELL = "components/brand-email.html";
const STANDARD = "templates/shipped/examples/standard.json";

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

const openMessage = async (page: Page, path: string) => {
  await page.goto(origin);
  await page.getByTestId(`template-card.${path}`).click();
  return page.locator("iframe").contentFrame();
};

const showInspector = async (page: Page) => {
  const show = page.getByTestId("shell.show-right");
  if (await show.isVisible()) await show.click();
};

/** Write the first value the inspector shows and save it, as the project allows. */
const saveValue = async (page: Page, text: string) => {
  await page.getByTestId("message-value.input").first().fill(text);
  await page.getByTestId("message-value.save").click();
};

/** Open the exact source of the selected element. */
const showMarkup = async (page: Page) => {
  await page.getByTestId("source.advanced-toggle").click();
};

/** Edit where the message uses the component, rather than the component. */
const editItsCall = (page: Page) => page.getByTestId("source.scope").selectOption("1");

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
  await expect(page.getByTestId("message-value.input").first()).toHaveValue("Track order");
  await saveValue(page, "Follow shipment");
  await expect(frame.getByRole("link", { name: "Follow shipment" })).toHaveAttribute(
    "href",
    "https://example.com/t/a93",
  );
  await expect
    .poll(() => read(EMAIL))
    .toBe(before.email.replace(">Track order<", ">Follow shipment<"));
  expect(await read(BUTTON)).toBe(before.button);

  await page.getByTestId("topbar.undo").click();
  await expect(frame.getByRole("link", { name: "Track order" })).toBeVisible();
  await expect.poll(() => read(EMAIL)).toBe(before.email);
});

test("typed words stay with their button when one change writes above and below it", async ({
  page,
}) => {
  const frame = await openMessage(page, EMAIL);
  const input = page.getByTestId("message-value.input").first();
  await frame.getByText("Track order").click();
  await showInspector(page);
  await input.fill("Follow shipment");
  const button = /<primary-button[^]*<\/primary-button>/.exec(await read(EMAIL))![0];
  const next = (await read(EMAIL)).replace(
    button,
    `<p>Track details</p>\n  ${button}\n  <p>Keep this receipt</p>`,
  );
  await writeFile(join(root, EMAIL), next);
  for (const words of ["Track details", "Keep this receipt"]) {
    await frame.getByText(words).click();
    await expect(input).toHaveValue(words);
    await expect(page.getByTestId("message-value.save")).toHaveCount(0);
  }
  await frame.getByText("Track order").click();
  await expect(input).toHaveValue("Follow shipment");
  await page.getByTestId("message-value.save").click();
  await expect.poll(() => read(EMAIL)).toBe(next.replace("Track order", "Follow shipment"));
  await expect(frame.getByRole("link", { name: "Follow shipment" })).toBeVisible();
  await page.getByTestId("topbar.undo").click();
  await expect(frame.getByRole("link", { name: "Track order" })).toBeVisible();
  await expect.poll(() => read(EMAIL)).toBe(next);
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
  await showMarkup(page);
  await editItsCall(page);
  await expect(page.getByTestId("source.class-refusal")).toContainText(BUTTON);
  await expect(page.getByTestId("source.classes")).toHaveCount(0);
  expect(await read(EMAIL)).toBe(before.email);
  expect(await message.innerText()).toBe(shown);

  await saveValue(page, "Follow shipment");
  await expect(frame.getByRole("link", { name: "Follow shipment" })).toBeVisible();
  await expect
    .poll(() => read(EMAIL))
    .toBe(before.email.replace(">Track order<", ">Follow shipment<"));
  expect(await read(BUTTON)).toBe(before.button);
});

test("a look its messages cannot carry is written nowhere, and words are, in the message or a shared part", async ({
  page,
}) => {
  const files = async () => ({ [EMAIL]: await read(EMAIL), [SHELL]: await read(SHELL) });
  const before = await files();
  const frame = await openMessage(page, EMAIL);
  for (const [file, words, next] of [
    [EMAIL, "Your gear is on its way", "Your parcel is on its way"],
    [SHELL, "Questions? Reply to this email.", "Anything wrong? Write to us."],
  ] as const) {
    await frame.getByText(words).click();
    await showInspector(page);
    await showMarkup(page);
    // Words in the page's own background are there to be read, and no client can show them.
    const classes = page.getByTestId("source.classes");
    await classes.fill("text-background");
    await page.getByTestId("source.classes-add").click();
    await expect(page.getByTestId("source.edit-error")).toContainText("contrast");
    await expect(classes).toHaveValue("text-background");
    expect(await files()).toEqual(before);
    await classes.fill("");

    await saveValue(page, next);
    await expect(frame.getByText(next)).toBeVisible();
    await expect(page.getByTestId("editor.notice")).toContainText(`Saved ${file}`);
    expect(await files()).toEqual({ ...before, [file]: before[file]!.replace(words, next) });
    await page.getByTestId("topbar.undo").click();
    await expect(frame.getByText(words)).toBeVisible();
    expect(await files()).toEqual(before);
  }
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
    await showMarkup(page);
    await editItsCall(page);
    await page.getByTestId("source.structure-toggle").click();
    await page.getByTestId("source.insert").fill(html);
    await page.getByTestId("source.review-insert").click();
  };
  await reviewInsert("<p>Lost</p>");
  await expect(page.getByTestId("source.structure-refusal")).toContainText("plain-heading");
  await expect(page.getByTestId("source.apply-structure")).toBeDisabled();

  // A move has nowhere to go inside the component either: this message does not write its content.
  await frame.getByText("Your gear is on its way").click();
  await showMarkup(page);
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
  const source = page.getByTestId("source-workspace.authored-html");
  const draft = slotted.replace(call, call.replace("></", "><p>Draft</p></"));
  await source.fill(draft);
  await expect.poll(() => read(EMAIL)).toBe(draft);
  await source.fill(slotted);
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

test("a shared image is replaced after another change to its file, for every message at once", async ({
  page,
}) => {
  const MARK = "assets/mark.png";
  const old = await readFile(join(root, MARK));
  const next = await readFile(join(root, "assets/mark-dark.png"));
  const frame = await openMessage(page, EMAIL);
  const mark = frame.locator("img.mark-light");
  const before = await mark.getAttribute("src");
  const footer = (await read(SHELL)).replace("Reply to this email.", "We answer every email.");
  await writeFile(join(root, SHELL), footer);
  await expect(frame.getByText("We answer every email.")).toBeVisible();

  await mark.click();
  await showInspector(page);
  await page
    .getByTestId("message-value.file")
    .setInputFiles({ name: "new.png", mimeType: "image/png", buffer: next });
  await expect(page.getByTestId("message-value.scope").first()).toContainText("5 messages");
  await page.getByTestId("message-value.save").click();
  await expect.poll(() => mark.getAttribute("src")).not.toBe(before);
  expect((await readFile(join(root, MARK))).equals(next)).toBe(true);
  expect(await read(SHELL)).toBe(footer);

  // Dark appearance shows the other mark, so the selected one has nothing to outline.
  const chip = frame.locator("[data-samva-chip]");
  await expect(chip).toHaveCount(1);
  await page.getByTestId("preview-bar.dark").click();
  await expect(frame.locator("img.mark-dark")).toBeVisible();
  await expect(chip).toHaveCount(0);
  await page.getByTestId("preview-bar.dark").click();
  await expect(chip).toHaveCount(1);

  await expect(page.getByTestId("topbar.undo")).toHaveAccessibleName(new RegExp(MARK));
  await page.getByTestId("topbar.undo").click();
  await expect.poll(() => mark.getAttribute("src")).toBe(before);
  expect((await readFile(join(root, MARK))).equals(old)).toBe(true);
  expect(await read(SHELL)).toBe(footer);
});

test("a picked image never replaces a newer one without asking", async ({ page }) => {
  const MARK = "assets/mark.png";
  const bytes = (path: string) => readFile(join(root, path));
  const picture = async (name: string) => ({
    name,
    mimeType: "image/png",
    buffer: await bytes(`assets/${name}`),
  });
  const newer = await bytes(MARK);
  const theirs = await bytes("assets/mark-dark.png");
  const mine = await bytes("assets/first-light.png");
  const frame = await openMessage(page, EMAIL);
  const mark = frame.locator("img.mark-light");
  await mark.click();
  await showInspector(page);
  const pick = page.getByTestId("message-value.file");
  const save = page.getByTestId("message-value.save");
  const changed = page.getByTestId("message-value.moved");
  await pick.setInputFiles(await picture("first-light.png"));
  await expect(save).toBeEnabled();

  // A change to something else is no reason to ask.
  const footer = (await read(SHELL)).replace("Reply to this email.", "We answer every email.");
  await writeFile(join(root, SHELL), footer);
  await expect(frame.getByText("We answer every email.")).toBeVisible();
  await expect(save).toBeEnabled();
  await expect(changed).toHaveCount(0);

  const shown = await mark.getAttribute("src");
  await writeFile(join(root, MARK), theirs);
  await expect.poll(() => mark.getAttribute("src")).not.toBe(shown);
  await expect(changed).toBeVisible();
  await expect(save).toHaveCount(0);
  expect((await bytes(MARK)).equals(theirs)).toBe(true);

  // Leaving the change alone lets go of the picked image.
  await page.getByTestId("message-value.use-current").click();
  await expect(page.getByTestId("message-value.replace")).toBeFocused();
  await expect(changed).toHaveCount(0);
  expect((await bytes(MARK)).equals(theirs)).toBe(true);

  // Picked again over that image, and changed again: keeping the choice is checked and then saved.
  await pick.setInputFiles(await picture("first-light.png"));
  await expect(save).toBeEnabled();
  await writeFile(join(root, MARK), newer);
  await expect(changed).toBeVisible();
  await page.getByTestId("message-value.keep").click();
  await expect(page.getByTestId("message-value.cancel")).toBeFocused();
  await expect(save).toBeEnabled();
  expect((await bytes(MARK)).equals(newer)).toBe(true);
  await save.click();
  await expect.poll(async () => (await bytes(MARK)).equals(mine)).toBe(true);
  await expect(page.getByTestId("message-value.replace")).toBeFocused();
  expect(await read(SHELL)).toBe(footer);

  // The undo goes back to the image that was there when the author chose to replace it.
  await page.getByTestId("topbar.undo").click();
  await expect.poll(async () => (await bytes(MARK)).equals(newer)).toBe(true);
});

test("a picked image waits while another part is selected, and leaving asks about it", async ({
  page,
}) => {
  const MARK = join(root, "assets/mark.png");
  const mine = await readFile(join(root, "assets/first-light.png"));
  const old = await readFile(MARK);
  const frame = await openMessage(page, EMAIL);
  const mark = frame.locator("img.mark-light");
  await mark.click();
  await showInspector(page);
  await page
    .getByTestId("message-value.file")
    .setInputFiles({ name: "first-light.png", mimeType: "image/png", buffer: mine });
  const picture = page.getByAltText("New: first-light.png");
  await expect(picture).toBeVisible();

  await frame.getByRole("link", { name: "Track order" }).click();
  await expect(page.getByTestId("message-value.input").first()).toBeVisible();
  await expect(picture).toHaveCount(0);
  await page.getByTestId("topbar.back").click();
  await expect(page.getByTestId("editor.leave-dialog")).toContainText("not saved");
  await page.getByTestId("editor.leave-dialog.stay").click();

  await mark.click();
  await expect(picture).toBeVisible();
  // The browser still shows the picture it was given, not a broken one.
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .not.toBe(0);
  expect((await readFile(MARK)).equals(old)).toBe(true);
  await page.getByTestId("message-value.save").click();
  await expect.poll(async () => (await readFile(MARK)).equals(mine)).toBe(true);
  await expect(picture).toHaveCount(0);
});

test("on a phone the message comes first and is edited, compared and undone by keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const source = await read(EMAIL);
  const frame = await openMessage(page, EMAIL);
  await expect(frame.getByRole("link", { name: "Track order" })).toBeVisible();
  await expect(page.getByTestId("shell.show-right")).toBeVisible();

  const outline = page.getByTestId("shell.show-left");
  await outline.focus();
  await page.keyboard.press("Enter");
  const part = page.locator("[data-slot=editor-outline-part] button", { hasText: "Track order" });
  await part.focus();
  await page.keyboard.press("Enter");
  // Picking a part turns the sheet to its controls, so closing it goes back to their button.
  await page.keyboard.press("Escape");
  const edit = page.getByTestId("shell.show-right");
  await expect(edit).toBeFocused();
  await edit.focus();
  await page.keyboard.press("Enter");
  const words = page.getByTestId("message-value.input").first();
  await words.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Follow shipment");
  await expect(page.getByTestId("message-value.save")).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect.poll(() => read(EMAIL)).toContain("Follow shipment");
  await expect(words).toBeFocused();
  // Until the editor hears the save landed, Escape takes the words back instead of closing.
  await expect(page.getByTestId("message-value.save")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();

  await page.getByTestId("preview-bar.compare").click();
  await page.getByTestId("preview-bar.compare.0").click();
  await expect(page.getByTestId("compare.changes")).toContainText("Track order");
  await expect(page.getByTestId("compare.changes")).toContainText("Follow shipment");
  await page.getByTestId("compare.close").click();

  await page.getByTestId("topbar.more").click();
  await page.getByTestId("topbar.undo").click();
  await expect.poll(() => read(EMAIL)).toBe(source);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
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

test("text typed in a form is all kept while it saves, and refused text is out of the file until it is mended", async ({
  page,
}) => {
  const path = "templates/shipped/sms.txt";
  const start = await read(path);
  await openMessage(page, path);
  const body = page.getByTestId("sms-workspace.body-segment.1");
  // The End key scrolls instead of moving the caret in Firefox and WebKit on macOS.
  await body.evaluate((field: HTMLTextAreaElement) => {
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  });
  const typed = "from the workshop, packed by hand and ready for the trail, ";
  await body.pressSequentially(typed, { delay: 30 });
  await expect(body).toHaveValue(`Fieldwork order ${typed}`);
  const written = start.replace("Fieldwork order ", `Fieldwork order ${typed}`);
  await expect.poll(() => read(path)).toBe(written);
  await expect(body).toBeFocused();
  // However many saves it took, it is one thing to take back.
  const undo = page.getByTestId("topbar.undo");
  await undo.click();
  await expect.poll(() => read(path)).toBe(start);
  await expect(undo).toBeDisabled();

  // The words alone fit in a WhatsApp body, and with this example's name and order they do not.
  const channel = "templates/shipped/whatsapp.html";
  const whatsapp = await read(channel);
  await openMessage(page, channel);
  const greeting = page.getByTestId("whatsapp-workspace.body.1");
  const long = `${"word ".repeat(198)}Hi `;
  await greeting.fill(long);
  await expect(page.getByTestId("storage.retry")).toBeVisible();
  await expect(page.getByText("Meta allows 1024").first()).toBeVisible();
  await expect(greeting).toHaveValue(long);
  expect(await read(channel)).toBe(whatsapp);
  await greeting.fill("Hello ");
  await expect.poll(() => read(channel)).toBe(whatsapp.replace("Hi {{", "Hello {{"));
  await expect(page.getByTestId("storage.retry")).toHaveCount(0);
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
