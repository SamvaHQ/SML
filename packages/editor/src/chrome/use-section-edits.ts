import type { MessageSource, ProjectEditResult } from "@samva/editor/host";
import {
  blockMarkup,
  imageMarkup,
  type BlockKind,
  type DesignOperation,
  type DesignTarget,
} from "@samva/markup/edit";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import type { DesignChange } from "../state/project";
import { imageFile, pathFrom } from "./image-files";
import { blocksOf, type MessageBlock, type MessageBlocks } from "./message-blocks";
import { useEditBlock } from "./use-check";

// Changes to the blocks a message is made of. Each is a typed operation on the block the author
// pointed at, planned against the file on screen, and one step of the project's history.

/** The blocks that need nothing but their markup. */
export type PlainBlock = Exclude<BlockKind, "image">;

export type Side = "before" | "after";

/** A block the message writes itself, which is one that can change. */
export type OwnBlock = MessageBlock & { readonly section: NonNullable<MessageBlock["section"]> };

export const isOwn = (block: MessageBlock): block is OwnBlock => block.section !== undefined;

export interface SectionEdits {
  readonly message: MessageSource;
  readonly blocks: MessageBlocks;
  /** Why nothing can be changed right now. */
  readonly blocked: string | null;
  /** Another change is on its way, so the next one waits for it. */
  readonly busy: boolean;
  /** New files may come with an edit, so an image can be added. */
  readonly takesFiles: boolean;
  /** Make any change of the blocks; null when there is nothing to change. */
  readonly run: (
    operations: ReadonlyArray<DesignOperation>,
    how?: Omit<DesignChange, "operations">,
  ) => Promise<ProjectEditResult | null>;
  readonly move: (
    block: OwnBlock,
    beside: OwnBlock,
    side: Side,
  ) => Promise<ProjectEditResult | null>;
  readonly duplicate: (block: OwnBlock) => void;
  readonly remove: (block: OwnBlock) => void;
  /** Start a block after another one, or at the end of a message that has none yet. */
  readonly add: (kind: PlainBlock, after: OwnBlock | undefined) => void;
  /** Null when the file chosen is no image. */
  readonly addImage: (
    chosen: File,
    after: OwnBlock | undefined,
  ) => Promise<ProjectEditResult | null>;
}

/** The blocks a block stands among: those of the message, or of the card, box or columns around it. */
export const siblingsOf = (blocks: MessageBlocks, block: MessageBlock): ReadonlyArray<OwnBlock> => {
  const find = (among: ReadonlyArray<MessageBlock>): ReadonlyArray<MessageBlock> | undefined =>
    among.some(({ instancePath }) => instancePath === block.instancePath)
      ? among
      : among.reduce<ReadonlyArray<MessageBlock> | undefined>(
          (found, { children }) => found ?? find(children),
          undefined,
        );
  return (find(blocks.roots) ?? []).filter(isOwn).filter(({ within }) => within === block.within);
};

/** The block before another where it stands, or the one after it. */
export const neighbour = (
  blocks: MessageBlocks,
  block: MessageBlock,
  direction: "up" | "down",
): OwnBlock | undefined => {
  const among = siblingsOf(blocks, block);
  const at = among.findIndex(({ instancePath }) => instancePath === block.instancePath);
  return at === -1 ? undefined : among[direction === "up" ? at - 1 : at + 1];
};

/** What a change names: the block as it is written in the file on screen. */
const targetOf = ({ section }: OwnBlock): DesignTarget => section.target;

/** Null for a message that cannot be edited block by block. */
export const useSectionEdits = (): SectionEdits | null => {
  const { message, blocks, takesFiles } = useEditorStore(
    useShallow((state) => ({
      message:
        state.projectHistory !== null && state.doc?.channel === "email"
          ? state.doc.message
          : undefined,
      blocks: state.messageBlocks,
      takesFiles: state.projectAddsFiles,
    })),
  );
  const { design } = useEditorStore((state) => state.actions);
  const busy = useEditorStore((state) => state.projectBusy);
  const blocked = useEditBlock();
  return useMemo(() => {
    if (message === undefined || blocks === null) return null;
    const file = message.trace.entry;
    const run: SectionEdits["run"] = (operations, how) => design({ operations, ...how });
    const insert = (markup: string, after: OwnBlock | undefined): DesignOperation => ({
      op: "insert",
      file,
      markup,
      at: after === undefined ? "message" : { beside: targetOf(after), side: "after" },
    });
    return {
      message,
      blocks,
      blocked,
      busy,
      takesFiles,
      run,
      move: (block, beside, side) =>
        run([{ op: "move", target: targetOf(block), beside: targetOf(beside), side }], {
          reveal: true,
        }),
      duplicate: (block) =>
        void run([{ op: "duplicate", target: targetOf(block) }], { reveal: true }),
      remove: (block) => void run([{ op: "remove", target: targetOf(block) }], { reveal: true }),
      add: (kind, after) => void run([insert(blockMarkup(kind), after)], { reveal: true }),
      addImage: async (chosen, after) => {
        const image = await imageFile(chosen);
        if (image === null) return null;
        const src = pathFrom(file, image.file);
        const markup = imageMarkup({ src, alt: image.alt, ...image.size });
        return run([insert(markup, after)], {
          reveal: true,
          adds: [{ file: image.file, content: image.content }],
        });
      },
    };
  }, [message, blocks, takesFiles, blocked, busy, design]);
};

/** The blocks the selected element stands in, innermost first. */
export const useSelectedBlocks = (): ReadonlyArray<MessageBlock> => {
  const { message, blocks, selected } = useEditorStore(
    useShallow((state) => ({
      message: state.doc?.channel === "email" ? state.doc.message : undefined,
      blocks: state.messageBlocks,
      selected:
        state.selection.kind === "element"
          ? state.outline?.index.get(state.selection.instancePath)
          : undefined,
    })),
  );
  return useMemo(
    () =>
      message === undefined || blocks === null || selected === undefined
        ? []
        : blocksOf(message, blocks, selected),
    [message, blocks, selected],
  );
};

/** Where a new block goes: after the selected one, or at the end of the message. */
export const usePlaceForPart = (edits: SectionEdits): OwnBlock | undefined => {
  const { last } = edits.blocks;
  return useSelectedBlocks().find(isOwn) ?? (last !== undefined && isOwn(last) ? last : undefined);
};
