import { useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { useEditorStore } from "./context";

/**
 * Count text a control holds itself as unsaved, so leaving the document asks about it. A control
 * that saves when the author moves on passes that as `commit`, and leaving does it first.
 */
export function useHeldText(dirty: boolean, commit?: () => void): void {
  const { hold } = useEditorStore((state) => state.actions);
  const commits = commit !== undefined;
  const latest = useRef({ dirty, commit });
  useLayoutEffect(() => {
    latest.current = { dirty, commit };
  });
  useEffect(
    () =>
      hold({
        dirty: () => latest.current.dirty,
        commit: commits ? () => latest.current.commit?.() : undefined,
      }),
    [hold, commits],
  );
}

/** What a host asks before its own navigation closes the document. */
export interface EditorLeave {
  /** Whether closing the document this moment would drop an edit. */
  readonly unsaved: () => boolean;
  /**
   * Go somewhere the document is closed for: at once, after the edits on their way are written, or
   * once the author agrees to drop what is in no file. The author can stay, and then `go` is never
   * called.
   */
  readonly leave: (go: () => void) => void;
}

/**
 * Guard a host's own navigation, such as the browser's Back, the way the editor's own controls
 * are. Call it inside `EditorProvider`; `EditorShell` shows the question.
 */
export function useEditorLeave(): EditorLeave {
  const { unsaved, leave } = useEditorStore((state) => state.actions);
  return useMemo(() => ({ unsaved, leave }), [unsaved, leave]);
}
