import type { AsyncProjectApi } from "@samva/editor/host";
import {
  EditorToolbarButton,
  type EditorAssistantControls,
  type EditorContribution,
} from "@samva/editor/shell";
import { escapeText } from "@samva/markup/render";
import { useState } from "react";

// A stand-in for a host's assistant that shares the panel beside a message. It answers nothing by
// itself: it puts the words somebody types into the selected part, through the same calls a real
// assistant makes, and says what the editor said.

const EARLIER = [
  "You asked for a warmer opening. The heading and the line under it are what a reader sees first.",
  "“Your parcel is ready” says what happened. It could also say what to do next.",
  "Shorter: “Ready for you”. It leaves the shop out, which the sender name already gives.",
  "Warmer: “Your parcel is here, come and get it”. It wraps to two lines on a small phone.",
  "Plainer: “Collect your parcel today”. Use it only if the shop is open when this arrives.",
  "The greeting shows only when there is a first name, so each of these has to read well without it.",
  "Select a part of the message, then write its new words below.",
];

/** The project the message host serves, for an assistant that writes it without the editor. */
export const dashboard: { project?: AsyncProjectApi } = {};

/** `&hostApply` writes the words as a dashboard's own assistant does: through its project. */
const HOST_APPLIES = new URLSearchParams(window.location.search).has("hostApply");

/** `&chat` opens on a conversation long enough to scroll. */
const STARTED = new URLSearchParams(window.location.search).has("chat");

function MessageAssistant({
  workspace,
  applyEdit,
  undoEdit,
}: Pick<EditorAssistantControls, "workspace" | "applyEdit" | "undoEdit">) {
  const [words, setWords] = useState("");
  const [answers, setAnswers] = useState<ReadonlyArray<string>>(STARTED ? EARLIER : []);
  const setAnswer = (answer: string) => setAnswers((said) => [...said, answer]);
  const { selected } = workspace;
  const text = selected?.fields.find((field) => field.id === "text" && field.editable);

  const suggest = async () => {
    const apply = HOST_APPLIES ? dashboard.project?.apply : applyEdit;
    if (selected === null || text === undefined || apply === undefined) return;
    const result = await apply({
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
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3 text-[13px]">
      <ol
        aria-live="polite"
        data-testid="message-demo.answers"
        className="text-muted-foreground flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto"
      >
        {answers.map((answer, at) => (
          <li key={at}>{answer}</li>
        ))}
      </ol>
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
          className="border-input h-16 resize-none rounded-lg border bg-transparent p-2.5 text-base md:text-[13px]"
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

/** `&host` fills the top bar with the actions a dashboard puts there. */
const HOST_ACTIONS: ReadonlyArray<EditorContribution> = [
  { id: "share", label: "Share", icon: <span aria-hidden="true">↗</span> },
  { id: "approval", label: "WhatsApp approval", icon: <span aria-hidden="true">✓</span> },
  { id: "send", label: "Send a test", icon: <span aria-hidden="true">✉</span> },
  { id: "defaults", label: "Sending defaults", icon: <span aria-hidden="true">⚙</span> },
  { id: "review", label: "Review", icon: <span aria-hidden="true">→</span> },
].map(({ id, label, icon }) => ({
  slot: "toolbar.actions",
  id,
  render: () => (
    <EditorToolbarButton
      icon={icon}
      label={label}
      variant={id === "review" ? "default" : "ghost"}
      data-testid={`message-demo.${id}`}
    />
  ),
}));

export const MESSAGE_CONTRIBUTIONS: ReadonlyArray<EditorContribution> = [
  ...(new URLSearchParams(window.location.search).has("host") ? HOST_ACTIONS : []),
  {
    slot: "rail.assistant",
    id: "message-assistant",
    placement: "panel",
    render: ({ workspace, applyEdit, undoEdit }) => (
      <MessageAssistant workspace={workspace} applyEdit={applyEdit} undoEdit={undoEdit} />
    ),
  },
];
