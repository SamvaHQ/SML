import type { MessageSource, ProjectEdit } from "@samva/editor/host";
import type { EmailElementSelection } from "@samva/markup/edit";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { countOf, type ValueDraft } from "../state/project";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { CheckLine } from "./check-line";
import { ChevronRight, Duplicate } from "./editor-icons";
import { partName, placeInMessage } from "./message-outline";
import {
  agentRequest,
  envelopeValues,
  placeLabel,
  scopeOf,
  selectedValues,
  type EditableValue,
  type MessageValue,
} from "./message-values";
import { SourceControls } from "./source-controls";
import { Tip } from "./ui";
import { cn, fieldClass } from "./ui-classes";
import { useCheck, useEditBlock } from "./use-check";

// What a selected part of an HTML message shows, one value at a time: where each comes from, who
// else would see a change, and the change itself. Nothing is written until the author saves it,
// and the project says beforehand which messages it reaches or why it cannot be made.

function PlaceLink({ value }: { readonly value: MessageValue }) {
  const { openSource } = useEditorStore((state) => state.actions);
  const { place } = value;
  return (
    <Tip label={`Show ${place.file}, line ${place.line}`} side="left">
      <Button
        variant="link"
        size="xs"
        data-testid="message-value.place"
        data-editor-control=""
        aria-label={`Show where this is written: ${place.file}, line ${place.line}`}
        onClick={() => openSource(place)}
        className="text-muted-foreground hover:text-foreground h-auto shrink-0 px-0 font-mono text-[11px] font-normal"
      >
        {placeLabel(place)}
      </Button>
    </Tip>
  );
}

