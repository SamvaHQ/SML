import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { cn } from "../lib/utils";
import { useEditorStore } from "../state/context";
import type { PanelTab } from "../state/store";
import { Button } from "../ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { useSheetFull } from "./assistant-room";
import { useAssistantPlacement } from "./contributions";
import { ArrowsExpand, ArrowsToCenter, SidebarRightHide, Sparkle, Xmark } from "./editor-icons";
import { Inspector } from "./inspector";
import { MessageRail } from "./left-rail";
import { usePart } from "./part";
import { ReadonlyInspector } from "./readonly-inspector";
import { Tip } from "./ui";
import { railHeaderClass, SHEET_HEIGHT } from "./ui-classes";
import { useAssistant } from "./use-assistant";
import { WorkspaceNotices } from "./workspace-notices";

const TAB_NAMES = { edit: "Edit", assistant: "Assistant", sections: "Sections" } as const;
type SideTab = keyof typeof TAB_NAMES;

/** The host's assistant. It alone subscribes to what the assistant is told. */
function AssistantPanel() {
  const assistant = useAssistant();
  if (assistant === null) return null;
  return (
    <>
      {assistant.header !== null && <div className="shrink-0 px-3 pt-2">{assistant.header}</div>}
      <div className="flex min-h-0 flex-1 flex-col">{assistant.panel}</div>
    </>
  );
}

const shownTab = (tab: PanelTab, tabs: ReadonlyArray<SideTab>): SideTab =>
  tabs.find((name) => name === tab) ?? "edit";

/**
 * The panel beside an email: what can be changed about the selected part, and the host's assistant
 * behind a second tab when it is placed there. On a phone it is a sheet under the message, with
 * the outline as one more tab, and the selected part stays in view above it unless the assistant
 * has the whole height. Every tab stays mounted, so a typed prompt or a half-written change is there
 * when its tab comes back, and the tree is the same at every width, so turning a tablet loses
 * neither.
 */
export function SidePanel() {
  const { panelTab, collapsed, width, layoutMode, sourceEditable } = useEditorStore(
    useShallow((state) => ({
      panelTab: state.panelTab,
      collapsed: state.rightCollapsed,
      width: state.rightWidth,
      layoutMode: state.layoutMode,
      sourceEditable: state.sourceEditable,
    })),
  );
  const { showPanel, toggleRight, setSheetFull } = useEditorStore((state) => state.actions);
  const assisted = useAssistantPlacement() === "panel";
  const sheet = layoutMode === "narrow";
  // On a tablet it stands beside the message, which fits the room it leaves.
  const shared = layoutMode === "compact";
  const tabs = useMemo(
    (): ReadonlyArray<SideTab> => [
      "edit",
      ...(assisted ? (["assistant"] as const) : []),
      ...(sheet ? (["sections"] as const) : []),
    ],
    [assisted, sheet],
  );
  const tab = shownTab(panelTab, tabs);
  const tabbed = tabs.length > 1;
  const full = useSheetFull();
  const roomLabel = full ? "Show the message" : "Expand the assistant";
  return usePart(
    "editor-side-panel",
    {},
    {
      state: { tab, sheet, full, collapsed },
      tag: "aside",
      className: cn(
        "bg-background flex shrink-0 flex-col overflow-hidden",
        sheet
          ? full
            ? "absolute inset-0 z-20"
            : "border-border w-full rounded-t-2xl border-t shadow-[var(--shadow-floating)]"
          : "border-border h-full border-l transition-[width,transform,box-shadow] duration-180 ease-out",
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
              maxWidth: shared ? "50%" : undefined,
            },
        children: (
          <Tabs
            value={tab}
            onValueChange={(next) => {
              const chosen = tabs.find((name) => name === next);
              if (chosen !== undefined) showPanel(chosen);
            }}
            className="h-full min-h-0 min-w-0 gap-0"
            style={sheet ? undefined : { width, maxWidth: "100%" }}
          >
            {tabbed && (
              <div className={cn(railHeaderClass, "gap-2 px-2", sheet && "h-14 px-3")}>
                <TabsList className={cn("w-full flex-1", sheet && "h-10!")}>
                  {tabs.map((name) => (
                    <TabsTrigger
                      key={name}
                      value={name}
                      data-testid={`side-panel.tab.${name}`}
                      data-editor-control=""
                      className="text-[13px]"
                    >
                      {name === "assistant" && <Sparkle className="size-3.5" />}
                      {TAB_NAMES[name]}
                    </TabsTrigger>
                  ))}
                </TabsList>
                {sheet && assisted && (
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
                      // The tabs keep their places when it comes and goes.
                      className={cn(
                        "text-muted-foreground mx-1 shrink-0",
                        tab !== "assistant" && "invisible",
                      )}
                    >
                      {full ? <ArrowsToCenter /> : <ArrowsExpand />}
                    </Button>
                  </Tip>
                )}
                <Tip label={sheet ? "Close" : "Hide this panel"} side="bottom">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={sheet ? "Close" : "Hide this panel"}
                    data-testid="side-panel.close"
                    data-editor-control=""
                    onClick={toggleRight}
                    className="text-muted-foreground shrink-0"
                  >
                    {sheet ? <Xmark /> : <SidebarRightHide />}
                  </Button>
                </Tip>
              </div>
            )}
            {full && <WorkspaceNotices inline />}
            {tabs.map((name) => (
              <TabsContent
                key={name}
                value={name}
                keepMounted
                // Without a second tab there is no tab to name it.
                {...(tabbed ? {} : { role: "presentation" })}
                data-testid={`side-panel.${name}`}
                className="flex min-h-0 min-w-0 flex-col data-hidden:hidden"
              >
                {name === "assistant" ? (
                  <AssistantPanel />
                ) : name === "sections" ? (
                  <MessageRail onPick={() => showPanel("edit")} />
                ) : sourceEditable ? (
                  <Inspector closes={!tabbed} />
                ) : (
                  <ReadonlyInspector closes={!tabbed} />
                )}
              </TabsContent>
            ))}
          </Tabs>
        ),
      },
    },
  );
}
