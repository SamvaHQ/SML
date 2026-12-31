import type { AsyncEditorHost, SelectedContent } from "@samva/editor/host";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { PreviewDocumentContext, type PreparedPreviewDocument } from "../canvas/preview-document";
import { EditorIconsProvider } from "../chrome/icon-context";
import { DEFAULT_EDITOR_ICONS, type EditorIcons } from "../chrome/icon-set";
import { useSelectedContent } from "../chrome/use-selected-content";
import { EditorBundleContext } from "./context";
import { createEditorBundle, type FocusedPane, type UserSelection } from "./store";
import type { CheckItem, EditorPin } from "./types";

/** Stable empty checks default so an omitted prop doesn't churn the synced state. */
const NO_CHECKS: ReadonlyArray<CheckItem> = [];

export interface EditorProviderProps {
  readonly host: AsyncEditorHost;
  /** Host-supplied lint results merged into the statusbar + document inspector checks. */
  readonly checks?: ReadonlyArray<CheckItem> | undefined;
  /** Icons that replace the editor's defaults, by name. Keep the object stable across renders. */
  readonly icons?: Partial<EditorIcons> | undefined;
  /**
   * Called when the user selects an element (a canvas click or an outline row), with the render the
   * selection was made in. A selection the editor rebinds to a newer render is not reported again.
   */
  readonly onSelectElement?: ((selection: UserSelection) => void) | undefined;
  /**
   * Called with what is selected in terms of its source, whenever that changes: another part, its
   * words, or the revision they are written in. Null once nothing is. A host with an assistant
   * reads the same from its controls as `workspace.selected`.
   */
  readonly onSelectContent?: ((selected: SelectedContent | null) => void) | undefined;
  /**
   * Called with every pin on the email, in tray order, whenever a pin is dropped, removed, noted or
   * cleared. A host attaches them to the next message of its chat and clears them once it is sent.
   */
  readonly onPinsChange?: ((pins: ReadonlyArray<EditorPin>) => void) | undefined;
  /**
   * The pane a docked workspace too narrow for chat and preview side by side shows first. A host
   * whose own app is the conversation, such as ChatGPT, opens on `"preview"`. Defaults to the chat.
   */
  readonly initialPane?: FocusedPane | undefined;
  /**
   * Pure, synchronous preparation before any attached parser sees the HTML.
   * Preview applies its forced color scheme first; canvas passes the host HTML.
   * Keep identity stable to retain mounted frames.
   * Changing identity replaces frames without resetting the editor session.
   */
  readonly preparePreviewDocument?: ((html: string) => PreparedPreviewDocument) | undefined;
  readonly children: ReactNode;
}

/** Tells the host what is selected. It draws nothing, and is there only for a host that listens. */
function SelectedReport({
  onSelect,
}: {
  readonly onSelect: (selected: SelectedContent | null) => void;
}) {
  const selected = useSelectedContent();
  const report = useRef(onSelect);
  useEffect(() => {
    report.current = onSelect;
  }, [onSelect]);
  // Another callback is no news of the selection.
  useEffect(() => {
    report.current(selected);
  }, [selected]);
  return null;
}

/**
 * Mounts one editor instance: a store + persistence spine created per host.
 * A changed `host` identity swaps the whole bundle — a host is a document
 * session, so its state pile (selection, history, layout) dies with it. Bundle
 * creation is side-effect free; the session opens in the mount effect, so
 * StrictMode's double-invoke opens and disposes cleanly.
 */
export function EditorProvider({
  host,
  checks = NO_CHECKS,
  icons,
  onSelectElement,
  onSelectContent,
  onPinsChange,
  initialPane,
  preparePreviewDocument,
  children,
}: EditorProviderProps) {
  const [bundle, setBundle] = useState(() =>
    createEditorBundle(host, { hostChecks: checks, initialPane }),
  );
  // React-sanctioned derived-state reset: recreate the bundle during render when
  // the host changes (e.g. the vite dev app re-authenticates). React discards
  // this render and re-runs with the fresh bundle before committing, so children
  // never commit against the old document's state under the new host.
  if (bundle.host !== host) {
    setBundle(createEditorBundle(host, { hostChecks: checks, initialPane }));
  }

  useEffect(() => {
    bundle.spine.open();
    return () => bundle.spine.dispose();
  }, [bundle]);

  useEffect(() => {
    bundle.store.getState().actions.setHostChecks(checks);
  }, [bundle, checks]);

  useLayoutEffect(() => {
    bundle.setUserSelectListener(onSelectElement);
    return () => bundle.setUserSelectListener(undefined);
  }, [bundle, onSelectElement]);

  useLayoutEffect(() => {
    bundle.setPinsListener(onPinsChange);
    return () => bundle.setPinsListener(undefined);
  }, [bundle, onPinsChange]);

  const iconSet = useMemo(
    () => (icons === undefined ? DEFAULT_EDITOR_ICONS : { ...DEFAULT_EDITOR_ICONS, ...icons }),
    [icons],
  );

  return (
    <EditorBundleContext.Provider value={bundle}>
      <PreviewDocumentContext.Provider value={preparePreviewDocument}>
        <EditorIconsProvider value={iconSet}>
          {onSelectContent !== undefined && <SelectedReport onSelect={onSelectContent} />}
          {children}
        </EditorIconsProvider>
      </PreviewDocumentContext.Provider>
    </EditorBundleContext.Provider>
  );
}
