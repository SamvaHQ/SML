import type { SectionRole } from "@samva/markup/edit";
import { createElement, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import {
  ButtonCursor,
  CheckList,
  ChevronRight,
  Envelope,
  Files,
  Frame,
  GridLayoutRows,
  Grip,
  Heading1,
  Image,
  Paragraph,
  Rule,
  TextColumns,
} from "./editor-icons";
import { outlineAncestry } from "./email-outline";
import type { EditorIcon } from "./icon-set";
import { blockNote, type MessageBlock, type MessageBlocks } from "./message-blocks";
import { MoveControls } from "./section-moves";
import { cn } from "./ui-classes";
import { isOwn, useSelectedBlocks, type SectionEdits } from "./use-section-edits";
import { useSectionMoves, type SectionMoves } from "./use-section-moves";
import { useThumbnail } from "./use-thumbnail";

const ROLE_ICONS: Readonly<Record<SectionRole, EditorIcon>> = {
  headline: Heading1,
  heading: Heading1,
  text: Paragraph,
  artwork: Image,
  details: GridLayoutRows,
  action: ButtonCursor,
  list: CheckList,
  divider: Rule,
  group: Frame,
  columns: TextColumns,
  footer: Files,
  component: Files,
  other: Frame,
};

/** The blocks that say what they are by what they hold, so they open at first. */
const opensFirst = ({ role }: MessageBlock): boolean => role === "columns" || role === "group";

/** The picture of a block: a small copy of an artwork, or the sign of what it is. */
export function BlockSign({
  block,
  selected = false,
}: {
  readonly block: MessageBlock;
  readonly selected?: boolean | undefined;
}) {
  const thumbnail = useThumbnail(block);
  return thumbnail === undefined ? (
    createElement(ROLE_ICONS[block.role], {
      className: cn("size-4 shrink-0", selected ? "text-foreground" : "text-muted-foreground"),
    })
  ) : (
    <img
      src={thumbnail}
      alt=""
      className="border-border-subtle size-8 shrink-0 rounded-md border object-cover"
    />
  );
}

function BlockRow({
  block,
  depth,
  current,
  moves,
}: {
  readonly block: MessageBlock;
  readonly depth: number;
  /** The row that stands for what is selected. */
  readonly current: string | null;
  readonly moves: SectionMoves | null;
}) {
  const turned = useEditorStore((state) => state.collapsedLayers.has(block.instancePath));
  const { select, toggleLayerExpand, setHovered } = useEditorStore((state) => state.actions);
  const own = isOwn(block) ? block : undefined;
  const selected = current === block.instancePath;
  const opens = block.children.length > 0;
  const open = opens && turned !== opensFirst(block);
  return (
    <li>
      <div
        data-slot="editor-block"
        data-role={block.role}
        data-owner={block.owner}
        data-show={block.show === "both" ? undefined : block.show}
        data-selected={selected || undefined}
        style={{ paddingLeft: depth * 14 + 2 }}
        onMouseEnter={() => setHovered(block.instancePath)}
        onMouseLeave={() => setHovered(null)}
        {...(own === undefined ? {} : moves?.dropOn(own))}
        className={cn(
          "group/row relative flex min-h-12 items-center gap-0.5 rounded-lg pr-1 transition-colors",
          selected ? "bg-muted" : "hover:bg-muted/60",
          "data-[drop=before]:before:bg-primary data-[drop=before]:before:absolute data-[drop=before]:before:inset-x-0 data-[drop=before]:before:-top-px data-[drop=before]:before:h-0.5",
          "data-[drop=after]:after:bg-primary data-[drop=after]:after:absolute data-[drop=after]:after:inset-x-0 data-[drop=after]:after:-bottom-px data-[drop=after]:after:h-0.5",
        )}
      >
        {own === undefined || moves === null ? (
          <span aria-hidden className="w-4 shrink-0" />
        ) : (
          <Grip aria-hidden className="text-muted-foreground/60 size-4 shrink-0 cursor-grab" />
        )}
        <Button
          variant="ghost"
          size="sm"
          aria-current={selected || undefined}
          data-testid={`outline.part.${block.instancePath}`}
          data-outline-row=""
          data-editor-control=""
          title={block.label}
          onClick={() => select(block.instancePath)}
          className="h-auto min-h-12 min-w-0 flex-1 justify-start gap-2.5 rounded-lg px-1.5 py-1.5 text-left hover:bg-transparent active:translate-y-0! dark:hover:bg-transparent"
        >
          <BlockSign block={block} selected={selected} />
          <span className="grid min-w-0 flex-1">
            <span className="truncate text-[13px] leading-5 font-medium">{block.label}</span>
            <span className="text-muted-foreground truncate text-[11.5px] leading-4 font-normal">
              {blockNote(block)}
            </span>
          </span>
        </Button>
        {own !== undefined && moves !== null && <MoveControls block={own} moves={moves} />}
        {opens && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-expanded={open}
            aria-label={`${open ? "Collapse" : "Expand"} ${block.label}`}
            data-testid="outline.toggle"
            data-editor-control=""
            onClick={() => toggleLayerExpand(block.instancePath)}
            className={cn("text-muted-foreground shrink-0", open && "rotate-90")}
          >
            <ChevronRight />
          </Button>
        )}
      </div>
      {open && (
        <ul className="m-0 list-none p-0">
          {block.children.map((child) => (
            <BlockRow
              key={child.instancePath}
              block={child}
              depth={depth + 1}
              current={current}
              moves={moves}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** The listed row nearest to what is selected, which can be something inside a closed block. */
const useCurrentRow = (blocks: MessageBlocks): string | null => {
  const around = useSelectedBlocks();
  const { selected, outline, turned } = useEditorStore(
    useShallow((state) => ({
      selected: state.selection.kind === "element" ? state.selection.instancePath : null,
      outline: state.outline,
      turned: state.collapsedLayers,
    })),
  );
  return useMemo(() => {
    if (selected === null || outline === null) return null;
    const holds = new Set([
      selected,
      ...outlineAncestry(outline, selected),
      ...around.map(({ instancePath }) => instancePath),
    ]);
    const find = (among: ReadonlyArray<MessageBlock>): string | null => {
      const found = among.find(({ instancePath }) => holds.has(instancePath));
      if (found !== undefined) {
        const open = turned.has(found.instancePath) !== opensFirst(found);
        return (open ? find(found.children) : null) ?? found.instancePath;
      }
      return null;
    };
    return find(blocks.roots);
  }, [blocks, around, selected, outline, turned]);
};

/** The blocks of a message, in the order a reader meets them. */
export function BlocksPane({
  blocks,
  edits,
}: {
  readonly blocks: MessageBlocks;
  readonly edits: SectionEdits | null;
}) {
  const moves = useSectionMoves(edits);
  const current = useCurrentRow(blocks);
  return blocks.roots.length === 0 ? (
    <p className="text-muted-foreground px-2 py-3 text-xs">
      Nothing here yet. Add the first block to start writing.
    </p>
  ) : (
    <ul aria-label="Message" className="m-0 grid list-none gap-0.5 p-0">
      {blocks.roots.map((block) => (
        <BlockRow
          key={block.instancePath}
          block={block}
          depth={0}
          current={current}
          moves={moves}
        />
      ))}
    </ul>
  );
}

/** The subject and preview text, which an inbox shows before the message. */
export function InboxRow() {
  const selected = useEditorStore((state) => state.selection.kind === "envelope");
  const { selectEnvelope } = useEditorStore((state) => state.actions);
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-current={selected || undefined}
      data-testid="outline.inbox"
      data-outline-row=""
      data-editor-control=""
      onClick={selectEnvelope}
      className={cn(
        "h-9 w-full justify-start gap-2.5 rounded-lg px-2.5 text-[13px] font-normal",
        selected && "bg-muted",
      )}
    >
      <Envelope
        className={cn("size-4 shrink-0", selected ? "text-foreground" : "text-muted-foreground")}
      />
      Inbox details
    </Button>
  );
}
