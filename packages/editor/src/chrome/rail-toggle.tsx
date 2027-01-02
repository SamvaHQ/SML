import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { useAssistantPlacement } from "./contributions";
import { SidebarLeft, SidebarRight } from "./editor-icons";
import { focusRail, frameOf, type RailSide } from "./rail-focus";
import { Tip } from "./ui";

/** The bar's button for a closed rail. With a part selected it says what the rail does. */
export function RailToggle({ side }: { readonly side: RailSide }) {
  const { closed, selected, traced, phone } = useRailState(side);
  const placement = useAssistantPlacement();
  const { toggleLeft, toggleRight, showPanel } = useEditorStore((state) => state.actions);
  if (!closed || placement === "dock") return null;
  const Icon = side === "left" ? SidebarLeft : SidebarRight;
  const edits = side === "right" && selected;
  const label =
    side === "left"
      ? "Show layers"
      : edits
        ? "Edit the selected part"
        : placement === "panel"
          ? "Show the assistant"
          : traced
            ? "Show message details"
            : "Show inspector";
  return (
    <Tip label={label}>
      <Button
        variant={edits ? "default" : "ghost"}
        size={edits ? "sm" : "icon-sm"}
        aria-label={label}
        data-testid={`shell.show-${side}`}
        data-rail-toggle={side}
        data-editor-control=""
        onClick={(event) => {
          const frame = frameOf(event.currentTarget);
          if (phone) showPanel(side === "left" ? "sections" : "edit");
          else if (side === "left") toggleLeft();
          else toggleRight();
          focusRail(frame, phone ? "right" : side, true);
        }}
        className={edits ? "shrink-0" : "text-muted-foreground shrink-0"}
      >
        {edits ? "Edit" : <Icon />}
      </Button>
    </Tip>
  );
}

const useRailState = (side: RailSide) => {
  const phone = useEditorStore((state) => state.layoutMode === "phone");
  // A phone has one sheet, which holds the outline as well.
  const closed = useEditorStore((state) =>
    side === "left" && !phone ? state.leftCollapsed : state.rightCollapsed,
  );
  const selected = useEditorStore((state) => state.selection.kind !== "document");
  const traced = useEditorStore((state) => state.messageOutline !== null);
  return { closed, selected, traced, phone };
};
