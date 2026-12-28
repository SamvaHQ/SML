import type { EarlierMessage, MessageChange, MessageComparison } from "@samva/editor/host";
import { useLayoutEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { EmailFrame } from "../canvas/email-frame";
import { useEditorStore } from "../state/context";
import { DEVICE_WIDTH } from "../state/store";
import { Button } from "../ui/button";
import { Xmark } from "./editor-icons";
import { Segmented } from "./ui";
import { cn, railHeaderClass } from "./ui-classes";
import { usePreviewScheme } from "./use-preview-scheme";

const at = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** An earlier message by when it was. */
// oxlint-disable-next-line react/only-export-components -- The preview bar names the same states in its menu.
export const earlierName = (earlier: ReadonlyArray<EarlierMessage>, index: number): string => {
  const message = earlier[index];
  if (message === undefined) return "An earlier message";
  if (message.opened) return "When you opened it";
  return index === 0 ? "Before the last change" : `As it was at ${at(message.at)}`;
};

/** The comparison's heading, for the same state. */
const comparedWith = (earlier: ReadonlyArray<EarlierMessage>, index: number): string => {
  const message = earlier[index];
  if (message === undefined) return "What changed";
  if (message.opened) return "What changed since you opened it";
  return index === 0 ? "What the last change did" : `What changed since ${at(message.at)}`;
};

const PART_NAMES: Readonly<Record<MessageChange["part"], string>> = {
  subject: "Subject",
  preheader: "Preview text",
  text: "Text",
  link: "Link",
  image: "Image",
  appearance: "Appearance",
};

const side = (value: string | undefined): string => (value === undefined ? "Nothing" : value);

function ChangeList({
  result: { before, changes },
  broken,
}: {
  readonly result: MessageComparison;
  /** The source does not compile, so no example would show the message as it is now. */
  readonly broken: boolean;
}) {
  if (changes === null)
    return (
      <p role="status" data-testid="compare.unknown" className="px-3 py-2.5 text-xs">
        {broken
          ? "The source did not compile, so what changed is not known. Fix the error in Source to compare again."
          : before === null
            ? "The earlier message cannot show this example, so what changed is not known. Choose an example both can show."
            : "The message as it is now cannot show this example, so what changed is not known. Fix the example or choose another."}
      </p>
    );
  if (changes.length === 0)
    return (
      <p className="text-muted-foreground px-3 py-2.5 text-xs">
        Nothing a reader sees is different in this example.
      </p>
    );
  return (
    <ul data-testid="compare.changes" className="divide-border-subtle m-0 list-none divide-y p-0">
      {changes.map((change, index) => (
        <li
          key={index}
          data-part={change.part}
          className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 px-3 py-2 text-xs"
        >
          <span className="text-muted-foreground">{PART_NAMES[change.part]}</span>
          {change.part === "appearance" ? (
            <span>The words, links and images are the same. Something looks different.</span>
          ) : (
            <span className="min-w-0 break-words">
              <del className="text-muted-foreground">{side(change.before)}</del>
              <span aria-hidden> → </span>
              <span className="sr-only"> is now </span>
              <ins className="no-underline">{side(change.after)}</ins>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

type Shown = "before" | "now";

/**
 * The message as it was beside the message as it is, for the example, width and appearance on
 * screen, under a list of what changed. A frame too narrow for two emails shows one at a time.
 */
export function ComparePane() {
  const { comparison, earlier, now, behind, broken, device, wide } = useEditorStore(
    useShallow((state) => ({
      comparison: state.comparison,
      earlier: state.earlierMessages,
      now: state.render,
      behind: state.doc?.preview.status === "stale",
      // An example alone can keep the preview behind; the message then has the files' revision.
      broken:
        state.doc?.preview.status === "stale" &&
        state.doc.message?.trace.revision !== state.doc.rev,
      device: state.previewDevice,
      wide: state.layoutMode === "wide",
    })),
  );
  const { compareWith } = useEditorStore((state) => state.actions);
  const scheme = usePreviewScheme();
  const [shown, setShown] = useState<Shown>("before");
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(Number.POSITIVE_INFINITY);
  const open = comparison !== null && now !== null;
  useLayoutEffect(() => {
    const element = stage.current;
    if (!open || element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setRoom(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);
  const width = DEVICE_WIDTH[device];
  // Both messages fit beside each other, at one size, with the 24px gap between them.
  const scale = Math.min(1, (wide ? (room - 24) / 2 : room) / width);
  if (comparison === null || now === null) return null;
  const index = earlier.findIndex(({ revision }) => revision === comparison.revision);
  const { result, problem } = comparison;
  const before = result?.before ?? null;
  const beforeHtml =
    before !== null && "html" in before && typeof before.html === "string" ? before.html : null;
  const sides = [
    { key: "before", label: earlierName(earlier, index), html: beforeHtml },
    { key: "now", label: behind ? "Last good preview" : "Now", html: now.html },
  ] as const;
  return (
    <section
      aria-label="Comparison"
      data-testid="compare"
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className={cn(railHeaderClass, "bg-background gap-2 px-3")}>
        <h2 className="text-foreground min-w-0 flex-1 truncate text-[12.5px] font-medium">
          {comparedWith(earlier, index)}
        </h2>
        {!wide && (
          <Segmented<Shown>
            ariaLabel="Message shown"
            value={shown}
            onChange={setShown}
            size="sm"
            options={[
              { value: "before", label: "Before", testId: "compare.before" },
              { value: "now", label: behind ? "Last good" : "Now", testId: "compare.now" },
            ]}
          />
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Stop comparing"
          data-testid="compare.close"
          data-editor-control=""
          onClick={() => compareWith(null)}
          className="text-muted-foreground"
        >
          <Xmark />
        </Button>
      </div>
      <div className="border-border bg-background samva-editor-scroll max-h-44 shrink-0 overflow-y-auto border-b">
        {problem !== undefined ? (
          <p role="alert" className="text-status-error px-3 py-2.5 text-xs">
            {problem}
          </p>
        ) : result === null ? (
          <p role="status" className="text-muted-foreground px-3 py-2.5 text-xs">
            Comparing…
          </p>
        ) : (
          <ChangeList result={result} broken={broken} />
        )}
      </div>
      <div
        ref={stage}
        className="samva-editor-workspace samva-editor-scroll flex min-h-0 flex-1 [scrollbar-gutter:stable] justify-center gap-6 overflow-auto p-4"
      >
        {sides
          .filter(({ key }) => wide || key === shown)
          .map(({ key, label, html }) => (
            <figure key={key} className="m-0 shrink-0" style={{ width: width * scale }}>
              <figcaption className="text-muted-foreground mb-2 text-xs">{label}</figcaption>
              {html === null ? (
                result !== null && (
                  <p className="text-muted-foreground text-xs">
                    The earlier message could not show this example.
                  </p>
                )
              ) : (
                <div style={{ width, zoom: scale }}>
                  <EmailFrame
                    title={`${label}: email`}
                    html={html}
                    width={width}
                    forceColorScheme={scheme}
                  />
                </div>
              )}
            </figure>
          ))}
      </div>
    </section>
  );
}
