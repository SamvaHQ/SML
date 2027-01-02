import { useRef, useState } from "react";

import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import {
  ButtonCursor,
  ChatBubble,
  DividerY,
  Heading1,
  Image,
  Paragraph,
  Plus,
  TextColumns,
} from "./editor-icons";
import { IMAGE_TYPES } from "./image-files";
import { cn } from "./ui-classes";
import { isOwn, usePlaceForPart, type PlainBlock, type SectionEdits } from "./use-section-edits";

const PARTS: ReadonlyArray<{
  readonly kind: PlainBlock | "image";
  readonly label: string;
  readonly Icon: typeof Plus;
}> = [
  { kind: "heading", label: "Heading", Icon: Heading1 },
  { kind: "text", label: "Text", Icon: Paragraph },
  { kind: "image", label: "Image…", Icon: Image },
  { kind: "button", label: "Button", Icon: ButtonCursor },
  { kind: "note", label: "Note", Icon: ChatBubble },
  { kind: "columns", label: "Two columns", Icon: TextColumns },
  { kind: "divider", label: "Divider", Icon: DividerY },
];

/** Start a new block after the selected one, or the first block of a message that has none. */
export function AddPart({
  edits,
  label = "Add block",
  testId = "add-part",
  look = "wide",
  atEnd = false,
}: {
  readonly edits: SectionEdits;
  readonly label?: string | undefined;
  readonly testId?: string | undefined;
  /** As wide as what it stands under, a button under a text or in a bar, or only its sign. */
  readonly look?: "wide" | "end" | "bar" | "icon" | undefined;
  /** Add under the last block, whichever is selected. */
  readonly atEnd?: boolean | undefined;
}) {
  const selected = usePlaceForPart(edits);
  const after = atEnd ? edits.blocks.roots.filter(isOwn).at(-1) : selected;
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { blocked, busy, takesFiles } = edits;
  return (
    <div className={look === "wide" ? "grid gap-1.5" : "relative inline-flex shrink-0"}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant={look === "wide" || look === "end" ? "outline" : "ghost"}
              size={look === "icon" ? "icon-sm" : "sm"}
              aria-label={look === "icon" ? label : undefined}
              disabled={blocked !== null || busy}
              focusableWhenDisabled
              data-testid={testId}
              data-editor-control=""
              className={cn("data-disabled:opacity-50", look === "wide" && "w-full")}
            />
          }
        >
          <Plus />
          {look !== "icon" && label}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-44">
          {PARTS.filter(({ kind }) => kind !== "image" || takesFiles).map(
            ({ kind, label: name, Icon }) => (
              <DropdownMenuItem
                key={kind}
                data-testid={`${testId}.${kind}`}
                data-editor-control=""
                onClick={() => {
                  setProblem(null);
                  if (kind === "image") input.current?.click();
                  else edits.add(kind, after);
                }}
              >
                <Icon />
                {name}
              </DropdownMenuItem>
            ),
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={input}
        type="file"
        accept={IMAGE_TYPES}
        hidden
        data-testid={`${testId}.file`}
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = "";
          if (chosen === undefined) return;
          void edits.addImage(chosen, after).then((result) => {
            if (result === null)
              setProblem(
                `${chosen.name} could not be read as an image. Choose a PNG, JPEG, GIF or WebP.`,
              );
          });
        }}
      />
      {problem !== null && (
        <p
          role="alert"
          className={cn(
            "text-status-error text-xs",
            look !== "wide" &&
              "border-border bg-popover absolute top-full left-0 z-30 mt-1 w-56 rounded-lg border p-2 shadow-md",
          )}
        >
          {problem}
        </p>
      )}
    </div>
  );
}
