import { useRef, type RefObject } from "react";

import type { SelectedGeometry } from "../canvas/selection-overlay";
import { placeBlockTools } from "../canvas/toolbar-placement";
import { useCanvasPlace } from "../canvas/use-canvas-place";
import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { AddPart } from "./add-part";
import { useAssistantPlacement } from "./contributions";
import { Pen, Sparkle } from "./editor-icons";
import { frameOf } from "./rail-focus";
import { Tip } from "./ui";
import { isOwn, useSectionEdits, useSelectedBlocks } from "./use-section-edits";

/** The words of the selected part, or else the first of its controls. */
const focusEditor = (frame: Element | null): void => {
  requestAnimationFrame(() => {
    const panel = frame?.querySelector('[data-testid="side-panel.edit"]');
    const target =
      panel?.querySelector<HTMLElement>('[data-testid="message-value.input"]') ??
      panel?.querySelector<HTMLElement>('[data-slot="editor-element-inspector"] button');
    target?.focus();
  });
};

/**
 * What to do with the picked block, on the canvas beside it: change it, ask about it, or add one
 * below it. Everything else about it is in the panel.
 */
export function BlockTools({
  geometry,
  viewport,
  zoom,
}: {
  readonly geometry: SelectedGeometry | null;
  readonly viewport: RefObject<HTMLElement | null>;
  readonly zoom: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const place = useCanvasPlace({
    geometry,
    viewport,
    zoom,
    controls: ref,
    place: (boxes, tools) =>
      placeBlockTools({
        ...boxes,
        tools: { width: tools.offsetWidth, height: tools.offsetHeight },
      }),
  });
  const { showPanel, requestSourceAssistance } = useEditorStore((state) => state.actions);
  const edits = useSectionEdits();
  const block = useSelectedBlocks().find(isOwn);
  const assisted = useAssistantPlacement() !== null;
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={block === undefined ? "Selected part" : `${block.kind}: ${block.label}`}
      data-slot="editor-block-tools"
      data-testid="block-tools"
      className="border-border bg-popover text-popover-foreground absolute z-10 flex items-center rounded-lg border p-px shadow-md"
      style={{
        top: place?.top ?? 0,
        left: place?.left ?? 0,
        visibility: place === null ? "hidden" : undefined,
      }}
      // The viewport drops to document scope on a click; a click here is on the tools.
      onClick={(event) => event.stopPropagation()}
    >
      <Tip label="Edit" side="top">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Edit"
          data-testid="block-tools.edit"
          data-editor-control=""
          onClick={(event) => {
            const frame = frameOf(event.currentTarget);
            showPanel("edit");
            focusEditor(frame);
          }}
        >
          <Pen />
        </Button>
      </Tip>
      {assisted && (
        <Tip label="Ask about this" side="top">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Ask about this"
            data-testid="block-tools.ask"
            data-editor-control=""
            onClick={() => requestSourceAssistance(0)}
          >
            <Sparkle />
          </Button>
        </Tip>
      )}
      {edits !== null && block !== undefined && (
        <AddPart edits={edits} look="icon" label="Add a block below" testId="block-tools.add" />
      )}
    </div>
  );
}
