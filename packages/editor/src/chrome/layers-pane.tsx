import { createElement, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { ChevronRight } from "./editor-icons";
import { selectionTextExcerpt } from "./email-outline";
import { authoredTree, friendlyName, type AuthoredNode } from "./friendly";
import { iconForLayer } from "./icons";
import { cn } from "./ui-classes";

// ---------------------------------------------------------------------------
// Layers — the blocks and elements the author wrote, by the names they wrote them with
// (`Section`, `Button`) or a plain word (`Heading`, `Text`, `Image`), with a short excerpt.
// The tables, rows and cells the compiler renders them into are left out; the compiler marks
// which rendered element each authored element is. Selecting a row selects that element.
// ---------------------------------------------------------------------------

/**
 * A short sample of the element's text. Clients that need a second copy of a control (Outlook's
 * button) render the same words twice, so a repeat is dropped.
 */
const layerExcerpt = (selection: AuthoredNode["selection"], html: string): string | undefined => {
  const text = selectionTextExcerpt(selection, html)
    ?.replace(/\u200b|\u00ad|\u034f/g, "")
    .trim();
  if (text === undefined || text === "") return undefined;
  const half = text.length / 2;
  const first = text.slice(0, Math.floor(half)).trim();
  return first !== "" && text.slice(Math.ceil(half)).trim().startsWith(first.slice(0, 12))
    ? first
    : text;
};

function TreeRow({ node, depth }: { node: AuthoredNode; depth: number }) {
  const { selectedPath, collapsedLayers, authoredSource, html } = useEditorStore(
    useShallow((state) => ({
      selectedPath: state.selection.kind === "element" ? state.selection.instancePath : null,
      collapsedLayers: state.collapsedLayers,
      authoredSource: state.doc?.origin.authoredSource ?? "",
      html: state.render?.html ?? "",
    })),
  );
  const { select, toggleLayerExpand, setHovered } = useEditorStore((state) => state.actions);
  const hasChildren = node.children.length > 0;
  const open = !collapsedLayers.has(node.instancePath);
  const selected = selectedPath === node.instancePath;
  const { selection } = node;
  const name = friendlyName(selection, authoredSource);
  // A loop's copies are one layer: it names how many there are, and selects the first.
  const repeat = node.copies > 1 ? `×${node.copies}` : undefined;
  const excerpt = hasChildren && open ? undefined : layerExcerpt(selection, html);

  return (
    <li>
      <div
        className="group relative"
        style={{ paddingLeft: depth * 12 }}
        onMouseEnter={() => setHovered(node.instancePath)}
        onMouseLeave={() => setHovered(null)}
      >
        <div
          data-slot="editor-layer"
          data-selected={selected || undefined}
          className={cn(
            "flex h-[30px] w-full items-center gap-1.5 rounded-md pr-2 pl-1 text-left transition-colors",
            selected ? "bg-muted text-foreground" : "text-foreground hover:bg-muted/60",
          )}
        >
          {hasChildren ? (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-expanded={open}
              data-testid="left-rail.layer.toggle"
              aria-label={`${open ? "Collapse" : "Expand"} ${name}`}
              className={cn(
                "text-muted-foreground size-5 shrink-0 transition-transform hover:bg-transparent",
                open && "rotate-90",
              )}
              onClick={(event) => {
                event.stopPropagation();
                toggleLayerExpand(node.instancePath);
              }}
            >
              <ChevronRight className="size-3" />
            </Button>
          ) : (
            <span aria-hidden className="size-5 shrink-0" />
          )}
          <Button
            variant="ghost"
            size="sm"
            data-layer-instance-path={node.instancePath}
            data-layer-name={name}
            data-testid={`layers.node.${node.instancePath}`}
            onClick={() => select(node.instancePath)}
            className="h-full min-w-0 flex-1 justify-start gap-2 rounded-md px-1 text-left font-normal hover:bg-transparent dark:hover:bg-transparent"
          >
            {createElement(iconForLayer(name, selection.tag), {
              className: cn(
                "size-[15px] shrink-0",
                selected ? "text-foreground" : "text-muted-foreground",
              ),
            })}
            <span className="shrink-0 text-[12.5px] font-medium">{name}</span>
            {excerpt !== undefined && (
              <span className="text-muted-foreground min-w-0 flex-1 truncate text-[12px]">
                {excerpt}
              </span>
            )}
            {repeat !== undefined && (
              <span className="text-muted-foreground ml-auto shrink-0 text-[11px] tabular-nums">
                {repeat}
              </span>
            )}
          </Button>
        </div>
      </div>
      {hasChildren && open && (
        <ul className="m-0 list-none p-0">
          {node.children.map((child) => (
            <TreeRow key={child.instancePath} node={child} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function LayersPane() {
  const outline = useEditorStore((state) => state.outline);
  const roots = useMemo(() => (outline === null ? [] : authoredTree(outline)), [outline]);
  if (outline === null) {
    return (
      <div className="text-placeholder px-3 py-8 text-center text-xs">
        There is no preview yet, so there are no layers to show.
      </div>
    );
  }
  // The Email itself is the document scope; its blocks are the first level.
  const top = roots.length === 1 && roots[0]?.selection.tag === "html" ? roots[0].children : roots;
  return (
    <ul className="m-0 list-none p-0">
      {top.map((root) => (
        <TreeRow key={root.instancePath} node={root} depth={0} />
      ))}
    </ul>
  );
}
