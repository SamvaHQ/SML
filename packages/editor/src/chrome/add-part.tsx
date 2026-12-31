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
} from "./editor-icons";
import { IMAGE_TYPES } from "./image-files";
import { usePlaceForPart, type PlainBlock, type SectionEdits } from "./use-section-edits";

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
  { kind: "divider", label: "Divider", Icon: DividerY },
];

/** Start a new part of the message after the selected one. */
export function AddPart({
  edits,
  label = "Add section",
  testId = "add-part",
}: {
  readonly edits: SectionEdits;
  readonly label?: string | undefined;
  readonly testId?: string | undefined;
}) {
  const after = usePlaceForPart(edits);
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { blocked, busy, takesFiles } = edits;
  if (after === undefined) return null;
  return (
    <div className="mt-2 grid gap-1.5">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="sm"
              disabled={blocked !== null || busy}
              focusableWhenDisabled
              data-testid={testId}
              data-editor-control=""
              className="w-full data-disabled:opacity-50"
            />
          }
        >
          <Plus />
          {label}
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
        <p role="alert" className="text-status-error text-xs">
          {problem}
        </p>
      )}
    </div>
  );
}
