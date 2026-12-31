import { useEffect } from "react";

import { useEditorStoreApi } from "../state/context";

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
        rail?.querySelector<HTMLElement>("button:not([disabled])"))
      : frame?.querySelector<HTMLElement>(`[data-rail-toggle="${side}"]`);
    target?.focus();
  });
};

/**
 * Closing a rail takes away the control that held focus, so focus goes back to the button that
 * opens it, however it was closed: its own button, Escape, or the backdrop on a small frame. A
 * rail the frame folds away as it resizes leaves focus where it is.
 */
export const useRailFocus = (frame: () => Element | null): void => {
  const store = useEditorStoreApi();
  useEffect(
    () =>
      store.subscribe((state, before) => {
        if (state.layoutMode !== before.layoutMode) return;
        if (state.leftCollapsed && !before.leftCollapsed) returnFocus(frame(), "left");
        if (state.rightCollapsed && !before.rightCollapsed)
          // On a phone the outline is a tab of the one sheet, with its own button to open it.
          returnFocus(
            frame(),
            state.layoutMode === "narrow" && state.panelTab === "sections" ? "left" : "right",
          );
      }),
    [store, frame],
  );
};

const returnFocus = (frame: Element | null, side: RailSide): void => {
  const { activeElement } = document;
  const rails = frame?.querySelectorAll("[data-editor-rail]");
  const held = [...(rails ?? [])].some((one) => one.contains(activeElement));
  // Focus elsewhere on the page is the reader's own; only focus the rail held or lost comes back.
  if (activeElement === null || activeElement === document.body || held)
    focusRail(frame, side, false);
};
