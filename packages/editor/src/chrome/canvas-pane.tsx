import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { useShallow } from "zustand/react/shallow";

import { DESKTOP_WIDTH, MOBILE_WIDTH } from "../canvas/device";
import { EmailFrame, type TextInPlace } from "../canvas/email-frame";
import { PageFrame } from "../canvas/page-frame";
import {
  SelectionOverlay,
  type HiddenBlock,
  type SelectedGeometry,
} from "../canvas/selection-overlay";
import {
  isZoomWheel,
  zoomFromWheel,
  ZOOM_HOTKEYS,
  zoomDirectionOf,
  zoomInFrom,
  zoomOutFrom,
  type ZoomGesture,
} from "../canvas/zoom";
import { useEditorStore, useEditorStoreApi } from "../state/context";
import { isDesignable } from "../state/store";
import { correspondingPath } from "../state/target-map";
import { BlockTools } from "./block-tools";
import { EditorCanvasBar } from "./canvas-bar";
import { CheckActions } from "./check-actions";
import { CheckDetails } from "./check-details";
import { ComparePane } from "./compare-pane";
import { useContributions } from "./contributions";
import { EditorDesignDock, EditorPinTray } from "./design-controls";
import { FloatingDesignToolbar } from "./design-toolbar";
import { Pen } from "./editor-icons";
import { outlineAncestry, selectionLabel } from "./email-outline";
import { EnvelopeCard } from "./envelope-card";
import { nearestAuthored } from "./friendly";
import { CaseNotice, CaseRefusal } from "./generated-case";
import { Inspector } from "./inspector";
import type { MessageBlock } from "./message-blocks";
import { NodeContextMenu, type AncestorEntry } from "./node-context-menu";
import { usePart, type PartProps } from "./part";
import { EditorPreviewBar, PreviewNotice, PreviewProgress } from "./preview-bar";
import { ReadonlyInspector } from "./readonly-inspector";
import { cn } from "./ui-classes";
import { useEditorPortalContainer } from "./use-editor-portal";
import { useSelectedPart } from "./use-selected-part";
import { EditorZoomControl } from "./zoom-control";

/**
 * The center workspace: the preview bar, then the host's rendered email on the recessed grid
 * backdrop with a floating zoom control. The frame owns click resolution against
 * `data-samva-instance`; this pane centers it at the device width, forwards selection to the
 * store, and drops to document scope when the backdrop outside the email is clicked. While
 * `active`, a pinch or ⌘/Ctrl with +, − or 0 zooms the canvas rather than the page.
 */
/** Scroll so an element of the email is on screen, a little below the top edge. */
const scrollToBox = (workspace: HTMLElement, { frame, element }: SelectedGeometry): void => {
  const view = workspace.getBoundingClientRect();
  const placed = frame.getBoundingClientRect();
  const scale = frame.offsetWidth === 0 ? 1 : placed.width / frame.offsetWidth;
  const top = placed.top + element.top * scale;
  const bottom = top + element.height * scale;
  if (top >= view.top && bottom <= view.bottom) return;
  workspace.scrollTop += top - view.top - Math.max(24, (view.height - (bottom - top)) / 3);
};

/** The blocks some width leaves out. What is in one goes with it. */
const hiddenIn = (blocks: ReadonlyArray<MessageBlock>): ReadonlyArray<HiddenBlock> =>
  blocks.flatMap(({ instancePath, label, show, children }) =>
    show === "both"
      ? hiddenIn(children)
      : [{ instancePath, note: `${show === "phone" ? "Phone" : "Desktop"} only: ${label}` }],
  );

/** The state an `EditorCanvas` exposes. */
export interface CanvasState extends Record<string, unknown> {
  /** `fit`, or the zoom percentage. */
  readonly zoom: string;
  /** The width the email is shown at. */
  readonly device: string;
  /** What the preview shows: the `email` or the `web` page. */
  readonly target: string;
}

