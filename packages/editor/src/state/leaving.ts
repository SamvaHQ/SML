import type { EditorSpine } from "./spine";
import type { EditorState } from "./store";
import { unsavedDrafts } from "./value-drafts";

// Whether opening something else would drop what the author did here, and how the editor leaves
// without dropping it. What is on its way to a file is waited for; the rest is asked about.

/** Text typed into a control that holds it itself, outside the store. */
export interface HeldText {
  readonly dirty: () => boolean;
  /** Commit it as leaving the control does, for a control that saves then. */
  readonly commit?: (() => void) | undefined;
}

export interface Leaving {
  /** Whether closing the document this moment would drop an edit. */
  readonly unsaved: () => boolean;
  readonly leave: (go: () => void) => void;
  /** Count a control's text until the function this returns is called. */
  readonly hold: (held: HeldText) => () => void;
}

/** How long a write may take before the author is asked instead of waiting for it. */
const PATIENCE = 5000;

/** What leaving reads of the editor. */
export type LeavingState = Pick<
  EditorState,
  "storageError" | "conflict" | "projectBusy" | "valueDrafts" | "pickedImages"
> & { readonly doc: object | null };

export const createLeaving = (input: {
  readonly store: {
    readonly getState: () => LeavingState;
    readonly setState: (state: Pick<EditorState, "leaving">) => void;
    readonly subscribe: (listener: (state: LeavingState) => void) => () => void;
  };
  readonly spine: Pick<EditorSpine, "saving" | "flushSaves">;
  readonly markdownPending: () => boolean;
  readonly settleMarkdown: () => Promise<void>;
}): Leaving => {
  const { store, spine } = input;
  const holds = new Set<HeldText>();
  const dirtyHolds = () => [...holds].filter((held) => held.dirty());
  const writing = () => spine.saving() || input.markdownPending() || store.getState().projectBusy;
  /** An edit that no longer has a way to its file by itself. */
  const stuck = () => {
    const { doc, storageError, conflict } = store.getState();
    return doc !== null && (storageError !== null || conflict);
  };
  /** What waits in the store for the author to save it. */
  const drafted = () => {
    const { valueDrafts, pickedImages } = store.getState();
    return pickedImages.size > 0 || unsavedDrafts(valueDrafts).length > 0;
  };

  const projectSettled = () =>
    new Promise<void>((resolve) => {
      if (!store.getState().projectBusy) return resolve();
      const unsubscribe = store.subscribe((state) => {
        if (state.projectBusy) return;
        unsubscribe();
        resolve();
      });
    });
  const written = () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const patience = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PATIENCE);
    });
    const settled = input
      .settleMarkdown()
      .then(() => spine.flushSaves())
      .then(projectSettled)
      // What could not be written is still there to ask about.
      .catch(() => {})
      // Controls show what became of the text they committed on their next render.
      .then(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    return Promise.race([settled, patience]).finally(() => clearTimeout(timer));
  };

  // Where to go once the writes land. Asking again while they do changes only the place.
  let next: (() => void) | null = null;
  const ask = (go: () => void) => store.setState({ leaving: go });
  return {
    unsaved: () => drafted() || stuck() || writing() || dirtyHolds().length > 0,
    hold: (held) => {
      holds.add(held);
      return () => holds.delete(held);
    },
    leave: (go) => {
      if (next !== null) {
        next = go;
        return;
      }
      const held = dirtyHolds();
      if (stuck() || (drafted() && !writing()) || held.some(({ commit }) => commit === undefined))
        return ask(go);
      for (const { commit } of held) commit?.();
      if (held.length === 0 && !writing()) return go();
      next = go;
      void written().then(() => {
        const then = next ?? go;
        next = null;
        if (drafted() || stuck() || writing() || dirtyHolds().length > 0) ask(then);
        else then();
      });
    },
  };
};
