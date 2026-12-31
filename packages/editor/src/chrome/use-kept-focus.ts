import { useEffect, useRef, type FocusEvent, type RefObject } from "react";

/**
 * Keep the keyboard where it is as the controls around it are drawn again. A part that moves or is
 * added is another selection once the message shows it, so the control that did it goes away and the
 * same control for the new selection takes its focus. Focus somebody moved elsewhere stays there.
 */
export const useKeptFocus = (container: RefObject<HTMLElement | null>) => {
  const kept = useRef<string | null>(null);
  useEffect(() => {
    const root = container.current;
    if (root === null || kept.current === null) return;
    if (root.ownerDocument.activeElement !== root.ownerDocument.body) return;
    root.querySelector<HTMLElement>(`[data-testid="${CSS.escape(kept.current)}"]`)?.focus();
  });
  return {
    onFocusCapture: ({ target }: FocusEvent<HTMLElement>) => {
      // A dialog a control opens tells its React parent of its focus too.
      if (container.current?.contains(target) === true)
        kept.current = target.dataset["testid"] ?? null;
    },
    onBlurCapture: ({ target }: FocusEvent<HTMLElement>) => {
      queueMicrotask(() => {
        // A control that is still there was left; one that is gone was taken away.
        const { activeElement, body } = target.ownerDocument;
        if (target.isConnected && activeElement === body) kept.current = null;
      });
    },
  };
};
