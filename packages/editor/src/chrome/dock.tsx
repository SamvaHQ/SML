import type { MouseEvent, ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { hostPanel, type PanelTab } from "../state/store";
import { Button } from "../ui/button";
import { AddPart } from "./add-part";
import { useAssistantPlacement, useContributions } from "./contributions";
import { Frame, GridLayoutRows, Layers, Pen, Sliders, Sparkle } from "./editor-icons";
import { usePart } from "./part";
import { focusRail, frameOf } from "./rail-focus";
import { Tip } from "./ui";
import { cn } from "./ui-classes";
import type { SectionEdits } from "./use-section-edits";

// The bars at the foot of the message: a phone's, which leads to everything there is beside it, and
// writing's, which has the tools for words.

/** What is open beside the message, and the ways to open and close it. */
const useSurfaces = () => {
  const shown = useEditorStore((state) => (state.rightCollapsed ? null : state.panelTab));
  const { showPanel, closePanel } = useEditorStore((state) => state.actions);
  return {
    shown,
    turn: (tab: PanelTab) => (event: MouseEvent<HTMLElement>) => {
      if (shown === tab) return closePanel();
      showPanel(tab);
      // A phone's sheet covers the bar it was opened from.
      focusRail(frameOf(event.currentTarget), "right", true);
    },
  };
};

const AREA = "pb-[env(safe-area-inset-bottom)]";

function DockButton({
  label,
  icon,
  testId,
  open,
  rail,
  onClick,
}: {
  readonly label: string;
  readonly icon: ReactNode;
  readonly testId: string;
  /** It opens a sheet, which is open. */
  readonly open?: boolean | undefined;
  /** Focus comes here as what it opens closes. */
  readonly rail?: "left" | "right" | undefined;
  readonly onClick: (event: MouseEvent<HTMLElement>) => void;
}) {
  return (
    <Button
      variant="ghost"
      aria-expanded={open}
      data-testid={testId}
      data-rail-toggle={rail}
      data-editor-control=""
      onClick={onClick}
      className="h-14 min-w-0 flex-1 flex-col gap-1 rounded-none px-1 text-[11px] font-medium [&_svg:not([class*='size-'])]:size-5"
    >
      {icon}
      <span className="max-w-full truncate">{label}</span>
    </Button>
  );
}

/** A phone's way to everything beside the message. A sheet has controls of its own, and covers it. */
export function PhoneDock() {
  const { explores, sheet } = useEditorStore(
    useShallow((state) => ({
      explores: state.designsCapability?.status === "ready",
      sheet: !state.rightCollapsed,
    })),
  );
  const { setWorkspaceView, setExploring } = useEditorStore((state) => state.actions);
  const { shown, turn } = useSurfaces();
  const assisted = useAssistantPlacement() === "panel";
  const panels = useContributions("panel").filter(({ dock }) => dock === true);
  return usePart(
    "editor-dock",
    { "aria-label": "Message tools", "data-testid": "dock" },
    {
      state: { sheet },
      tag: "nav",
      className: cn("border-border bg-background flex shrink-0 border-t", AREA, sheet && "hidden"),
      props: {
        children: (
          <>
            <DockButton
              label="Blocks"
              icon={<GridLayoutRows />}
              testId="dock.blocks"
              rail="left"
              open={shown === "sections"}
              onClick={turn("sections")}
            />
            <DockButton
              label="Write"
              icon={<Pen />}
              testId="dock.write"
              onClick={() => setWorkspaceView("write")}
            />
            {assisted && (
              <DockButton
                label="Assistant"
                icon={<Sparkle />}
                testId="dock.assistant"
                rail="right"
                open={shown === "assistant"}
                onClick={turn("assistant")}
              />
            )}
            {explores && (
              <DockButton
                label="Explore"
                icon={<Layers />}
                testId="dock.explore"
                onClick={() => setExploring(true)}
              />
            )}
            {panels.map(({ id, label, icon }) => (
              <DockButton
                key={id}
                label={label}
                icon={icon}
                testId={`dock.${id}`}
                open={shown === hostPanel(id)}
                onClick={turn(hostPanel(id))}
              />
            ))}
          </>
        ),
      },
    },
  );
}

/** What writing has at hand: the assistant, the style of the block in use, and a new block. */
export function WriteBar({
  words,
  edits,
  styles,
}: {
  readonly words: number;
  readonly edits: SectionEdits | null;
  /** A block is in use, which has a style. */
  readonly styles: boolean;
}) {
  const { phone, sheet } = useEditorStore(
    useShallow((state) => ({
      phone: state.layoutMode === "phone",
      sheet: state.layoutMode === "phone" && !state.rightCollapsed,
    })),
  );
  const { setWorkspaceView } = useEditorStore((state) => state.actions);
  const { shown, turn } = useSurfaces();
  const assisted = useAssistantPlacement() === "panel";
  const panels = useContributions("panel").filter(({ dock }) => dock === true);
  const size = phone ? "default" : "sm";
  return usePart(
    "editor-write-bar",
    { role: "toolbar", "aria-label": "Writing tools", "data-testid": "write-bar" },
    {
      state: { sheet },
      className: cn(
        "border-border bg-background @container/write-bar flex min-h-11 shrink-0 items-center gap-1 border-t px-2",
        phone && cn("min-h-14", AREA),
        sheet && "hidden",
      ),
      props: {
        children: (
          <>
            {phone && (
              <Button
                variant="outline"
                size={size}
                data-testid="write-bar.design"
                data-editor-control=""
                onClick={() => setWorkspaceView("visual")}
              >
                <Frame />
                Design
              </Button>
            )}
            {assisted && (
              <Button
                variant="ghost"
                size={size}
                aria-label="Assistant"
                aria-expanded={shown === "assistant"}
                data-testid="write-bar.assistant"
                data-rail-toggle="right"
                data-editor-control=""
                onClick={turn("assistant")}
                className="aria-expanded:bg-muted"
              >
                <Sparkle />
                <span className={cn(phone && "@max-[23rem]/write-bar:sr-only")}>Assistant</span>
              </Button>
            )}
            <Tip label={styles ? "Style this block" : "Go into a block to style it"} side="top">
              <Button
                variant="ghost"
                size={size}
                aria-expanded={shown === "edit"}
                data-testid="write-bar.style"
                data-editor-control=""
                disabled={!styles}
                focusableWhenDisabled
                onClick={turn("edit")}
                className="aria-expanded:bg-muted data-disabled:opacity-50"
              >
                <Sliders />
                Style
              </Button>
            </Tip>
            {edits !== null && (
              <AddPart edits={edits} look="bar" label="Insert" testId="write-bar.insert" />
            )}
            <span className="min-w-0 flex-1" />
            <span
              data-testid="write-bar.words"
              className="text-muted-foreground shrink-0 px-1 text-xs tabular-nums @max-[27rem]/write-bar:hidden"
            >
              {`${words} ${words === 1 ? "word" : "words"}`}
            </span>
            {!phone &&
              panels.map(({ id, label, icon }) => (
                <Button
                  key={id}
                  variant="ghost"
                  size={size}
                  aria-label={label}
                  aria-expanded={shown === hostPanel(id)}
                  data-testid={`write-bar.${id}`}
                  data-editor-control=""
                  onClick={turn(hostPanel(id))}
                  className="aria-expanded:bg-muted min-w-0 shrink"
                >
                  {icon}
                  <span className="truncate @max-[32rem]/write-bar:hidden">{label}</span>
                </Button>
              ))}
          </>
        ),
      },
    },
  );
}
