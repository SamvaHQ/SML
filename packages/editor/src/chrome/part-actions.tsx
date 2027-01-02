import { useState, type ReactNode } from "react";

import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  Duplicate,
  Frame,
  GridLayoutRows,
  TextColumns,
  Trash,
} from "./editor-icons";
import { SaveSectionDialog } from "./saved-sections";
import { Tip } from "./ui";
import { neighbour, siblingsOf, type OwnBlock, type SectionEdits } from "./use-section-edits";

function Action({
  label,
  testId,
  disabled,
  onClick,
  children,
}: {
  readonly label: string;
  readonly testId: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tip label={label}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        data-testid={testId}
        data-editor-control=""
        disabled={disabled}
        focusableWhenDisabled
        onClick={onClick}
        className="text-muted-foreground data-disabled:opacity-40"
      >
        {children}
      </Button>
    </Tip>
  );
}

/** What can be done with the selected block as a whole. Each is one step to undo. */
export function PartActions({
  edits,
  block,
  name,
}: {
  readonly edits: SectionEdits;
  readonly block: OwnBlock;
  /** What the block says, as the name it is saved under to begin with. */
  readonly name: string;
}) {
  const [saving, setSaving] = useState(false);
  const saves = useEditorStore(
    (state) =>
      state.sectionsCapability?.status === "ready" &&
      state.sectionsCapability.api.save !== undefined,
  );
  const blocked = edits.blocked !== null || edits.busy;
  /** It holds other blocks side by side or in a box. */
  const holds = block.role === "columns" || block.role === "group";
  const [above, below] = [
    neighbour(edits.blocks, block, "up"),
    neighbour(edits.blocks, block, "down"),
  ];
  return (
    <div role="group" aria-label="This block" className="-mr-1.5 flex shrink-0">
      <Action
        label="Move up"
        testId="part.move-up"
        disabled={blocked || above === undefined}
        onClick={() => above && void edits.move(block, above, "before")}
      >
        <ChevronUp />
      </Action>
      <Action
        label="Move down"
        testId="part.move-down"
        disabled={blocked || below === undefined}
        onClick={() => below && void edits.move(block, below, "after")}
      >
        <ChevronDown />
      </Action>
      <Action
        label="Duplicate"
        testId="part.duplicate"
        disabled={blocked}
        onClick={() => edits.duplicate(block)}
      >
        <Duplicate />
      </Action>
      {saves && (
        <Action
          label="Save block"
          testId="part.save"
          disabled={blocked}
          onClick={() => setSaving(true)}
        >
          <Bookmark />
        </Action>
      )}
      <DropdownMenu>
        <Tip label="Arrange">
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Arrange"
                data-testid="part.arrange"
                data-editor-control=""
                disabled={blocked}
                focusableWhenDisabled
                className="text-muted-foreground data-disabled:opacity-40"
              />
            }
          >
            <TextColumns />
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem
            data-testid="part.beside"
            data-editor-control=""
            disabled={below === undefined || holds || below.section.columns !== undefined}
            onClick={() =>
              below &&
              void edits.run(
                [{ op: "columns", targets: [block.section.target, below.section.target] }],
                { reveal: true },
              )
            }
          >
            <TextColumns />
            Put beside the block below
          </DropdownMenuItem>
          <DropdownMenuItem
            data-testid="part.box"
            data-editor-control=""
            disabled={holds}
            onClick={() =>
              void edits.run(
                [
                  {
                    op: "group",
                    targets: [block.section.target],
                    set: { padding: 16, inset: 16, surface: "tint", radius: 8 },
                  },
                ],
                { reveal: true },
              )
            }
          >
            <Frame />
            Put in a box
          </DropdownMenuItem>
          {holds && (
            <DropdownMenuItem
              data-testid="part.ungroup"
              data-editor-control=""
              onClick={() =>
                void edits.run([{ op: "ungroup", target: block.section.target }], { reveal: true })
              }
            >
              <GridLayoutRows />
              Take apart
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Action
        label="Remove"
        testId="part.remove"
        disabled={blocked || siblingsOf(edits.blocks, block).length < 2}
        onClick={() => edits.remove(block)}
      >
        <Trash />
      </Action>
      {saves && (
        <SaveSectionDialog
          section={block.section.target}
          name={name}
          open={saving}
          onOpenChange={setSaving}
        />
      )}
    </div>
  );
}
