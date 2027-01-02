import { useEffect, useRef, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { EditorViewSwitch } from "../channels/workspace-ui";
import { cn } from "../lib/utils";
import { useEditorStore } from "../state/context";
import {
  barFolded,
  isDesignable,
  saveNote,
  type EditorLayoutMode,
  type SaveNote as Note,
} from "../state/store";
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
import { useAssistantPlacement, useContributions } from "./contributions";
import { Check, ChevronLeft, Download, Eye, MoreHorizontal, Redo, Undo } from "./editor-icons";
import { downloadEmailHtml } from "./export-html";
import { EditorPaneSwitch } from "./pane-switch";
import { usePart, type PartProps } from "./part";
import { FixtureSelect } from "./preview-bar";
import type { EditorBrand } from "./theme-brand";
import { DesignMoreItems, MoreHostItems, NameMenu } from "./top-bar-menus";
import { Tip } from "./ui";
import { chipClass } from "./ui-classes";
import { useBarFit } from "./use-bar-fit";
import { useCompareFocus } from "./use-compare-focus";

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
        // The last step taken leaves the keyboard where it is.
        disabled={!enabled}
        focusableWhenDisabled
        className="data-disabled:opacity-50"
      >
        {children}
      </Button>
    </Tip>
  );
}

/** Whether what the editor shows is kept: as a draft, as a version, or not at all yet. */
function SaveNote() {
  const note = useEditorStore(useShallow(saveNote));
  const { phone, short, below } = useEditorStore(
    useShallow((state) => ({
      phone: state.layoutMode === "phone",
      short: state.barCrowded,
      // The status bar reads the version out, so this does not say it a second time.
      below: state.versionsCapability?.status === "ready" && state.layoutMode !== "phone",
    })),
  );
  const text = note === null ? "" : noteText(note);
  const failed = note?.kind === "failed";
  return (
    <span
      aria-live={below ? undefined : "polite"}
      data-testid="topbar.save-note"
      data-save-note={note?.kind}
      title={failed ? note.reason : undefined}
      className={cn(
        "text-muted-foreground flex shrink-0 items-center gap-1 px-1 text-xs whitespace-nowrap",
        failed && "text-status-error",
        // A phone's bar has room for it only when there is something to do about it.
        phone && !failed && "sr-only",
      )}
    >
      {(note?.kind === "version" || (note?.kind === "draft" && !note.versioned)) && (
        <Check className="size-3.5" />
      )}
      <span className={cn(short && !failed && "sr-only")}>{text}</span>
      {failed && <span className="sr-only">: {note.reason}</span>}
    </span>
  );
}

