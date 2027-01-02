import type { MessageSource, ProjectEdit } from "@samva/editor/host";
import type { KeyboardEvent, RefObject } from "react";

import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { CheckLine } from "./check-line";
import type { EditableValue, MessageValue } from "./message-values";
import { useCheck } from "./use-check";
import { useValueDraft } from "./use-value-draft";

// Changing one value of a message, wherever it is typed: the words wait as a draft, the project says
// what the change reaches or why it cannot be made, and only then can it be saved.

/** Why typed text cannot be saved; null when it says what is there already. */
const refusalOf = (value: MessageValue, edit: EditableValue, text: string): string | null => {
  if (edit.refusal !== undefined) return edit.refusal(text) ?? null;
  return value.kind === "sent"
    ? "Your app sends a number or yes/no here. Write the same kind of value."
    : "That cannot be written here.";
};

/** A value being changed. `field` is where it is typed, which has the keyboard again afterwards. */
// oxlint-disable-next-line react/only-export-components -- The controls below are drawn from what this returns.
export const useValueEdit = ({
  message,
  value,
  edit,
  blocked,
  field,
}: {
  readonly message: MessageSource;
  readonly value: MessageValue;
  readonly edit: EditableValue;
  readonly blocked: boolean;
  readonly field: RefObject<HTMLElement | null>;
}) => {
  const { applyProjectEdit } = useEditorStore((state) => state.actions);
  const busy = useEditorStore((state) => state.projectBusy);
  const draft = useValueDraft(value.id, edit.text, value.rowSource);
  const { text, dirty, moved, discard } = draft;
  const replacement = dirty ? edit.replace(text) : null;
  const invalid = dirty && replacement === null ? refusalOf(value, edit, text) : null;
  const project: ProjectEdit | null =
    replacement === null || moved || blocked
      ? null
      : {
          template: message.template,
          revision: message.trace.revision,
          file: edit.file,
          replacements: [replacement],
        };
  const check = useCheck(
    project,
    `${message.trace.revision}:${edit.file}:${replacement?.start}:${replacement?.after}`,
  );
  const ready = project !== null && check.status === "answered" && check.result.ok && !busy;
  const save = () => {
    if (ready) void applyProjectEdit(project, value.id);
  };
  return {
    ...draft,
    busy,
    invalid,
    check,
    ready,
    /** Save without moving the keyboard, for words somebody has left. */
    save,
    /** These controls leave with the draft, so the keyboard goes to the text they were about. */
    settle: (how: () => void) => () => {
      field.current?.focus();
      how();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        save();
      }
      if (event.key === "Escape" && dirty) {
        event.preventDefault();
        event.stopPropagation();
        discard();
      }
    },
  };
};

export type ValueEdit = ReturnType<typeof useValueEdit>;

/** What the typed words come to, and the ways to keep or drop them. Nothing while none are typed. */
export function DraftControls({
  draft,
  value,
  edit,
}: {
  readonly draft: ValueEdit;
  readonly value: MessageValue;
  readonly edit: EditableValue;
}) {
  const { moved, unsure, dirty, check, invalid, ready, busy, save, settle, keep, discard } = draft;
  if (moved)
    return (
      <div role="alert" data-testid="message-value.moved" className="grid gap-1.5 text-xs">
        <p>
          {value.rowSource !== undefined
            ? `The example changed. This row now shows “${edit.text}”. Check that your text belongs to this row before keeping it.`
            : unsure
              ? `The file changed while you were writing, and “${edit.text}” is in more places now. Check that your text belongs here.`
              : `This was changed to “${edit.text}” while you were writing. Your text is still here.`}
        </p>
        <div className="flex gap-1.5">
          <Button
            size="sm"
            variant="outline"
            data-testid="message-value.keep"
            data-editor-control=""
            onClick={settle(keep)}
          >
            Keep mine
          </Button>
          <Button size="sm" variant="ghost" data-editor-control="" onClick={settle(discard)}>
            {unsure ? "Discard mine" : "Use the new text"}
          </Button>
        </div>
      </div>
    );
  if (!dirty) return null;
  return (
    <>
      <CheckLine check={check} invalid={invalid} />
      <div className="flex gap-1.5">
        <Button
          size="sm"
          data-testid="message-value.save"
          data-editor-control=""
          disabled={!ready}
          onClick={settle(save)}
        >
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-testid="message-value.cancel"
          data-editor-control=""
          disabled={busy}
          onClick={settle(discard)}
        >
          Cancel
        </Button>
      </div>
    </>
  );
}