export function CanvasPane({
  pointing = false,
  active = true,
  viewMenu,
  ...props
}: PartProps<"div", CanvasState> & {
  /** Extra rows for the preview bar's menu. */
  readonly viewMenu?: ReactNode | undefined;
  readonly pointing?: boolean | undefined;
  /** The pane is on screen; a hidden pane leaves zoom chords to the page. */
  readonly active?: boolean | undefined;
}) {
  const {
    doc,
    render,
    outline,
    selection,
    previewDevice,
    canvasZoom,
    previewEpoch,
    canvasMode,
    beforeEdits,
    pins,
    sourceEditable,
    previewTarget,
    pageRender,
    pageError,
    previewScheme,
    comparing,
    phone,
    rightCollapsed,
    blocks,
    writing,
    designable,
  } = useEditorStore(
    useShallow((state) => ({
      doc: state.doc,
      render: state.render,
      outline: state.outline,
      selection: state.selection,
      previewDevice: state.previewDevice,
      canvasZoom: state.canvasZoom,
      previewEpoch: state.previewEpoch,
      canvasMode: state.canvasMode,
      beforeEdits: state.designCompare ? (state.designBase?.render ?? null) : null,
      pins: state.pins,
      sourceEditable: state.sourceEditable,
      previewTarget: state.pageAvailable ? state.previewTarget : "email",
      pageRender: state.pageRender,
      pageError: state.pageError,
      previewScheme: state.previewScheme,
      comparing: state.comparison !== null,
      phone: state.layoutMode === "phone",
      rightCollapsed: state.rightCollapsed,
      blocks: state.messageBlocks,
      writing: state.workspaceView === "write",
      designable: !pointing && isDesignable(state),
    })),
  );
  const store = useEditorStoreApi();
  const { select, selectDocument, selectFromPage, setHovered, setCanvasZoom } = useEditorStore(
    (state) => state.actions,
  );
  // Validity is derived in the selector: a candidate that left the render reads
  // as null, so a hover over a vanished element can never highlight a ghost.
  const hovered = useEditorStore((state) =>
    state.hoveredCandidatePath === null
      ? null
      : (state.outline?.index.get(state.hoveredCandidatePath) ?? null),
  );
  const portalContainer = useEditorPortalContainer();
  const canvasOverlays = useContributions("canvas.overlay");
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(1);
  const [selectedGeometry, setSelectedGeometry] = useState<SelectedGeometry | null>(null);
  const [contextAncestors, setContextAncestors] = useState<ReadonlyArray<AncestorEntry>>([]);
  const [contextOpen, setContextOpen] = useState(false);
  const [contextAnchor, setContextAnchor] = useState<{
    readonly getBoundingClientRect: () => DOMRect;
  } | null>(null);

  const selected =
    selection.kind === "element" ? (outline?.index.get(selection.instancePath) ?? null) : null;
  const designing = canvasMode === "design";
  const selectedPart = useSelectedPart(selected);
  // Selecting from the outline, or adding a part, brings it into view; so does the sheet that takes
  // the lower half of a phone. A new render of the part already in view leaves the scroll alone.
  const selectedPath = selected?.instancePath ?? null;
  const sheetOpen = phone && !rightCollapsed;
  const geometryRef = useRef<SelectedGeometry | null>(null);
  const broughtRef = useRef<string | null>(null);
  const bringIntoView = useCallback(() => {
    const workspace = workspaceRef.current;
    const geometry = geometryRef.current;
    const wanted = selectedPath === null ? null : `${selectedPath} ${sheetOpen}`;
    if (workspace === null || broughtRef.current === wanted) return;
    if (wanted !== null && geometry === null) return;
    broughtRef.current = wanted;
    if (geometry !== null) scrollToBox(workspace, geometry);
  }, [selectedPath, sheetOpen]);
  const onGeometry = useCallback(
    (geometry: SelectedGeometry | null) => {
      geometryRef.current = geometry;
      if (designing || designable) setSelectedGeometry(geometry);
      bringIntoView();
    },
    [designing, designable, bringIntoView],
  );
  useEffect(() => {
    const frame = requestAnimationFrame(bringIntoView);
    return () => cancelAnimationFrame(frame);
  }, [bringIntoView]);
  // A click drops a pin in pin mode and selects otherwise. The mode is read when the click lands,
  // so the frame's listeners never re-attach as it changes.
  const onFrameSelect = useCallback(
    (instancePath: string | null) => {
      const { canvasMode: mode, actions, outline: current } = store.getState();
      // Design and pins name what the author wrote: a click on a compiler's table or cell lands
      // on the authored block around it.
      const target =
        mode === "point" || instancePath === null || current === null
          ? instancePath
          : (nearestAuthored(current, instancePath)?.instancePath ?? instancePath);
      if (mode !== "pin") actions.select(target);
      else if (target !== null) actions.addPin(target);
    },
    [store],
  );
  const hiddenBlocks = useMemo(
    () => (designable && blocks !== null ? hiddenIn(blocks.roots) : undefined),
    [designable, blocks],
  );
  const fixture = doc?.channel === "email" ? doc.fixture : null;
  const renderRevision = render?.revision ?? null;
  // An instance path names a position, so after the email changes it can name another element.
  // A pin is drawn only on the render it was dropped on; the tray keeps listing it.
  const overlayPins = useMemo(
    () =>
      pins
        .filter((pin) => pin.fixture === fixture && pin.revision === renderRevision)
        .map((pin) => ({ number: pin.number, instancePath: pin.instancePath })),
    [pins, fixture, renderRevision],
  );

  const deviceWidth = previewDevice === "mobile" ? MOBILE_WIDTH : DESKTOP_WIDTH;
  /** The backdrop beside the email: the `px-10` below, or `px-3` on a phone. */
  const gutter = phone ? 12 : 40;
  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (workspace === null || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const available = Math.max(240, workspace.clientWidth - 2 * gutter);
      setFitScale(Math.min(1, Math.max(0.5, available / deviceWidth)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(workspace);
    return () => observer.disconnect();
  }, [deviceWidth, gutter]);
  const scale = canvasZoom === "fit" ? fitScale : canvasZoom / 100;
  const percent = scale * 100;
  // Gesture handlers read the zoom on screen at event time, so neither the frame's listeners
  // nor the window's are re-attached as the zoom moves.
  const percentRef = useRef(percent);
  useLayoutEffect(() => {
    percentRef.current = percent;
  }, [percent]);

  const onZoomGesture = useCallback(
    (gesture: ZoomGesture) => {
      const current = percentRef.current;
      if (gesture.kind === "wheel") setCanvasZoom(zoomFromWheel(current, gesture.deltaY));
      else if (gesture.direction === "in") setCanvasZoom(zoomInFrom(current));
      else if (gesture.direction === "out") setCanvasZoom(zoomOutFrom(current));
      else setCanvasZoom(100);
    },
    [setCanvasZoom],
  );

  // A pinch over the backdrop arrives as a wheel event with ctrlKey. React's wheel listener is
  // passive, so the page zoom can only be refused from a listener registered here.
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (workspace === null || !active) return;
    const onWheel = (event: WheelEvent) => {
      if (!isZoomWheel(event)) return;
      event.preventDefault();
      onZoomGesture({ kind: "wheel", deltaY: event.deltaY });
    };
    workspace.addEventListener("wheel", onWheel, { passive: false });
    return () => workspace.removeEventListener("wheel", onWheel);
  }, [active, onZoomGesture]);

  // Zoom chords anywhere in this editor zoom its canvas while the canvas is on screen. The editor
  // frame is an ancestor this pane does not render, so the hotkey's region ref is handed it here.
  // Chords typed inside the email arrive through the frame instead.
  const zoomChords = useHotkeys(
    ZOOM_HOTKEYS,
    (_, hotkey) => {
      const direction = zoomDirectionOf(hotkey);
      if (direction !== null) onZoomGesture({ kind: "key", direction });
    },
    {
      enabled: active,
      preventDefault: true,
      enableOnFormTags: true,
      enableOnContentEditable: true,
    },
  );
  useLayoutEffect(() => {
    zoomChords(workspaceRef.current?.closest<HTMLElement>("[data-samva-editor-theme]") ?? null);
    return () => {
      zoomChords(null);
    };
  }, [zoomChords]);

  const openContextMenu = useCallback(
    (input: {
      readonly instancePath: string | null;
      readonly clientX: number;
      readonly clientY: number;
    }) => {
      if (
        pointing ||
        store.getState().canvasMode === "pin" ||
        outline === null ||
        input.instancePath === null
      ) {
        setContextOpen(false);
        return;
      }
      const walk = [...outlineAncestry(outline, input.instancePath), input.instancePath]
        .toReversed()
        .flatMap((instancePath): AncestorEntry[] => {
          const entry = outline.index.get(instancePath);
          return entry === undefined
            ? []
            : [
                {
                  instancePath,
                  label: selectionLabel(entry),
                  generated: !entry.authored,
                },
              ];
        });
      if (walk.length === 0) {
        setContextOpen(false);
        return;
      }
      select(input.instancePath);
      setContextAncestors(walk);
      const { clientX, clientY } = input;
      setContextAnchor({
        getBoundingClientRect: () => DOMRect.fromRect({ x: clientX, y: clientY }),
      });
      queueMicrotask(() => setContextOpen(true));
    },
    [outline, pointing, select, store],
  );

  const onPageSelect = useCallback(
    (pagePath: string | null) => {
      if (pagePath === null) select(null);
      else selectFromPage(pagePath);
    },
    [select, selectFromPage],
  );
  // Prose is edited on the page, where the text reads as the reader sees it. Only text written in
  // Markdown can be changed this way, and only where the host lets the project be saved.
  const canEditPageText = useCallback(
    (pagePath: string) => {
      const {
        pageRender: page,
        render: email,
        editable,
        sourceEditable: sourceWritable,
        lifecycleCapability,
        doc: currentDoc,
      } = store.getState();
      // A page that is behind the email on screen would map its text onto the wrong origin.
      if (
        page === null ||
        email === null ||
        page.revision !== email.revision ||
        !editable ||
        !sourceWritable ||
        (currentDoc?.origin.kind !== "markdown" && lifecycleCapability?.status !== "ready")
      )
        return false;
      const emailPath = correspondingPath(page.selections, email.selections, pagePath);
      const entry = email.selections.find((item) => item.instancePath === emailPath);
      return (
        entry?.origins.some((origin) =>
          currentDoc?.origin.kind === "markdown"
            ? origin.fileName === currentDoc.origin.file
            : origin.fileName.endsWith(".md"),
        ) === true
      );
    },
    [store],
  );
  const onEditPageText = useCallback(
    (pagePath: string, text: string) => {
      const { pageRender: page, render: email } = store.getState();
      if (page === null || email === null || page.revision !== email.revision) return;
      const emailPath = correspondingPath(page.selections, email.selections, pagePath);
      if (emailPath === null) return;
      selectFromPage(pagePath);
      store.getState().actions.editMarkdownText(emailPath, text);
    },
    [selectFromPage, store],
  );
  const editingText = useRef<TextInPlace>(null);
  const onEditingPageText = useCallback((edit: TextInPlace | null) => {
    editingText.current = edit;
  }, []);
  const { hold } = useEditorStore((state) => state.actions);
  useEffect(
    () =>
      hold({
        dirty: () => editingText.current?.changed() === true,
        commit: () => editingText.current?.finish(),
      }),
    [hold],
  );
  // A text edit made on the page that could not be saved says so where the author is looking:
  // the page keeps the typed text, so without this Enter would read as saved.
  const pageSaveError = useEditorStore((state) => state.sourceEditError);
  const onWeb = previewTarget === "web";
  const pageFrame =
    pageRender !== null && pageError === null && render !== null ? (
      <PageFrame
        page={pageRender}
        selectedEmailPath={selection.kind === "element" ? selection.instancePath : null}
        emailSelections={render.selections}
        width={deviceWidth}
        epoch={previewEpoch}
        forceColorScheme={previewScheme ?? undefined}
        onSelect={onPageSelect}
        onZoomGesture={active ? onZoomGesture : undefined}
        canEditText={canEditPageText}
        onEditText={onEditPageText}
        onEditingText={onEditingPageText}
      />
    ) : null;

  // Compare shows the preview from before the staged edits, untouched by selection or pins.
  const emailFrame =
    beforeEdits !== null ? (
      <EmailFrame
        html={beforeEdits.html}
        width={deviceWidth}
        epoch={previewEpoch}
        forceColorScheme={previewScheme ?? undefined}
      />
    ) : render === null ? null : (
      <EmailFrame
        html={render.html}
        width={deviceWidth}
        epoch={previewEpoch}
        forceColorScheme={previewScheme ?? undefined}
        onSelect={onFrameSelect}
        onHover={setHovered}
        onZoomGesture={active ? onZoomGesture : undefined}
        onContextMenu={pointing ? undefined : openContextMenu}
        overlay={
          <SelectionOverlay
            renderRevision={render.revision}
            selected={canvasMode === "pin" ? null : selected}
            hovered={hovered}
            chip={!designing}
            label={selectedPart}
            onSelectedGeometry={onGeometry}
            pins={overlayPins}
            hidden={hiddenBlocks}
            onSelectHidden={onFrameSelect}
          />
        }
      />
    );

  const frame = onWeb ? pageFrame : emailFrame;
  const refused = render === null ? (doc?.generated ?? null) : null;
  // The toolbar for the element selected in Design, on the email being edited (not the page or
  // the preview from before the edits).
  const onEmail = !onWeb && beforeEdits === null;
  const toolbarSelection = designing && onEmail ? selected : null;
  const tooled = designable && !writing && !designing && onEmail && selected !== null && !sheetOpen;

  const children = (
    <>
      {/* Drawn while the document loads too: the shell opens on email, and the canvas below
          keeps its place when the document lands. */}
      {(doc === null || doc.channel === "email") && (
        <>
          {!designable ? (
            <EditorPreviewBar viewMenu={viewMenu} />
          ) : phone ? (
            <div className="relative z-10 h-0 shrink-0">
              <PreviewProgress />
            </div>
          ) : (
            <EditorCanvasBar percent={percent} />
          )}
          <PreviewNotice />
          <CaseNotice />
        </>
      )}
      {comparing && <ComparePane />}
      <div className={cn("flex min-h-0 min-w-0 flex-1", comparing && "hidden")}>
        <div
          data-canvas-mode={canvasMode}
          className="samva-editor-workspace relative flex min-h-0 min-w-0 flex-1 flex-col"
        >
          {canvasOverlays.length > 0 && (
            /*
          The slot is placement only, never chrome. A host status is a live
          component — it renders nothing most of the time and something during
          a wait — so a truthy element says nothing about whether there is
          anything to show. Drawing a pill and a spinner around it here pinned
          an empty, permanently spinning badge over the preview on every mount.
          Pointer events pass through: a wait names itself without taking the
          canvas away from the hands that are already working in it.
        */
            <div
              data-samva-canvas-status
              className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center"
            >
              {canvasOverlays.map((contribution) => (
                <Fragment key={contribution.id}>{contribution.render()}</Fragment>
              ))}
            </div>
          )}
          <div
            ref={workspaceRef}
            data-samva-canvas-viewport
            // Fit zoom reads this element's clientWidth; a stable gutter keeps that width
            // from moving when the zoomed email starts or stops overflowing.
            className={cn(
              "samva-editor-scroll relative flex-1 [scrollbar-gutter:stable] overflow-auto px-10 pt-4 pb-24 [overflow-anchor:none]",
              phone && "px-3 pt-3",
              // Room to scroll the end of the email above the pin tray.
              (pins.length > 0 || canvasMode === "pin") && "pb-64",
            )}
            onClick={selectDocument}
          >
            {doc === null ? (
              <div className="text-muted-foreground grid h-full place-items-center text-[12.5px]">
                Loading document…
              </div>
            ) : refused !== null ? (
              <div className="mx-auto max-w-xl" onClick={(event) => event.stopPropagation()}>
                <CaseRefusal shown={refused} />
              </div>
            ) : (
              <div
                className="mx-auto"
                style={{ width: deviceWidth * scale }}
                // Stop the workspace's deselect handler so clicks inside the column keep
                // their resolved selection (the envelope card and frame report their own
                // target); only the bare backdrop drops to document scope.
                onClick={(event) => event.stopPropagation()}
              >
                {/* The envelope is the editor's own, so it stays readable whatever the zoom. */}
                {!onWeb && <EnvelopeCard />}
                {onWeb && pageSaveError !== null && (
                  <p
                    role="alert"
                    data-testid="canvas.page-save-error"
                    className="bg-destructive/10 text-destructive mb-2 rounded-md px-3 py-2 text-xs"
                  >
                    {pageSaveError}
                  </p>
                )}
                <div
                  data-canvas-zoom={canvasZoom === "fit" ? "fit" : String(canvasZoom)}
                  style={{ width: deviceWidth, zoom: scale }}
                >
                  {frame === null ? (
                    onWeb ? (
                      <UnbuiltPage />
                    ) : (
                      <UnbuiltCanvas />
                    )
                  ) : pointing || onWeb ? (
                    frame
                  ) : (
                    <NodeContextMenu
                      ancestors={contextAncestors}
                      onSelect={select}
                      portalContainer={portalContainer}
                      anchor={contextAnchor ?? undefined}
                      open={contextOpen}
                      onOpenChange={(open) => setContextOpen(open && contextAncestors.length > 0)}
                    >
                      {frame}
                    </NodeContextMenu>
                  )}
                </div>
              </div>
            )}
            {phone && designable && !writing && selection.kind === "document" && frame !== null && (
              <p className="text-muted-foreground m-0 flex items-center justify-center gap-1.5 pt-5 text-[13px]">
                <Pen className="size-3.5" />
                Tap a block to edit it
              </p>
            )}
            {tooled && (
              <BlockTools geometry={selectedGeometry} viewport={workspaceRef} zoom={scale} />
            )}
            {toolbarSelection !== null && (
              <FloatingDesignToolbar
                selection={toolbarSelection}
                geometry={selectedGeometry}
                viewport={workspaceRef}
                zoom={scale}
              />
            )}
          </div>
          {beforeEdits !== null && (
            <div
              data-testid="canvas.compare-badge"
              className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center"
            >
              <span className="bg-popover text-popover-foreground ring-foreground/10 rounded-lg px-3 py-1 text-xs font-medium shadow-md ring-1">
                Before your edits
              </span>
            </div>
          )}
          {doc !== null && (pins.length > 0 || canvasMode === "pin") && (
            <div
              className={cn(
                "pointer-events-none absolute inset-x-0 z-20 flex flex-col items-center gap-2 px-3",
                // Above the Design bar, which is one row tall at any width.
                designing ? "bottom-16" : "bottom-15",
              )}
            >
              <EditorPinTray />
            </div>
          )}
          {/* What a phone's sheet leaves of the message is too little to float a control over. */}
          {doc !== null && !designable && !designing && !sheetOpen && (
            <EditorZoomControl percent={percent} />
          )}
          {doc !== null && designing && (
            // In Design the zoom and the staged edits share one bar under the email, in the
            // layout rather than over it, so neither covers the email.
            <div
              data-slot="editor-design-bar"
              className="border-border bg-background @container/design-bar flex h-11 shrink-0 items-center justify-between gap-2 border-t px-2"
            >
              {/* A narrow bar keeps Apply and the edit controls; zoom stays in pinch and ⌘/Ctrl. */}
              <EditorZoomControl
                percent={percent}
                className="static translate-x-0 rounded-none bg-transparent p-0 shadow-none ring-0 @max-[34rem]/design-bar:hidden"
              />
              <EditorDesignDock />
            </div>
          )}
        </div>
        {pointing && designing && (
          // Beside a docked chat the work pane has no inspector of its own, so Design brings the
          // selected element's properties next to the email while there is room for both.
          <div
            data-slot="editor-design-properties"
            data-testid="canvas.design-properties"
            className="border-border hidden w-[300px] shrink-0 border-l @min-[44rem]/work-pane:flex"
          >
            {sourceEditable ? <Inspector checks={false} /> : <ReadonlyInspector />}
          </div>
        )}
      </div>
    </>
  );
  return usePart<CanvasState>(
    "editor-canvas",
    { ...props },
    {
      state: {
        zoom: canvasZoom === "fit" ? "fit" : String(canvasZoom),
        device: previewDevice,
        target: previewTarget,
      },
      className: "flex min-h-0 min-w-0 flex-1 flex-col",
      props: { children },
    },
  );
}

