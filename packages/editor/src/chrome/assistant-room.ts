import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { useEditorStore, useEditorStoreApi } from "../state/context";
import type { EditorState } from "../state/store";
import { useAssistantPlacement } from "./contributions";

// How much of a phone the assistant beside a message gets. Its sheet leaves the message in view
// until somebody asks for the whole height, or a keyboard leaves too little for both.

/** The assistant's sheet covers the message: somebody asked for it, or a keyboard is up. */
export const sheetIsFull = (state: EditorState): boolean =>
  state.layoutMode === "narrow" &&
  state.panelTab === "assistant" &&
  !state.rightCollapsed &&
  state.workspaceView === "visual" &&
  state.doc?.channel === "email" &&
  (state.sheetRoom === "full" || (state.sheetRoom === "auto" && state.keyboardRoom !== null));

/** The assistant has the workspace to itself. For SMS and WhatsApp its tab is the whole of it. */
const assistantAlone = (state: EditorState): boolean =>
  sheetIsFull(state) ||
  (state.layoutMode === "narrow" &&
    state.panelTab === "assistant" &&
    state.workspaceView === "visual" &&
    state.keyboardRoom !== null &&
    state.doc !== null &&
    state.doc.channel !== "email");

export const useSheetFull = (): boolean => {
  const placed = useAssistantPlacement() === "panel";
  return useEditorStore((state) => placed && sheetIsFull(state));
};

/** The top and status bars step aside: what is left of the frame is for the conversation. */
export const useBarsAside = (): boolean => {
  const placed = useAssistantPlacement() === "panel";
  return useEditorStore(
    (state) => placed && assistantAlone(state) && (state.keyboardRoom !== null || state.frameShort),
  );
};

/** The part of the frame a keyboard leaves, while the assistant is what it is for. */
export const useRoomAboveKeyboard = (): EditorState["keyboardRoom"] => {
  const placed = useAssistantPlacement() === "panel";
  return useEditorStore((state) => (placed && assistantAlone(state) ? state.keyboardRoom : null));
};

/** Less than this is a browser's own bars coming and going, not a keyboard. */
const KEYBOARD_MIN = 120;

/**
 * Watch for the on-screen keyboard while somebody writes to the assistant, and tell the store which
 * part of the frame it leaves. Some browsers shorten the page for a keyboard and some only what is
 * seen of it, so both are measured against the tallest the window has been at this width.
 */
export const useKeyboardRoom = (frame: RefObject<HTMLElement | null>, enabled: boolean): void => {
  const store = useEditorStoreApi();
  useEffect(() => {
    if (!enabled) return;
    const viewport = window.visualViewport;
    const page = document.documentElement;
    const { setKeyboardRoom } = store.getState().actions;
    // Zooming in makes the visual viewport smaller too; its scale tells that from a keyboard.
    const seen = () =>
      Math.min(
        page.clientHeight,
        viewport === null ? Infinity : Math.round(viewport.height * viewport.scale),
      );
    let rest = { width: page.clientWidth, height: seen() };
    const update = () => {
      const height = seen();
      if (page.clientWidth !== rest.width || height > rest.height)
        rest = { width: page.clientWidth, height };
      const element = frame.current;
      if (element === null || rest.height - height < KEYBOARD_MIN) return setKeyboardRoom(null);
      const writing = element
        .querySelector('[data-editor-rail="right"]')
        ?.contains(document.activeElement);
      const { keyboardRoom, panelTab } = store.getState();
      // Once it is up it stays counted: sending can disable the field that had the focus.
      if (keyboardRoom === null && (writing !== true || panelTab !== "assistant")) return;
      const above = Math.min(viewport?.offsetTop ?? 0, page.clientHeight - height);
      const top = Math.max(0, above - element.getBoundingClientRect().top);
      setKeyboardRoom({ top: Math.round(top), height });
    };
    window.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      setKeyboardRoom(null);
    };
  }, [enabled, frame, store]);
};

/** Everything that changes how much the sheet and what is in it can show. */
const roomOf = (state: EditorState): string =>
  [state.sheetRoom, state.keyboardRoom?.height, state.frameShort, state.panelTab].join(" ");

/** Where a scroller was asked to be, which can be further than its room lets it go. */
type Places = Map<Element, number>;

const roomIn = (element: Element): number => element.scrollHeight - element.clientHeight;

const notePlaces = (within: Element, places: Places): void => {
  for (const element of within.querySelectorAll(":not(textarea)")) {
    // One in a hidden tab reads as unscrolled; what was noted while it showed still holds.
    if (element.clientHeight === 0) continue;
    const room = roomIn(element);
    const asked = places.get(element);
    if (room <= 0 && asked === undefined) continue;
    if (!["auto", "scroll"].includes(getComputedStyle(element).overflowY)) continue;
    const shown = element.scrollTop;
    // Still as far as it could go towards where it was asked to be: nobody has moved it.
    if (asked !== undefined && Math.abs(shown - Math.min(asked, room)) < 1) continue;
    // One at its end stays there, so the latest answer stays in view.
    places.set(element, shown > 0 && room - shown < 2 ? Infinity : shown);
  }
};

const returnToPlaces = (places: Places): void => {
  for (const [element, asked] of places) {
    if (!element.isConnected) places.delete(element);
    else if (element.clientHeight > 0)
      element.scrollTo({ top: Math.min(asked, roomIn(element)), behavior: "instant" });
  }
};

/**
 * Keep the reader's place in the message and the conversation while the sheet changes size. A taller
 * conversation can have less to scroll, which would lose the place for when it is short again.
 */
export const useKeptPlaces = (within: RefObject<HTMLElement | null>): void => {
  const store = useEditorStoreApi();
  const room = useEditorStore(roomOf);
  const placesRef = useRef(new Map<Element, number>());
  // The store tells its listeners before React draws the change, so this reads the old layout.
  useEffect(
    () =>
      store.subscribe((state, before) => {
        if (within.current !== null && roomOf(state) !== roomOf(before))
          notePlaces(within.current, placesRef.current);
      }),
    [store, within],
  );
  const drawnRef = useRef(room);
  useLayoutEffect(() => {
    if (drawnRef.current === room) return;
    drawnRef.current = room;
    returnToPlaces(placesRef.current);
  }, [room]);
};
