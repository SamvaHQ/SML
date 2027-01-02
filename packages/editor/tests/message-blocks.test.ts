import { describe, expect, it } from "@effect/vitest";

import { stepped } from "../src/chrome/block-style";
import { emailOutline } from "../src/chrome/email-outline";
import { manuscript, wordCount } from "../src/chrome/manuscript";
import {
  blockNote,
  blocksOf,
  messageBlocks,
  type MessageBlock,
} from "../src/chrome/message-blocks";
import { messageOutline } from "../src/chrome/message-outline";
import { neighbour, siblingsOf } from "../src/chrome/use-section-edits";
import { BUTTON, FRAME, htmlProjectEditor, PARCEL } from "./html-host";

const opened = async (files: Readonly<Record<string, string>> = {}) => {
  const editor = await htmlProjectEditor({ files });
  const { initial } = await editor.host.document.open(() => {});
  if (initial.channel !== "email" || initial.message === undefined || initial.render === null)
    expect.unreachable();
  const { message, render } = initial;
  const outline = emailOutline(render.selections);
  const blocks = messageBlocks(
    message,
    messageOutline(outline, message, render.html),
    render.selections,
  );
  if (blocks === null) expect.unreachable("blocks");
  return { message, render, outline, blocks };
};

const drawn = (blocks: ReadonlyArray<MessageBlock>, depth = 0): string[] =>
  blocks.flatMap((block) => [
    `${"  ".repeat(depth)}${block.label} — ${blockNote(block)}${block.section === undefined ? "" : " *"}`,
    ...drawn(block.children, depth + 1),
  ]);

const MESSAGE = (body: string) => ({
  [PARCEL]: `<title>Order {{ order.number }}</title>\n<brand-frame>\n${body}\n</brand-frame>\n`,
});

describe("the blocks of a message", () => {
  it("lists what the message writes between what its frame adds, in reading order", async () => {
    const { blocks } = await opened();
    expect(drawn(blocks.roots)).toEqual([
      "Fieldwork — Header · Shared",
      "Your parcel is ready — Headline *",
      "Thanks, Mina. — Paragraph *",
      "Strap · Strap — Details *",
      "  Strap — Row",
      "  Strap — Row",
      "Open parcel — Button *",
      "Reply to this email. — Footer · Shared",
    ]);
  });

  it("leaves out the box of the frame that the message stands in, and keeps what is beside it", async () => {
    const { blocks } = await opened({
      [FRAME]: `<div class="px-8">\n  <p>Before</p>\n  <slot></slot>\n  <p>After</p>\n</div>\n`,
      ...MESSAGE("<h1>Hello</h1>"),
    });
    expect(drawn(blocks.roots)).toEqual([
      "Before — Text · Shared",
      "Hello — Headline *",
      "After — Text · Shared",
    ]);
  });

  it("lists what a shared card holds as the message, each among its own neighbours", async () => {
    const { blocks, message, outline } = await opened({
      "components/page-header.html": `<div><p>Fieldwork</p></div>\n`,
      "components/message-card.html": `<table role="presentation"><tbody><tr><td class="px-6"><slot></slot></td></tr></tbody></table>\n`,
      "components/page-footer.html": `<div><p><slot></slot></p></div>\n`,
      [PARCEL]: `<title>Order {{ order.number }}</title>
<page-header></page-header>
<message-card>
  <h1>Hello</h1>
  <p>Come by today.</p>
  <primary-button href="https://example.com/p">Open parcel</primary-button>
</message-card>
<page-footer>Reply to this email.</page-footer>
`,
    });
    expect(blocks.roots.map(({ label }) => label)).toEqual([
      "Fieldwork",
      "Hello",
      "Come by today.",
      "Open parcel",
      "Reply to this email.",
    ]);
    expect(blocks.last?.label).toBe("Open parcel");
    const [, first, second, button, footer] = blocks.roots;
    expect(siblingsOf(blocks, second!)).toEqual([first, second, button]);
    expect(neighbour(blocks, button!, "down")).toBeUndefined();
    expect(siblingsOf(blocks, footer!)).not.toContain(button);
    const words = [...outline.index.values()].find(({ tag }) => tag === "h1")!;
    expect(blocksOf(message, blocks, words)).toEqual([first]);
  });

  it("holds what two columns and a box hold, and says where a block shows", async () => {
    const { blocks, message, outline } = await opened(
      MESSAGE(`<div class="flex gap-4 max-[600px]:flex-col">
  <div class="w-[50%] min-w-0 max-[600px]:w-full"><h2>Left</h2></div>
  <div class="w-[50%] min-w-0 max-[600px]:w-full"><p>Right</p></div>
</div>
<p class="max-[480px]:hidden">Only wide</p>`),
    );
    expect(drawn(blocks.roots).slice(1, -1)).toEqual([
      "Left, Right — Two columns *",
      "  Left — Heading *",
      "  Right — Paragraph *",
      "Only wide — Paragraph · Desktop only *",
    ]);
    const inner = blocks.roots[1]!.children[1]!;
    expect(
      blocksOf(message, blocks, outline.index.get(inner.instancePath)!).map(({ kind }) => kind),
    ).toEqual(["Paragraph", "Two columns"]);
  });
});

describe("a message as its writer reads it", () => {
  it("gives the words of each block once, whole where fields stand among them", async () => {
    const { message, blocks, outline } = await opened({
      [BUTTON]: `<p><a data-bind-href="props.href"><slot></slot></a></p>\n`,
      ...MESSAGE(`<h1>Hello</h1>
<p>
  Order {{ order.number }} waits for
  {{ customer }}.
</p>
<ul><li data-each="item in order.items" data-key="item.id">{{ item.name }} each</li></ul>
<primary-button href="https://example.com/p">Open parcel</primary-button>`),
    });
    const written = manuscript(message, blocks, outline, "usual");
    expect(
      written.map(({ block, texts }) => [block.kind, texts.map(({ edit }) => edit.text)]),
    ).toEqual([
      ["Header", []],
      ["Headline", ["Hello"]],
      ["Paragraph", ["Order {{ order.number }} waits for {{ customer }}."]],
      ["List", ["{{ item.name }} each"]],
      ["Button", ["Open parcel"]],
      ["Footer", []],
    ]);
  });

  it("counts a field as the word it stands for, and no punctuation", () => {
    expect(wordCount(["Hello {{ customer.firstName }}.", "It’s 2–3 days — really"])).toBe(7);
    expect(wordCount([])).toBe(0);
  });
});

describe("a step of a style", () => {
  it("lands on the grid of its field and stops at its ends", () => {
    expect(stepped("above", 30, 1)).toBe(32);
    expect(stepped("above", 30, -1)).toBe(28);
    expect(stepped("padding", 48, 1)).toBe(48);
    expect(stepped("padding", 2, -1)).toBe(0);
    expect(stepped("fontSize", 9, -1)).toBe(10);
    expect(stepped("lineHeight", 155, 1)).toBe(160);
  });
});
