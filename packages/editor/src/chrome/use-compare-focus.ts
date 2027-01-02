import { useEffect, useRef, type RefObject } from "react";

import { useEditorStore } from "../state/context";

/**
 * The button of the menu a comparison is started from. What ends the comparison leaves with it, so
 * the keyboard comes back here. `held` is false while another menu on screen has the same rows.
 */
export const useCompareFocus = (held = true): RefObject<HTMLButtonElement | null> => {
  const trigger = useRef<HTMLButtonElement>(null);
  const comparing = useEditorStore((state) => state.comparison !== null);
  const compared = useRef(comparing);
  useEffect(() => {
    const ended = compared.current && !comparing;
    compared.current = comparing;
    if (ended && held && document.activeElement === document.body) trigger.current?.focus();
  }, [comparing, held]);
  return trigger;
};
