import { useMemo, useRef, useState, type DragEvent } from "react";

import { useEditorStoreApi } from "../state/context";
import type { EditorStore } from "../state/store";
import type { MessageBlock } from "./message-blocks";
import { neighbour, type OwnBlock, type SectionEdits, type Side } from "./use-section-edits";

type Direction = "up" | "down";

/** Moving the blocks of a message, by dragging a row or by its two buttons. */
export interface SectionMoves {
  readonly blocked: boolean;
  readonly can: (block: MessageBlock, direction: Direction) => boolean;
  readonly step: (block: OwnBlock, direction: Direction) => void;
  /** What makes a row draggable and a place to drop another one. */
  readonly dropOn: (block: OwnBlock) => Record<string, unknown>;
}

/** A moved part is another row once the message shows it, and the keyboard goes with it. */
const focusMoved = (store: EditorStore, rail: Element, direction: Direction, rev: string): void => {
  let arrived = store.getState().doc?.rev === rev;
  const shown = () => store.getState().render?.revision === rev && !store.getState().projectBusy;
  const focus = (): void => {
    requestAnimationFrame(() => {
      const { selection } = store.getState();
      if (selection.kind !== "element") return;
      const row = rail.querySelector(
        `[data-outline-moves="${CSS.escape(selection.instancePath)}"]`,
      );
      row?.querySelector<HTMLButtonElement>(`[data-move="${direction}"]`)?.focus();
    });
  };
  if (shown()) return focus();
  const stop = store.subscribe(({ doc }) => {
    if (doc?.rev === rev) arrived = true;
    // The message went on to something else before this move was ever on screen.
    else if (arrived) return stop();
    if (!shown()) return;
    stop();
    focus();
  });
};

/** Null where the message is not written part by part, or nothing may change. */
export const useSectionMoves = (edits: SectionEdits | null): SectionMoves | null => {
  /** The row being dragged, and the message its place was read from. */
  const dragged = useRef<{ readonly block: OwnBlock; readonly revision: string } | null>(null);
  const [over, setOver] = useState<{ readonly start: number; readonly side: Side } | null>(null);
  const store = useEditorStoreApi();
  return useMemo(() => {
    if (edits === null) return null;
    const { blocks, move } = edits;
    const { revision } = edits.message.trace;
    const startOf = ({ section }: OwnBlock): number => section.target.start;
    const sideOf = (event: DragEvent<HTMLElement>): Side => {
      const box = event.currentTarget.getBoundingClientRect();
      return event.clientY < box.top + box.height / 2 ? "before" : "after";
    };
    return {
      blocked: edits.blocked !== null || edits.busy,
      can: (block, direction) => neighbour(blocks, block, direction) !== undefined,
      step: (block, direction) => {
        const beside = neighbour(blocks, block, direction);
        if (beside === undefined) return;
        const rail = document.activeElement?.closest("ul[aria-label]");
        void move(block, beside, direction === "up" ? "before" : "after").then((result) => {
          if (rail && result?.ok === true) focusMoved(store, rail, direction, result.rev);
        });
      },
      dropOn: (block) => ({
        draggable: edits.blocked === null,
        "data-drop": over?.start === startOf(block) ? over.side : undefined,
        onDragStart: (event: DragEvent<HTMLElement>) => {
          dragged.current = { block, revision };
          event.dataTransfer.effectAllowed = "move";
          // Firefox starts a drag only once it carries something.
          event.dataTransfer.setData("text/plain", "");
        },
        onDragEnd: () => {
          dragged.current = null;
          setOver(null);
        },
        onDragOver: (event: DragEvent<HTMLElement>) => {
          if (dragged.current === null) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          const side = sideOf(event);
          setOver((now) =>
            now?.start === startOf(block) && now.side === side
              ? now
              : { start: startOf(block), side },
          );
        },
        onDrop: (event: DragEvent<HTMLElement>) => {
          const from = dragged.current;
          dragged.current = null;
          setOver(null);
          if (from === null) return;
          event.preventDefault();
          // The message changed under the drag, so the row it started from may be another part now.
          if (from.revision !== revision || startOf(from.block) === startOf(block)) return;
          void move(from.block, block, sideOf(event));
        },
      }),
    };
  }, [edits, over, store]);
};
