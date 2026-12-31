import type { MessageSource, ProjectEdit } from "@samva/editor/host";
import { fallbacksOf, type EmailElementSelection, type SourceRange } from "@samva/markup/edit";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { countOf } from "../state/project";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { AddPart } from "./add-part";
import { CheckLine } from "./check-line";
import { useContribution } from "./contributions";
import { ChevronRight, Duplicate, Sparkle } from "./editor-icons";
import { InsertField, ShowWhen, WhenMissing } from "./field-controls";
import { ImageCrop } from "./image-crop";
import { partName, placeInMessage, shortPlace } from "./message-outline";
import { pictureAt, authoredElement, sectionOf, type AuthoredElement } from "./message-parts";
import {
  agentRequest,
  envelopeValues,
  scopeOf,
  selectedValues,
  type EditableValue,
  type MessageValue,
} from "./message-values";
import { PartActions } from "./part-actions";
import { SourceControls } from "./source-controls";
import { Tip } from "./ui";
import { cn, fieldClass } from "./ui-classes";
import { useCheck, useEditBlock } from "./use-check";
import { useSectionEdits } from "./use-section-edits";
import { rowChanged, useValueDraft } from "./use-value-draft";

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
        {shortPlace(place)}
      </Button>
    </Tip>
  );
}

/** Why typed text cannot be saved; null when it says what is there already. */
const refusalOf = (value: MessageValue, edit: EditableValue, text: string): string | null => {
  if (edit.refusal !== undefined) return edit.refusal(text) ?? null;
  return value.kind === "sent"
    ? "Your app sends a number or yes/no here. Write the same kind of value."
    : "That cannot be written here.";
};

function EditableText({
  message,
  value,
  edit,
  block,
  section,
}: {
  readonly message: MessageSource;
  readonly value: MessageValue;
  readonly edit: EditableValue;
  readonly block: string | null;
  /** The section the text is in, which can be left out as a whole. */
  readonly section: SourceRange | undefined;
}) {
  const id = useId();
  const assisted = useContribution("rail.assistant") !== undefined;
  const { requestSourceAssistance } = useEditorStore((state) => state.actions);
  const { applyProjectEdit } = useEditorStore((state) => state.actions);
  const busy = useEditorStore((state) => state.projectBusy);
  const { text, waiting, dirty, moved, unsure, write, keep, discard } = useValueDraft(
    value.id,
    edit.text,
    value.rowSource,
  );
  const replacement = dirty ? edit.replace(text) : null;
  const invalid = dirty && replacement === null ? refusalOf(value, edit, text) : null;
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
    if (!ready) return;
    field.current?.focus();
    void applyProjectEdit(project, value.id);
  };
  // These buttons leave with the draft, so the keyboard goes to the text they were about.
  const settle = (how: () => void) => () => {
    field.current?.focus();
    how();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      save();
    }
    if (event.key === "Escape" && dirty) {
      event.preventDefault();
      event.stopPropagation();
      discard();
    }
  };
  const control = {
    ref: field,
    id,
    value: text,
    disabled: block !== null,
    readOnly: busy || waiting,
    "aria-describedby": `${id}-scope`,
    "aria-invalid": invalid !== null || (check.status === "answered" && !check.result.ok),
    "data-testid": "message-value.input",
    spellCheck: value.label !== "Link",
    onKeyDown,
  };

  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="sr-only">
        {value.kind === "sent" ? `${value.label}, example value` : value.label}
      </label>
      {edit.multiline ? (
        <textarea
          {...control}
          rows={Math.min(6, Math.max(2, Math.ceil(text.length / 34)))}
          onChange={(event) => write(event.target.value)}
          className={cn(fieldClass, "field-sizing-content resize-none text-[13px] leading-5")}
        />
      ) : (
        <Input
          {...control}
          onChange={(event) => write(event.target.value)}
          className="text-[13px] md:text-[13px]"
        />
      )}
      {edit.whole !== undefined && (
        <div className="flex flex-wrap items-center justify-between gap-1">
          <InsertField
            message={message}
            target={field}
            text={text}
            onChange={write}
            disabled={block !== null || busy || waiting}
          />
          {assisted && (
            <Button
              variant="ghost"
              size="xs"
              data-testid="message-value.ask"
              data-editor-control=""
              onClick={() => requestSourceAssistance(0)}
              className="text-muted-foreground ml-auto"
            >
              <Sparkle />
              Ask assistant
            </Button>
          )}
        </div>
      )}
      <p
        id={`${id}-scope`}
        data-testid="message-value.scope"
        className="text-muted-foreground text-xs"
      >
        {scope}
      </p>
      {moved ? (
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
                onClick={settle(discard)}
              >
                Cancel
              </Button>
            </div>
          </>
        )
      )}
      {edit.whole !== undefined && (
        <WhenMissing
          message={message}
          element={edit.whole}
          text={edit.text}
          section={section}
          blocked={block !== null || busy || dirty}
        />
      )}
    </div>
  );
}

