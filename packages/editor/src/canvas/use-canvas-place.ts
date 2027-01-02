import { useLayoutEffect, useRef, useState, type RefObject } from "react";

import type { Box } from "./instance-dom";
import type { SelectedGeometry } from "./selection-overlay";

/** Every box in one coordinate space, the page the canvas is drawn on. */
export interface CanvasBoxes {
  /** The selected element. */
  readonly element: Box;
  /** The email column (the frame the email renders in). */
  readonly column: Box;
  /** The part of the canvas on screen. */
  readonly viewport: Box;
  /** Rendered content near the element that is not the element, its ancestors or its content. */
  readonly neighbours: ReadonlyArray<Box>;
}

interface Spot {
  readonly top: number;
  readonly left: number;
}

/**
 * Place the editor's own controls by a selected element, in the canvas viewport outside the email's
 * frame, so they keep the editor's styling. They stand in the viewport's scrolled content, so they
 * scroll with the email, and are placed again as the element, the zoom, the scroll, their own size
 * or the viewport's changes. Null until there is a place.
 */
export const useCanvasPlace = <Place extends Spot>({
  geometry,
  viewport: viewportRef,
  zoom,
  controls: controlsRef,
  place: placeFor,
  same,
}: {
  /** The selected element's layout in the frame; null while it is not laid out. */
  readonly geometry: SelectedGeometry | null;
  /** The scrolling canvas viewport the controls are positioned in. */
  readonly viewport: RefObject<HTMLElement | null>;
  /** The canvas zoom; the frame's geometry is scaled by it on screen. */
  readonly zoom: number;
  readonly controls: RefObject<HTMLElement | null>;
  /** Where the controls go on the page, from their size as drawn. */
  readonly place: (boxes: CanvasBoxes, controls: HTMLElement) => Place;
  /** Whether two places differ in more than where they are. */
  readonly same?: ((one: Place, other: Place) => boolean) | undefined;
}): Place | null => {
  const [spot, setSpot] = useState<Place | null>(null);
  const rules = useRef({ placeFor, same });
  useLayoutEffect(() => {
    rules.current = { placeFor, same };
  }, [placeFor, same]);
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const controls = controlsRef.current;
    if (viewport === null || controls === null || geometry === null) return;
    const { frame } = geometry;
    const place = () => {
      if (!frame.isConnected) return;
      const frameRect = frame.getBoundingClientRect();
      const scale = frame.clientWidth === 0 ? 1 : frameRect.width / frame.clientWidth;
      const onPage = (box: Box): Box => ({
        top: frameRect.top + box.top * scale,
        left: frameRect.left + box.left * scale,
        width: box.width * scale,
        height: box.height * scale,
      });
      const viewportRect = viewport.getBoundingClientRect();
      const visible = {
        top: viewportRect.top + viewport.clientTop,
        left: viewportRect.left + viewport.clientLeft,
        width: viewport.clientWidth,
        height: viewport.clientHeight,
      };
      const next = rules.current.placeFor(
        {
          element: onPage(geometry.element),
          column: {
            top: frameRect.top,
            left: frameRect.left,
            width: frameRect.width,
            height: frameRect.height,
          },
          viewport: visible,
          neighbours: geometry.neighbours.map(onPage),
        },
        controls,
      );
      // From the page into the viewport's scrolled content, where the controls are positioned.
      const inContent = {
        ...next,
        top: next.top - visible.top + viewport.scrollTop,
        left: next.left - visible.left + viewport.scrollLeft,
      };
      setSpot((current) =>
        current !== null &&
        Math.abs(current.top - inContent.top) < 0.5 &&
        Math.abs(current.left - inContent.left) < 0.5 &&
        rules.current.same?.(current, inContent) !== false
          ? current
          : inContent,
      );
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(viewport);
    observer.observe(controls);
    viewport.addEventListener("scroll", place, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", place);
    };
    // A new zoom moves the frame on screen without new geometry inside it.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- zoom is the identity of the frame's on-screen scale, which is read from the frame rather than the prop.
  }, [geometry, viewportRef, controlsRef, zoom]);
  return geometry === null ? null : spot;
};
