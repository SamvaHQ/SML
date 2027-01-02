import { useEffect, useRef, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { EditorViewSwitch } from "../channels/workspace-ui";
import { cn } from "../lib/utils";
import { useEditorStore } from "../state/context";
import { barFolded, saveStatus, type EditorLayoutMode } from "../state/store";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Separator } from "../ui/separator";
import { useBarsAside } from "./assistant-room";
import { BrandChip, type EditorBrandSource } from "./brand-chip";
import { useAssistantPlacement } from "./contributions";
import { ChevronLeft, Download, Eye, MoreHorizontal, Redo, Undo } from "./editor-icons";
import { downloadEmailHtml } from "./export-html";
import { EditorPaneSwitch } from "./pane-switch";
import { usePart, type PartProps } from "./part";
import { FixtureSelect } from "./preview-bar";
import type { EditorBrand } from "./theme-brand";
import { Tip } from "./ui";
import { chipClass } from "./ui-classes";
import { useBarFit } from "./use-bar-fit";

/** The state an `EditorTopBar` exposes. */
export interface TopBarState extends Record<string, unknown> {
  /** The layout the editor frame's width resolved to. */
  readonly layout: EditorLayoutMode;
}

export interface TopBarActions {
  readonly leading?: ReactNode | undefined;
  readonly extraActions?: ReactNode | undefined;
  readonly onBack?: (() => void) | undefined;
  readonly onUndo?: (() => void) | undefined;
  readonly onRedo?: (() => void) | undefined;
  readonly canUndo?: boolean | undefined;
  readonly canRedo?: boolean | undefined;
  /** What each step would change, when it is not simply the open file. */
  readonly undoFile?: string | undefined;
  readonly redoFile?: string | undefined;
  readonly onPreview?: (() => void) | undefined;
  readonly onLifecycle?: (() => void) | undefined;
  /** Host-owned controls rendered beside the document name in place of the static channel badge. */
  readonly channelSwitcher?: ReactNode | undefined;
  /** Show an "Export HTML" button that downloads the rendered document, client-side. */
  readonly exportEnabled?: boolean | undefined;
  readonly onExport?: (() => void) | undefined;
  /** Allow the host to hide the metadata rename affordance when its writer has no metadata path. */
  readonly renameEnabled?: boolean | undefined;
  /** Host brand facts; the chip beside the document name shows the brand the theme imports. */
  readonly brand?: EditorBrandSource | undefined;
  /** Writes the chosen brand's import into the theme and saves a version. */
  readonly onUseBrand?: ((brand: EditorBrand) => Promise<void>) | undefined;
}

const stepLabel = (step: "Undo" | "Redo", file: string | undefined): string =>
  file === undefined ? step : `${step} the change to ${file}`;

function HistoryButton({
  label,
  testId,
  enabled,
  onStep,
  children,
}: {
  readonly label: string;
  readonly testId: string;
  readonly enabled: boolean;
  readonly onStep: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tip label={label}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        data-testid={testId}
        data-editor-control=""
        onClick={onStep}
        disabled={!enabled}
      >
        {children}
      </Button>
    </Tip>
  );
}

/** Whether the project on disk holds what the editor shows. */
function SaveNote() {
  const text = useEditorStore((state) => {
    if (state.projectBusy) return "Saving…";
    const status = saveStatus(state);
    if (status.kind === "failed") return "Not saved";
    return state.pendingAuthoredSource !== null ? "Saving…" : "Saved";
  });
  return (
    <span
      aria-live="polite"
      data-testid="topbar.save-note"
      className={cn(
        "text-muted-foreground px-1.5 text-xs",
        text === "Not saved" && "text-status-error",
      )}
    >
      {text}
    </span>
  );
}

