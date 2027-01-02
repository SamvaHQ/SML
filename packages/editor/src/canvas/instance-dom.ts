import { INSTANCE_PATH_ATTRIBUTE } from "@samva/markup/edit";

export interface Box {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

const boxOf = (rect: DOMRect): Box => ({
  top: rect.top,
  left: rect.left,
  width: rect.width,
  height: rect.height,
});

const isLaidOut = (box: Box): boolean => box.width > 0 && box.height > 0;

/** Whether the appearance on screen leaves the element out, itself or with what it is in. */
const isHidden = (element: Element): boolean => {
  const view = element.ownerDocument.defaultView;
  for (let at: Element | null = element; at !== null; at = at.parentElement)
    if (view?.getComputedStyle(at).display === "none") return true;
  return false;
};

/**
 * The rect to outline for an instance path. A renderer can emit the same path on
 * light/dark twins of one element, one of which is `display:none` and measures
 * 0×0 — so match all of them, prefer the first with a real rect, and fall back
 * deterministically to the first match when none has laid out yet. An element
 * that is hidden has no place to outline.
 */
export const firstVisibleRect = (root: ParentNode, instancePath: string): Box | null => {
  const elements = root.querySelectorAll(
    `[${INSTANCE_PATH_ATTRIBUTE}="${CSS.escape(instancePath)}"]`,
  );
  let fallback: Box | null = null;
  for (const element of elements) {
    const box = boxOf(element.getBoundingClientRect());
    if (box.width > 0 && box.height > 0) return box;
    if (fallback === null && !isHidden(element)) fallback = box;
  }
  return fallback;
};

/** The line where something would stand that the appearance on screen leaves out; null when it shows. */
export const hiddenPlace = (root: ParentNode, instancePath: string): Box | null => {
  const hidden = root.querySelector(`[${INSTANCE_PATH_ATTRIBUTE}="${CSS.escape(instancePath)}"]`);
  if (hidden === null || !isHidden(hidden) || firstVisibleRect(root, instancePath) !== null)
    return null;
  const shownBeside = (from: Element, next: (at: Element) => Element | null): Box | null => {
    for (let at = next(from); at !== null; at = next(at)) {
      const box = boxOf(at.getBoundingClientRect());
      if (isLaidOut(box)) return box;
    }
    return null;
  };
  for (let at: Element | null = hidden; at !== null; at = at.parentElement) {
    const before = shownBeside(at, (one) => one.previousElementSibling);
    if (before !== null) return { ...before, top: before.top + before.height, height: 0 };
    const after = shownBeside(at, (one) => one.nextElementSibling);
    if (after !== null) return { ...after, height: 0 };
  }
  return null;
};

const INSTANCE_SELECTOR = `[${INSTANCE_PATH_ATTRIBUTE}]`;

/**
 * The lines of text an element holds itself, beside the stamped elements inside it: `Confirmed`
 * in `<p>Confirmed <b>today</b></p>`.
 */
const ownTextBoxes = (element: Element): ReadonlyArray<Box> => {
  const boxes: Box[] = [];
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if ((node.textContent ?? "").trim() === "") continue;
    if (node.parentElement?.closest(INSTANCE_SELECTOR) !== element) continue;
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      const box = boxOf(rect);
      if (isLaidOut(box)) boxes.push(box);
    }
  }
  return boxes;
};

/**
 * The rendered content around an instance: every innermost stamped element that is not the
 * instance or inside it, and the text a stamped element holds beside the stamped elements in it,
 * as laid out. Innermost elements are the content a reader sees (text, images, buttons); the
 * tables and cells around them are mostly empty space, so only their own text counts.
 */
export const neighbourBoxes = (root: ParentNode, instancePath: string): ReadonlyArray<Box> => {
  const selected = [
    ...root.querySelectorAll(`[${INSTANCE_PATH_ATTRIBUTE}="${CSS.escape(instancePath)}"]`),
  ];
  return [...root.querySelectorAll(INSTANCE_SELECTOR)].flatMap((element) => {
    if (selected.some((own) => own.contains(element))) return [];
    if (element.querySelector(INSTANCE_SELECTOR) !== null) return ownTextBoxes(element);
    const box = boxOf(element.getBoundingClientRect());
    return isLaidOut(box) ? [box] : [];
  });
};

const INTERACTIVE_SELECTOR =
  'a[href],button,input[type="button"],input[type="submit"],input[type="image"]';

const hasClosest = (
  target: EventTarget | null,
): target is EventTarget & { closest: (selector: string) => Element | null } =>
  target !== null && "closest" in target && typeof target.closest === "function";

/** True when a canvas click would activate link/button behavior in the email. */
export const isCanvasActivationTarget = (target: EventTarget | null): boolean =>
  hasClosest(target) && target.closest(INTERACTIVE_SELECTOR) !== null;

/** The rendered instance a DOM target belongs to, or null outside the document. */
export const resolveInstancePath = (target: EventTarget | null): string | null =>
  hasClosest(target)
    ? (target.closest(`[${INSTANCE_PATH_ATTRIBUTE}]`)?.getAttribute(INSTANCE_PATH_ATTRIBUTE) ??
      null)
    : null;
