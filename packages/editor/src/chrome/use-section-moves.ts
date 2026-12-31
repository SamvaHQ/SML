import type { SourceRange } from "@samva/markup/edit";
import { useMemo, useRef, useState, type DragEvent } from "react";

import { useEditorStoreApi } from "../state/context";
import type { EditorStore } from "../state/store";
import type { MessageSection } from "./message-parts";
import { neighbour, type SectionEdits } from "./use-section-edits";

type Side = "before" | "after";
type Direction = "up" | "down";

/** Moving the parts of a message, by dragging a row or by its two buttons. */
export interface SectionMoves {
  readonly byPath: ReadonlyMap<string, MessageSection>;
  readonly blocked: boolean;
  readonly can: (section: SourceRange, direction: Direction) => boolean;
  readonly step: (section: SourceRange, direction: Direction) => void;
  /** What makes a row draggable and a place to drop another one. */
  readonly dropOn: (section: SourceRange) => Record<string, unknown>;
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
  const dragged = useRef<{ readonly section: SourceRange; readonly revision: string } | null>(null);
  const [over, setOver] = useState<{ readonly start: number; readonly side: Side } | null>(null);
  const store = useEditorStoreApi();
  return useMemo(() => {
    if (edits === null) return null;
    const { sections, move } = edits;
    const { revision } = edits.message.trace;
    const byPath = new Map(sections.map((section) => [section.part.instancePath, section]));
    const sideOf = (event: DragEvent<HTMLElement>): Side => {
      const box = event.currentTarget.getBoundingClientRect();
      return event.clientY < box.top + box.height / 2 ? "before" : "after";
    };
    return {
      byPath,
      blocked: edits.blocked !== null || edits.busy,
      can: (section, direction) => neighbour(sections, section, direction) !== undefined,
      step: (section, direction) => {
        const beside = neighbour(sections, section, direction);
        if (beside === undefined) return;
        const rail = document.activeElement?.closest("ul[aria-label]");
        void move(section, beside, direction === "up" ? "before" : "after").then((result) => {
          if (rail && result?.ok === true) focusMoved(store, rail, direction, result.rev);
        });
      },
      dropOn: (section) => ({
        draggable: edits.blocked === null,
        "data-drop": over?.start === section.start ? over.side : undefined,
        onDragStart: (event: DragEvent<HTMLElement>) => {
          dragged.current = { section, revision };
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
            now?.start === section.start && now.side === side
              ? now
              : { start: section.start, side },
          );
        },
        onDrop: (event: DragEvent<HTMLElement>) => {
          const from = dragged.current;
          dragged.current = null;
          setOver(null);
          if (from === null) return;
          event.preventDefault();
          // The message changed under the drag, so the row it started from may be another part now.
          if (from.revision !== revision || from.section.start === section.start) return;
          void move(from.section, section, sideOf(event));
        },
      }),
    };
  }, [edits, over, store]);
};
