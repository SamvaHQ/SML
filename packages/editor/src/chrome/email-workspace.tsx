import { useRef } from "react";

import { SourceWorkspace } from "../channels/source-workspace";
import { WorkspacePanel } from "../channels/workspace-ui";
import { cn } from "../lib/utils";
import { useEditorStore } from "../state/context";
import { isDesignable } from "../state/store";
import { EditorAssistantDock } from "./assistant-rail";
import { useKeptPlaces, useSheetFull } from "./assistant-room";
import { CanvasPane } from "./canvas-pane";
import { useAssistantPlacement } from "./contributions";
import { PhoneDock } from "./dock";
import { LeftRail } from "./left-rail";
import { ResizeHandle } from "./resize";
import { useShellChrome } from "./shell-context";
import { SidePanel } from "./side-panel";
import { SHEET_HEIGHT } from "./ui-classes";
import { EditorWorkPane } from "./work-pane";
import { WritePane } from "./write-pane";

/**
 * The email workspace. With a docked assistant: chat and a tabbed work pane side by side from
 * 1280px of frame width, a Chat | Preview switch below it. Without one, what the top bar's switch
 * says: the blocks, the canvas and the side panel; the words beside the canvas; or the source.
 */
export function EmailWorkspace() {
  const leftCollapsed = useEditorStore((state) => state.leftCollapsed);
  const rightCollapsed = useEditorStore((state) => state.rightCollapsed);
  const layoutMode = useEditorStore((state) => state.layoutMode);
  const chatCollapsed = useEditorStore((state) => state.chatCollapsed);
  const focusedPane = useEditorStore((state) => state.focusedPane);
  const assistantDocked = useAssistantPlacement() === "dock";
  const view = useEditorStore((state) => state.workspaceView);
  const designable = useEditorStore(isDesignable);
  const phone = layoutMode === "phone";
  const writing = view === "write" && designable;
  /** Beside writing there is room for the preview or for a panel, short of the widest frame. */
  const covered = !rightCollapsed && layoutMode !== "wide";
  const { idBase: paneBase } = useShellChrome();
  const sheetFull = useSheetFull();
  const panesRef = useRef<HTMLDivElement>(null);
  useKeptPlaces(panesRef);

  if (assistantDocked) {
    // One tree for both layouts, so crossing 1280px never remounts the host's assistant.
    const focused = layoutMode !== "wide";
    const chatHidden = focused ? focusedPane !== "assistant" : chatCollapsed;
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          className="relative flex min-h-0 min-w-0 flex-1"
          data-agent-workspace-layout={focused ? "focused" : "split"}
        >
          <div
            id={`${paneBase}-pane-assistant`}
            role={focused ? "tabpanel" : undefined}
            aria-labelledby={focused ? `${paneBase}-tab-assistant` : undefined}
            hidden={chatHidden}
            className={cn(!focused && "contents", focused && "flex h-full min-h-0 min-w-0 flex-1")}
          >
            <EditorAssistantDock hidden={chatHidden} />
          </div>
          {!focused && !chatCollapsed && <ResizeHandle side="assistant" />}
          <div
            id={`${paneBase}-pane-preview`}
            role={focused ? "tabpanel" : undefined}
            aria-labelledby={focused ? `${paneBase}-tab-preview` : undefined}
            hidden={focused && focusedPane !== "preview"}
            className="flex min-h-0 min-w-0 flex-1"
          >
            <EditorWorkPane split={!focused} visible={!focused || focusedPane === "preview"} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <WorkspacePanel>
        {view === "source" ? (
          <SourceWorkspace />
        ) : (
          // On a phone the panel is a sheet under the message, which holds the outline too.
          <div
            ref={panesRef}
            className={cn("relative flex min-h-0 min-w-0 flex-1", phone && "flex-col")}
          >
            {!phone && (
              <div className={writing ? "hidden" : "contents"}>
                <LeftRail />
                {!leftCollapsed && <ResizeHandle side="left" />}
              </div>
            )}
            {writing && (
              <WritePane
                inert={sheetFull}
                className={
                  phone ? "flex-1" : cn("border-border border-r", covered ? "flex-1" : "w-[46%]")
                }
              />
            )}
            {/* Under a sheet that covers it, the message keeps the size and place it had. */}
            <CanvasPane
              inert={sheetFull}
              className={writing && (phone || covered) ? "hidden" : undefined}
            />
            {sheetFull && <div className="shrink-0" style={{ height: SHEET_HEIGHT }} />}
            {!phone && !rightCollapsed && <ResizeHandle side="right" />}
            <SidePanel key="panel" />
            {phone && designable && !writing && <PhoneDock />}
          </div>
        )}
      </WorkspacePanel>
    </div>
  );
}
