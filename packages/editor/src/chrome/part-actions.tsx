import type { SourceRange } from "@samva/markup/edit";
import { useState, type ReactNode } from "react";

import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { Bookmark, ChevronDown, ChevronUp, Duplicate, Trash } from "./editor-icons";
import { SaveSectionDialog } from "./saved-sections";
import { Tip } from "./ui";
import { neighbour, type SectionEdits } from "./use-section-edits";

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

/** What can be done with the selected section as a whole. Each is one step to undo. */
export function PartActions({
  edits,
  section,
  name,
}: {
  readonly edits: SectionEdits;
  readonly section: SourceRange;
  /** What the section says, as the name it is saved under to begin with. */
  readonly name: string;
}) {
  const [saving, setSaving] = useState(false);
  const saves = useEditorStore(
    (state) =>
      state.sectionsCapability?.status === "ready" &&
      state.sectionsCapability.api.save !== undefined,
  );
  const blocked = edits.blocked !== null || edits.busy;
  const [above, below] = [
    neighbour(edits.sections, section, "up"),
    neighbour(edits.sections, section, "down"),
  ];
  return (
    <div role="group" aria-label="This section" className="-mr-1.5 flex shrink-0">
      <Action
        label="Move up"
        testId="part.move-up"
        disabled={blocked || above === undefined}
        onClick={() => above && void edits.move(section, above, "before")}
      >
        <ChevronUp />
      </Action>
      <Action
        label="Move down"
        testId="part.move-down"
        disabled={blocked || below === undefined}
        onClick={() => below && void edits.move(section, below, "after")}
      >
        <ChevronDown />
      </Action>
      <Action
        label="Duplicate"
        testId="part.duplicate"
        disabled={blocked}
        onClick={() => edits.duplicate(section)}
      >
        <Duplicate />
      </Action>
      {saves && (
        <Action
          label="Save section"
          testId="part.save"
          disabled={blocked}
          onClick={() => setSaving(true)}
        >
          <Bookmark />
        </Action>
      )}
      <Action
        label="Remove"
        testId="part.remove"
        disabled={blocked || edits.sections.length < 2}
        onClick={() => edits.remove(section)}
      >
        <Trash />
      </Action>
      {saves && (
        <SaveSectionDialog section={section} name={name} open={saving} onOpenChange={setSaving} />
      )}
    </div>
  );
}
