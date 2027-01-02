import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { AddPart } from "./add-part";
import { Layers, SidebarLeft } from "./editor-icons";
import { useEmailDifferences } from "./email-differences";
import { usePart, type PartProps } from "./part";
import { FixtureSelect, PreviewProgress } from "./preview-bar";
import { focusRail, frameOf } from "./rail-focus";
import { RailToggle } from "./rail-toggle";
import { cn } from "./ui-classes";
import { useSectionEdits } from "./use-section-edits";
import { VersionPicker } from "./version-picker";
import { ViewMenu } from "./view-menu";

/** The state an `EditorCanvasBar` exposes. */
export interface CanvasBarState extends Record<string, unknown> {
  /** Blocks are in view beside the message. */
  readonly blocks: boolean;
}

/**
 * The row over a message that can be designed here: its blocks, other designs for it, and how it is
 * shown. Add block stands here only while Blocks, which has its own, is closed.
 */
export function EditorCanvasBar({
  percent,
  ...props
}: PartProps<"div", CanvasBarState> & {
  /** The size the message is drawn at. */
  readonly percent: number;
}) {
  const blocks = useEditorStore((state) => !state.leftCollapsed);
  const explores = useEditorStore((state) => state.designsCapability?.status === "ready");
  const writing = useEditorStore((state) => state.workspaceView === "write");
  const onWeb = useEditorStore((state) => state.pageAvailable && state.previewTarget === "web");
  const { toggleLeft, setExploring, showPanel } = useEditorStore((state) => state.actions);
  const edits = useSectionEdits();
  const differing = useEmailDifferences().length;
  return usePart<CanvasBarState>(
    "editor-canvas-bar",
    { role: "group", "aria-label": "Message view", "data-testid": "canvas-bar", ...props },
    {
      state: { blocks },
      className: cn(
        "bg-background @container/canvas-bar relative flex h-12 shrink-0 items-center gap-1 px-3",
      ),
      props: {
        children: (
          <>
            {!writing && (
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={blocks}
                data-testid="shell.show-left"
                data-rail-toggle="left"
                data-editor-control=""
                onClick={(event) => {
                  const frame = frameOf(event.currentTarget);
                  toggleLeft();
                  if (!blocks) focusRail(frame, "left", true);
                }}
                className="aria-expanded:bg-muted shrink-0"
              >
                <SidebarLeft />
                Blocks
              </Button>
            )}
            {!writing && !blocks && edits !== null && <AddPart edits={edits} look="bar" />}
            {explores && (
              <Button
                variant="ghost"
                size="sm"
                aria-label="Explore designs"
                data-testid="canvas-bar.explore"
                data-editor-control=""
                onClick={() => setExploring(true)}
                className="min-w-0 shrink"
              >
                <Layers />
                <span className="truncate @max-[30rem]/canvas-bar:hidden">Explore designs</span>
              </Button>
            )}
            <span className="min-w-0 flex-1" />
            <VersionPicker />
            {onWeb && differing > 0 && (
              <Button
                variant="outline"
                size="sm"
                data-testid="preview-bar.differences"
                data-editor-control=""
                onClick={() => showPanel("details")}
                className="text-muted-foreground shrink-0 @max-[34rem]/canvas-bar:hidden"
              >
                {differing} differ in email
              </Button>
            )}
            {/* Where there is no room for its name, the example is chosen from View. */}
            <span className="inline-flex min-w-0 @max-[40rem]/canvas-bar:hidden">
              <FixtureSelect testId="preview-bar.fixture" />
            </span>
            <ViewMenu percent={percent} />
            {!writing && <RailToggle side="right" />}
            <PreviewProgress />
          </>
        ),
      },
    },
  );
}
