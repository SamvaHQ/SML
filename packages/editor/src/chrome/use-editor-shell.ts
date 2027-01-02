import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { hostPanel, type EditorLayoutMode } from "../state/store";

/** What a host's own controls may ask of the editor around them. */
export interface EditorShellControls {
  /** The width of the editor's own box, which is what its layout follows. */
  readonly width: number;
  readonly layout: EditorLayoutMode;
  /** Laying the message out, or writing its words. The source of a message counts as Design. */
  readonly view: "design" | "write";
  readonly setView: (view: "design" | "write") => void;
  /** The host's `panel` that is open, by its id. */
  readonly panel: string | null;
  readonly openPanel: (id: string) => void;
  /** Close it, and give the keyboard back to what opened it. */
  readonly closePanel: () => void;
  /** Bring the assistant into view, with something to put in its composer when there is. */
  readonly openAssistant: (prompt?: string) => void;
  /** Explore is open. It stays closed for a host without `designs`. */
  readonly exploring: boolean;
  readonly openExplore: () => void;
  readonly closeExplore: () => void;
  /** Blocks are in view. */
  readonly blocks: boolean;
  readonly setBlocks: (open: boolean) => void;
}

/** The editor's layout, for a control a host draws inside it. Call it inside a contribution. */
export const useEditorShell = (): EditorShellControls => {
  const shown = useEditorStore(
    useShallow((state) => ({
      width: state.frameWidth,
      layout: state.layoutMode,
      view: state.workspaceView === "write" ? ("write" as const) : ("design" as const),
      panel:
        !state.rightCollapsed && state.panelTab.startsWith("host:")
          ? state.panelTab.slice("host:".length)
          : null,
      exploring: state.exploring,
      blocks:
        state.layoutMode === "phone"
          ? !state.rightCollapsed && state.panelTab === "sections"
          : !state.leftCollapsed,
      explores: state.designsCapability?.status === "ready",
    })),
  );
  const actions = useEditorStore((state) => state.actions);
  return useMemo(() => {
    const { explores, ...state } = shown;
    return {
      ...state,
      setView: (view) => actions.setWorkspaceView(view === "write" ? "write" : "visual"),
      openPanel: (id) => actions.showPanel(hostPanel(id)),
      closePanel: () => {
        if (state.panel !== null) actions.closePanel();
      },
      openAssistant: actions.openAssistant,
      openExplore: () => {
        if (explores) actions.setExploring(true);
      },
      closeExplore: () => actions.setExploring(false),
      setBlocks: (open) => {
        if (open === state.blocks) return;
        if (state.layout !== "phone") actions.toggleLeft();
        else if (open) actions.showPanel("sections");
        else actions.closePanel();
      },
    };
  }, [shown, actions]);
};
