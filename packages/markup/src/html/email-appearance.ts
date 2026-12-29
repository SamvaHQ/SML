import type { CompiledElement } from "../compiled-template";
import type { ImageSize } from "../email/image-size";
import type { EmailButtonLayout } from "../ir/nodes";
import { edgesOf, firstStop, percent, pixels, type Declarations } from "./declarations";
import type { LayoutEdits } from "./layout-edits";
import { isPhrase, leavesOf } from "./layout-leaves";
import type { Views } from "./layout-views";

// What a single element looks like in email, whatever holds it: gradients, buttons, images, and
// what no mail client draws.

/** Properties a client may drop, leaving the message readable without them. */
const LOST: Readonly<Record<string, string>> = {
  transform: "Transforms are not drawn in most mail clients.",
  filter: "Filters are not drawn in most mail clients.",
  "backdrop-filter": "Backdrop filters are not drawn in most mail clients.",
  "mix-blend-mode": "Blend modes are not drawn in most mail clients.",
  "clip-path": "Clip paths are not drawn in most mail clients.",
  "mask-image": "Masks are not drawn in most mail clients.",
  animation: "Most mail clients show the first frame only.",
};

const isScreenReaderOnly = (style: Declarations): boolean =>
  (pixels(style.get("width")) ?? 9) <= 1 && style.get("overflow") === "hidden";

/** Refuse what would put one thing on top of another. */
export const checkOverlap = (
  edits: LayoutEdits,
  element: CompiledElement,
  views: readonly Declarations[],
): void => {
  for (const style of views) {
    if (isScreenReaderOnly(style)) return;
    const position = style.get("position");
    const offset = ["top", "right", "bottom", "left", "inset"].some(
      (side) => style.get(side) !== undefined && !/^(?:0(?:px|rem)?|auto)$/.test(style.get(side)!),
    );
    if (
      position === "absolute" ||
      position === "fixed" ||
      position === "sticky" ||
      (position === "relative" && offset)
    ) {
      edits.refuse(
        element,
        `\`position: ${position}\` takes this out of the flow, and mail clients put it back in, so it would cover or push what is around it.`,
        "Place it in the flow: give it its own row or column, or make what overlaps one image.",
        "layout-overlap",
      );
      return;
    }
    const negative = [...style].find(
      ([property, value]) => /^margin(?:-|$)/.test(property) && /(?:^|\s)-[\d.]/.test(value),
    );
    if (negative !== undefined) {
      edits.refuse(
        element,
        `Several mail clients drop the negative \`${negative[0]}\`, so this sits where it would without it.`,
        "Use padding on the container instead, or leave the space out.",
        "layout-overlap",
        "warning",
      );
      return;
    }
  }
};

/** Give a gradient a solid color for the clients that do not draw it. */
const paint = (edits: LayoutEdits, element: CompiledElement, base: Declarations): void => {
  const image = [base.get("background-image"), base.get("background")].find(
    (value) => firstStop(value) !== undefined,
  );
  const color = firstStop(image);
  if (color === undefined) return;
  const edit = edits.of(element);
  if ([base.get("background-clip"), base.get("-webkit-background-clip")].includes("text")) {
    for (const property of [
      "background-image",
      "background",
      "background-clip",
      "-webkit-background-clip",
      "-webkit-text-fill-color",
    ])
      edit.drop.add(property);
    edit.set.set("color", color);
    edits.note(
      element,
      "fallback",
      "gradient text",
      `Email shows this text in ${color}, the first color of its gradient.`,
    );
    return;
  }
  const solid = base.get("background-color");
  if (solid === undefined || solid === "transparent") edit.set.set("background-color", color);
  edits.note(
    element,
    "fallback",
    "gradient",
    `A client that does not draw the gradient shows ${solid === undefined || solid === "transparent" ? color : solid}.`,
  );
};

/** Write an image's size where Outlook reads it. */
const image = (
  edits: LayoutEdits,
  element: CompiledElement,
  { base, desktop }: Views,
  imageSize: (url: string) => ImageSize | undefined,
): void => {
  const { attrs } = edits.of(element);
  const url = element.attrs?.src;
  const natural = typeof url === "string" ? imageSize(url) : undefined;
  const ratio = natural === undefined ? undefined : natural.height / natural.width;
  let width = pixels(base.get("width")) ?? pixels(desktop.get("width"));
  let height = pixels(base.get("height")) ?? pixels(desktop.get("height"));
  const fluid = percent(desktop.get("width")) !== undefined;
  if (width === undefined && height === undefined) {
    if (element.attrs?.width !== undefined || fluid) return;
    if (natural !== undefined && natural.width > 600)
      edits.note(
        element,
        "unknown",
        "image size",
        `Outlook on Windows shows this image at its own width of ${natural.width}px, whatever holds it. Give it a width.`,
      );
    return;
  }
  if (ratio !== undefined) {
    width ??= height === undefined ? undefined : Math.round(height / ratio);
    height ??= width === undefined ? undefined : Math.round(width * ratio);
  }
  if (width !== undefined && element.attrs?.width === undefined) attrs.width = Math.round(width);
  if (height !== undefined && element.attrs?.height === undefined)
    attrs.height = Math.round(height);
};

/** Give a padded link the space Outlook leaves out. An ordinary link stays a link. */
export const buttonOf = (
  edits: LayoutEdits,
  element: CompiledElement,
  { base, desktop }: Views,
): EmailButtonLayout | undefined => {
  const children = element.children ?? [];
  if (!isPhrase(children)) return undefined;
  if (leavesOf(children).some((leaf) => leaf.element?.el === "img")) return undefined;
  const display = edits.planned(element, "display") ?? desktop.get("display") ?? "";
  if (!/^(?:inline-)?block$/.test(display)) return undefined;
  const filled =
    edits.planned(element, "background-color") ??
    base.get("background-color") ??
    base.get("background");
  if (filled === undefined || filled === "transparent" || filled === "none") return undefined;
  const padding = edgesOf(base, "padding", "ltr");
  const paddingX = pixels(padding.left) ?? 0;
  const paddingY = pixels(padding.top) ?? 0;
  if (paddingX + paddingY === 0) return undefined;
  edits.note(
    element,
    "unknown",
    "button",
    "Outlook on Windows drops the padding of a link, so the compiler adds the space another way there. It has not been seen in a live client.",
  );
  return { kind: "button", paddingX, paddingY };
};

/** Read what an element looks like by itself, and write what email needs said another way. */
export const dress = (
  edits: LayoutEdits,
  element: CompiledElement,
  views: Views,
  imageSize: (url: string) => ImageSize | undefined,
): void => {
  paint(edits, element, views.base);
  if (element.el === "img") image(edits, element, views, imageSize);
  for (const [property, message] of Object.entries(LOST)) {
    const value = views.desktop.get(property);
    if (value !== undefined && value !== "none" && value !== "normal")
      edits.note(element, "loss", property, message);
  }
};