function EditableText({
  message,
  value,
  edit,
  draft,
  setDraft,
  block,
}: {
  readonly message: MessageSource;
  readonly value: MessageValue;
  readonly edit: EditableValue;
  readonly draft: ValueDraft | undefined;
  readonly setDraft: (draft: ValueDraft | undefined) => void;
  readonly block: string | null;
}) {
  const id = useId();
  const { applyProjectEdit } = useEditorStore((state) => state.actions);
  const busy = useEditorStore((state) => state.projectBusy);
  // A saved draft stands in until the message that holds it arrives.
  const waiting = draft?.saved === true && draft.base === edit.text;
  const live = draft === undefined || (draft.saved === true && !waiting) ? undefined : draft;
  const text = live?.text ?? edit.text;
  const dirty = live !== undefined && !waiting && live.text !== edit.text;
  const moved = dirty && live.base !== edit.text;
  const replacement = dirty ? edit.replace(live.text) : null;
  const invalid =
    dirty && replacement === null
      ? value.kind === "sent"
        ? "Your app sends a number or yes/no here. Write the same kind of value."
        : "That cannot be written here."
      : null;
  const project: ProjectEdit | null =
    replacement === null || moved || block !== null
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
  const scope = scopeOf(message, edit.file, value.kind);
  const ready = project !== null && check.status === "answered" && check.result.ok && !busy;
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const save = () => {
    if (!ready || live === undefined) return;
    // Save and Cancel leave with the draft, so the keyboard stays with the text it was about.
    field.current?.focus();
    void applyProjectEdit(project).then((result) => {
      if (result.ok) setDraft({ base: edit.text, text: live.text, saved: true });
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      save();
    }
    if (event.key === "Escape" && dirty) {
      event.preventDefault();
      event.stopPropagation();
      setDraft(undefined);
    }
  };
  const control = {
    ref: field,
    id,
    value: text,
    disabled: block !== null,
    readOnly: busy,
    "aria-describedby": `${id}-scope`,
    "aria-invalid": invalid !== null || (check.status === "answered" && !check.result.ok),
    "data-testid": "message-value.input",
    spellCheck: value.label !== "Link",
    onKeyDown,
  };
  const change = (next: string) =>
    setDraft(next === edit.text ? undefined : { base: live?.base ?? edit.text, text: next });

  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="sr-only">
        {value.kind === "sent" ? `${value.label}, example value` : value.label}
      </label>
      {edit.multiline ? (
        <textarea
          {...control}
          rows={Math.min(6, Math.max(2, Math.ceil(text.length / 34)))}
          onChange={(event) => change(event.target.value)}
          className={cn(fieldClass, "field-sizing-content resize-none text-[13px] leading-5")}
        />
      ) : (
        <Input
          {...control}
          onChange={(event) => change(event.target.value)}
          className="text-[13px] md:text-[13px]"
        />
      )}
      <p
        id={`${id}-scope`}
        data-testid="message-value.scope"
        className="text-muted-foreground text-xs"
      >
        {scope.text}
      </p>
      {moved ? (
        <div role="alert" data-testid="message-value.moved" className="grid gap-1.5 text-xs">
          <p>This was changed to “{edit.text}” while you were writing. Your text is still here.</p>
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="outline"
              data-testid="message-value.keep"
              data-editor-control=""
              onClick={() => setDraft({ base: edit.text, text: live.text })}
            >
              Keep mine
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-editor-control=""
              onClick={() => setDraft(undefined)}
            >
              Use the new text
            </Button>
          </div>
        </div>
      ) : (
        dirty && (
          <>
            <CheckLine check={check} invalid={invalid} />
            <div className="flex gap-1.5">
              <Button
                size="sm"
                data-testid="message-value.save"
                data-editor-control=""
                disabled={!ready}
                onClick={save}
              >
                {busy ? "Saving…" : "Save"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                data-testid="message-value.cancel"
                data-editor-control=""
                disabled={busy}
                onClick={() => {
                  field.current?.focus();
                  setDraft(undefined);
                }}
              >
                Cancel
              </Button>
            </div>
          </>
        )
      )}
    </div>
  );
}

interface PickedImage {
  readonly name: string;
  readonly content: Uint8Array;
  readonly url: string;
}

function EditableImage({
  message,
  file,
  shown,
  block,
}: {
  readonly message: MessageSource;
  readonly file: string;
  /** The address the preview loads the image from. */
  readonly shown: string | undefined;
  readonly block: string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<PickedImage>();
  const { applyProjectEdit } = useEditorStore((state) => state.actions);
  const busy = useEditorStore((state) => state.projectBusy);
  const project: ProjectEdit | null =
    picked === undefined || block !== null
      ? null
      : {
          template: message.template,
          revision: message.trace.revision,
          file,
          content: picked.content,
        };
  const check = useCheck(project, `${message.trace.revision}:${file}:${picked?.url}`);
  const scope = scopeOf(message, file, "written");
  const ready = project !== null && check.status === "answered" && check.result.ok && !busy;
  const extension = file.slice(file.lastIndexOf("."));
  const url = picked?.url;
  useEffect(
    () => () => {
      if (url !== undefined) URL.revokeObjectURL(url);
    },
    [url],
  );
  const choose = async (next: File | undefined) => {
    if (next === undefined) return;
    setPicked({
      name: next.name,
      content: new Uint8Array(await next.arrayBuffer()),
      url: URL.createObjectURL(next),
    });
  };
  const thumb =
    "border-border bg-surface-inset size-16 shrink-0 rounded-md border object-contain p-1";
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        {shown !== undefined && <img src={shown} alt="Now" className={thumb} />}
        {picked !== undefined && (
          <>
            <ChevronRight className="text-muted-foreground size-3.5 shrink-0" />
            <img src={picked.url} alt={`New: ${picked.name}`} className={thumb} />
          </>
        )}
      </div>
      <span className="text-muted-foreground font-mono text-[11px] break-all">{file}</span>
      <p data-testid="message-value.scope" className="text-muted-foreground text-xs">
        {scope.text}
      </p>
      <input
        ref={input}
        type="file"
        accept={extension}
        hidden
        data-testid="message-value.file"
        onChange={(event) => {
          const { files } = event.target;
          void choose(files?.[0]);
          event.target.value = "";
        }}
      />
      {picked === undefined ? (
        <Button
          size="sm"
          variant="outline"
          data-testid="message-value.replace"
          data-editor-control=""
          disabled={block !== null || busy}
          onClick={() => input.current?.click()}
          className="justify-self-start"
        >
          Choose a new image…
        </Button>
      ) : (
        <>
          <CheckLine check={check} invalid={null} />
          <div className="flex gap-1.5">
            <Button
              size="sm"
              data-testid="message-value.save"
              data-editor-control=""
              disabled={!ready}
              onClick={() => {
                if (project === null) return;
                void applyProjectEdit(project).then((result) => {
                  if (result.ok) setPicked(undefined);
                });
              }}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-testid="message-value.cancel"
              data-editor-control=""
              disabled={busy}
              onClick={() => setPicked(undefined)}
            >
              Cancel
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** What to do about a value that is not edited as text here. */
const explanation = (value: MessageValue): string => {
  if (value.kind === "rule")
    return value.label === "Shown when"
      ? "Left out of the message when this is empty or missing."
      : "One of these for every item in the list.";
  if (value.kind === "each")
    return "Each row shows its own. Select one row to change what the example says.";
  if (value.kind === "sent") return "Your app sends this. The example on screen leaves it out.";
  if (value.kind === "computed")
    return `Worked out from ${value.from === undefined || value.from.length === 0 ? "what your app sends" : value.from.join(", ")}, so there is no text to change here. Change the calculation in the source, or copy a request for your agent.`;
  return "Edit this in the source.";
};

function ValueCard({
  message,
  value,
  image,
  draft,
  setDraft,
  block,
  inRow,
}: {
  readonly message: MessageSource;
  readonly value: MessageValue;
  readonly image: string | undefined;
  readonly draft: ValueDraft | undefined;
  readonly setDraft: (draft: ValueDraft | undefined) => void;
  readonly block: string | null;
  readonly inRow: boolean;
}) {
  const { openSource } = useEditorStore((state) => state.actions);
  const { computation } = value;
  return (
    <section
      data-slot="editor-message-value"
      data-kind={value.kind}
      aria-label={value.label}
      className="border-border-subtle grid gap-1.5 border-b py-3"
    >
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="text-foreground text-[12.5px] font-medium">{value.label}</span>
        <PlaceLink value={value} />
      </div>
      {value.name !== undefined && (
        <code className="text-muted-foreground font-mono text-[11.5px] break-all">
          {value.kind === "sent" ? `${value.name} from your app` : value.name}
        </code>
      )}
      {inRow && value.kind === "written" && value.image === undefined && (
        <p className="text-muted-foreground text-xs">Every row shows these words.</p>
      )}
      {value.edit !== undefined ? (
        <EditableText
          message={message}
          value={value}
          edit={value.edit}
          draft={draft}
          setDraft={setDraft}
          block={block}
        />
      ) : value.image !== undefined ? (
        <EditableImage
          key={value.image}
          message={message}
          file={value.image}
          shown={image}
          block={block}
        />
      ) : (
        <p className="text-muted-foreground text-xs">{explanation(value)}</p>
      )}
      {value.kind === "computed" && computation !== undefined && (
        <Button
          size="sm"
          variant="outline"
          data-testid="message-value.computation"
          data-editor-control=""
          onClick={() => openSource(computation)}
          className="justify-self-start"
        >
          Show the calculation at {placeLabel(computation)}
        </Button>
      )}
    </section>
  );
}

function CopyForAgent({
  message,
  element,
  values,
}: {
  readonly message: MessageSource;
  readonly element: string;
  readonly values: ReadonlyArray<MessageValue>;
}) {
  const { example, target, device } = useEditorStore(
    useShallow((state) => ({
      example: state.doc?.fixture ?? null,
      target: state.pageAvailable ? state.previewTarget : (state.doc?.channel ?? "email"),
      device: state.previewDevice === "mobile" ? "phone" : "desktop",
    })),
  );
  const drafts = useEditorStore((state) => state.valueDrafts);
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const request = () =>
    agentRequest({
      message,
      example,
      target,
      device,
      element,
      values,
      drafts: new Map(
        [...drafts].flatMap(([id, draft]) => (draft.saved ? [] : [[id, draft.text]])),
      ),
    });
  return (
    <div className="grid gap-1.5 py-3">
      <Button
        size="sm"
        variant="outline"
        data-testid="message-inspector.copy-request"
        data-editor-control=""
        onClick={() => {
          void navigator.clipboard.writeText(request()).then(
            () => setCopied("copied"),
            () => setCopied("failed"),
          );
        }}
        className="justify-self-start"
      >
        <Duplicate />
        Copy for an agent
      </Button>
      <p role="status" className="text-muted-foreground text-xs">
        {copied === "copied"
          ? "Copied. It names the message, the files and lines, and the change you typed."
          : copied === "failed"
            ? "The browser did not allow copying."
            : "Which message this is, where it is written, and any change you typed."}
      </p>
    </div>
  );
}

function Values({
  message,
  values,
  image,
  inRow = false,
}: {
  readonly message: MessageSource;
  readonly values: ReadonlyArray<MessageValue>;
  readonly image?: string | undefined;
  readonly inRow?: boolean | undefined;
}) {
  const block = useEditBlock();
  const drafts = useEditorStore((state) => state.valueDrafts);
  const { setValueDraft } = useEditorStore((state) => state.actions);
  return (
    <>
      {block !== null && values.some((value) => value.edit !== undefined) && (
        <p
          role="status"
          data-testid="message-inspector.blocked"
          className="border-border-subtle text-foreground border-b py-2.5 text-xs"
        >
          {block}
        </p>
      )}
      {values.map((value) => (
        <ValueCard
          key={value.id}
          message={message}
          value={value}
          image={image}
          draft={drafts.get(value.id)}
          setDraft={(draft) => setValueDraft(value.id, draft)}
          block={block}
          inRow={inRow}
        />
      ))}
    </>
  );
}

const OWNER_NAMES = { shared: "Shared", row: "From the example", computed: "Worked out" } as const;

/** Past this many values an element is a frame around others, and its parts say more. */
const MOST_VALUES = 6;

/** The inspector for one element of an HTML message. */
export function MessageElementInspector({
  message,
  selection,
}: {
  readonly message: MessageSource;
  readonly selection: EmailElementSelection;
}) {
  const { outline, parts, html, example } = useEditorStore(
    useShallow((state) => ({
      outline: state.outline,
      parts: state.messageOutline,
      html: state.render?.html ?? "",
      example: state.doc?.fixture ?? null,
    })),
  );
  const { select } = useEditorStore((state) => state.actions);
  const at = useMemo(
    () =>
      outline === null || parts === null ? null : placeInMessage(outline, parts, html, selection),
    [outline, parts, html, selection],
  );
  const part = at?.part ?? "layout";
  const values = useMemo(
    () =>
      selectedValues(
        message,
        selection,
        example,
        ["layout", "row", "text"].includes(part) ? "Text" : `${partName(part)} text`,
      ),
    [message, selection, example, part],
  );
  const node = parts?.index.get(selection.instancePath)?.node;
  const image =
    selection.tag === "img"
      ? /\ssrc="([^"]*)"/.exec(html.slice(selection.start, selection.end))?.[1]
      : undefined;
  const label = at?.label ?? partName("layout");
  const crowded = values.length > MOST_VALUES;

  return (
    <div data-slot="editor-element-inspector" data-instance-path={selection.instancePath}>
      <div className="border-border-subtle border-b py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground text-xs">{partName(part)}</span>
          {node?.owner !== undefined && (
            <Badge variant="secondary">{OWNER_NAMES[node.owner]}</Badge>
          )}
        </div>
        <h2
          data-testid="message-inspector.name"
          className="text-foreground mt-0.5 line-clamp-3 text-sm font-semibold text-balance"
        >
          {part === "layout" && node === undefined ? "Part of the layout" : label}
        </h2>
        {at !== null && at.around.length > 0 && (
          <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-1 text-xs">
            In
            {at.around.map((around) => (
              <Button
                key={around.instancePath}
                variant="link"
                size="xs"
                data-editor-control=""
                onClick={() => select(around.instancePath)}
                className="text-muted-foreground hover:text-foreground h-auto max-w-full shrink justify-start px-0 text-left font-normal whitespace-normal underline"
              >
                {around.label}
              </Button>
            ))}
          </p>
        )}
      </div>
      {values.length === 0 ? (
        <p className="text-muted-foreground py-3 text-xs">
          This part only lays out what is inside it. Select words, a link or an image to change
          them.
        </p>
      ) : crowded ? (
        <p className="text-muted-foreground py-3 text-xs">
          {countOf(values.length, "value")} sit inside this part. Select one of them to change it.
        </p>
      ) : (
        <Values
          message={message}
          values={values}
          image={image}
          inRow={selection.row !== undefined}
        />
      )}
      <CopyForAgent
        message={message}
        element={`${partName(part)}: ${label}`}
        values={crowded ? [] : values}
      />
      <Collapsible
        data-slot="editor-element-details"
        className="border-border-subtle border-t py-1"
      >
        <CollapsibleTrigger
          data-testid="message-inspector.appearance"
          data-editor-control=""
          className="text-foreground group/details flex w-full items-center gap-1.5 py-2 text-[12.5px] font-medium outline-none"
        >
          <ChevronRight className="text-muted-foreground size-3 transition-transform group-data-[panel-open]/details:rotate-90" />
          Appearance and markup
        </CollapsibleTrigger>
        <CollapsibleContent className="pb-3">
          <SourceControls
            key={`${selection.instancePath}:${selection.start}:${selection.end}`}
            selection={selection}
          />
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/** The subject and preview text of an HTML message, and what they are made of. */
export function MessageEnvelopeInspector({ message }: { readonly message: MessageSource }) {
  const example = useEditorStore((state) => state.doc?.fixture ?? null);
  const values = useMemo(
    () => [
      ...envelopeValues(message, "subject", example),
      ...envelopeValues(message, "preheader", example),
    ],
    [message, example],
  );
  return (
    <div>
      <Values message={message} values={values} />
      <CopyForAgent message={message} element="Subject and preview text" values={values} />
    </div>
  );
}
