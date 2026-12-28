import type { MessageSource, ProjectEdit } from "@samva/editor/host";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { CheckLine } from "../chrome/check-line";
import { scopeOf } from "../chrome/message-values";
import { cn } from "../chrome/ui-classes";
import { useCheck, useEditBlock } from "../chrome/use-check";
import { useValueDraft } from "../chrome/use-value-draft";
import { useEditorStore } from "../state/context";
import type { SourcePlace } from "../state/store";
import { changedSpan, fieldText, typedInto } from "../state/value-drafts";
import { Button } from "../ui/button";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "../ui/native-select";

const LINE_HEIGHT = 20;

function SourcePanel({
  label,
  heading,
  source,
  editable,
  onChange,
  testId,
  place,
  onPlaced,
  footer,
}: {
  readonly label: string;
  readonly heading?: ReactNode | undefined;
  readonly source: string;
  readonly editable: boolean;
  readonly onChange?: ((source: string) => void) | undefined;
  readonly testId: string;
  /** The range to show and select, once per request. */
  readonly place?: SourcePlace | null | undefined;
  readonly onPlaced?: (() => void) | undefined;
  readonly footer?: ReactNode | undefined;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ source, onPlaced });
  useEffect(() => {
    latest.current = { source, onPlaced };
  });
  useEffect(() => {
    const area = field.current;
    if (area === null || place == null) return;
    area.focus();
    // The place is in the file, and the field holds a shorter text when its lines end in CRLF.
    const before = fieldText(latest.current.source.slice(0, place.start));
    const within = fieldText(latest.current.source.slice(place.start, place.end));
    area.setSelectionRange(before.length, before.length + within.length);
    const line = before.split("\n").length - 1;
    area.scrollTop = Math.max(0, line * LINE_HEIGHT - area.clientHeight / 3);
    // Asked for once: the next time this opens, the text may no longer be there.
    latest.current.onPlaced?.();
  }, [place]);
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      {heading ?? (
        <div className="border-border-subtle bg-surface-inset text-muted-foreground border-b px-4 py-2 font-mono text-[11px] font-medium">
          {label}
        </div>
      )}
      <textarea
        ref={field}
        data-source-field=""
        aria-label={label}
        data-testid={testId}
        readOnly={!editable}
        spellCheck={false}
        value={fieldText(source)}
        onChange={(event) => onChange?.(typedInto(source, event.target.value))}
        className={cn(
          "border border-[color:var(--editor-well-border)] bg-[var(--editor-well-bg)] shadow-[var(--editor-well-shadow)]",
          "samva-editor-scroll text-foreground min-h-0 flex-1 resize-none border-t-0 p-4 font-mono text-[12.5px] leading-5 outline-none",
          // A read-only panel is inactive, not an editable receptacle, so it loses the
          // well's physicality: flatten the inset and take a muted fill.
          "read-only:bg-muted read-only:shadow-none dark:read-only:bg-muted/40",
        )}
      />
      {footer}
    </section>
  );
}

const SOURCE_LABELS = {
  tsx: "Authored TSX",
  html: "Authored HTML",
  markdown: "Authored Markdown",
} as const;

/** The canonical authored entry: TSX or HTML, a text message, or a Markdown issue and its frontmatter. */
export function SourceWorkspace() {
  const doc = useEditorStore((state) => state.doc);
  const sourceEditable = useEditorStore((state) => state.sourceEditable);
  const project = useEditorStore((state) => state.projectHistory !== null);
  const { replaceAuthoredSource } = useEditorStore((state) => state.actions);
  if (doc === null) {
    return (
      <div className="text-muted-foreground grid flex-1 place-items-center text-sm">Loading…</div>
    );
  }
  if (project && doc.message !== undefined) return <ProjectSource message={doc.message} />;
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <SourcePanel
        label={`${doc.origin.file.endsWith(".txt") ? "Authored text" : SOURCE_LABELS[doc.origin.kind]} · ${doc.origin.file}`}
        source={doc.origin.authoredSource}
        editable={sourceEditable}
        testId={`source-workspace.authored-${doc.origin.kind}`}
        onChange={sourceEditable ? replaceAuthoredSource : undefined}
      />
    </div>
  );
}

const GROUPS = ["Message", "Shared parts", "Look", "Examples", "Data"] as const;

const groupOf = (file: string, entry: string): (typeof GROUPS)[number] => {
  if (file === entry) return "Message";
  if (file.startsWith("components/")) return "Shared parts";
  if (file.endsWith(".css")) return "Look";
  return file.includes("/examples/") ? "Examples" : "Data";
};

