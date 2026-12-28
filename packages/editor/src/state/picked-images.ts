import type { ProjectEdit, ProjectEditResult } from "@samva/editor/host";

import type { EditorStore } from "./store";

// Images the author picked to replace files of the message, before they are saved. They live in
// the store under the file each would replace, so looking at another element keeps them.

export interface PickedImage {
  readonly name: string;
  /** The address the browser shows it from, made for this choice and no other. */
  readonly url: string;
  /** Which image it was picked to replace. */
  readonly over: string;
  /** Its bytes, once the browser has read them. */
  readonly content?: Uint8Array | undefined;
  /** Its save is on the way, which changes the image under it before the answer arrives. */
  readonly saving?: boolean | undefined;
}

export type PickedImages = ReadonlyMap<string, PickedImage>;

export interface PickedImageActions {
  readonly pick: (file: string, chosen: File, over: string) => Promise<void>;
  /** Keep the choice over the image that is there now. */
  readonly keep: (file: string, over: string) => void;
  readonly drop: (file: string) => void;
  /** Save the choice by an edit that writes it. It is let go once the file holds it. */
  readonly save: (file: string, edit: ProjectEdit) => Promise<ProjectEditResult>;
  /** Let go of every choice, as closing the document does. */
  readonly clear: () => void;
}

export const createPickedImages = (input: {
  readonly store: Pick<EditorStore, "getState" | "setState">;
  readonly apply: (edit: ProjectEdit) => Promise<ProjectEditResult>;
  readonly unreadable: (name: string) => void;
}): PickedImageActions => {
  const { store } = input;
  const picked = (file: string) => store.getState().pickedImages.get(file);
  const put = (file: string, next: PickedImage | undefined): void => {
    const before = picked(file);
    if (before !== undefined && before.url !== next?.url) URL.revokeObjectURL(before.url);
    const pickedImages = new Map(store.getState().pickedImages);
    if (next === undefined) pickedImages.delete(file);
    else pickedImages.set(file, next);
    store.setState({ pickedImages });
  };
  /** Change a choice after a wait, unless it was dropped or replaced meanwhile. */
  const settle = (file: string, url: string, change: Partial<PickedImage> | undefined): boolean => {
    const now = picked(file);
    if (now?.url !== url) return false;
    put(file, change === undefined ? undefined : { ...now, ...change });
    return true;
  };
  return {
    pick: async (file, chosen, over) => {
      const url = URL.createObjectURL(chosen);
      put(file, { name: chosen.name, url, over });
      const content = await chosen.arrayBuffer().then(
        (bytes) => new Uint8Array(bytes),
        () => undefined,
      );
      const kept = settle(file, url, content === undefined ? undefined : { content });
      if (kept && content === undefined) input.unreadable(chosen.name);
    },
    keep: (file, over) => {
      const now = picked(file);
      if (now !== undefined) put(file, { ...now, over });
    },
    drop: (file) => put(file, undefined),
    save: async (file, edit) => {
      const url = picked(file)?.url;
      if (url !== undefined) settle(file, url, { saving: true });
      const result = await input.apply(edit);
      if (url !== undefined) settle(file, url, result.ok ? undefined : { saving: false });
      return result;
    },
    clear: () => {
      for (const { url } of store.getState().pickedImages.values()) URL.revokeObjectURL(url);
      store.setState({ pickedImages: new Map() });
    },
  };
};
