import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";
import { smsSegmentInfo } from "@samva/markup/render";
import type { ReactNode } from "react";

import { useAssistantPlacement } from "../chrome/contributions";
import { Code, Eye, Frame, Pen } from "../chrome/editor-icons";
import { usePart, type PartProps } from "../chrome/part";
import { useShellChrome } from "../chrome/shell-context";
import { cn, segmentedGroupClass, segmentedItemClass } from "../chrome/ui-classes";
import { useEditorStore } from "../state/context";
import { isDesignable, type WorkspaceView } from "../state/store";
import { workspacePanelId, workspaceTabId } from "./workspace-tabs";

const TAB_CLASS = cn(segmentedItemClass, "px-3 text-[13px]");

const VISUAL = { view: "visual", label: "Visual", Icon: Eye } as const;
const DESIGN = { view: "visual", label: "Design", Icon: Frame } as const;
const WRITE = { view: "write", label: "Write", Icon: Pen } as const;
const SOURCE = { view: "source", label: "Source", Icon: Code } as const;

/** What there is to switch between. Source is opened from More where a message is designed. */
const useViews = () => {
  const docked = useAssistantPlacement() === "dock";
  return useEditorStore((state) =>
    docked || !isDesignable(state)
      ? FORM_VIEWS
      : state.workspaceView === "source"
        ? OPEN_SOURCE_VIEWS
        : DESIGN_VIEWS,
  );
};
const FORM_VIEWS = [VISUAL, SOURCE];
const DESIGN_VIEWS = [DESIGN, WRITE];
const OPEN_SOURCE_VIEWS = [DESIGN, WRITE, SOURCE];

/**
 * The switch between designing and writing an email, or between any other message and its source, in
 * the top bar. Rendered as the tabs pattern: a `tablist` of `tab`s
 * announcing `aria-selected`, each controlling the {@link WorkspacePanel} below. Their IDs share
 * the editor's own `idBase`, so two embedded editors on one page never cross-reference. A host that
 * lays out its own top bar places this part in it.
 */
export function EditorViewSwitch(props: PartProps<"div", ViewSwitchState>) {
  const { idBase } = useShellChrome();
  const value = useEditorStore((state) => state.workspaceView);
  const phone = useEditorStore((state) => state.layoutMode === "phone");
  const views = useViews();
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
              const next = views.find(({ view }) => view === values[0]);
              if (next !== undefined) setWorkspaceView(next.view);
            }}
            className={cn(segmentedGroupClass, "flex h-8 items-center")}
          >
            {views.map(({ view, label, Icon }) => (
              <Toggle
                key={view}
                id={workspaceTabId(idBase, view)}
                type="button"
                role="tab"
                aria-selected={value === view}
                aria-controls={workspacePanelId(idBase)}
                aria-pressed={undefined}
                aria-label={phone ? label : undefined}
                value={view}
                data-testid={`workspace.tab.${view}`}
                data-editor-control=""
                className={cn(
                  TAB_CLASS,
                  phone && "px-2 [&_svg]:size-4",
                  "aria-selected:bg-background aria-selected:text-foreground aria-selected:shadow-sm dark:aria-selected:border-input dark:aria-selected:bg-input/30",
                )}
              >
                {phone ? <Icon /> : label}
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
  const docked = useAssistantPlacement() === "dock";
  // A phone moves between designing and writing from the foot of the message, not by tabs.
  const tabbed = useEditorStore(
    (state) =>
      docked ||
      state.layoutMode !== "phone" ||
      !isDesignable(state) ||
      state.workspaceView === "source",
  );
  return (
    <div
      id={workspacePanelId(idBase)}
      {...(tabbed
        ? { role: "tabpanel", "aria-labelledby": workspaceTabId(idBase, view) }
        : { role: "region", "aria-label": view === "write" ? "Write" : "Design" })}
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
