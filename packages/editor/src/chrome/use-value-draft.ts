import { useEditorStore } from "../state/context";
import type { ValueDraft } from "../state/value-drafts";

export const rowChanged = (draft: ValueDraft | undefined, rowSource: string | undefined) =>
  draft?.rowSource !== undefined && draft.rowSource !== rowSource;

/** The text a control shows for one value of the message, and what may be done with it. */
export const useValueDraft = (id: string, now: string, rowSource?: string) => {
  const draft = useEditorStore((state) => state.valueDrafts.get(id));
  const { setValueDraft } = useEditorStore((state) => state.actions);
  const text = draft?.text ?? now;
  // Saved text stands in until the message that holds it arrives.
  const waiting = draft?.saved === true;
  const dirty = draft !== undefined && !waiting && text !== now;
  return {
    text,
    waiting,
    dirty,
    /** What it replaces is no longer what it was typed over, or may be other words like them. */
    moved: dirty && (rowChanged(draft, rowSource) || draft.unsure === true || draft.base !== now),
    unsure: dirty && draft.unsure === true && draft.base === now,
    write: (next: string) =>
      setValueDraft(id, next === now ? undefined : { base: now, rowSource, ...draft, text: next }),
    keep: () => setValueDraft(id, { base: now, rowSource, text }),
    discard: () => setValueDraft(id, undefined),
  };
};
