import { Button } from "../ui/button";
import { ChevronDown, ChevronUp } from "./editor-icons";
import { Tip } from "./ui";
import { cn, revealOnRowHover } from "./ui-classes";
import type { OwnBlock } from "./use-section-edits";
import type { SectionMoves } from "./use-section-moves";

/** The two buttons that move a part one place, for a keyboard and for a finger. */
export function MoveControls({
  block,
  moves,
}: {
  readonly block: OwnBlock;
  readonly moves: SectionMoves;
}) {
  return (
    <span
      data-outline-moves={block.instancePath}
      // It takes its room from the words only while it shows.
      className="flex w-0 shrink-0 overflow-hidden group-hover/row:w-auto group-has-[:focus-visible]/row:w-auto [@media(hover:none)]:w-auto"
    >
      {(["up", "down"] as const).map((direction) => (
        <Tip key={direction} label={`Move ${direction}`} side="top">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Move ${block.label} ${direction}`}
            data-move={direction}
            data-testid={`outline.move-${direction}`}
            data-editor-control=""
            disabled={moves.blocked || !moves.can(block, direction)}
            onClick={() => moves.step(block, direction)}
            focusableWhenDisabled
            className={cn(
              "text-muted-foreground",
              revealOnRowHover,
              "data-disabled:pointer-events-none data-disabled:*:opacity-30",
            )}
          >
            {direction === "up" ? <ChevronUp /> : <ChevronDown />}
          </Button>
        </Tip>
      ))}
    </span>
  );
}
