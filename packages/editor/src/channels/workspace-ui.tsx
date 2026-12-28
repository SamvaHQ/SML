import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";
import { smsSegmentInfo } from "@samva/markup/render";
import type { ReactNode } from "react";

import { Code, Eye } from "../chrome/editor-icons";
import { usePart, type PartProps } from "../chrome/part";
import { useShellChrome } from "../chrome/shell-context";
import { cn, segmentedGroupClass, segmentedItemClass } from "../chrome/ui-classes";
import { useEditorStore } from "../state/context";
import { workspacePanelId, workspaceTabId } from "./workspace-tabs";

export type WorkspaceView = "visual" | "source";

const TAB_CLASS = cn(segmentedItemClass, "px-3 text-[13px] capitalize");

const VIEWS = [
  { view: "visual", Icon: Eye },
  { view: "source", Icon: Code },
] as const;

/**
 * The Visual and Source switch, in the top bar. Rendered as the tabs pattern: a `tablist` of `tab`s
 * announcing `aria-selected`, each controlling the {@link WorkspacePanel} below. Their IDs share
 * the editor's own `idBase`, so two embedded editors on one page never cross-reference. A host that
 * lays out its own top bar places this part in it.
 */
export function EditorViewSwitch(props: PartProps<"div", ViewSwitchState>) {
  const { idBase } = useShellChrome();
  const value = useEditorStore((state) => state.workspaceView);
  const narrow = useEditorStore((state) => state.layoutMode === "narrow");
  const { setWorkspaceView } = useEditorStore((state) => state.actions);
  return usePart<ViewSwitchState>(
    "editor-workspace-view",
    { ...props },
    {
      state: { view: value },
      className: "inline-flex shrink-0",
      props: {
        children: (
          <ToggleGroup
            role="tablist"
            aria-label="Workspace view"
            value={[value]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === "visual" || next === "source") setWorkspaceView(next);
            }}
            className={cn(segmentedGroupClass, "flex h-8 items-center")}
          >
            {VIEWS.map(({ view, Icon }) => (
              <Toggle
                key={view}
                id={workspaceTabId(idBase, view)}
                type="button"
                role="tab"
                aria-selected={value === view}
                aria-controls={workspacePanelId(idBase)}
                aria-pressed={undefined}
                aria-label={narrow ? view : undefined}
                value={view}
                data-testid={`workspace.tab.${view}`}
                data-editor-control=""
                className={cn(
                  TAB_CLASS,
                  narrow && "px-2 [&_svg]:size-4",
                  "aria-selected:bg-background aria-selected:text-foreground aria-selected:shadow-sm dark:aria-selected:border-input dark:aria-selected:bg-input/30",
                )}
              >
                {narrow ? <Icon /> : view}
              </Toggle>
            ))}
          </ToggleGroup>
        ),
      },
    },
  );
}

/** The state an `EditorViewSwitch` exposes. */
export interface ViewSwitchState extends Record<string, unknown> {
  readonly view: WorkspaceView;
}

/** The view the switch shows: the message and its controls, or its source. */
export function WorkspacePanel({ children }: { readonly children: ReactNode }) {
  const { idBase } = useShellChrome();
  const view = useEditorStore((state) => state.workspaceView);
  return (
    <div
      role="tabpanel"
      id={workspacePanelId(idBase)}
      aria-labelledby={workspaceTabId(idBase, view)}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {children}
    </div>
  );
}

export function Field({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <label className="grid gap-1.5 text-[12.5px]">
      <span className="text-foreground font-medium">{label}</span>
      {children}
    </label>
  );
}

export function LockedRegion({ summary }: { readonly summary: string }) {
  return (
    <div className="border-border bg-surface-inset rounded-lg border border-dashed px-3 py-2">
      <p className="text-foreground truncate font-mono text-[11.5px]">{summary}</p>
      <p className="text-muted-foreground mt-0.5 text-[11px]">
        Locked structure. Preserved as is. Edit it in Source.
      </p>
    </div>
  );
}

/** Locked source, such as an expression or a comment, shown inline, where a full {@link LockedRegion} would crowd the row. */
export function LockedChip({ summary }: { readonly summary: string }) {
  return (
    <span
      title="Locked. Edit it in Source."
      data-testid="channel-workspace.locked-chip"
      className="border-border bg-surface-inset text-muted-foreground inline-flex max-w-full shrink-0 truncate rounded-md border border-dashed px-1.5 py-0.5 font-mono text-[11.5px]"
    >
      {summary}
    </span>
  );
}

export function Diagnostics({
  diagnostics,
}: {
  readonly diagnostics: ReadonlyArray<Pick<EmailDiagnostic, "code" | "message">>;
}) {
  if (diagnostics.length === 0) return null;
  return (
    <ul className="grid gap-2">
      {diagnostics.map((diagnostic, index) => (
        <li
          key={`${diagnostic.code}-${index}`}
          className="border-status-error/30 bg-status-error/5 text-status-error rounded-lg border px-3 py-2 text-[12px]"
        >
          {diagnostic.message}
        </li>
      ))}
    </ul>
  );
}

/** The input fields a channel body reads. */
export function VariableList({ variables }: { readonly variables: ReadonlyArray<string> }) {
  if (variables.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {variables.map((variable) => (
        <span
          key={variable}
          className="border-border-subtle bg-surface-inset rounded-full border px-2 py-0.5 font-mono text-[11px]"
        >
          {variable}
        </span>
      ))}
    </div>
  );
}

/** The encoding, length and segment count of a rendered SMS. */
export function SmsCounter({
  text,
  className,
}: {
  readonly text: string;
  readonly className?: string | undefined;
}) {
  const info = smsSegmentInfo(text);
  return (
    <p data-testid="sms-counter" className={cn("text-muted-foreground", className)}>
      {info.encoding.toUpperCase()} · {info.characterCount} character
      {info.characterCount === 1 ? "" : "s"} · {info.segmentCount} segment
      {info.segmentCount === 1 ? "" : "s"}
    </p>
  );
}

/** A refused form edit, with the reason. */
export function EditRefusal({ reason }: { readonly reason: string | null }) {
  if (reason === null) return null;
  return (
    <p
      role="alert"
      data-testid="channel-workspace.edit-refusal"
      className="border-status-error/30 bg-status-error/5 text-status-error rounded-lg border px-3 py-2 text-[12px]"
    >
      {reason}
    </p>
  );
}
