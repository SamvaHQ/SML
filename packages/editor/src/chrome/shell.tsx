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
  type Ref,
} from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { SmsWorkspace } from "../channels/sms-workspace";
import { WhatsAppWorkspace } from "../channels/whatsapp-workspace";
import { useEditorStore, useEditorStoreApi } from "../state/context";
import { redoAvailable, stepFile, undoAvailable } from "../state/project";
import { opensOver, type EditorLayoutMode } from "../state/store";
import { sheetIsFull, useKeyboardRoom, useRoomAboveKeyboard, useSheetFull } from "./assistant-room";
import type { EditorBrandSource } from "./brand-chip";
import {
  ContributionsProvider,
  resolveContributions,
  useAssistantPlacement,
  type EditorContribution,
} from "./contributions";
import { EmailWorkspace } from "./email-workspace";
import { ExploreDesigns } from "./explore-designs";
import { downloadEmailHtml } from "./export-html";
import { HostPanelOver } from "./host-panel-over";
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
import { AssistantShellProvider } from "./use-assistant";
import { WorkspaceNotices } from "./workspace-notices";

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

/** A frame shorter than this has no room for its bars beside a conversation. */
const SHORT_FRAME = 480;

const NO_CONTRIBUTIONS: ReadonlyArray<EditorContribution> = [];

/** Layout mode for a shell width, widest breakpoint first. */
const layoutModeForWidth = (width: number): EditorLayoutMode => {
  if (width >= 1280) return "wide";
  if (width >= 1090) return "standard";
  if (width >= 761) return "narrow";
  return "phone";
};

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
    closePanel,
    setLayoutMode,
    setFrameShort,
    setFrameWidth,
    setSheetFull,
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
  useKeyboardRoom(frameRef, assistant?.placement === "panel" && layoutMode === "phone");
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
            const written = await lifecycle.api.updateFile({
              path: THEME_PATH,
              baseRev: revision,
              content,
            });
            // The host's report of this write can still be on its way, and the version holds it.
            const { doc: open } = store.getState();
            if (open?.rev === revision) {
              adoptLifecycleSnapshot({
                rev: written.rev,
                authoredSource: open.origin.authoredSource,
              });
            }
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
    const updateMode = (size: { readonly width: number; readonly height: number }) => {
      setFrameShort(size.height < SHORT_FRAME);
      setFrameWidth(Math.round(size.width));
      const mode = layoutModeForWidth(size.width);
      if (mode === appliedMode) return;
      appliedMode = mode;
      setLayoutMode(mode);
    };
    updateMode(frame.getBoundingClientRect());
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) updateMode(entry.contentRect);
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [setFrameShort, setFrameWidth, setLayoutMode]);

  // The outline and the panel are an email's. The panel edits what the message shows, so it covers
  // none of it: the message stands above it on a phone and beside it on a tablet. Only the outline
  // opens over both there.
  const narrowed = layoutMode === "narrow" || layoutMode === "phone";
  const railed =
    narrowed &&
    !assistantDocked &&
    workspaceView !== "source" &&
    (doc === null || doc.channel === "email");
  // What was opened over the message's own tools closes the same way wherever it stands.
  const opened = useEditorStore((state) => !state.rightCollapsed && opensOver(state.panelTab));
  const exploring = useEditorStore((state) => state.exploring);
  const designs = useEditorStore((state) => state.designsCapability !== undefined);
  const railOpen = railed && (!leftCollapsed || !rightCollapsed);
  const outlineOver =
    railed && layoutMode === "narrow" && !leftCollapsed && workspaceView === "visual";

  useHotkeys(
    "escape",
    () => {
      const state = store.getState();
      // Out of the whole height first, back to the message; then closed.
      if (state.sheetRoom === "full" && sheetIsFull(state)) return setSheetFull(false);
      if (railOpen && !leftCollapsed) toggleLeft();
      if (!rightCollapsed) closePanel();
    },
    {
      enabled: (railOpen || opened) && !exploring,
      enableOnFormTags: true,
      enableOnContentEditable: true,
    },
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
      // Clipped, not hidden: a phone's touch areas reach past the edge, and focusing a field would
      // scroll a hidden overflow by that much.
      className: "samva-editor-shell relative flex min-w-0 flex-1 flex-col overflow-clip",
      props: {
        "data-samva-editor-theme": "host",
        inert: lifecycleBusy,
        "aria-busy": lifecycleBusy,
        children: designs ? (
          <>
            {/* Under other designs the editor stays as it was left, out of reach. */}
            <div className="contents" inert={exploring}>
              {children}
            </div>
            {exploring && <ExploreDesigns />}
          </>
        ) : (
          children
        ),
      },
    },
  );

  return (
    <ContributionsProvider value={slots}>
      <AssistantShellProvider value={{ exportHtml, canExport }}>
        <PreviewChromeProvider value={previewChrome}>
          <ShellChromeProvider value={{ topBar, statusBar, outlineOver, idBase }}>
            <EditorPortalProvider container={portalContainer}>
              <Frame ref={frameRefs} height={height}>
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
              </Frame>
            </EditorPortalProvider>
          </ShellChromeProvider>
        </PreviewChromeProvider>
      </AssistantShellProvider>
    </ContributionsProvider>
  );
}

/** The host's place for the editor, or the part of it a keyboard leaves to somebody writing. */
function Frame({
  height,
  ...props
}: {
  readonly height: CSSProperties["height"];
  readonly ref: Ref<HTMLDivElement>;
  readonly children: ReactNode;
}) {
  const room = useRoomAboveKeyboard();
  return (
    <div
      className="samva-editor-frame flex"
      style={{
        height,
        ...(room !== null && {
          boxSizing: "border-box",
          maxHeight: room.top + room.height,
          paddingTop: room.top,
        }),
      }}
      {...props}
    />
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
  const sheetFull = useSheetFull();
  return usePart(
    "editor-workspace",
    { ...props },
    {
      state: { layout: layoutMode },
      className: "samva-editor-body relative flex min-h-0 min-w-0 flex-1 overflow-clip",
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
            <HostPanelOver />
            {/* Over the message; the sheet that covers the message shows them itself. */}
            {!sheetFull && <WorkspaceNotices docked={assistantDocked} />}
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