function EditableImage({
  message,
  picture,
  readdress,
  file,
  shown,
  block,
}: {
  readonly message: MessageSource;
  /** The picture that writes the image's address itself, which is one a crop can replace. */
  readonly picture: AuthoredElement | undefined;
  readonly readdress: MessageValue["readdress"];
  readonly file: string;
  /** The address the preview loads the image from. */
  readonly shown: string | undefined;
  readonly block: string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const choice = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const settled = useRef(false);
  const picked = useEditorStore((state) => state.pickedImages.get(file));
  const { pickImage, keepPickedImage, dropPickedImage, savePickedImage } = useEditorStore(
    (state) => state.actions,
  );
  const current = message.images?.[file] ?? message.trace.revision;
  /** The image on screen when the author went to choose another. */
  const replacing = useRef<string>(undefined);
  const moved = picked !== undefined && picked.over !== current && picked.saving !== true;
  const busy = useEditorStore((state) => state.projectBusy);
  const project: ProjectEdit | null =
    picked?.content === undefined || moved || block !== null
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
  useEffect(() => {
    // Save and Cancel leave with the picture; the button to choose another takes their place.
    if (url === undefined && settled.current) choice.current?.focus();
    settled.current = false;
  }, [url]);
  const settle = () => {
    settled.current = true;
    dropPickedImage(file);
  };
  const choose = (next: File | undefined) => {
    const over = replacing.current ?? current;
    replacing.current = undefined;
    if (next !== undefined) pickImage(file, next, over);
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
        {scope}
      </p>
      <input
        ref={input}
        type="file"
        accept={extension}
        hidden
        data-testid="message-value.file"
        onChange={(event) => {
          const { files } = event.target;
          choose(files?.[0]);
          event.target.value = "";
        }}
      />
      {picked === undefined ? (
        <Button
          ref={choice}
          size="sm"
          variant="outline"
          data-testid="message-value.replace"
          data-editor-control=""
          disabled={block !== null || busy}
          onClick={() => {
            replacing.current = current;
            input.current?.click();
          }}
          className="justify-self-start"
        >
          Choose a new image…
        </Button>
      ) : null}
      {picked === undefined &&
        picture !== undefined &&
        readdress !== undefined &&
        shown !== undefined && (
          <ImageCrop
            key={file}
            message={message}
            element={picture}
            readdress={readdress}
            file={file}
            shown={shown}
            blocked={block !== null || busy}
          />
        )}
      {picked === undefined ? null : moved ? (
        <div role="alert" data-testid="message-value.moved" className="grid gap-1.5 text-xs">
          <p>This image changed while you were choosing a replacement.</p>
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="outline"
              data-testid="message-value.keep"
              data-editor-control=""
              onClick={() => {
                // This button leaves with the question; Save waits for a new check.
                flushSync(() => keepPickedImage(file, current));
                cancel.current?.focus();
              }}
            >
              Keep my choice
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-testid="message-value.use-current"
              data-editor-control=""
              onClick={settle}
            >
              Use current image
            </Button>
          </div>
        </div>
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
                settled.current = true;
                void savePickedImage(file, project).then((result) => {
                  if (!result.ok) settled.current = false;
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
              ref={cancel}
              disabled={busy}
              onClick={settle}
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
  element,
  section,
  block,
  inRow,
}: {
  readonly element: AuthoredElement | undefined;
  readonly section: SourceRange | undefined;
  readonly message: MessageSource;
  readonly value: MessageValue;
  readonly image: string | undefined;
  readonly block: string | null;
  readonly inRow: boolean;
}) {
  const { openSource } = useEditorStore((state) => state.actions);
  const from = useEditorStore((state) => state.doc?.generated?.example);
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
          block={block}
          section={section}
        />
      ) : value.image !== undefined ? (
        <EditableImage
          key={value.image}
          message={message}
          picture={pictureAt(element, value.place)}
          readdress={value.readdress}
          file={value.image}
          shown={image}
          block={block}
        />
      ) : (
        <p className="text-muted-foreground text-xs">
          {value.kind === "sent" && from !== undefined
            ? `Your app sends this. The preview shows a generated input; show ${from} to change its text here.`
            : explanation(value)}
        </p>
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
          Show the calculation at {shortPlace(computation)}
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
      example:
        state.doc?.generated === undefined
          ? (state.doc?.fixture ?? null)
          : `${state.doc.generated.example}, changed to “${state.doc.generated.label}” (sml check ${message.template} --replay ${state.doc.generated.id})`,
      target: state.pageAvailable ? state.previewTarget : (state.doc?.channel ?? "email"),
      device: state.previewDevice === "mobile" ? "phone" : "desktop",
    })),
  );
  const drafts = useEditorStore((state) => state.valueDrafts);
  const confirmRow = values.some(({ id, rowSource, edit }) => {
    const draft = drafts.get(id);
    return !draft?.saved && draft?.text !== edit?.text && rowChanged(draft, rowSource);
  });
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
        disabled={confirmRow}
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
        {confirmRow
          ? "Confirm or discard the text for this row before copying."
          : copied === "copied"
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
  element,
  section,
  inRow = false,
}: {
  readonly element?: AuthoredElement | undefined;
  readonly section?: SourceRange | undefined;
  readonly message: MessageSource;
  readonly values: ReadonlyArray<MessageValue>;
  readonly image?: string | undefined;
  readonly inRow?: boolean | undefined;
}) {
  const block = useEditBlock();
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
      {values.map((value, index) => (
        <ValueCard
          key={`${value.id}#${index}`}
          message={message}
          value={value}
          image={image}
          element={element}
          section={section}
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

/**
 * What another control of the panel shows and changes already: whether the section is there, and a
 * field whose fallback words are plain.
 */
const saidElsewhere = (
  message: MessageSource,
  { kind, label, name, place }: MessageValue,
  section: SourceRange | undefined,
): boolean =>
  (kind === "rule" &&
    label === "Shown when" &&
    section !== undefined &&
    place.file === message.trace.entry &&
    message.files[place.file]?.lastIndexOf("<", place.start) === section.start) ||
  (kind === "computed" && fallbacksOf(message).some(({ view }) => view === name));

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
  const section = useMemo(() => sectionOf(message, selection), [message, selection]);
  const element = useMemo(() => authoredElement(message, selection), [message, selection]);
  const edits = useSectionEdits();
  const shownValues = useMemo(
    () => values.filter((value) => !saidElsewhere(message, value, section)),
    [values, message, section],
  );
  const node = parts?.index.get(selection.instancePath)?.node;
  const image =
    selection.tag === "img"
      ? /\ssrc="([^"]*)"/.exec(html.slice(selection.start, selection.end))?.[1]
      : undefined;
  const label = at?.label ?? partName("layout");
  const crowded = shownValues.length > MOST_VALUES;

  return (
    <div data-slot="editor-element-inspector" data-instance-path={selection.instancePath}>
      <div className="border-border-subtle border-b py-3">
        <div className="flex min-h-7 items-center gap-1.5">
          <span className="text-muted-foreground min-w-0 truncate text-xs">{partName(part)}</span>
          {node?.owner !== undefined && (
            <Badge variant="secondary">{OWNER_NAMES[node.owner]}</Badge>
          )}
          {edits !== null && section !== undefined && (
            <div className="ml-auto">
              <PartActions edits={edits} section={section} name={label} />
            </div>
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
      {shownValues.length === 0 ? (
        <p className="text-muted-foreground py-3 text-xs">
          This part only lays out what is inside it. Select words, a link or an image to change
          them.
        </p>
      ) : crowded ? (
        <p className="text-muted-foreground py-3 text-xs">
          {countOf(shownValues.length, "value")} sit inside this part. Select one of them to change
          it.
        </p>
      ) : (
        <Values
          message={message}
          values={shownValues}
          image={image}
          element={element}
          section={section}
          inRow={selection.row !== undefined}
        />
      )}
      <SourceControls
        key={`${selection.instancePath}:${selection.start}:${selection.end}`}
        selection={selection}
      />
      {edits !== null && section !== undefined && (
        <>
          <ShowWhen
            message={message}
            section={section}
            blocked={edits.blocked !== null || edits.busy}
          />
          <div className="border-border/70 border-b pb-3.5">
            <AddPart
              edits={edits}
              label={`Insert after this ${partName(part).toLowerCase()}`}
              testId="insert-part"
            />
          </div>
        </>
      )}
      <CopyForAgent
        message={message}
        element={`${partName(part)}: ${label}`}
        values={crowded ? [] : values}
      />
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
