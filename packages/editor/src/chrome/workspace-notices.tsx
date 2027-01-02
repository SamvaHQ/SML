import { useEffect, type CSSProperties } from "react";
import { useShallow } from "zustand/react/shallow";

import { cn } from "../lib/utils";
import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { Xmark } from "./editor-icons";
import { SHEET_HEIGHT } from "./ui-classes";

/** Over the message, or in line where the sheet that covers the message shows them itself. */
interface Placed {
  readonly inline: boolean;
}

const bannerClass = ({ inline }: Placed) =>
  cn(
    "bg-surface-elevated text-foreground flex items-center gap-3 rounded-lg border px-3.5 py-2 text-[13px]",
    !inline && "absolute inset-x-0 top-3 z-30 mx-auto w-fit shadow-[var(--shadow-md)]",
  );

/** Non-blocking banner shown when the host reports a foreign change under an in-flight edit. */
function ConflictBanner({ inline }: Placed) {
  const conflict = useEditorStore((state) => state.conflict);
  const { reload } = useEditorStore((state) => state.actions);
  const editable = useEditorStore((state) => state.editable);
  if (!editable || !conflict) return null;
  return (
    <div className={cn(bannerClass({ inline }), "border-border")}>
      <span>Document changed elsewhere — your recent edits weren’t saved.</span>
      <button
        type="button"
        onClick={reload}
        className="bg-primary text-primary-foreground rounded-md px-2.5 py-1 font-medium transition-opacity hover:opacity-90"
      >
        Reload
      </button>
    </div>
  );
}

/**
 * Non-blocking banner for a storage-full/blocked save failure. Unlike the conflict
 * banner, it is non-destructive: the optimistic edit is kept in memory and the only
 * action is a retry, so the user is never nudged to discard their work.
 */
function StorageBanner({ inline }: Placed) {
  const storageError = useEditorStore((state) => state.storageError);
  const conflict = useEditorStore((state) => state.conflict);
  const { retrySave } = useEditorStore((state) => state.actions);
  const editable = useEditorStore((state) => state.editable);
  if (!editable || storageError === null || conflict) return null;
  return (
    <div className={cn(bannerClass({ inline }), "border-status-warning/45")}>
      <span>{storageError} Your work is kept here; export a copy or retry.</span>
      <button
        type="button"
        data-testid="storage.retry"
        onClick={retrySave}
        className="border-border hover:bg-muted rounded-md border px-2.5 py-1 font-medium transition-colors"
      >
        Retry
      </button>
    </div>
  );
}

/** How long a change that worked stays named before the notice clears itself. */
const NOTICE_MS = 8000;

/** The canvas's place in the workspace, so a notice covers no control beside or under the message. */
function useCanvasFoot(docked: boolean): CSSProperties | undefined {
  return useEditorStore(
    useShallow((state) => {
      if (docked || state.doc?.channel !== "email" || state.workspaceView === "source")
        return undefined;
      if (state.layoutMode === "phone")
        return state.rightCollapsed ? undefined : { bottom: `calc(${SHEET_HEIGHT} + 12px)` };
      return {
        left: state.leftCollapsed || state.workspaceView === "write" ? undefined : state.leftWidth,
        right: state.rightCollapsed ? undefined : `min(${state.rightWidth}px, 50%)`,
      };
    }),
  );
}

/**
 * What the last change came to, over the foot of the canvas: which file it was saved to and how
 * many messages it reached, or why it was refused. A refusal stays until it is dismissed.
 */
function EditNotice({ docked, inline }: Placed & { readonly docked: boolean }) {
  const notice = useEditorStore((state) => state.projectNotice);
  const refusal = useEditorStore((state) =>
    // A text or WhatsApp message says why beside its form, and Design beside a docked assistant.
    state.doc?.channel === "email" && !docked ? state.sourceEditError : null,
  );
  const { dismissNotice } = useEditorStore((state) => state.actions);
  const passing = notice?.tone === "done" ? notice.id : null;
  useEffect(() => {
    if (passing === null) return;
    const timer = setTimeout(dismissNotice, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [dismissNotice, passing]);
  const place = useCanvasFoot(docked);
  const text = refusal ?? notice?.text ?? null;
  const refused = refusal !== null || notice?.tone === "refused";
  return (
    <div
      data-slot="editor-notice"
      style={inline ? undefined : place}
      className={cn(
        "flex",
        !inline && "pointer-events-none absolute inset-x-0 bottom-16 z-30 justify-center px-3",
      )}
    >
      {/* The live region is there before it says anything, so what it says is announced. */}
      <div role={refused ? "alert" : "status"} className="contents">
        {text !== null && (
          <div
            data-testid="editor.notice"
            data-tone={refused ? "refused" : "done"}
            className={cn(
              "border-border bg-popover text-popover-foreground pointer-events-auto flex items-center gap-2 rounded-lg border py-1.5 pr-1.5 pl-3 text-xs",
              inline ? "w-full" : "max-w-xl shadow-md",
            )}
          >
            {refused && <span className="bg-status-error size-1.5 shrink-0 rounded-full" />}
            <span className="min-w-0 flex-1">{text}</span>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Dismiss"
              data-editor-control=""
              onClick={dismissNotice}
            >
              <Xmark />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** What the editor has to say about the work as a whole, clear of the controls in use. */
export function WorkspaceNotices({
  docked = false,
  inline = false,
}: {
  readonly docked?: boolean | undefined;
  /** In line above the assistant, while it covers the message these would stand over. */
  readonly inline?: boolean | undefined;
}) {
  const notices = (
    <>
      <ConflictBanner inline={inline} />
      <StorageBanner inline={inline} />
      <EditNotice docked={docked} inline={inline} />
    </>
  );
  return inline ? (
    <div className="flex shrink-0 flex-col gap-2 px-3 not-has-[button]:hidden [&>*]:mt-2">
      {notices}
    </div>
  ) : (
    notices
  );
}
