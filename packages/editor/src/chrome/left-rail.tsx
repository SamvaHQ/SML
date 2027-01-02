import { ScrollArea } from "@base-ui/react/scroll-area";
import { Fragment, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { Toggle } from "../ui/toggle";
import { AddPart } from "./add-part";
import { BlocksPane, InboxRow } from "./blocks-pane";
import { useContributions } from "./contributions";
import { Layers, SidebarLeftHide } from "./editor-icons";
import { LayersPane } from "./layers-pane";
import { SavedSections } from "./saved-sections";
import { Tip } from "./ui";
import { cn, railHeaderClass } from "./ui-classes";
import { useSectionEdits } from "./use-section-edits";

/**
 * Blocks: what an email is made of, which can be moved, added and kept for other messages. A message
 * whose words are not traced lists every layer instead.
 */
export function MessageRail({
  onPick,
  onClose,
}: {
  /** The reader chose a row. */
  readonly onPick?: (() => void) | undefined;
  readonly onClose?: (() => void) | undefined;
}) {
  const blocks = useEditorStore((state) => state.messageBlocks);
  const edits = useSectionEdits();
  const footer = useContributions("rail.footer");
  const [everything, setEverything] = useState(false);
  const listed = blocks !== null && !everything ? blocks : null;
  const title = blocks === null ? "Layers" : "Blocks";
  return (
    <>
      {/* A phone's sheet names itself, so its Blocks start with their rows. */}
      {onClose !== undefined && (
        <div className={cn(railHeaderClass, "gap-0.5 border-b-0 pr-2 pl-4")}>
          <h2 className="text-foreground min-w-0 flex-1 truncate text-sm font-semibold">{title}</h2>
          {blocks !== null && (
            <Tip label={everything ? "Show the blocks" : "Show every element"}>
              <Toggle
                size="sm"
                pressed={everything}
                onPressedChange={setEverything}
                aria-label="Show every element"
                data-testid="outline.everything"
                data-editor-control=""
                className="text-muted-foreground aria-pressed:text-foreground size-7 min-w-0 p-0"
              >
                <Layers />
              </Toggle>
            </Tip>
          )}
          <Tip label={`Hide ${title.toLowerCase()}`}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Hide ${title.toLowerCase()}`}
              data-testid="left-rail.collapse"
              data-editor-control=""
              onClick={onClose}
              className="text-muted-foreground"
            >
              <SidebarLeftHide />
            </Button>
          </Tip>
        </div>
      )}

      <ScrollArea.Root data-samva-scroll-area="layers" className="relative min-h-0 flex-1">
        <ScrollArea.Viewport className="size-full">
          <div
            className="px-2 pt-1 pb-5"
            onClick={(event) => {
              const row =
                event.target instanceof Element &&
                event.target.closest("[data-outline-row],[data-layer-instance-path]");
              if (row) onPick?.();
            }}
          >
            {listed === null ? (
              <LayersPane />
            ) : (
              <>
                <InboxRow />
                <div className="border-border-subtle my-2 border-b" />
                <BlocksPane blocks={listed} edits={edits} />
                {edits !== null && (
                  <div className="mt-3">
                    <AddPart edits={edits} />
                  </div>
                )}
              </>
            )}
            {edits !== null && <SavedSections edits={edits} />}
          </div>
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar
          orientation="vertical"
          className="absolute top-0 right-0 bottom-0 flex w-2.5 touch-none p-0.5 select-none"
        >
          <ScrollArea.Thumb className="relative flex-1 rounded-full bg-[var(--editor-scrollbar-thumb)] hover:bg-[var(--editor-scrollbar-thumb-hover)]" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
      {footer.length > 0 && (
        <div
          data-slot="editor-rail-footer"
          className="border-border-subtle mx-2 flex shrink-0 flex-col gap-1 border-t py-2"
        >
          {footer.map((contribution) => (
            <Fragment key={contribution.id}>{contribution.render()}</Fragment>
          ))}
        </div>
      )}
    </>
  );
}

export function LeftRail() {
  const { leftCollapsed, leftWidth, layoutMode, traced } = useEditorStore(
    useShallow((state) => ({
      leftCollapsed: state.leftCollapsed,
      leftWidth: state.leftWidth,
      layoutMode: state.layoutMode,
      traced: state.messageBlocks !== null,
    })),
  );
  const { toggleLeft } = useEditorStore((state) => state.actions);
  const overlay = layoutMode === "narrow";
  return (
    <aside
      aria-label={traced ? "Blocks" : "Layers"}
      aria-hidden={leftCollapsed || undefined}
      inert={leftCollapsed || undefined}
      data-editor-rail="left"
      style={{
        width: leftCollapsed ? 0 : leftWidth,
        maxWidth: overlay ? "calc(100% - 48px)" : undefined,
      }}
      className={cn(
        "flex h-full shrink-0 flex-col overflow-hidden border-r border-border bg-background transition-[width,transform,box-shadow] duration-180 ease-out motion-reduce:transition-none",
        overlay && "absolute inset-y-0 left-0 z-40 shadow-[var(--shadow-floating)]",
        leftCollapsed && "border-r-0",
      )}
    >
      <div className="flex h-full min-w-0 flex-col" style={{ width: leftWidth, maxWidth: "100%" }}>
        <MessageRail onClose={toggleLeft} />
      </div>
    </aside>
  );
}
