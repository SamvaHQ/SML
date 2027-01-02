import { useEditorStore } from "../state/context";
import { hostPanel } from "../state/store";
import { useAssistantPlacement, useContributions } from "./contributions";
import { usePart } from "./part";
import { PanelHeader } from "./side-panel";
import { cn, SHEET_HEIGHT } from "./ui-classes";
import { useOpened } from "./use-opened";

/**
 * A host's surface where there is no panel beside the message to hold it: over the form of an SMS or
 * WhatsApp message, the source, or the work pane of a docked assistant.
 */
export function HostPanelOver() {
  const docked = useAssistantPlacement() === "dock";
  // An email's own panel has the host's surfaces among its others.
  const held = useEditorStore(
    (state) =>
      !docked &&
      state.workspaceView !== "source" &&
      (state.doc === null || state.doc.channel === "email"),
  );
  const tab = useEditorStore((state) => (state.rightCollapsed ? null : state.panelTab));
  const phone = useEditorStore((state) => state.layoutMode === "phone");
  const { closePanel } = useEditorStore((state) => state.actions);
  const panels = useContributions("panel");
  const shown = held ? undefined : panels.find(({ id }) => hostPanel(id) === tab);
  const name = shown?.id;
  const opened = useOpened(name);
  return usePart(
    "editor-host-panel",
    {},
    {
      state: { sheet: phone, open: shown !== undefined },
      tag: "aside",
      className: cn(
        "bg-background border-border absolute z-40 flex flex-col overflow-hidden shadow-[var(--shadow-floating)]",
        phone
          ? "inset-x-0 bottom-0 rounded-t-2xl border-t"
          : "inset-y-0 right-0 w-[min(400px,100%)] border-l",
        shown === undefined && "hidden",
      ),
      props: {
        "aria-label": shown?.label,
        "data-editor-rail": held ? undefined : "right",
        style: phone ? { height: SHEET_HEIGHT } : undefined,
        children: held
          ? null
          : panels
              .filter(({ id }) => opened.has(id))
              .map((panel) => (
                <section
                  key={panel.id}
                  aria-label={panel.label}
                  hidden={panel.id !== name}
                  data-testid={`host-panel.${panel.id}`}
                  className={cn("flex min-h-0 flex-1 flex-col", panel.id !== name && "hidden")}
                >
                  <PanelHeader
                    sheet
                    title={panel.label}
                    icon={
                      <span aria-hidden className="flex shrink-0 [&_svg]:size-4">
                        {panel.icon}
                      </span>
                    }
                    onClose={closePanel}
                  />
                  <div className="samva-editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
                    {panel.render({ close: closePanel })}
                  </div>
                </section>
              )),
      },
    },
  );
}
