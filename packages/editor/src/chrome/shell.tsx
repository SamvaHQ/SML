import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { useShallow } from "zustand/react/shallow";

import { SmsWorkspace } from "../channels/sms-workspace";
import { WhatsAppWorkspace } from "../channels/whatsapp-workspace";
import { useEditorStore, useEditorStoreApi } from "../state/context";
import { redoAvailable, stepFile, undoAvailable } from "../state/project";
import type { EditorLayoutMode } from "../state/store";
import { Button } from "../ui/button";
import type { EditorBrandSource } from "./brand-chip";
import {
  ContributionsProvider,
  resolveContributions,
  useAssistantPlacement,
  type EditorContribution,
} from "./contributions";
import { Xmark } from "./editor-icons";
import { EmailWorkspace } from "./email-workspace";
import { downloadEmailHtml } from "./export-html";
import { LeaveDialog } from "./leave-dialog";
import { LifecycleSheet } from "./lifecycle-sheet";
import { usePart, type PartProps } from "./part";
import { EditorPortalProvider } from "./portal-context";
import { PreviewChromeProvider } from "./preview-context";
import { PreviewOverlay } from "./preview-overlay";
import { useRailFocus } from "./rail-focus";
import { ShellChromeProvider, useShellChrome } from "./shell-context";
import { StatusBar, type StatusBarProps } from "./statusbar";
import { THEME_PATH, withBrandImport, type EditorBrand } from "./theme-brand";
import { TopBar, type TopBarActions } from "./topbar";
import { SHEET_HEIGHT } from "./ui-classes";
import { AssistantShellProvider } from "./use-assistant";

export interface EditorShellProps {
  /** Frame height; use 100% when the host supplies a bounded area below its own page chrome. */
  readonly height?: CSSProperties["height"] | undefined;
  /** What the host adds to the editor's regions. See {@link EditorContribution}. */
  readonly contributions?: ReadonlyArray<EditorContribution> | undefined;
  /**
   * The organization's brands and the project's theme, for the brand chip beside
   * the document name. With the host's `versions` capability, a project with no brand import
   * offers the organization's brands in the chip's menu. Omit to hide the chip.
   */
  readonly brand?: EditorBrandSource | undefined;
  /** Return to the templates list. Owned by the host (navigation). Omit to hide the button. */
  readonly onBack?: (() => void) | undefined;
  /** Enable the topbar "Export HTML" button — a client-side download of the compiled document. */
  readonly exportable?: boolean | undefined;
  /** Hide metadata rename when the host exposes source editing without metadata writes. */
  readonly renameEnabled?: boolean | undefined;
  /** Host continuation for a locked lifecycle capability after its explanation is shown. */
  readonly onLockedLifecycle?: (() => void) | undefined;
  /**
   * The host is producing a change to the email the author will see, such as an assistant turn
   * at work. The preview bar runs a thin progress line while it is true, beside the editor's own
   * waits (an edit on its way, a fixture switch, a refresh).
   */
  readonly previewBusy?: boolean | undefined;
  /** Open the current preview in a new browser tab. Omit where the host has no page for it. */
  readonly onOpenPreview?: (() => void) | undefined;
}

/** Lifecycle transaction controls for host chrome rendered inside the editor. */
export interface EditorHostChrome {
  readonly undo: () => void;
  readonly redo: () => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly preview: () => void;
  readonly exportHtml: () => void;
  readonly canExport: boolean;
}

export interface EditorLifecycleControls extends EditorHostChrome {
  readonly flushSaves: () => Promise<string>;
  readonly beginLifecycle: () => boolean;
  readonly endLifecycle: () => void;
  readonly adoptLifecycleSnapshot: (input: {
    readonly rev: string;
    readonly authoredSource: string;
  }) => void;
}

const NO_CONTRIBUTIONS: ReadonlyArray<EditorContribution> = [];

