import { Button } from "../ui/button";
import { ChevronDown, ChevronUp } from "./editor-icons";
import type { MessageSection } from "./message-parts";
import { Tip } from "./ui";
import { cn, revealOnRowHover } from "./ui-classes";
import type { SectionMoves } from "./use-section-moves";

/** The two buttons that move a part one place, for a keyboard and for a finger. */
export function MoveControls({
  section,
  label,
  moves,
}: {
  readonly section: MessageSection;
  readonly label: string;
  readonly moves: SectionMoves;
}) {
  return (
    <span data-outline-moves={section.part.instancePath} className="flex shrink-0">
      {(["up", "down"] as const).map((direction) => (
        <Tip key={direction} label={`Move ${direction}`} side="top">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Move ${label} ${direction}`}
            data-move={direction}
            data-testid={`outline.move-${direction}`}
            data-editor-control=""
            disabled={moves.blocked || !moves.can(section, direction)}
            onClick={() => moves.step(section, direction)}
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
