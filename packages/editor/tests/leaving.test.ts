import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";

import { createLeaving, type LeavingState } from "../src/state/leaving";
import type { EditorState } from "../src/state/store";

/** The parts of the editor leaving reads, each in the test's hands. */
const setup = () => {
  type State = LeavingState & Pick<EditorState, "leaving">;
  const store = createStore<State>(() => ({
    doc: {},
    storageError: null,
    conflict: false,
    projectBusy: false,
    valueDrafts: new Map(),
    pickedImages: new Map(),
    leaving: null,
  }));
  let land: (() => void) | undefined;
  const spine = {
    saving: () => land !== undefined,
    flushSaves: () =>
      land === undefined
        ? Promise.resolve("r")
        : new Promise<string>((resolve) => {
            const before = land;
            land = () => {
              before?.();
              resolve("r");
            };
          }),
  };
  const leaving = createLeaving({
    store,
    spine,
    markdownPending: () => false,
    settleMarkdown: () => Promise.resolve(),
  });
  return {
    leaving,
    set: (state: Partial<State>) => store.setState(state),
    asked: () => store.getState().leaving,
    startWrite: () => {
      land = () => {};
    },
    landWrite: async () => {
      const done = land;
      land = undefined;
      done?.();
      await vi.advanceTimersByTimeAsync(1);
    },
  };
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("leaving a document", () => {
  it("goes at once when nothing would be lost", () => {
    const { leaving, asked } = setup();
    const go = vi.fn();
    leaving.leave(go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(asked()).toBeNull();
  });

  it("waits for a write on its way, and goes where it was asked to last", async () => {
    const { leaving, asked, startWrite, landWrite } = setup();
    const [first, last] = [vi.fn(), vi.fn()];
    startWrite();
    expect(leaving.unsaved()).toBe(true);
    leaving.leave(first);
    leaving.leave(last);
    await vi.advanceTimersByTimeAsync(100);
    expect(last).not.toHaveBeenCalled();
    await landWrite();
    expect(first).not.toHaveBeenCalled();
    expect(last).toHaveBeenCalledTimes(1);
    expect(asked()).toBeNull();
    expect(leaving.unsaved()).toBe(false);
  });

  it("asks when a write does not come back, so the author is never kept", async () => {
    const { leaving, asked, startWrite } = setup();
    const go = vi.fn();
    startWrite();
    leaving.leave(go);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(go).not.toHaveBeenCalled();
    expect(asked()).toBe(go);
  });

  it.each([{ conflict: true }, { storageError: "The disk is full." }])(
    "asks about an edit that cannot be stored: %o",
    (state) => {
      const { leaving, asked, set } = setup();
      const go = vi.fn();
      set(state);
      leaving.leave(go);
      expect(go).not.toHaveBeenCalled();
      expect(asked()).toBe(go);
    },
  );

  it("asks about a picked image, and waits for one that is being saved", async () => {
    const { leaving, asked, set } = setup();
    const go = vi.fn();
    const picked = { name: "new.png", url: "blob:1", over: "old" };
    set({ pickedImages: new Map([["assets/mark.png", picked]]) });
    expect(leaving.unsaved()).toBe(true);
    leaving.leave(go);
    expect(asked()).toBe(go);

    set({ leaving: null, projectBusy: true });
    leaving.leave(go);
    await vi.advanceTimersByTimeAsync(100);
    expect(asked()).toBeNull();
    set({ projectBusy: false, pickedImages: new Map() });
    await vi.advanceTimersByTimeAsync(1);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("asks about text only its control holds, until the control lets go of it", () => {
    const { leaving, asked, set } = setup();
    const go = vi.fn();
    const release = leaving.hold({ dirty: () => true });
    leaving.leave(go);
    expect(asked()).toBe(go);
    set({ leaving: null });
    release();
    leaving.leave(go);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("saves text a control saves on leaving it, and asks when that is refused", async () => {
    const { leaving, asked } = setup();
    let [dirty, accepts] = [true, false];
    const commit = vi.fn(() => {
      if (accepts) dirty = false;
    });
    leaving.hold({ dirty: () => dirty, commit });
    const go = vi.fn();
    leaving.leave(go);
    await vi.advanceTimersByTimeAsync(1);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(asked()).toBe(go);
    expect(go).not.toHaveBeenCalled();
    accepts = true;
    leaving.leave(go);
    await vi.advanceTimersByTimeAsync(1);
    expect(go).toHaveBeenCalledTimes(1);
  });
});
