import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { useAssistantPlacement } from "./contributions";
import { SidebarLeft, SidebarRight } from "./editor-icons";
import { focusRail, frameOf, type RailSide } from "./rail-focus";
import { Tip } from "./ui";

/** The preview bar's button for a closed rail. With a part selected it says what the rail does. */
export function RailToggle({ side }: { readonly side: RailSide }) {
  const { closed, selected, traced, narrow } = useRailState(side);
  const docked = useAssistantPlacement() === "dock";
  const { toggleLeft, toggleRight, showPanel } = useEditorStore((state) => state.actions);
  if (!closed || docked) return null;
  const Icon = side === "left" ? SidebarLeft : SidebarRight;
  const label = side === "left" ? (traced ? "Show the outline" : "Show layers") : "Show inspector";
  const edits = side === "right" && selected;
  return (
    <Tip label={edits ? "Edit the selected part" : label}>
      <Button
        variant={edits ? "default" : "ghost"}
        size={edits ? "sm" : "icon-sm"}
        aria-label={edits ? "Edit the selected part" : label}
        data-testid={`shell.show-${side}`}
        data-rail-toggle={side}
        data-editor-control=""
        onClick={(event) => {
          const frame = frameOf(event.currentTarget);
          if (narrow) showPanel(side === "left" ? "sections" : "edit");
          else if (side === "left") toggleLeft();
          else toggleRight();
          focusRail(frame, narrow ? "right" : side, true);
        }}
        className={edits ? "shrink-0" : "text-muted-foreground shrink-0"}
      >
        {edits ? "Edit" : <Icon />}
      </Button>
    </Tip>
  );
}

const useRailState = (side: RailSide) => {
  const narrow = useEditorStore((state) => state.layoutMode === "narrow");
  // A phone has one sheet, which holds the outline as well.
  const closed = useEditorStore((state) =>
    side === "left" && !narrow ? state.leftCollapsed : state.rightCollapsed,
  );
  const selected = useEditorStore((state) => state.selection.kind !== "document");
  const traced = useEditorStore((state) => state.messageOutline !== null);
  return { closed, selected, traced, narrow };
};
