import { inspectSourceElement, structuralReplacements } from "@samva/markup/edit";
import type { EmailElementSelection } from "@samva/markup/edit";
import { type ReactNode, type RefObject, useMemo, useRef } from "react";
import { useShallow } from "zustand/react/shallow";

import type { SelectedGeometry } from "../canvas/selection-overlay";
import { placeToolbar, type Size, type ToolbarPlacement } from "../canvas/toolbar-placement";
import { useCanvasPlace } from "../canvas/use-canvas-place";
import { cn } from "../lib/utils";
import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { Separator } from "../ui/separator";
import { ArrowUp, ChevronDown, ChevronUp, Duplicate, Trash } from "./editor-icons";
import { authoredAncestry, friendlyName, occurrenceNote } from "./friendly";
import { Tip } from "./ui";

type BlockOperation =
  | { readonly kind: "delete" }
  | { readonly kind: "duplicate" }
  | { readonly kind: "reorder"; readonly direction: "before" | "after" };

const TIP_SIDE = { right: "right", left: "left", above: "top", below: "bottom" } as const;

/**
 * The toolbar beside the element selected in Design: its name, a step out to the element around
 * it, and the block edits that need no form (move earlier or later, duplicate, delete). Each is
 * staged like an edit from the properties. Stacked (`vertical`), the name is the toolbar's
 * accessible name and the actions' tooltips open away from the email.
 */
export function DesignToolbar({
  selection,
  orientation = "horizontal",
  side = "above",
}: {
  readonly selection: EmailElementSelection;
  readonly orientation?: ToolbarPlacement["orientation"] | undefined;
  readonly side?: ToolbarPlacement["side"] | undefined;
}): ReactNode {
  const { entry, source, markdown, revision, rev, ready } = useEditorStore(
    useShallow((state) => ({
      // Block edits move whole elements; a Markdown document has none of its own.
      entry: state.doc?.origin.kind === "markdown" ? null : (state.doc?.origin.file ?? null),
      source:
        state.doc?.origin.kind === "markdown" ? null : (state.doc?.origin.authoredSource ?? null),
      markdown: state.doc?.origin.kind === "markdown",
      revision: state.render?.revision ?? null,
      rev: state.doc?.rev ?? null,
      ready:
        state.sourceEditable &&
        !state.conflict &&
        !state.lifecycleBusy &&
        !state.projectBusy &&
        !state.hostBusy &&
        state.pendingAuthoredSource === null,
    })),
  );
  const { applySourceEdit, select } = useEditorStore((state) => state.actions);
  const name = useEditorStore((state) =>
    [
      friendlyName(
        selection,
        state.doc?.origin.kind === "markdown" ? "" : (state.doc?.origin.authoredSource ?? ""),
      ),
      occurrenceNote(selection),
    ]
      .filter((part) => part !== undefined)
      .join(" "),
  );
  const origin = selection.origins[0];
  const target = useMemo(
    () =>
      origin === undefined || entry === null || source === null || origin.fileName !== entry
        ? null
        : inspectSourceElement(source, entry, origin),
    [origin, entry, source],
  );
  const outline = useEditorStore((state) => state.outline);
  // Out to the block the author wrote around it, past the compiler's tables and cells.
  const parent =
    outline === null
      ? undefined
      : authoredAncestry(outline, selection.instancePath).at(-1)?.instancePath;
  const available = ready && target !== null && source !== null && revision === rev;
  const run = (operation: BlockOperation, label: string) => {
    if (!available || revision === null) return;
    const edits = structuralReplacements(source, target, operation);
    if (edits !== null) applySourceEdit({ revision, source, edits, design: { label } });
  };
  const why = markdown
    ? "Edit the text from the properties; the layout is not edited here."
    : target === null && origin !== undefined && origin.fileName !== entry
      ? `Written in ${origin.fileName}. Edit it from the properties.`
      : undefined;
  const button = (input: {
    readonly label: string;
    readonly testId: string;
    readonly enabled: boolean;
    readonly onClick: () => void;
    readonly children: ReactNode;
  }) => (
    <Tip
      side={TIP_SIDE[side]}
      label={input.enabled || why === undefined ? input.label : `${input.label}. ${why}`}
    >
      {/* Focusable while disabled, so the tooltip still says why an action is unavailable. */}
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={input.label}
        data-testid={`design-toolbar.${input.testId}`}
        data-editor-control=""
        disabled={!input.enabled}
        focusableWhenDisabled
        className="hover:bg-white/15 hover:text-inherit data-disabled:opacity-40 data-disabled:hover:bg-transparent [&_svg:not([class*='size-'])]:size-3.5"
        onClick={input.onClick}
      >
        {input.children}
      </Button>
    </Tip>
  );
  const vertical = orientation === "vertical";
  return (
    <div
      role="toolbar"
      aria-label={vertical ? name : "Selected element"}
      aria-orientation={orientation}
      data-orientation={orientation}
      data-testid="design-toolbar"
      className={cn(
        // Dark on any email and in either theme, so it never reads as part of the email.
        "flex items-center gap-0.5 rounded-[9px] bg-(--editor-canvas-toolbar-bg) p-[3px] text-(--editor-canvas-toolbar-fg) shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14),0_0_0_1px_rgb(0_0_0/0.08),0_6px_18px_rgb(0_0_0/0.22)]",
        vertical && "flex-col",
      )}
    >
      {!vertical && (
        <>
          <span className="max-w-44 truncate px-1.5 text-[11.5px] font-medium">{name}</span>
          <Separator orientation="vertical" className="mx-0.5 h-3.5! self-center! bg-white/20" />
        </>
      )}
      {button({
        label: "Select the element around it",
        testId: "parent",
        enabled: parent !== undefined,
        onClick: () => {
          if (parent !== undefined) select(parent);
        },
        children: <ArrowUp />,
      })}
      {!markdown && (
        <>
          {button({
            label: "Move earlier",
            testId: "move-earlier",
            enabled: available && target.previous !== null,
            onClick: () => run({ kind: "reorder", direction: "before" }, "Move block earlier"),
            children: <ChevronUp />,
          })}
          {button({
            label: "Move later",
            testId: "move-later",
            enabled: available && target.next !== null,
            onClick: () => run({ kind: "reorder", direction: "after" }, "Move block later"),
            children: <ChevronDown />,
          })}
          {button({
            label: "Duplicate",
            testId: "duplicate",
            enabled: available && target.structural,
            onClick: () => run({ kind: "duplicate" }, "Duplicate block"),
            children: <Duplicate />,
          })}
          {button({
            label: "Delete",
            testId: "delete",
            enabled: available && target.structural,
            onClick: () => run({ kind: "delete" }, "Delete block"),
            children: <Trash />,
          })}
        </>
      )}
    </div>
  );
}

