import type { EditorLeave } from "@samva/editor/shell";
import { useCallback, useEffect, useRef, useState } from "react";

// The open message is in the address, so a reload or a shared link comes back to it, and the
// browser's Back and Forward move between messages. The browser has moved by the time the page
// hears of it, so a move that would drop an edit is taken back first, and made again once the
// author agrees. History entries carry their position, which says how far to go either way.

/** How long the browser's moves are let settle, so a quick double Back is taken back once. */
const SETTLE = 50;

const openId = (): string | null => {
  // Read as a form value, which an address cut short or typed by hand cannot make throw.
  const id = new URLSearchParams(`id=${window.location.hash.slice(1)}`).get("id");
  return id === "" ? null : id;
};

/** The position of the current history entry; undefined for one the app did not make. */
const position = (): number | undefined => {
  const at: unknown = window.history.state?.position;
  return typeof at === "number" ? at : undefined;
};

export interface OpenMessage {
  readonly id: string | null;
  /** Open a message, or the list with null. The caller has asked about unsaved edits. */
  readonly open: (id: string | null) => void;
  /** Whether leaving the message on screen now would drop an edit. */
  readonly unsaved: () => boolean;
  /** Hear from the editor on screen what leaving it would drop. */
  readonly guard: (editor: EditorLeave) => () => void;
}

export function useOpenMessage(): OpenMessage {
  const [id, setId] = useState(openId);
  const editor = useRef<EditorLeave | null>(null);
  /** The history entry the message on screen belongs to. */
  const at = useRef(0);

  useEffect(() => {
    const here = position();
    if (here === undefined) window.history.replaceState({ position: at.current }, "");
    else at.current = here;

    /** The entry the author agreed to go to. */
    let agreed: number | null = null;
    /** The browser was sent back to the message on screen and has not arrived. */
    let returning = false;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const show = (entry: number) => {
      at.current = entry;
      agreed = null;
      setId(openId());
    };
    const go = (to: number) => {
      const from = position() ?? to;
      if (from === to) show(to);
      else window.history.go(to - from);
    };
    const takeBack = () => {
      const from = position() ?? at.current;
      returning = from !== at.current;
      if (returning) window.history.go(at.current - from);
    };
    const onMove = () => {
      const returned = returning;
      returning = false;
      clearTimeout(settle);
      let entry = position();
      if (entry === undefined) {
        // An address typed by hand or a link: a new entry after the one it was typed over.
        entry = at.current + 1;
        window.history.replaceState({ position: entry }, "");
      }
      if (entry === agreed) return show(entry);
      if (returned && agreed !== null) return go(agreed);
      agreed = null;
      if (entry === at.current) return;
      if (editor.current?.unsaved() !== true) return show(entry);
      const to = entry;
      settle = setTimeout(takeBack, SETTLE);
      editor.current.leave(() => {
        clearTimeout(settle);
        agreed = to;
        if (!returning) go(to);
      });
    };
    window.addEventListener("popstate", onMove);
    return () => {
      clearTimeout(settle);
      window.removeEventListener("popstate", onMove);
    };
  }, []);

  const open = useCallback((next: string | null) => {
    at.current += 1;
    const { pathname, search } = window.location;
    window.history.pushState(
      { position: at.current },
      "",
      next === null ? `${pathname}${search}` : `#${encodeURIComponent(next)}`,
    );
    setId(next);
  }, []);
  const guard = useCallback((next: EditorLeave) => {
    editor.current = next;
    return () => {
      if (editor.current === next) editor.current = null;
    };
  }, []);
  const unsaved = useCallback(() => editor.current?.unsaved() === true, []);
  return { id, open, unsaved, guard };
}
