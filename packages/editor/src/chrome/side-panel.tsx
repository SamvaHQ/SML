import { useMemo, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { cn } from "../lib/utils";
import { useEditorStore } from "../state/context";
import { redoAvailable, undoAvailable } from "../state/project";
import { hostPanel, type PanelTab } from "../state/store";
import { Button } from "../ui/button";
import { useSheetFull } from "./assistant-room";
import { useAssistantPlacement, useContributions } from "./contributions";
import {
  ArrowLeft,
  ArrowsExpand,
  ArrowsToCenter,
  Redo,
  SidebarRightHide,
  Sparkle,
  Undo,
  Xmark,
} from "./editor-icons";
import { Inspector } from "./inspector";
import { MessageRail } from "./left-rail";
import { usePart } from "./part";
import { ReadonlyInspector } from "./readonly-inspector";
import { Tip } from "./ui";
import { SHEET_HEIGHT } from "./ui-classes";
import { useAssistant } from "./use-assistant";
import { useOpened } from "./use-opened";
import { useSelectedBlocks } from "./use-section-edits";
import { WorkspaceNotices } from "./workspace-notices";

/** The host's assistant. It alone subscribes to what the assistant is told. */
function AssistantPanel({
  children,
}: {
  /** Draws the row over the conversation, with what the host says beside its name. */
  readonly children: (header: ReactNode) => ReactNode;
}) {
  const assistant = useAssistant();
  if (assistant === null) return null;
  return (
    <>
      {children(assistant.header)}
      <div className="flex min-h-0 flex-1 flex-col">{assistant.panel}</div>
    </>
  );
}

export function PanelHeader({
  sheet,
  title,
  icon,
  back,
  backLabel = "",
  children,
  onClose,
}: {
  readonly sheet: boolean;
  readonly title?: string | undefined;
  readonly icon?: ReactNode | undefined;
  /** Goes to what the panel showed before, in place of a title. */
  readonly back?: (() => void) | undefined;
  readonly backLabel?: string | undefined;
  readonly children?: ReactNode | undefined;
  readonly onClose: () => void;
}) {
  return (
    <div
      className={cn(
        "border-border flex h-12 shrink-0 items-center gap-1.5 border-b pr-2",
        back === undefined ? "pl-4" : "pl-2",
      )}
    >
      {back === undefined ? (
        <h2 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold">
          {icon}
          <span className="truncate">{title}</span>
        </h2>
      ) : (
        <span className="flex min-w-0 flex-1">
          <Button
            variant="ghost"
            size="sm"
            data-testid="side-panel.back"
            data-panel-start=""
            data-editor-control=""
            onClick={back}
            className="text-muted-foreground min-w-0"
          >
            <ArrowLeft />
            <span className="truncate">{backLabel}</span>
          </Button>
        </span>
      )}
      {children}
      <Tip label={sheet ? "Close" : "Hide this panel"} side="bottom">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={sheet ? "Close" : "Hide this panel"}
          data-testid="side-panel.close"
          data-editor-control=""
          onClick={onClose}
          className="text-muted-foreground shrink-0"
        >
          {sheet ? <Xmark /> : <SidebarRightHide />}
        </Button>
      </Tip>
    </div>
  );
}

/** What ends a phone's sheet of controls: the last steps, and the way back to the message. */
function SheetFooter({ onDone }: { readonly onDone: () => void }) {
  const { undoable, redoable } = useEditorStore(
    useShallow((state) => ({ undoable: undoAvailable(state), redoable: redoAvailable(state) })),
  );
  const { undo, redo } = useEditorStore((state) => state.actions);
  return (
    <div
      data-slot="editor-sheet-footer"
      className="border-border bg-background flex shrink-0 items-center gap-1 border-t px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
    >
      <Button
        variant="ghost"
        size="icon-lg"
        aria-label="Undo"
        data-testid="side-panel.undo"
        data-editor-control=""
        disabled={!undoable}
        focusableWhenDisabled
        onClick={undo}
        className="data-disabled:opacity-40"
      >
        <Undo />
      </Button>
      <Button
        variant="ghost"
        size="icon-lg"
        aria-label="Redo"
        data-testid="side-panel.redo"
        data-editor-control=""
        disabled={!redoable}
        focusableWhenDisabled
        onClick={redo}
        className="data-disabled:opacity-40"
      >
        <Redo />
      </Button>
      <Button
        size="lg"
        data-testid="side-panel.done"
        data-editor-control=""
        onClick={onDone}
        className="ml-auto px-5"
      >
        Done
      </Button>
    </div>
  );
}

/** What the panel shows: the message's own controls, its blocks, the assistant or a host's surface. */
type Shown = "message" | "assistant" | "sections" | `host:${string}`;

const shownFor = (
  tab: PanelTab,
  at: {
    readonly assisted: boolean;
    readonly sheet: boolean;
    readonly picked: boolean;
    readonly panels: ReadonlyArray<string>;
  },
): Shown => {
  if (tab.startsWith("host:") && at.panels.includes(tab)) return hostPanel(tab.slice(5));
  if (tab === "sections" && at.sheet) return "sections";
  if (tab === "details") return "message";
  if (tab === "assistant" || !at.picked) return at.assisted ? "assistant" : "message";
  return "message";
};

/**
 * The surface beside an email. The host's assistant has it, and gives way to the controls of a part
 * somebody picks; the message as a whole and the surfaces a host adds open over both. On a phone it
 * is a sheet under the message, with Blocks as one more, and the selected part stays in view above it
 * unless the assistant has the whole height. What was shown stays mounted, so a typed prompt or a
 * half-written change is there when it comes back, and the tree is the same at every width, so
 * turning a tablet loses neither.
 */
export function SidePanel() {
  const { panelTab, collapsed, width, layoutMode, sourceEditable, picked, traced, envelope } =
    useEditorStore(
      useShallow((state) => ({
        panelTab: state.panelTab,
        collapsed: state.rightCollapsed,
        width: state.rightWidth,
        layoutMode: state.layoutMode,
        sourceEditable: state.sourceEditable,
        picked: state.selection.kind !== "document",
        envelope: state.selection.kind === "envelope",
        traced: state.messageBlocks !== null,
      })),
    );
  const { showPanel, closePanel, setSheetFull, selectDocument, requestSourceAssistance } =
    useEditorStore((state) => state.actions);
  const assisted = useAssistantPlacement() === "panel";
  const panels = useContributions("panel");
  const sheet = layoutMode === "phone";
  const shown = shownFor(panelTab, {
    assisted,
    sheet,
    picked,
    panels: panels.map(({ id }) => hostPanel(id)),
  });
  const opened = useOpened(shown.startsWith("host:") ? shown : undefined);
  const full = useSheetFull();
  const block = useSelectedBlocks()[0];
  const whole = panelTab === "details" || !picked;
  const named = envelope ? "Inbox details" : (block?.kind ?? "Edit");
  const roomLabel = full ? "Show the message" : "Expand the assistant";
  const surface = (name: Shown, label: string, children: ReactNode) => (
    <section
      key={name}
      hidden={shown !== name}
      aria-label={label}
      data-testid={`side-panel.${name === "message" ? "edit" : name}`}
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col", shown !== name && "hidden")}
    >
      {children}
    </section>
  );
  const messageHeader = useMemo(() => {
    if (sheet) return { title: whole ? "Message details" : named };
    if (assisted) return { back: () => showPanel("assistant"), backLabel: "Assistant" };
    return whole ? { title: "Message" } : { back: selectDocument, backLabel: "Message" };
  }, [sheet, whole, named, assisted, showPanel, selectDocument]);
  /** An untraced email without an assistant keeps the panel it had: a trail of its layers. */
  const plain = !traced && !assisted && !sheet;
  return usePart(
    "editor-side-panel",
    {},
    {
      state: {
        tab: shown === "message" ? (whole ? "details" : "edit") : shown,
        sheet,
        full,
        collapsed,
      },
      tag: "aside",
      className: cn(
        "bg-background flex shrink-0 flex-col overflow-hidden",
        sheet
          ? full
            ? "absolute inset-0 z-20"
            : "border-border w-full rounded-t-2xl border-t shadow-[var(--shadow-floating)]"
          : "border-border h-full border-l transition-[width,transform,box-shadow] duration-180 ease-out motion-reduce:transition-none",
        collapsed && (sheet ? "hidden" : "border-l-0"),
      ),
      props: {
        "aria-label": "Message tools",
        "aria-hidden": collapsed || undefined,
        inert: collapsed || undefined,
        "data-editor-rail": "right",
        "data-testid": "side-panel",
        style: sheet
          ? { height: full ? undefined : SHEET_HEIGHT }
          : {
              width: collapsed ? 0 : width,
              // On a tablet it stands beside the message, which fits the room it leaves.
              maxWidth: layoutMode === "narrow" ? "50%" : undefined,
            },
        children: (
          <div
            className="flex h-full min-h-0 min-w-0 flex-col"
            style={sheet ? undefined : { width, maxWidth: "100%" }}
          >
            {assisted &&
              surface(
                "assistant",
                "Assistant",
                <AssistantPanel>
                  {(header) => (
                    <>
                      <PanelHeader
                        sheet={sheet}
                        title="Assistant"
                        icon={<Sparkle className="text-primary size-4" />}
                        onClose={closePanel}
                      >
                        {header !== null && <div className="min-w-0 shrink">{header}</div>}
                        {sheet && (
                          <Tip label={roomLabel} side="bottom">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={roomLabel}
                              data-testid="side-panel.expand"
                              data-editor-control=""
                              onClick={(event) => {
                                // Leaving the field puts the keyboard away with the room it took.
                                if (full) event.currentTarget.focus();
                                setSheetFull(!full);
                              }}
                              className="text-muted-foreground mx-1 shrink-0"
                            >
                              {full ? <ArrowsToCenter /> : <ArrowsExpand />}
                            </Button>
                          </Tip>
                        )}
                      </PanelHeader>
                      {full && <WorkspaceNotices inline />}
                    </>
                  )}
                </AssistantPanel>,
              )}
            {surface(
              "message",
              whole ? "Message details" : named,
              <>
                {!plain && (
                  <PanelHeader sheet={sheet} {...messageHeader} onClose={closePanel}>
                    {assisted && !whole && !envelope && (
                      <Tip label="Ask about this">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Ask about this"
                          data-testid="side-panel.ask"
                          data-editor-control=""
                          onClick={() => requestSourceAssistance(0)}
                          className="text-muted-foreground"
                        >
                          <Sparkle />
                        </Button>
                      </Tip>
                    )}
                  </PanelHeader>
                )}
                <div className="flex min-h-0 flex-1 flex-col">
                  {sourceEditable ? (
                    <Inspector closes={plain} bare={traced} whole={panelTab === "details"} />
                  ) : (
                    <ReadonlyInspector closes={plain} />
                  )}
                </div>
              </>,
            )}
            {sheet &&
              surface(
                "sections",
                "Blocks",
                <>
                  <PanelHeader sheet title={traced ? "Blocks" : "Layers"} onClose={closePanel} />
                  <MessageRail onPick={() => showPanel("edit")} />
                </>,
              )}
            {panels.map((panel) => {
              const name = hostPanel(panel.id);
              return shown === name || opened.has(name)
                ? surface(
                    name,
                    panel.label,
                    <>
                      <PanelHeader
                        sheet={sheet}
                        title={panel.label}
                        icon={
                          <span aria-hidden className="flex shrink-0 [&_svg]:size-4">
                            {panel.icon}
                          </span>
                        }
                        onClose={closePanel}
                      />
                      <div className="samva-editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
                        {panel.render({ close: closePanel })}
                      </div>
                    </>,
                  )
                : null;
            })}
            {sheet && shown === "message" && <SheetFooter onDone={closePanel} />}
          </div>
        ),
      },
    },
  );
}
