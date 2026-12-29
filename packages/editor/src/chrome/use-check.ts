import type { ProjectEdit, ProjectEditResult } from "@samva/editor/host";
import { useEffect, useRef, useState } from "react";

import { useEditorStore } from "../state/context";

// Asking the project about an edit before it is made: which messages it reaches, or why it is
// refused. The inspector and the source editor both ask before they offer to save.

/** Whether an edit can be made, and what it would change. */
export type Check =
  | { readonly status: "none" }
  | { readonly status: "checking" }
  | { readonly status: "answered"; readonly result: ProjectEditResult };

const NO_CHECK: Check = { status: "none" };
const CHECKING: Check = { status: "checking" };

/** Ask the project what an edit would change, once the author pauses. `key` names the edit. */
export const useCheck = (edit: ProjectEdit | null, key: string): Check => {
  const { planProjectEdit } = useEditorStore((state) => state.actions);
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly result: ProjectEditResult;
  }>();
  const latest = useRef(edit);
  useEffect(() => {
    latest.current = edit;
  });
  const wanted = edit === null ? null : key;
  useEffect(() => {
    if (wanted === null) return;
    let stopped = false;
    const timer = setTimeout(() => {
      if (latest.current === null) return;
      void planProjectEdit(latest.current).then((result) => {
        if (!stopped) setAnswer({ key: wanted, result });
      });
    }, 350);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [planProjectEdit, wanted]);
  if (wanted === null) return NO_CHECK;
  return answer?.key === wanted ? { status: "answered", result: answer.result } : CHECKING;
};

/**
 * Why nothing here can be changed right now, or null when it can. The text of a file the message
 * was read from can still be mended while the preview is behind; what an old preview shows cannot.
 */
export const useEditBlock = (of: "preview" | "file" = "preview"): string | null =>
  useEditorStore((state) => {
    if (state.conflict) return "This message changed somewhere else. Reload it to go on.";
    if (!state.sourceEditable) return state.readonlyReason ?? "This message is read-only.";
    if (
      state.doc?.preview.status === "stale" &&
      !(of === "file" && state.doc.message?.trace.revision === state.doc.rev)
    )
      return "The preview is behind the files. Fix the problem in the source to edit here again.";
    if (state.pendingAuthoredSource !== null) return "Waiting for the preview to catch up.";
    return null;
  });
