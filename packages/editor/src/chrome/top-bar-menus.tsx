import { useRef, type RefObject } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { describeChecks } from "../state/derive";
import { saveStatus, type EditorState, type SaveStatus } from "../state/store";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { useContributions, type EditorMenuItem } from "./contributions";
import { Bookmark, CheckList, ChevronDown, Clock, Code, Eye, Pen } from "./editor-icons";
import { ViewItems } from "./view-menu";

/** The rows a host adds to a menu. */
function HostItems({ items }: { readonly items: ReadonlyArray<EditorMenuItem> }) {
  return items.map(({ id, label, onSelect, href, disabled }) => (
    <DropdownMenuItem
      key={id}
      data-testid={`menu.${id}`}
      data-editor-control=""
      disabled={disabled}
      {...(onSelect === undefined ? {} : { onClick: onSelect })}
      {...(href === undefined
        ? {}
        : // oxlint-disable-next-line jsx-a11y/anchor-has-content -- The menu item gives the link its words.
          { render: <a href={href} /> })}
    >
      {label}
    </DropdownMenuItem>
  ));
}

/** The host's rows of More, for a message that is not designed here. */
export function MoreHostItems() {
  return <HostItems items={useContributions("menu.more")} />;
}

/** What can be done with the template by its name. */
export function NameMenu({
  name,
  onRename,
  onVersions,
}: {
  /** The name on the bar, which is edited in place. */
  readonly name: RefObject<HTMLElement | null>;
  readonly onRename?: (() => void) | undefined;
  readonly onVersions?: (() => void) | undefined;
}) {
  const items = useContributions("menu.name");
  const renaming = useRef(false);
  if (onRename === undefined && onVersions === undefined && items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Template menu"
            data-testid="topbar.name-menu"
            data-editor-control=""
            className="text-muted-foreground -ml-1 shrink-0"
          />
        }
      >
        <ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-52"
        finalFocus={() => {
          if (!renaming.current) return true;
          renaming.current = false;
          return name.current;
        }}
      >
        {onRename !== undefined && (
          <DropdownMenuItem
            data-testid="topbar.rename"
            data-editor-control=""
            onClick={() => {
              renaming.current = true;
              onRename();
            }}
          >
            <Pen />
            Rename
          </DropdownMenuItem>
        )}
        {onVersions !== undefined && (
          <DropdownMenuItem
            data-testid="topbar.history"
            data-editor-control=""
            onClick={onVersions}
          >
            <Clock />
            Saved versions
          </DropdownMenuItem>
        )}
        {items.length > 0 && (onRename !== undefined || onVersions !== undefined) && (
          <DropdownMenuSeparator />
        )}
        <HostItems items={items} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What saving a version is called while there is one to save, or the editor cannot tell yet. */
const VERSION_ACTION: Readonly<Partial<Record<SaveStatus["kind"], string>>> = {
  loading: "Save version",
  checking: "Checking…",
  unsaved: "Save version",
  saving: "Saving version…",
  failed: "Save version",
};
const saveReason = (state: EditorState): string | undefined => {
  const status = saveStatus(state);
  return status.kind === "failed" ? status.reason : undefined;
};
const savedNumber = (state: EditorState): number | undefined => {
  const status = saveStatus(state);
  return status.kind === "saved" ? status.number : undefined;
};

/** What More holds for a message that is designed here, over the actions the bar has no room for. */
export function DesignMoreItems() {
  const { phone, source, checks, versioned, status, reason, number } = useEditorStore(
    useShallow((state) => ({
      phone: state.layoutMode === "phone",
      source: state.workspaceView === "source",
      checks: state.checks,
      versioned: state.versionsCapability?.status === "ready",
      status: saveStatus(state).kind,
      reason: saveReason(state),
      number: savedNumber(state),
    })),
  );
  const { setWorkspaceView, showPanel, saveVersion } = useEditorStore((state) => state.actions);
  const items = useContributions("menu.more");
  const { text } = describeChecks(checks);
  return (
    <>
      {phone && versioned && (
        <DropdownMenuItem
          data-testid="topbar.save-version"
          data-editor-control=""
          disabled={status !== "unsaved" && status !== "failed"}
          onClick={() => void saveVersion().catch(() => {})}
        >
          <Bookmark />
          <span className="flex min-w-0 flex-col">
            {VERSION_ACTION[status] ??
              (number === undefined ? "Saved as a version" : `Saved as version ${number}`)}
            {reason !== undefined && (
              <span className="text-status-error text-xs">Couldn't save: {reason}</span>
            )}
          </span>
        </DropdownMenuItem>
      )}
      {phone && !source && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger data-testid="topbar.view" data-editor-control="">
            <Eye />
            View
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-56">
            <ViewItems />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      <DropdownMenuItem
        data-testid="topbar.details"
        data-editor-control=""
        onClick={() => {
          if (source) setWorkspaceView("visual");
          showPanel("details");
        }}
      >
        <CheckList />
        <span className="flex-1 whitespace-nowrap">Message details</span>
        <span className="text-muted-foreground min-w-0 truncate text-xs">{text}</span>
      </DropdownMenuItem>
      <DropdownMenuItem
        data-testid="topbar.source"
        data-editor-control=""
        onClick={() => setWorkspaceView(source ? "visual" : "source")}
      >
        <Code />
        {source ? "Close the source" : "Source"}
      </DropdownMenuItem>
      {items.length > 0 && <DropdownMenuSeparator />}
      <HostItems items={items} />
    </>
  );
}