/** A draft is called that only where there are versions to tell it from. */
const noteText = (note: Note): string => {
  switch (note.kind) {
    case "saving":
      return note.version ? "Saving version…" : "Saving…";
    case "held":
      return "Unsaved edit";
    case "draft":
      return note.versioned ? "Draft saved" : "Saved";
    case "version":
      return note.number === undefined ? "Version saved" : `Version ${note.number} saved`;
    case "failed":
      return note.version ? "Version not saved" : "Not saved";
  }
};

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
    designable,
    view,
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
      designable: isDesignable(state),
      view: state.workspaceView,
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
  const compact = layoutMode === "narrow" || layoutMode === "phone";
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
  const phone = layoutMode === "phone";
  /** An email that is designed and written here keeps what is not about either in its menus. */
  const designs = designable && !docked;
  // Export folds into a menu once the bar cannot hold it as a button; on a phone the rest joins it.
  const folded = compact;
  const hostItems = useContributions("menu.more").length > 0;
  const menuHolds = phone || designs || hostItems || (folded && exportEnabled === true);
  // Beside a docked chat an email's source is a tab of the work pane, and a phone moves between
  // designing and writing from the foot of the message.
  const viewSwitch = (!docked || messageChannel) && !(designs && phone && view !== "source");
  const canPublish =
    lifecycleCapability?.status === "ready" && lifecycleCapability.api.publish !== undefined;
  const lifecycle =
    editable && lifecycleCapability !== undefined && (canPublish || !designs) ? (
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
  const actionsEnd = phone || (lifecycle !== null && !canPublish);

  // A phone's View is in here.
  const moreTrigger = useCompareFocus(phone);
  const more = menuHolds ? (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            ref={moreTrigger}
            size="icon-sm"
            aria-label="More actions"
            data-testid="topbar.more"
            data-editor-control=""
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {phone && (
          <DropdownMenuGroup>
            <DropdownMenuLabel
              data-testid="topbar.full-name"
              className="text-foreground text-sm break-words"
            >
              {name}
            </DropdownMenuLabel>
          </DropdownMenuGroup>
        )}
        {phone && !designs && onUndo !== undefined && (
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
        {phone && onRedo !== undefined && (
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
        {phone && <DropdownMenuSeparator />}
        {phone && !designs && (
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
        {designs ? <DesignMoreItems /> : <MoreHostItems />}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;

  const aside = useBarsAside();
  return usePart<TopBarState>(
    "editor-top-bar",
    { ...part },
    {
      state: { layout: layoutMode },
      tag: "header",
      className: cn(
        "border-border bg-background @container/top-bar z-30 flex h-12 min-w-0 shrink-0 items-center gap-2 border-b px-3",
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
                      size={phone || crowded ? "icon-sm" : "sm"}
                      onClick={() => leave(onBack)}
                      aria-label="Back to templates"
                      data-testid="topbar.back"
                      data-editor-control=""
                      className="text-muted-foreground"
                    >
                      <ChevronLeft />
                      {phone || crowded ? null : "Templates"}
                    </Button>
                  </Tip>
                  {!phone && <Separator orientation="vertical" className="mx-0.5 h-4!" />}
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
                  phone ? "max-w-full" : "max-w-72 min-w-24",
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
              {designs && (
                <NameMenu
                  name={nameRef}
                  onRename={editable && renameEnabled ? () => setRenameActive(true) : undefined}
                  onVersions={
                    editable && lifecycleCapability !== undefined && !canPublish
                      ? onLifecycle
                      : undefined
                  }
                />
              )}
              {savesToProject && <SaveNote />}
              {metadataError !== null && (
                <span role="alert" className="text-destructive truncate text-xs">
                  {metadataError}
                </span>
              )}
              {channelSwitcher === undefined ? (
                phone || designs ? null : (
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
              {brand !== undefined && emailChrome && !phone && (
                <BrandChip source={brand} onUseBrand={onUseBrand} />
              )}
            </div>

            {viewSwitch && <EditorViewSwitch />}
            {docked && layoutMode !== "wide" && emailChrome && (
              <EditorPaneSwitch compact={phone} className={phone ? "shrink-0" : "w-56 shrink-0"} />
            )}

            <div
              data-slot="editor-top-bar-actions"
              className={cn("flex shrink-0 items-center justify-end gap-1", !folded && "flex-1")}
            >
              {(!phone || designs) && onUndo !== undefined && (
                <HistoryButton
                  label={stepLabel("Undo", undoFile)}
                  testId="topbar.undo"
                  enabled={canUndo}
                  onStep={onUndo}
                >
                  <Undo />
                </HistoryButton>
              )}
              {!phone && onRedo !== undefined && (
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
              {(!phone || designs) && (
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
              {!folded && !designs && exportEnabled === true && (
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
                <FixtureSelect testId="topbar.fixture" iconOnly="narrow" className="shrink-0" />
              )}
              {!designs && more}
              {!canPublish && lifecycle}
              {actionsEnd && extraActions}
              {canPublish && lifecycle}
              {/* Beside what ends the bar, where the host's own primary action stands. */}
              {designs && more}
            </div>
          </>
        ),
      },
    },
  );
}
