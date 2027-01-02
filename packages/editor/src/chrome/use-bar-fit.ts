import { useCallback } from "react";

import { useEditorStoreApi } from "../state/context";

/**
 * Fold the top bar's labels while its title area cannot hold what is in it. The frame's width
 * alone cannot tell: a host adds its own actions, and names and brands come in any length.
 * Returns the ref for the title area, whose parent is the bar.
 */
export function useBarFit(): (title: HTMLDivElement | null) => (() => void) | undefined {
  const store = useEditorStoreApi();
  return useCallback(
    (title: HTMLDivElement | null) => {
      const bar = title?.parentElement;
      if (!title || !bar || typeof ResizeObserver === "undefined") return undefined;
      // The bar width that holds every label; folded labels come back once there is that much.
      let needed = 0;
      let frame: number | undefined;
      let disposed = false;
      const measure = () => {
        frame = undefined;
        const width = bar.clientWidth;
        if (width === 0) return;
        const { barCrowded, actions } = store.getState();
        const over = title.scrollWidth - title.clientWidth;
        if (!barCrowded && over > 0) {
          needed = width + over;
          actions.setBarCrowded(true);
        } else if (barCrowded && width >= needed) {
          actions.setBarCrowded(false);
        }
      };
      // Measured once per frame, after the layout the last change asked for.
      const schedule = () => {
        if (!disposed && frame === undefined) frame = requestAnimationFrame(measure);
      };
      // The bar's width follows the frame. What has to fit changes with the bar's content: a
      // host's action, a loaded brand, a new name, or the labels folding. Observing only the bar
      // keeps this observer out of the resize loop the canvas and the frame run.
      const sizes = new ResizeObserver(schedule);
      sizes.observe(bar);
      const content = new MutationObserver(schedule);
      content.observe(bar, {
        attributes: true,
        childList: true,
        subtree: true,
        characterData: true,
      });
      // A button eases into the size its label asks for, so its width is known once it gets there.
      bar.addEventListener("transitionend", schedule);
      void document.fonts?.ready.then(schedule);
      return () => {
        sizes.disconnect();
        content.disconnect();
        bar.removeEventListener("transitionend", schedule);
        disposed = true;
        if (frame !== undefined) cancelAnimationFrame(frame);
      };
    },
    [store],
  );
}
