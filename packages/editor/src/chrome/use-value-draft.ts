import { useEditorStore } from "../state/context";

/** The text a control shows for one value of the message, and what may be done with it. */
export const useValueDraft = (id: string, now: string) => {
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
    moved: dirty && (draft.unsure === true || draft.base !== now),
    unsure: dirty && draft.unsure === true && draft.base === now,
    write: (next: string) =>
      setValueDraft(
        id,
        next === now ? undefined : { base: draft === undefined ? now : draft.base, text: next },
      ),
    keep: () => setValueDraft(id, { base: now, text }),
    discard: () => setValueDraft(id, undefined),
  };
};
