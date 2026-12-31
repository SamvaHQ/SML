import type { ChannelSegment } from "@samva/markup/edit";
import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";

import { cn } from "../lib/utils";

/**
 * One run of text in a form. A space typed at the end of a message is not in its source until a
 * word follows it, so the field keeps what was typed while somebody is in it.
 */
export function SegmentField({
  text,
  last,
  label,
  testId,
  editable,
  rows,
  onChange,
  className,
}: {
  readonly text: string;
  /** Nothing of the message comes after it. */
  readonly last: boolean;
  readonly label: string;
  readonly testId: string;
  readonly editable: boolean;
  /** Lines to show; without it the part is one line. */
  readonly rows?: number | undefined;
  readonly onChange: (text: string) => void;
  readonly className: string;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const field = {
    "aria-label": label,
    "data-testid": testId,
    value: typed !== null && sameWords(typed, text) ? typed : text,
    disabled: !editable,
    onChange: ({ target }: { readonly target: { readonly value: string } }) => {
      setTyped(target.value);
      onChange(last ? target.value.trimEnd() : target.value);
    },
    onBlur: () => setTyped(null),
    className,
  };
  return rows === undefined ? <input {...field} /> : <textarea rows={rows} {...field} />;
}

/** Every kind of line break somebody can type or paste. */
const BREAKS = /\r\n?|[\n\u2028\u2029]/g;

/**
 * The source keeps no space at the ends of a message or around its line breaks. Text that differs by
 * no more than that is somebody between two words, not another text.
 */
const sameWords = (one: string, other: string): boolean =>
  one.replace(/\s+/g, " ").trim() === other.replace(/\s+/g, " ").trim();

/** Put text where the caret is, as one thing for the browser to take back. */
const insertText = (field: HTMLElement, text: string): void => {
  // The one insertion the browser's own undo knows of; a caret set by hand would break it.
  field.ownerDocument.execCommand("insertText", false, text);
};

/** One run of text in the line. The browser owns it while somebody types, and React does not. */
function TextRun({
  text,
  label,
  testId,
  editable,
  multiline,
  placeholder,
  onChange,
}: {
  readonly text: string;
  readonly label: string;
  readonly testId: string;
  readonly editable: boolean;
  readonly multiline: boolean;
  readonly placeholder: string | undefined;
  readonly onChange: (text: string) => void;
}) {
  const fieldRef = useRef<HTMLSpanElement>(null);
  const composingRef = useRef(false);
  // Written only where it differs, so an answer to what was just typed leaves the caret alone.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    const written = field?.textContent ?? "";
    if (field === null || composingRef.current || written === text) return;
    if (field.ownerDocument.activeElement === field && sameWords(written, text)) return;
    const selection = field.ownerDocument.getSelection();
    const caret = field.contains(selection?.focusNode ?? null) ? selection?.focusOffset : undefined;
    field.textContent = text;
    if (caret !== undefined && field.firstChild !== null)
      selection?.collapse(field.firstChild, Math.min(caret, text.length));
  });
  const report = (field: HTMLElement) => onChange(field.textContent ?? "");
  return (
    <span
      ref={fieldRef}
      role="textbox"
      tabIndex={0}
      aria-label={label}
      aria-multiline={multiline}
      aria-readonly={!editable || undefined}
      aria-placeholder={placeholder}
      data-testid={testId}
      data-placeholder={placeholder}
      contentEditable={editable ? "plaintext-only" : undefined}
      suppressContentEditableWarning
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={(event) => {
        composingRef.current = false;
        report(event.currentTarget);
      }}
      onInput={(event) => {
        if (!composingRef.current) report(event.currentTarget);
      }}
      onBlur={(event) => {
        if (event.currentTarget.textContent !== text) event.currentTarget.textContent = text;
      }}
      // Each browser writes a line break its own way, some as an element; a message holds a newline.
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing || !editable) return;
        event.preventDefault();
        if (multiline) insertText(event.currentTarget, "\n");
      }}
      onPaste={(event) => {
        if (!editable) return;
        event.preventDefault();
        const pasted = event.clipboardData.getData("text/plain");
        insertText(event.currentTarget, pasted.replace(BREAKS, multiline ? "\n" : " "));
      }}
      className={cn(
        "focus-visible:ring-ring/50 rounded-sm outline-none focus-visible:ring-2",
        // With nothing in it, it still has a place to click and to put a caret.
        "empty:inline-block empty:min-w-2",
        "empty:before:text-muted-foreground/60 empty:before:content-[attr(data-placeholder)]",
        editable ? "cursor-text" : "cursor-default",
      )}
    />
  );
}

/**
 * A run of a message as its reader meets it: text and the fields and other locked source between
 * it on the same lines, wrapping and breaking where the message does. Each run of text is edited
 * where it stands and nothing typed reaches a locked piece.
 */
export function MessageText({
  segments,
  editable,
  label,
  testId,
  lockedTestId,
  placeholder,
  multiline = true,
  onChange,
  className,
}: {
  readonly segments: ReadonlyArray<ChannelSegment>;
  readonly editable: boolean;
  /** Names each run of text; the ones after the first are numbered. */
  readonly label: (index: number) => string;
  readonly testId: (index: number) => string;
  readonly lockedTestId?: string | undefined;
  /** What to do here, said once and only while there is nothing here at all. */
  readonly placeholder?: string | undefined;
  readonly multiline?: boolean | undefined;
  readonly onChange: (segment: number, text: string) => void;
  readonly className?: string | undefined;
}) {
  const bare = segments.length === 1;
  // A press beside or under the words goes to the end of them, as it does in a text box.
  const toEnd = (event: MouseEvent<HTMLElement>) => {
    if (!editable || event.target !== event.currentTarget) return;
    const field = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="textbox"]')].at(-1);
    if (field === undefined) return;
    event.preventDefault();
    field.focus();
    field.ownerDocument.getSelection()?.selectAllChildren(field);
    field.ownerDocument.getSelection()?.collapseToEnd();
  };
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Every run inside is a text box the keyboard reaches; this only widens where a pointer can land.
    <div
      data-slot="editor-message-text"
      onMouseDown={toEnd}
      className={cn("wrap-anywhere whitespace-pre-wrap", editable && "cursor-text", className)}
    >
      {segments.map((segment, index) =>
        segment.kind === "locked" ? (
          <span
            key={`locked-${index}`}
            title="Locked. Edit it in Source."
            data-testid={lockedTestId}
            // Whole on its line; only one longer than a line breaks.
            className="border-border bg-surface-inset text-muted-foreground inline-block max-w-full cursor-default rounded-md border border-dashed px-1 font-mono text-[0.85em] leading-normal font-normal"
          >
            {segment.summary}
          </span>
        ) : (
          <TextRun
            key={`text-${index}`}
            text={segment.text}
            label={label(index)}
            testId={testId(index)}
            editable={editable}
            multiline={multiline}
            placeholder={bare && segment.text === "" ? placeholder : undefined}
            // The space after the last word is not in the message until another word follows it.
            onChange={(text) =>
              onChange(index, index === segments.length - 1 ? text.trimEnd() : text)
            }
          />
        ),
      )}
      {/* A line break at the very end shows only with something after it. */}
      <span aria-hidden="true">{"\u200b"}</span>
    </div>
  );
}
