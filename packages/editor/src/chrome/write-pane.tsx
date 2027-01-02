import type { MessageSource } from "@samva/editor/host";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { AddPart } from "./add-part";
import { useAssistantPlacement } from "./contributions";
import { WriteBar } from "./dock";
import { Pen, Sliders, Sparkle } from "./editor-icons";
import { manuscript, wordCount, type ManuscriptBlock, type ManuscriptText } from "./manuscript";
import { blockNote } from "./message-blocks";
import { envelopeValues } from "./message-values";
import { usePart, type PartProps } from "./part";
import { GroupLabel, Tip } from "./ui";
import { cn } from "./ui-classes";
import { useEditBlock } from "./use-check";
import { useSectionEdits, useSelectedBlocks } from "./use-section-edits";
import { useThumbnail } from "./use-thumbnail";
import { DraftControls, useValueEdit } from "./value-edit";

const WORDS: Readonly<Record<string, string>> = {
  headline: "text-[26px] leading-8 font-semibold tracking-[-0.015em] text-balance",
  heading: "text-lg leading-6 font-semibold tracking-[-0.01em]",
  action: "text-base leading-6 underline underline-offset-4",
  text: "font-serif text-[17px] leading-7",
};
const PLAIN_WORDS = "text-base leading-6";

/**
 * Words written on the page itself. They are saved as somebody leaves them when the change stays in
 * this message and asks nothing of its senders; anything else says so and waits to be saved.
 */