/** Layout mode for a shell width, widest breakpoint first. */
const layoutModeForWidth = (width: number): EditorLayoutMode => {
  if (width >= 1280) return "wide";
  if (width >= 980) return "standard";
  if (width >= 720) return "compact";
  return "narrow";
};

/** Non-blocking banner shown when the host reports a foreign change under an in-flight edit. */
function ConflictBanner() {
  const conflict = useEditorStore((state) => state.conflict);
  const { reload } = useEditorStore((state) => state.actions);
  const editable = useEditorStore((state) => state.editable);
  if (!editable || !conflict) return null;
  return (
    <div className="border-border bg-surface-elevated text-foreground absolute inset-x-0 top-3 z-30 mx-auto flex w-fit items-center gap-3 rounded-lg border px-3.5 py-2 text-[13px] shadow-[var(--shadow-md)]">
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
function StorageBanner() {
  const storageError = useEditorStore((state) => state.storageError);
  const conflict = useEditorStore((state) => state.conflict);
  const { retrySave } = useEditorStore((state) => state.actions);
  const editable = useEditorStore((state) => state.editable);
  if (!editable || storageError === null || conflict) return null;
  return (
    <div className="border-status-warning/45 bg-surface-elevated text-foreground absolute inset-x-0 top-3 z-30 mx-auto flex w-fit items-center gap-3 rounded-lg border px-3.5 py-2 text-[13px] shadow-[var(--shadow-md)]">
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
      if (docked || state.doc?.channel !== "email" || state.workspaceView !== "visual")
        return undefined;
      if (state.layoutMode === "narrow")
        return state.rightCollapsed ? undefined : { bottom: `calc(${SHEET_HEIGHT} + 12px)` };
      return {
        left: state.leftCollapsed ? undefined : state.leftWidth,
        right: state.rightCollapsed ? undefined : `min(${state.rightWidth}px, 50%)`,
      };
    }),
  );
}

/**
 * What the last change came to, over the foot of the canvas: which file it was saved to and how
 * many messages it reached, or why it was refused. A refusal stays until it is dismissed.
 */
