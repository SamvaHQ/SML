import type { EditorAssistantControls, EditorContribution } from "@samva/editor/shell";
import { escapeText } from "@samva/markup/render";
import { useState } from "react";

// A stand-in for a host's assistant that shares the panel beside a message. It answers nothing by
// itself: it puts the words somebody types into the selected part, through the same calls a real
// assistant makes, and says what the editor said.

function MessageAssistant({
  workspace,
  applyEdit,
  undoEdit,
}: Pick<EditorAssistantControls, "workspace" | "applyEdit" | "undoEdit">) {
  const [words, setWords] = useState("");
  const [answer, setAnswer] = useState("");
  const { selected } = workspace;
  const text = selected?.fields.find((field) => field.id === "text" && field.editable);

  const suggest = async () => {
    if (selected === null || text === undefined || applyEdit === undefined) return;
    const result = await applyEdit({
      template: selected.template,
      revision: selected.revision,
      file: text.file,
      replacements: [
        { start: text.start, end: text.end, before: text.source, after: escapeText(words) },
      ],
    });
    setAnswer(result.ok ? "Done." : (result.diagnostics[0]?.message ?? "That was refused."));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-[13px]">
      <p
        aria-live="polite"
        data-testid="message-demo.answer"
        className="text-muted-foreground mt-auto"
      >
        {answer}
      </p>
      <p data-testid="message-demo.selected">
        {selected === null
          ? "Select a part of the message."
          : `${selected.label}: ${selected.excerpt}`}
      </p>
      <label className="flex flex-col gap-1.5">
        New words
        <textarea
          data-testid="message-demo.words"
          value={words}
          onChange={(event) => setWords(event.target.value)}
          className="border-input h-20 resize-none rounded-lg border bg-transparent p-2.5"
        />
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          data-testid="message-demo.apply"
          disabled={text === undefined || words.trim() === ""}
          onClick={() => void suggest()}
          className="bg-primary text-primary-foreground h-9 flex-1 rounded-lg disabled:opacity-50"
        >
          Change the words
        </button>
        <button
          type="button"
          data-testid="message-demo.undo"
          disabled={undoEdit === undefined}
          onClick={() => void undoEdit?.().then(() => setAnswer("Taken back."))}
          className="border-input h-9 rounded-lg border px-3 disabled:opacity-50"
        >
          Undo
        </button>
      </div>
    </div>
  );
}

export const MESSAGE_CONTRIBUTIONS: ReadonlyArray<EditorContribution> = [
  {
    slot: "rail.assistant",
    id: "message-assistant",
    placement: "panel",
    render: ({ workspace, applyEdit, undoEdit }) => (
      <MessageAssistant workspace={workspace} applyEdit={applyEdit} undoEdit={undoEdit} />
    ),
  },
];