function Words({
  message,
  text: { value, edit },
  label,
  className,
  onEnter,
}: {
  readonly message: MessageSource;
  readonly text: Pick<ManuscriptText, "value" | "edit">;
  readonly label: string;
  readonly className: string;
  /** The reader went into these words. */
  readonly onEnter?: (() => void) | undefined;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const block = useEditBlock();
  const draft = useValueEdit({ message, value, edit, blocked: block !== null, field });
  const { text, dirty, waiting, ready, check, save, invalid } = draft;
  const [left, setLeft] = useState(false);
  const quiet =
    check.status === "answered" &&
    check.result.ok &&
    (check.result.warnings ?? []).length === 0 &&
    check.result.templates.every(({ id }) => id === message.template);
  useEffect(() => {
    if (left && ready && quiet) save();
  });
  const settled = left && dirty && quiet;
  return (
    <div
      onFocus={() => setLeft(false)}
      onBlur={({ currentTarget, relatedTarget }: FocusEvent<HTMLElement>) => {
        if (!currentTarget.contains(relatedTarget)) setLeft(true);
      }}
      className="grid grid-cols-1 gap-2"
    >
      <textarea
        ref={field}
        rows={1}
        value={text}
        aria-label={label}
        aria-invalid={invalid !== null || (check.status === "answered" && !check.result.ok)}
        disabled={block !== null}
        readOnly={waiting}
        data-testid="manuscript.words"
        onFocus={onEnter}
        onKeyDown={draft.onKeyDown}
        onChange={(event) => draft.write(event.target.value)}
        className={cn(
          "text-foreground field-sizing-content block w-full resize-none border-0 bg-transparent p-0 outline-none",
          "disabled:opacity-60",
          className,
        )}
      />
      {!settled && <DraftControls draft={draft} value={value} edit={edit} />}
    </div>
  );
}

function BlockAction({
  label,
  testId,
  onClick,
  children,
}: {
  readonly label: string;
  readonly testId: string;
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
        onClick={onClick}
        className="text-muted-foreground"
      >
        {children}
      </Button>
    </Tip>
  );
}

/** One block of the manuscript: what it is, its words, and the ways to ask about it or style it. */
function Passage({
  message,
  passage: { block, texts },
  selected,
  assisted,
}: {
  readonly message: MessageSource;
  readonly passage: ManuscriptBlock;
  readonly selected: boolean;
  readonly assisted: boolean;
}) {
  const { select, showPanel, requestSourceAssistance } = useEditorStore((state) => state.actions);
  const thumbnail = useThumbnail(block);
  const words = WORDS[block.role] ?? PLAIN_WORDS;
  const edit = () => {
    select(block.instancePath);
    showPanel("edit");
  };
  return (
    <li
      data-slot="editor-passage"
      data-role={block.role}
      data-block={block.instancePath}
      data-selected={selected || undefined}
      className={cn(
        "relative -mx-3 border-l-2 border-transparent px-3 py-3 transition-colors @min-[30rem]/manuscript:-mx-4 @min-[30rem]/manuscript:px-4",
        selected && "border-primary bg-muted/60",
      )}
    >
      <div className="mb-1.5 flex min-h-7 items-center gap-1">
        <h3 className="text-muted-foreground m-0 min-w-0 flex-1 truncate text-xs font-normal">
          {blockNote(block)}
        </h3>
        {assisted && (
          <BlockAction
            label={`Ask about ${block.label}`}
            testId="manuscript.ask"
            onClick={() => {
              select(block.instancePath);
              requestSourceAssistance(0);
            }}
          >
            <Sparkle />
          </BlockAction>
        )}
        <BlockAction label={`Style ${block.label}`} testId="manuscript.style" onClick={edit}>
          <Sliders />
        </BlockAction>
      </div>
      {texts.length > 0 ? (
        <div className="grid grid-cols-1 gap-2">
          {texts.map((text, at) => (
            <Words
              // Its place among the words of its block stands still as the text before it grows.
              key={at}
              message={message}
              text={text}
              label={`${block.kind}${texts.length > 1 ? `, text ${at + 1}` : ""}`}
              className={words}
              onEnter={() => select(text.instancePath)}
            />
          ))}
        </div>
      ) : block.role === "divider" ? (
        <hr aria-hidden className="border-border my-2" />
      ) : (
        <button
          type="button"
          data-testid="manuscript.open"
          data-editor-control=""
          onClick={edit}
          className="focus-visible:ring-ring/50 relative flex max-w-full min-w-0 items-center gap-3 rounded-md text-left text-sm font-medium outline-none focus-visible:ring-3"
        >
          {thumbnail !== undefined && (
            <img
              src={thumbnail}
              alt=""
              className="border-border-subtle h-12 w-20 shrink-0 rounded-md border object-cover"
            />
          )}
          <span className="min-w-0 truncate">{block.label}</span>
          <Pen className="text-muted-foreground size-3.5 shrink-0" />
        </button>
      )}
    </li>
  );
}

/** The subject or the preview text, written where it stands when it is plain words. */
function InboxLine({
  message,
  field,
  label,
  shown,
  className,
}: {
  readonly message: MessageSource;
  readonly field: "subject" | "preheader";
  readonly label: string;
  /** What the preview shows for it. */
  readonly shown: string;
  readonly className: string;
}) {
  const example = useEditorStore((state) => state.doc?.fixture ?? null);
  const { selectEnvelope, showPanel } = useEditorStore((state) => state.actions);
  const values = useMemo(() => envelopeValues(message, field, example), [message, field, example]);
  const only = values.length === 1 ? values[0] : undefined;
  return (
    <div className="grid items-baseline gap-x-4 @min-[30rem]/manuscript:grid-cols-[5.25rem_1fr]">
      <span className="text-muted-foreground text-xs leading-6">{label}</span>
      {only?.edit !== undefined && only.kind === "written" ? (
        <Words
          message={message}
          text={{ value: only, edit: only.edit }}
          label={label}
          className={className}
          onEnter={selectEnvelope}
        />
      ) : (
        <button
          type="button"
          data-testid={`manuscript.${field}`}
          data-editor-control=""
          onClick={() => {
            selectEnvelope();
            showPanel("edit");
          }}
          className={cn(
            "focus-visible:ring-ring/50 relative rounded-sm text-left outline-none focus-visible:ring-3",
            className,
            shown === "" && "text-muted-foreground font-normal",
          )}
        >
          {shown === "" ? `No ${label.toLowerCase()}` : shown}
        </button>
      )}
    </div>
  );
}

const INSIDE_A_FRAME = "IFRAME";

/** The state an `EditorWrite` exposes. */
export interface WriteState extends Record<string, unknown> {
  readonly phone: boolean;
}

/** Writing: the words of the message in order, without its design. */
export function WritePane(props: PartProps<"div", WriteState>) {
  const { message, blocks, outline, example, subject, preheader, phone } = useEditorStore(
    useShallow((state) => ({
      message: state.doc?.channel === "email" ? state.doc.message : undefined,
      blocks: state.messageBlocks,
      outline: state.outline,
      example: state.doc?.fixture ?? null,
      subject: state.render?.subject ?? "",
      preheader: state.render?.preheader ?? "",
      phone: state.layoutMode === "phone",
    })),
  );
  const edits = useSectionEdits();
  const assisted = useAssistantPlacement() !== null;
  const around = useSelectedBlocks();
  const passages = useMemo(
    () =>
      message === undefined || blocks === null || outline === null
        ? []
        : manuscript(message, blocks, outline, example),
    [message, blocks, outline, example],
  );
  const current = passages.find(({ block }) =>
    around.some(({ instancePath }) => instancePath === block.instancePath),
  )?.block.instancePath;
  const words = useMemo(
    () =>
      wordCount([
        subject,
        preheader,
        ...passages.flatMap(({ texts }) => texts.map(({ edit }) => edit.text)),
      ]),
    [passages, subject, preheader],
  );
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (current === undefined || list.current === null) return;
    const { activeElement } = document;
    if (list.current.contains(activeElement)) return;
    const passage = list.current.querySelector(`[data-block="${CSS.escape(current)}"]`);
    passage?.scrollIntoView?.({ block: "nearest" });
    // Picking a part of the preview is where its words are to be changed.
    if (activeElement?.tagName === INSIDE_A_FRAME)
      passage?.querySelector<HTMLElement>("textarea")?.focus({ preventScroll: true });
  }, [current]);
  const titleId = useId();
  return usePart<WriteState>(
    "editor-write",
    { "data-testid": "write-pane", ...props },
    {
      state: { phone },
      className: "bg-background flex min-h-0 min-w-0 flex-col",
      props: {
        children: (
          <>
            <div
              ref={list}
              className="samva-editor-scroll @container/manuscript min-h-0 flex-1 overflow-y-auto"
            >
              <div className="mx-auto max-w-[40rem] px-5 pt-5 pb-16 @min-[30rem]/manuscript:px-10">
                {message === undefined || outline === null ? null : blocks === null ? (
                  <p className="text-muted-foreground text-sm">
                    This message has a problem in its source, so its words cannot be told apart. Fix
                    it there to write here again.
                  </p>
                ) : (
                  <>
                    <section aria-label="Inbox" className="border-border grid gap-1 border-b pb-4">
                      <GroupLabel>Inbox</GroupLabel>
                      <InboxLine
                        message={message}
                        field="subject"
                        label="Subject"
                        shown={subject}
                        className="text-lg leading-6 font-semibold tracking-[-0.01em]"
                      />
                      <InboxLine
                        message={message}
                        field="preheader"
                        label="Preview text"
                        shown={preheader}
                        className="text-[15px] leading-6"
                      />
                    </section>
                    <section aria-labelledby={titleId} className="pt-4">
                      <div id={titleId}>
                        <GroupLabel>Manuscript</GroupLabel>
                      </div>
                      <ol className="m-0 grid list-none grid-cols-1 gap-1 p-0">
                        {passages.map((passage) => (
                          <Passage
                            key={passage.block.instancePath}
                            message={message}
                            passage={passage}
                            selected={passage.block.instancePath === current}
                            assisted={assisted}
                          />
                        ))}
                      </ol>
                      {edits !== null && (
                        <div className="mt-4">
                          <AddPart
                            edits={edits}
                            look="end"
                            label="Add a block"
                            testId="manuscript.add"
                            atEnd
                          />
                        </div>
                      )}
                    </section>
                  </>
                )}
              </div>
            </div>
            <WriteBar words={words} edits={edits} styles={current !== undefined} />
          </>
        ),
      },
    },
  );
}