function EditNotice({ docked }: { readonly docked: boolean }) {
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
      style={place}
      className="pointer-events-none absolute inset-x-0 bottom-16 z-30 flex justify-center px-3"
    >
      {/* The live region is there before it says anything, so what it says is announced. */}
      <div role={refused ? "alert" : "status"} className="contents">
        {text !== null && (
          <div
            data-testid="editor.notice"
            data-tone={refused ? "refused" : "done"}
            className="border-border bg-popover text-popover-foreground pointer-events-auto flex max-w-xl items-center gap-2 rounded-lg border py-1.5 pr-1.5 pl-3 text-xs shadow-md"
          >
            {refused && <span className="bg-status-error size-1.5 shrink-0 rounded-full" />}
            <span className="min-w-0">{text}</span>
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

/** Direct channel dispatch keeps channel-specific editing rules explicit and exhaustive. */
function ChannelWorkspace() {
  const doc = useEditorStore((state) => state.doc);
  if (doc === null || doc.channel === "email") return <EmailWorkspace />;
  if (doc.channel === "sms") return <SmsWorkspace />;
  return <WhatsAppWorkspace />;
}

/**
 * The editor's root: the host's frame start, then the parts it holds (top bar, workspace, status
 * bar), with every context those parts read. With a docked assistant the workspace is chat beside
 * a tabbed work pane (a Chat | Preview switch below 1280px of frame width); without one it is
 * layers · canvas · inspector. Must be rendered inside an {@link EditorProvider}.
 */
export function EditorRoot({
  height = "100dvh",
  contributions = NO_CONTRIBUTIONS,
  brand,
  onBack,
  exportable,
  renameEnabled,
  onLockedLifecycle,
  previewBusy = false,
  onOpenPreview,
  children,
  ...partProps
}: EditorRootProps) {
  const leftCollapsed = useEditorStore((state) => state.leftCollapsed);
  const rightCollapsed = useEditorStore((state) => state.rightCollapsed);
  const layoutMode = useEditorStore((state) => state.layoutMode);
  const workspaceView = useEditorStore((state) => state.workspaceView);
  const undoable = useEditorStore(undoAvailable);
  const redoable = useEditorStore(redoAvailable);
  const undoFile = useEditorStore((state) => stepFile(state, "undo"));
  const redoFile = useEditorStore((state) => stepFile(state, "redo"));
  const doc = useEditorStore((state) => state.doc);
  const render = useEditorStore((state) => state.render);
  const pendingAuthoredSource = useEditorStore((state) => state.pendingAuthoredSource);
  const lifecycleBusy = useEditorStore((state) => state.lifecycleBusy);
  const slots = useMemo(() => resolveContributions(contributions), [contributions]);
  const frameStart = slots.one("frame.start");
  const guestStatus = slots.one("statusbar.headline");
  // A docked assistant takes the left column, so the floating rail toggles give way to it.
  const assistant = slots.one("rail.assistant");
  const assistantDocked = assistant !== undefined && assistant.placement !== "panel";
  const {
    flushSaves,
    beginLifecycle,
    endLifecycle,
    adoptLifecycleSnapshot,
    toggleLeft,
    toggleRight,
    setLayoutMode,
    undo,
    redo,
    openWorkTab,
    setFocusedPane,
    setHostBusy,
    saveVersion,
  } = useEditorStore((state) => state.actions);
  useEffect(() => setHostBusy(previewBusy), [previewBusy, setHostBusy]);
  // Save version comes from the host's `versions` capability, through the store's one save path.
  const versioned = useEditorStore((state) => state.versionsCapability?.status === "ready");
  const telemetry = useEditorStore((state) => state.telemetry);
  const onPreview = () => telemetry?.({ name: "preview" });
  const onExport = () => telemetry?.({ name: "export" });
  const [previewOpen, setPreviewOpen] = useState(false);
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const store = useEditorStoreApi();
  const idBase = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  useRailFocus(useCallback(() => frameRef.current, []));
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);

  const canExport =
    exportable === true &&
    doc?.channel === "email" &&
    // A generated input is for looking at; what is exported is what an example shows.
    doc.generated === undefined &&
    render !== null &&
    pendingAuthoredSource === null;

  const exportHtml = () => {
    if (!canExport || doc === null || render === null) return;
    downloadEmailHtml(render.html, doc.name);
    onExport?.();
  };

  // Choosing a brand writes its import into the theme through the lifecycle file write, then saves a
  // version through the same path as Save version.
  const applyBrand =
    brand === undefined || !versioned
      ? undefined
      : async (chosen: EditorBrand) => {
          const lifecycle = store.getState().lifecycleCapability;
          if (lifecycle?.status !== "ready") return;
          const revision = await store.getState().actions.flushSaves();
          const theme = await brand.readTheme();
          const content = withBrandImport(theme, chosen);
          if (content !== theme.theme) {
            await lifecycle.api.updateFile({ path: THEME_PATH, baseRev: revision, content });
          }
          await saveVersion();
        };

  const lifecycleControls: EditorLifecycleControls = {
    flushSaves,
    beginLifecycle,
    endLifecycle,
    adoptLifecycleSnapshot,
    undo,
    redo,
    canUndo: undoable,
    canRedo: redoable,
    preview: () => {
      setPreviewOpen(true);
      onPreview?.();
    },
    exportHtml,
    canExport,
  };
  const previewChrome = useMemo(
    () => ({
      hostBusy: previewBusy,
      openInNewTab: onOpenPreview,
      // The work pane gives checks a tab; the standalone layout keeps them in the inspector.
      showChecks: assistantDocked
        ? () => {
            openWorkTab("checks");
            setFocusedPane("preview");
          }
        : undefined,
    }),
    [assistantDocked, onOpenPreview, openWorkTab, previewBusy, setFocusedPane],
  );
  const toolbarLeading = slots
    .all("toolbar.leading")
    .map((contribution) => <Fragment key={contribution.id}>{contribution.render()}</Fragment>);
  const renderedToolbarActions = slots
    .all("toolbar.actions")
    .map((contribution) => (
      <Fragment key={contribution.id}>{contribution.render(lifecycleControls)}</Fragment>
    ));
  const renderedChannelSwitcher = slots.one("document.switcher")?.render(lifecycleControls);

  // ⌘S / Ctrl+S saves a version from anywhere in the editor frame, fields and the code editor
  // included, but not from a menu or dialog that holds focus over it.
  const saveVersionKeys = useHotkeys<HTMLDivElement>(
    "mod+s",
    // A failed save says why in the status bar.
    () => void saveVersion().catch(() => {}),
    {
      enabled: versioned,
      preventDefault: true,
      enableOnFormTags: true,
      enableOnContentEditable: true,
      ignoreEventWhen: (event) =>
        event.target instanceof Element &&
        event.target.closest('[role="menu"], [role="dialog"], [data-base-ui-portal]') !== null,
    },
  );
  const frameRefs = useCallback(
    (element: HTMLDivElement | null) => {
      frameRef.current = element;
      saveVersionKeys(element);
      return () => {
        frameRef.current = null;
        saveVersionKeys(null);
      };
    },
    [saveVersionKeys],
  );

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (frame === null || typeof ResizeObserver === "undefined") return;
    // setLayoutMode applies the mode's dock defaults, so it must fire only on
    // zone transitions — an in-zone resize must not clobber a manual rail toggle.
    let appliedMode: EditorLayoutMode | undefined;
    const updateMode = (width: number) => {
      const mode = layoutModeForWidth(width);
      if (mode === appliedMode) return;
      appliedMode = mode;
      setLayoutMode(mode);
    };
    updateMode(frame.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) updateMode(entry.contentRect.width);
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [setLayoutMode]);

  // The outline and the panel are an email's. The panel edits what the message shows, so it covers
  // none of it: the message stands above it on a phone and beside it on a tablet. Only the outline
  // opens over both there.
  const narrowed = layoutMode === "compact" || layoutMode === "narrow";
  const railed =
    narrowed &&
    !assistantDocked &&
    workspaceView === "visual" &&
    (doc === null || doc.channel === "email");
  const railOpen = railed && (!leftCollapsed || !rightCollapsed);
  const outlineOver = railed && layoutMode === "compact" && !leftCollapsed;

  useHotkeys(
    "escape",
    () => {
      if (!leftCollapsed) toggleLeft();
      if (!rightCollapsed) toggleRight();
    },
    { enabled: railOpen, enableOnFormTags: true, enableOnContentEditable: true },
  );

  const topBar: TopBarActions = {
    leading: toolbarLeading.length === 0 ? undefined : toolbarLeading,
    extraActions: renderedToolbarActions.length === 0 ? undefined : renderedToolbarActions,
    onBack: frameStart === undefined ? onBack : undefined,
    onPreview: () => {
      setPreviewOpen(true);
      onPreview?.();
    },
    onLifecycle: () => setLifecycleOpen(true),
    onUndo: undo,
    onRedo: redo,
    canUndo: undoable,
    canRedo: redoable,
    undoFile,
    redoFile,
    channelSwitcher: renderedChannelSwitcher,
    exportEnabled: exportable,
    renameEnabled,
    onExport,
    brand,
    onUseBrand: applyBrand,
  };
  const statusBar: StatusBarProps = {
    saveVersionOffered: guestStatus === undefined || guestStatus.saveVersion,
    guestHeadline: guestStatus?.headline,
  };

  const root = usePart<EditorRootState>(
    "editor",
    { ...partProps },
    {
      state: { layout: layoutMode, docked: assistantDocked, busy: lifecycleBusy },
      className: "samva-editor-shell flex min-w-0 flex-1 flex-col overflow-hidden",
      props: {
        "data-samva-editor-theme": "host",
        inert: lifecycleBusy,
        "aria-busy": lifecycleBusy,
        children,
      },
    },
  );

  return (
    <ContributionsProvider value={slots}>
      <AssistantShellProvider value={{ exportHtml, canExport }}>
        <PreviewChromeProvider value={previewChrome}>
          <ShellChromeProvider value={{ topBar, statusBar, outlineOver, idBase }}>
            <EditorPortalProvider container={portalContainer}>
              <div ref={frameRefs} className="samva-editor-frame flex" style={{ height }}>
                {frameStart?.render()}
                {root}
                <LeaveDialog />
                <PreviewOverlay open={previewOpen} onClose={() => setPreviewOpen(false)} />
                <LifecycleSheet
                  open={lifecycleOpen}
                  onClose={() => setLifecycleOpen(false)}
                  onLockedAction={onLockedLifecycle}
                />
                <div
                  ref={setPortalContainer}
                  data-samva-editor-portal-root
                  className="samva-editor-shell"
                />
              </div>
            </EditorPortalProvider>
          </ShellChromeProvider>
        </PreviewChromeProvider>
      </AssistantShellProvider>
    </ContributionsProvider>
  );
}

/** The state an {@link EditorRoot} exposes to `className` and as data attributes. */
export interface EditorRootState extends Record<string, unknown> {
  /** The layout the editor frame's width resolved to. */
  readonly layout: EditorLayoutMode;
  /** A host assistant is docked beside the work pane. */
  readonly docked: boolean;
  /** A lifecycle operation (publish, restore, save version) holds the draft. */
  readonly busy: boolean;
}

export interface EditorRootProps extends EditorShellProps, PartProps<"div", EditorRootState> {
  /** The chrome parts, in the order the host lays them out. */
  readonly children?: ReactNode;
}

/** The workspace between the top bar and the status bar. */
export function EditorWorkspace(props: PartProps<"div", { readonly layout: EditorLayoutMode }>) {
  const layoutMode = useEditorStore((state) => state.layoutMode);
  const assistantDocked = useAssistantPlacement() === "dock";
  const { toggleLeft } = useEditorStore((state) => state.actions);
  const { outlineOver } = useShellChrome();
  return usePart(
    "editor-workspace",
    { ...props },
    {
      state: { layout: layoutMode },
      className: "samva-editor-body relative flex min-h-0 min-w-0 flex-1 overflow-hidden",
      props: {
        children: (
          <>
            {outlineOver && (
              <button
                type="button"
                aria-label="Close editor panel"
                className="bg-background/45 absolute inset-0 z-30 cursor-default backdrop-blur-[1px]"
                onClick={toggleLeft}
              />
            )}
            <ChannelWorkspace />
            <ConflictBanner />
            <StorageBanner />
            <EditNotice docked={assistantDocked} />
          </>
        ),
      },
    },
  );
}

/** The top bar, wired to the editor around it. */
export function EditorTopBar(props: PartProps<"header", { readonly layout: EditorLayoutMode }>) {
  const { topBar } = useShellChrome();
  return <TopBar {...topBar} part={props} />;
}

/** The status bar, wired to the editor around it. */
export function EditorStatusBar(
  props: PartProps<"footer", { readonly layout: EditorLayoutMode; readonly save: string }>,
) {
  const { statusBar } = useShellChrome();
  return <StatusBar {...statusBar} part={props} />;
}

/**
 * The full editor: {@link EditorRoot} around the top bar, the workspace and the status bar. A
 * host that wants another arrangement composes the root and the parts itself.
 */
export function EditorShell(props: EditorShellProps) {
  return (
    <EditorRoot {...props}>
      <EditorTopBar />
      <EditorWorkspace />
      <EditorStatusBar />
    </EditorRoot>
  );
}