/** Every text file the message reads. Its own saves as it is typed; one others may share asks first. */
function ProjectSource({ message }: { readonly message: MessageSource }) {
  const { entry, source, editable, place } = useEditorStore(
    useShallow((state) => ({
      entry: state.doc?.origin.file ?? "",
      source: state.doc?.origin.authoredSource ?? "",
      editable: state.sourceEditable && !state.projectBusy,
      place: state.sourcePlace,
    })),
  );
  const { replaceAuthoredSource, showSourceFile } = useEditorStore((state) => state.actions);
  const id = useId();
  const chosen = useEditorStore((state) => state.sourceFile);
  const files = [entry, ...Object.keys(message.files).filter((file) => file !== entry)];
  const file = chosen !== null && files.includes(chosen) ? chosen : entry;
  const at = place?.file === file ? place : null;
  const heading = (
    <div className="border-border bg-background flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5">
      <label htmlFor={id} className="sr-only">
        File
      </label>
      <NativeSelect
        id={id}
        size="sm"
        value={file}
        data-testid="source-workspace.file"
        onChange={(event) => showSourceFile(event.target.value)}
        className="max-w-full min-w-0 [&_select]:font-mono [&_select]:text-xs"
      >
        {GROUPS.map((group) => {
          const inGroup = files.filter((name) => groupOf(name, entry) === group);
          return inGroup.length === 0 ? null : (
            <NativeSelectOptGroup key={group} label={group}>
              {inGroup.map((name) => (
                <NativeSelectOption key={name} value={name}>
                  {name}
                </NativeSelectOption>
              ))}
            </NativeSelectOptGroup>
          );
        })}
      </NativeSelect>
      <span data-testid="source-workspace.scope" className="text-muted-foreground min-w-0 text-xs">
        {file === entry
          ? "Saves as you type."
          : groupOf(file, entry) === "Examples"
            ? "An example your app never sends. It only changes the preview."
            : scopeOf(message, file, "written")}
      </span>
    </div>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      {file === entry ? (
        <SourcePanel
          key={file}
          label={file}
          heading={heading}
          source={source}
          editable={editable}
          testId="source-workspace.authored-html"
          onChange={editable ? replaceAuthoredSource : undefined}
          place={at}
          onPlaced={() => showSourceFile(file)}
        />
      ) : (
        <SharedFile
          key={file}
          message={message}
          file={file}
          heading={heading}
          place={at}
          onPlaced={() => showSourceFile(file)}
        />
      )}
    </div>
  );
}

function SharedFile({
  message,
  file,
  heading,
  place,
  onPlaced,
}: {
  readonly message: MessageSource;
  readonly file: string;
  readonly heading: ReactNode;
  readonly place: SourcePlace | null;
  readonly onPlaced: () => void;
}) {
  const now = message.files[file] ?? "";
  const key = `file:${file}`;
  const { text, waiting, dirty, moved, write, discard } = useValueDraft(key, now);
  const busy = useEditorStore((state) => state.projectBusy);
  const { applyProjectEdit } = useEditorStore((state) => state.actions);
  const block = useEditBlock("file");
  const replacement = dirty && !moved ? changedSpan(now, text) : null;
  const edit: ProjectEdit | null =
    replacement === null || block !== null
      ? null
      : {
          template: message.template,
          revision: message.trace.revision,
          file,
          replacements: [replacement],
        };
  const check = useCheck(edit, `${message.trace.revision}:${file}:${text}`);
  const ready = edit !== null && check.status === "answered" && check.result.ok && !busy;
  const footer = useRef<HTMLDivElement>(null);
  // Save and Cancel leave with the draft, so the keyboard goes back to the text.
  const toText = () =>
    footer.current?.parentElement?.querySelector<HTMLElement>("[data-source-field]")?.focus();
  const save = () => {
    if (!ready) return;
    toText();
    void applyProjectEdit(edit, key);
  };
  return (
    <SourcePanel
      label={file}
      heading={heading}
      source={text}
      editable={block === null && !busy && !waiting}
      testId="source-workspace.shared"
      onChange={write}
      place={place}
      onPlaced={onPlaced}
      footer={
        (dirty || block !== null) && (
          <div
            ref={footer}
            className="border-border bg-background flex flex-wrap items-center gap-2 border-t px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              {block !== null ? (
                <p role="status" className="text-xs">
                  {block}
                </p>
              ) : moved ? (
                <p role="alert" className="text-xs">
                  This file changed while you were writing. Copy what you need, then cancel to see
                  the file as it is now.
                </p>
              ) : (
                <CheckLine check={check} invalid={null} />
              )}
            </div>
            {dirty && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="source-workspace.cancel"
                  data-editor-control=""
                  disabled={busy}
                  onClick={() => {
                    toText();
                    discard();
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  data-testid="source-workspace.save"
                  data-editor-control=""
                  disabled={!ready}
                  onClick={save}
                >
                  {busy ? "Saving…" : "Save"}
                </Button>
              </>
            )}
          </div>
        )
      }
    />
  );
}
