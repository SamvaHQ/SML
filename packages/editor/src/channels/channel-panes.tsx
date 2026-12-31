import { useId, type ReactNode } from "react";

import { AssistantRail } from "../chrome/assistant-rail";
import { useAssistantPlacement } from "../chrome/contributions";
import { cn } from "../chrome/ui-classes";
import { useEditorStore } from "../state/context";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";

const PANE_NAMES = { edit: "Edit", preview: "Preview", assistant: "Assistant" } as const;
type Pane = keyof typeof PANE_NAMES;

/**
 * A form and what it makes, side by side, with the host's assistant at the right. Where they do
 * not fit, each is a tab. One tree draws both, so the assistant keeps its state as the frame turns.
 */
export function ChannelPanes({
  form,
  preview,
  formClassName,
}: {
  readonly form: ReactNode;
  readonly preview: ReactNode;
  /** The width the form takes beside the preview. */
  readonly formClassName: string;
}) {
  const layoutMode = useEditorStore((state) => state.layoutMode);
  const panelTab = useEditorStore((state) => state.panelTab);
  const { showPanel } = useEditorStore((state) => state.actions);
  const assisted = useAssistantPlacement() !== null;
  const tabbed = layoutMode === "narrow" || (layoutMode === "compact" && assisted);
  const panes: ReadonlyArray<Pane> = assisted
    ? ["edit", "preview", "assistant"]
    : ["edit", "preview"];
  const pane = panes.find((name) => name === panelTab) ?? "edit";
  const id = useId();
  const hidden = (name: Pane) => tabbed && pane !== name;
  /** A pane that stands beside the others is no tab's. */
  const paneProps = (name: Pane) => ({
    id: `${id}-${name}`,
    hidden: hidden(name),
    ...(tabbed ? { role: "tabpanel", "aria-labelledby": `${id}-${name}-tab` } : {}),
  });
  return (
    <Tabs
      value={pane}
      onValueChange={(next) => {
        const chosen = panes.find((name) => name === next);
        if (chosen !== undefined) showPanel(chosen);
      }}
      data-slot="editor-channel-panes"
      data-tabbed={tabbed || undefined}
      className={cn("min-h-0 min-w-0 flex-1 gap-0", tabbed ? "flex-col!" : "flex-row!")}
    >
      {tabbed && (
        <div className="border-border flex h-14 shrink-0 items-center border-b px-3">
          <TabsList className="h-10! w-full">
            {panes.map((name) => (
              <TabsTrigger
                key={name}
                value={name}
                id={`${id}-${name}-tab`}
                aria-controls={`${id}-${name}`}
                data-testid={`channel-panes.tab.${name}`}
                data-editor-control=""
                className="text-[13px]"
              >
                {PANE_NAMES[name]}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      )}
      <div
        key="edit"
        {...paneProps("edit")}
        className={cn(
          "samva-editor-scroll bg-background overflow-y-auto p-4",
          hidden("edit") && "hidden",
          tabbed ? "min-h-0 flex-1" : cn("border-border shrink-0 border-r", formClassName),
        )}
      >
        {form}
      </div>
      <main
        key="preview"
        {...paneProps("preview")}
        className={cn(
          "samva-editor-workspace samva-editor-scroll min-h-0 min-w-0 flex-1 overflow-auto",
          hidden("preview") && "hidden",
          tabbed ? "p-4" : "p-8",
        )}
      >
        {preview}
      </main>
      {assisted && (
        <div
          key="assistant"
          {...paneProps("assistant")}
          className={cn(
            "flex min-h-0",
            hidden("assistant") && "hidden",
            tabbed ? "min-w-0 flex-1" : "shrink-0",
          )}
        >
          <AssistantRail fill={tabbed} />
        </div>
      )}
    </Tabs>
  );
}