/** The web page has not come back yet, or the host could not draw it; the email is unaffected. */
function UnbuiltPage() {
  return (
    <div
      data-testid="canvas.page-unbuilt"
      className="border-border bg-surface-inset text-foreground rounded-xl border border-dashed p-6 text-[12.5px]"
    >
      <p className="font-medium">No preview yet</p>
      <p className="text-muted-foreground mt-1">
        The web page isn't ready. Switch to Email to keep working.
      </p>
    </div>
  );
}

/**
 * The host has no render for this revision. That is a failure only when it also
 * reported something to fix: a document nothing has executed yet is waiting for
 * its first build, and telling its author to fix the source would be wrong.
 */
function UnbuiltCanvas() {
  const errors = useEditorStore(
    useShallow((state) => state.checks.filter((check) => check.severity === "error")),
  );
  const failed = errors.length > 0;
  return (
    <div
      data-testid="canvas.unbuilt"
      data-unbuilt-reason={failed ? "failed" : "not-built"}
      className="border-border bg-surface-inset text-foreground rounded-xl border border-dashed p-6 text-[12.5px]"
    >
      <p className="font-medium">{failed ? "No preview" : "No preview yet"}</p>
      <p className="text-muted-foreground mt-1">
        {failed
          ? "The current draft broke the preview. Fix the source and it will come back."
          : "Nothing has run this entry yet. The next pass puts the preview here."}
      </p>
      {failed && (
        <ul className="mt-4 space-y-2">
          {errors.map((check) => (
            <li key={check.id}>
              <CheckDetails check={check} actions={<CheckActions check={check} />} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The email canvas with its preview bar and zoom control, as a part. */
export { CanvasPane as EditorCanvas };
