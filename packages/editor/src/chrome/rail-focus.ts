import { useEffect } from "react";

import { useEditorStoreApi } from "../state/context";
import type { EditorState } from "../state/store";

export type RailSide = "left" | "right";

export const frameOf = (element: Element): Element | null =>
  element.closest("[data-samva-editor-theme]");

/**
 * Move the keyboard into a rail that just opened, or back to the button that opens it. A reader who
 * has already moved on inside the rail keeps their place.
 */
export const focusRail = (frame: Element | null, side: RailSide, open: boolean): void => {
  requestAnimationFrame(() => {
    const rail = frame?.querySelector(`[data-editor-rail="${side}"]`);
    if (open && rail?.contains(document.activeElement)) return;
    const target = open
      ? (rail?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
        rail?.querySelector<HTMLElement>("[data-panel-start]:not([hidden] *)") ??
        rail?.querySelector<HTMLElement>("button:not([disabled]):not([hidden] *)"))
      : frame?.querySelector<HTMLElement>(`[data-rail-toggle="${side}"]`);
    target?.focus();
  });
};

/** What is open at the right, by name; null when nothing is. */
const shownPanel = (state: EditorState): string | null =>
  state.rightCollapsed ? null : state.panelTab;

/**
 * Closing a rail or a panel takes away the control that held focus, so focus goes back to what
 * opened it, however it was closed: its own button, Escape, or the backdrop on a small frame. A
 * rail the frame folds away as it resizes leaves focus where it is.
 */
export const useRailFocus = (frame: () => Element | null): void => {
  const store = useEditorStoreApi();
  useEffect(() => {
    /** What had the keyboard when the panel on show was opened. */
    let opener: HTMLElement | null = null;
    return store.subscribe((state, before) => {
      if (state.layoutMode !== before.layoutMode) return;
      const root = frame();
      if (state.leftCollapsed && !before.leftCollapsed) returnFocus(root, "left", null);
      const [shown, was] = [shownPanel(state), shownPanel(before)];
      if (shown === was) return;
      const { activeElement } = document;
      const gone = was !== null && (shown === null || state.panelBefore !== before.panelBefore);
      const opened = shown !== null && state.panelBefore !== null;
      if (gone && !opened) {
        // On a phone Blocks are in the one sheet, with their own button to open them.
        const side = state.layoutMode === "phone" && was === "sections" ? "left" : "right";
        returnFocus(root, side, opener);
        opener = null;
      } else if (
        (was === null || opened) &&
        activeElement instanceof HTMLElement &&
        root?.contains(activeElement) === true &&
        activeElement.tagName !== "IFRAME"
      )
        opener = activeElement;
    });
  }, [store, frame]);
};

const returnFocus = (frame: Element | null, side: RailSide, opener: HTMLElement | null): void => {
  const { activeElement } = document;
  const rails = frame?.querySelectorAll("[data-editor-rail]");
  const held = [...(rails ?? [])].some((one) => one.contains(activeElement));
  // Focus elsewhere on the page is the reader's own; only focus the rail held or lost comes back.
  if (activeElement !== null && activeElement !== document.body && !held) return;
  requestAnimationFrame(() => {
    if (opener?.isConnected === true && opener.getClientRects().length > 0) opener.focus();
    else focusRail(frame, side, false);
  });
};
