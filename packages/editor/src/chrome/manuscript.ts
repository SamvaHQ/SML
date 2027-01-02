import type { MessageSource } from "@samva/editor/host";

import type { EmailOutline } from "./email-outline";
import type { MessageBlock, MessageBlocks } from "./message-blocks";
import {
  attributeLabel,
  selectedValues,
  type EditableValue,
  type MessageValue,
} from "./message-values";

// A message as somebody writing it reads it: its blocks in order, with the words each holds. Pure, so
// what is counted and what is typed are the same words.

/** Words that can be changed, with the element that shows them. */
export interface ManuscriptText {
  readonly instancePath: string;
  readonly value: MessageValue;
  readonly edit: EditableValue;
}

export interface ManuscriptBlock {
  readonly block: MessageBlock;
  readonly texts: ReadonlyArray<ManuscriptText>;
}

const ATTRIBUTES: ReadonlySet<string> = new Set(Object.values(attributeLabel));

/** Words of the message itself. What an app sends or a calculation makes is not written here. */
const isWriting = ({ kind, label, image }: MessageValue): boolean =>
  (kind === "written" || kind === "translated") && image === undefined && !ATTRIBUTES.has(label);

/** Two columns and a box say what is in them, so each of those is written on its own. */
const leaves = (block: MessageBlock): ReadonlyArray<MessageBlock> =>
  (block.role === "columns" || block.role === "group") && block.children.length > 0
    ? block.children.flatMap(leaves)
    : [block];

/** The blocks with their words. Rows of a list share their words, which are told once. */
export const manuscript = (
  message: MessageSource,
  blocks: MessageBlocks,
  outline: EmailOutline,
  example: string | null,
): ReadonlyArray<ManuscriptBlock> => {
  const inside = Map.groupBy(outline.index.values(), ({ parentPath }) => parentPath ?? "");
  const within = (instancePath: string): ReadonlyArray<string> => [
    instancePath,
    ...(inside.get(instancePath) ?? []).flatMap((child) => within(child.instancePath)),
  ];
  return blocks.roots.flatMap(leaves).map((block) => {
    // A shared part is written in a file of its own, and is changed where that can be seen.
    if (block.section === undefined && block.owner === "shared") return { block, texts: [] };
    const told = new Map<string, ManuscriptText>();
    for (const instancePath of within(block.instancePath)) {
      const selection = outline.index.get(instancePath);
      if (selection?.authored !== true) continue;
      for (const value of selectedValues(message, selection, example, "Text")) {
        if (value.edit === undefined || !isWriting(value)) continue;
        const held = told.get(value.id);
        // A box tells the words inside it in pieces; the element they stand in tells them whole.
        if (held === undefined || (held.edit.whole === undefined && value.edit.whole !== undefined))
          told.set(value.id, { instancePath, value, edit: value.edit });
      }
    }
    const texts = [...told.values()];
    return { block, texts };
  });
};

/** How many words a reader meets; a field counts as the one it stands for. */
export const wordCount = (texts: Iterable<string>): number =>
  [...texts].reduce(
    (sum, text) =>
      sum +
      (text.replaceAll(/\{\{.*?\}\}/g, "field").match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’.,:-]*/gu)
        ?.length ?? 0),
    0,
  );