export function TopBar({
  leading,
  extraActions,
  onBack,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  undoFile,
  redoFile,
  onPreview,
  onLifecycle,
  channelSwitcher,
  exportEnabled,
  onExport,
  renameEnabled = true,
  brand,
  onUseBrand,
  part,
}: TopBarActions & {
  /** The part's own props: `className`, `render` and attributes from the host. */
  readonly part?: PartProps<"header", TopBarState> | undefined;
}) {
  const {
    doc,
    render,
    pendingAuthoredSource,
    lifecycleCapability,
    editable,
    readonlyReason,
    renameActive,
    metadataError,
    layoutMode,
    savesToProject,
  } = useEditorStore(
    useShallow((state) => ({
      doc: state.doc,
      render: state.render,
      pendingAuthoredSource: state.pendingAuthoredSource,
      lifecycleCapability: state.lifecycleCapability,
      editable: state.editable,
      readonlyReason: state.readonlyReason,
      renameActive: state.renameActive,
      metadataError: state.metadataError,
      layoutMode: state.layoutMode,
      savesToProject: state.projectHistory !== null,
    })),
  );
  const { rename, setRenameActive, leave } = useEditorStore((state) => state.actions);
  const nameRef = useRef<HTMLSpanElement>(null);
  const name = doc?.name ?? "Untitled template";

  // Select the whole name when a rename starts (topbar rename button or a click).
  useEffect(() => {
    if (renameActive && nameRef.current) {
      nameRef.current.focus();
      const range = document.createRange();
      range.selectNodeContents(nameRef.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  }, [renameActive]);

  // Export ships the render on screen, so it waits for one that matches the
  // authored source the editor currently holds.
  const canExport =
    exportEnabled === true &&
    doc?.channel === "email" &&
    // A generated input is for looking at; what is exported is what an example shows.
    doc.generated === undefined &&
    render !== null &&
    pendingAuthoredSource === null;
  const compact = layoutMode === "compact" || layoutMode === "narrow";
  const iconOnly = useEditorStore(barFolded);
  const crowded = useEditorStore((state) => state.barCrowded);
  const fitTitle = useBarFit();
  // An email shows its fixture in the preview bar; the message channels have no preview bar.
  const messageChannel = doc !== null && doc.channel !== "email";
  // The shell opens on the email workspace before the document arrives, so the email chrome is
  // drawn from mount and the bar keeps its geometry when the document lands.
  const emailChrome = !messageChannel;
  const handleExport = () => {
    if (!canExport || doc === null || render === null) return;
    downloadEmailHtml(render.html, doc.name);
    onExport?.();
  };

  const docked = useAssistantPlacement() === "dock";
  const narrow = layoutMode === "narrow";
  // Export folds into a menu once the bar cannot hold it as a button; on a phone the rest joins it.
  const folded = compact;
  const menuHolds = narrow || (folded && exportEnabled === true);
  // Beside a docked chat an email's source is a tab of the work pane.
  const viewSwitch = !docked || messageChannel;
  const canPublish =
    lifecycleCapability?.status === "ready" && lifecycleCapability.api.publish !== undefined;
  const lifecycle =
    editable && lifecycleCapability !== undefined ? (
      <Tip
        label={
          lifecycleCapability.status === "locked"
            ? lifecycleCapability.upsell.reason
            : canPublish
              ? "Publish and view history"
              : "View saved versions"
        }
      >
        <Button
          variant={canPublish ? "default" : "ghost"}
          size="sm"
          onClick={onLifecycle}
          data-testid={canPublish ? "topbar.publish" : "topbar.history"}
          data-editor-control=""
        >
          {canPublish ? "Publish" : "Saved versions"}
        </Button>
      </Tip>
    ) : null;

  // Publish is the bar's primary action and ends it. Without it the versions are only a look back,
  // so they stand before the host's actions, whose primary one ends the bar instead.
  const actionsEnd = narrow || (lifecycle !== null && !canPublish);

  const aside = useBarsAside();
  return usePart<TopBarState>(
    "editor-top-bar",
    { ...part },
    {
      state: { layout: layoutMode },
      tag: "header",
      className: cn(
        "border-border bg-background z-30 flex h-12 min-w-0 shrink-0 items-center gap-2 border-b px-3",
        aside && "hidden",
      ),
      props: {
        children: (
          <>
            <div
              ref={fitTitle}
              data-slot="editor-top-bar-title"
              className="flex min-w-0 flex-1 items-center gap-1.5"
            >
              {leading !== undefined && <div className="shrink-0">{leading}</div>}
              {onBack !== undefined && (
                <>
                  <Tip label="Back to templates">
                    <Button
                      variant="ghost"
                      size={narrow || crowded ? "icon-sm" : "sm"}
                      onClick={() => leave(onBack)}
                      aria-label="Back to templates"
                      data-testid="topbar.back"
                      data-editor-control=""
                      className="text-muted-foreground"
                    >
                      <ChevronLeft />
                      {narrow || crowded ? null : "Templates"}
                    </Button>
                  </Tip>
                  {!narrow && <Separator orientation="vertical" className="mx-0.5 h-4!" />}
                </>
              )}
              <span
                ref={nameRef}
                data-testid="topbar.name"
                data-slot="editor-top-bar-name"
                contentEditable={editable && renameEnabled}
                suppressContentEditableWarning
                spellCheck={false}
                // The bar cuts a long name short, so the whole of it is here and in the menu.
                title={`${name}\n${
                  editable && renameEnabled
                    ? "Click to rename"
                    : (readonlyReason ?? "This template name is fixed.")
                }`}
                className={cn(
                  "min-w-0 truncate rounded-md px-1.5 py-1 text-sm font-medium whitespace-nowrap outline-none",
                  narrow ? "max-w-full" : "max-w-72 min-w-24",
                  "hover:bg-muted focus-visible:ring-ring/50 focus-visible:bg-background focus-visible:ring-3",
                )}
                onFocus={() => {
                  if (editable && renameEnabled) setRenameActive(true);
                }}
                onBlur={(event) => {
                  if (!editable || !renameEnabled) return;
                  setRenameActive(false);
                  rename(event.currentTarget.textContent ?? "");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                  if (event.key === "Escape") {
                    event.currentTarget.textContent = name;
                    event.currentTarget.blur();
                  }
                }}
              >
                {name}
              </span>
              {metadataError !== null && (
                <span role="alert" className="text-destructive truncate text-xs">
                  {metadataError}
                </span>
              )}
              {channelSwitcher === undefined ? (
                narrow ? null : (
                  <span data-slot="editor-top-bar-channel" className={cn(chipClass, "capitalize")}>
                    {doc?.channel ?? "email"}
                  </span>
                )
              ) : (
                <div
                  className={cn(
                    "min-w-0 shrink-0",
                    compact && "[&_[data-channel-button]]:px-1.5 [&_[data-channel-label]]:hidden",
                  )}
                >
                  {channelSwitcher}
                </div>
              )}
              {!editable && doc !== null && (
                <Badge
                  variant="secondary"
                  title={readonlyReason ?? "This template is read-only."}
                  data-testid="topbar.readonly-badge"
                >
                  Read-only
                </Badge>
              )}
              {brand !== undefined && emailChrome && !narrow && (
                <BrandChip source={brand} onUseBrand={onUseBrand} />
              )}
            </div>

            {viewSwitch && <EditorViewSwitch />}
            {docked && layoutMode !== "wide" && emailChrome && (
              <EditorPaneSwitch
                compact={narrow}
                className={narrow ? "shrink-0" : "w-56 shrink-0"}
              />
            )}

            <div
              data-slot="editor-top-bar-actions"
              className={cn("flex shrink-0 items-center justify-end gap-1", !folded && "flex-1")}
            >
              {savesToProject && !narrow && <SaveNote />}
              {!narrow && onUndo !== undefined && (
                <HistoryButton
                  label={stepLabel("Undo", undoFile)}
                  testId="topbar.undo"
                  enabled={canUndo}
                  onStep={onUndo}
                >
                  <Undo />
                </HistoryButton>
              )}
              {!narrow && onRedo !== undefined && (
                <HistoryButton
                  label={stepLabel("Redo", redoFile)}
                  testId="topbar.redo"
                  enabled={canRedo}
                  onStep={onRedo}
                >
                  <Redo />
                </HistoryButton>
              )}
              {/* A host's actions take the room they need; the example's name keeps enough to read. */}
              {!folded && messageChannel && (
                <FixtureSelect testId="topbar.fixture" className="min-w-26" />
              )}
              {!folded && <Separator orientation="vertical" className="mx-1 h-4!" />}
              {!narrow && (
                <Tip label="Preview template">
                  <Button
                    variant="ghost"
                    size={iconOnly ? "icon-sm" : "sm"}
                    aria-label="Preview template"
                    data-testid="topbar.preview"
                    data-editor-control=""
                    onClick={onPreview}
                  >
                    <Eye />
                    {iconOnly ? null : "Preview"}
                  </Button>
                </Tip>
              )}
              {!folded && exportEnabled === true && (
                <Tip
                  label={
                    canExport
                      ? "Export rendered HTML"
                      : doc?.generated === undefined
                        ? "Export waits for the latest render"
                        : "Show an example to export it"
                  }
                >
                  <Button
                    variant="ghost"
                    size={iconOnly ? "icon-sm" : "sm"}
                    aria-label="Export HTML"
                    data-testid="topbar.export"
                    data-editor-control=""
                    onClick={handleExport}
                    disabled={!canExport}
                  >
                    <Download />
                    {iconOnly ? null : "Export HTML"}
                  </Button>
                </Tip>
              )}
              {!actionsEnd && extraActions}
              {folded && messageChannel && (
                <FixtureSelect testId="topbar.fixture" iconOnly className="shrink-0" />
              )}
              {menuHolds && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="More actions"
                        data-testid="topbar.more"
                        data-editor-control=""
                      />
                    }
                  >
                    <MoreHorizontal />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    {narrow && (
                      <DropdownMenuGroup>
                        <DropdownMenuLabel
                          data-testid="topbar.full-name"
                          className="text-foreground text-sm break-words"
                        >
                          {name}
                        </DropdownMenuLabel>
                      </DropdownMenuGroup>
                    )}
                    {narrow && onUndo !== undefined && (
                      <DropdownMenuItem
                        data-testid="topbar.undo"
                        data-editor-control=""
                        disabled={!canUndo}
                        onClick={onUndo}
                      >
                        <Undo />
                        {stepLabel("Undo", undoFile)}
                      </DropdownMenuItem>
                    )}
                    {narrow && onRedo !== undefined && (
                      <DropdownMenuItem
                        data-testid="topbar.redo"
                        data-editor-control=""
                        disabled={!canRedo}
                        onClick={onRedo}
                      >
                        <Redo />
                        {stepLabel("Redo", redoFile)}
                      </DropdownMenuItem>
                    )}
                    {narrow && <DropdownMenuSeparator />}
                    {narrow && (
                      <DropdownMenuItem data-testid="topbar.preview" onClick={onPreview}>
                        <Eye />
                        Preview template
                      </DropdownMenuItem>
                    )}
                    {exportEnabled === true && (
                      <DropdownMenuItem
                        data-testid="topbar.export"
                        data-editor-control=""
                        disabled={!canExport}
                        onClick={handleExport}
                      >
                        <Download />
                        Export HTML
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {!canPublish && lifecycle}
              {actionsEnd && extraActions}
              {canPublish && lifecycle}
            </div>
          </>
        ),
      },
    },
  );
}