const sameLook = (one: ToolbarPlacement, other: ToolbarPlacement): boolean =>
  one.orientation === other.orientation && one.side === other.side;

/**
 * The Design toolbar in the canvas viewport, outside the email's frame, so it can sit in the
 * gutter beside the email and keeps the editor's own styling (`placeToolbar` owns where).
 */
export function FloatingDesignToolbar({
  selection,
  geometry,
  viewport,
  zoom,
}: {
  readonly selection: EmailElementSelection;
  /** The selected element's layout in the frame; null while it is not laid out. */
  readonly geometry: SelectedGeometry | null;
  /** The scrolling canvas viewport the toolbar is positioned in. */
  readonly viewport: RefObject<HTMLElement | null>;
  /** The canvas zoom; the frame's geometry is scaled by it on screen. */
  readonly zoom: number;
}): ReactNode {
  const toolbarRef = useRef<HTMLDivElement>(null);
  // Each orientation's size as last drawn. The thickness is one button in both, so the gutter
  // test is right before the stacked toolbar has ever been drawn.
  const sizes = useRef<Partial<Record<ToolbarPlacement["orientation"], Size>>>({});
  const placement = useCanvasPlace<ToolbarPlacement>({
    geometry,
    viewport,
    zoom,
    controls: toolbarRef,
    same: sameLook,
    place: (boxes, toolbar) => {
      const drawn = { width: toolbar.offsetWidth, height: toolbar.offsetHeight };
      const stacked = toolbar.querySelector('[data-orientation="vertical"]') !== null;
      sizes.current[stacked ? "vertical" : "horizontal"] = drawn;
      const thickness = stacked ? drawn.width : drawn.height;
      return placeToolbar({
        ...boxes,
        vertical: sizes.current.vertical ?? { width: thickness, height: thickness * 5 },
        horizontal: sizes.current.horizontal ?? { width: drawn.width, height: thickness },
      });
    },
  });
  const orientation = placement?.orientation ?? "horizontal";

  return (
    <div
      ref={toolbarRef}
      data-slot="editor-design-toolbar"
      data-side={placement?.side}
      className="absolute z-10"
      style={{
        top: placement?.top ?? 0,
        left: placement?.left ?? 0,
        visibility: placement === null ? "hidden" : undefined,
      }}
      // The viewport drops to document scope on a click; a click here is on the toolbar.
      onClick={(event) => event.stopPropagation()}
    >
      <DesignToolbar
        selection={selection}
        orientation={orientation}
        side={placement?.side ?? "above"}
      />
    </div>
  );
}
