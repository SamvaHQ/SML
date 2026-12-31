import type { MessageSource } from "@samva/editor/host";
import { attributeEdit, type SourceReplacement } from "@samva/markup/edit";
import { useState } from "react";

import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { canCrop, croppedImage, pathFrom, type CropFocus, type CropShape } from "./image-files";
import { elementAt, type AuthoredElement } from "./message-parts";
import { scopeOf, type MessageValue } from "./message-values";
import { Segmented } from "./ui";

const RATIO: Readonly<Record<CropShape, string>> = { banner: "3 / 1", square: "1 / 1" };
const POSITION: Readonly<Record<CropFocus, string>> = {
  start: "0% 0%",
  center: "50% 50%",
  end: "100% 100%",
};

/** The size a crop is written with: as wide as the picture was, and as high as its new shape. */
const resized = (
  { source, file, start }: AuthoredElement,
  size: { readonly width: number; readonly height: number },
): ReadonlyArray<readonly ["width" | "height", string | null]> => {
  const written = new Map(
    elementAt(source, file, start)?.properties.flatMap(({ name, kind, value }) =>
      kind === "literal" ? [[name, value] as const] : [],
    ),
  );
  const width = written.get("width");
  if (width === undefined || !written.has("height")) return [];
  // A width in percent has no height to go with it, so the picture's own shape decides.
  return /^\d+$/.test(width)
    ? [["height", `${Math.max(1, Math.round((Number(width) * size.height) / size.width))}`]]
    : [["height", null]];
};

/**
 * Crop the image a part shows. The crop is a new file beside the picture, written with the change
 * that points at it, so the picture and every other message that shows it stay as they are.
 */
export function ImageCrop({
  message,
  element,
  readdress,
  file,
  shown,
  blocked,
}: {
  readonly message: MessageSource;
  /** The picture whose address is written on it. */
  readonly element: AuthoredElement;
  readonly readdress: NonNullable<MessageValue["readdress"]>;
  readonly file: string;
  readonly shown: string;
  readonly blocked: boolean;
}) {
  const takesFiles = useEditorStore((state) => state.projectAddsFiles);
  const { applyProjectEdit } = useEditorStore((state) => state.actions);
  const [shape, setShape] = useState<CropShape | "original">("original");
  const [focus, setFocus] = useState<CropFocus>("center");
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!takesFiles || !canCrop(file)) return null;

  const crop = async (wanted: CropShape) => {
    setWorking(true);
    setProblem(null);
    const made = await croppedImage(file, shown, wanted, focus);
    if (made === null) {
      setWorking(false);
      return setProblem("This image can’t be cropped here. Choose a cropped copy of it instead.");
    }
    const { source, file: written } = element;
    const address = readdress(pathFrom(written, made.file));
    if (address === null) {
      setWorking(false);
      return setProblem("The address of this image is not written here. Change it in the source.");
    }
    const replacements: SourceReplacement[] = [address];
    for (const [name, value] of resized(element, made.size)) {
      const edit = attributeEdit(source, written, element, name, value);
      if (edit.ok) replacements.push(...edit.edits);
    }
    const result = await applyProjectEdit({
      template: message.template,
      revision: message.trace.revision,
      file: written,
      replacements: replacements.toSorted((left, right) => left.start - right.start),
      adds: [{ file: made.file, content: made.content }],
    });
    setWorking(false);
    if (result.ok) setShape("original");
    else setProblem(result.diagnostics[0]?.message ?? "This image could not be cropped.");
  };
  return (
    <div className="grid gap-2 pt-1" data-slot="editor-image-crop">
      <span className="text-xs">Crop</span>
      <Segmented
        ariaLabel="Crop"
        testId="image-crop"
        size="sm"
        className="w-full [&>*]:flex-1"
        value={shape}
        onChange={setShape}
        options={[
          { value: "original", label: "As it is", testId: "image-crop.original" },
          { value: "banner", label: "Banner", testId: "image-crop.banner" },
          { value: "square", label: "Square", testId: "image-crop.square" },
        ]}
      />
      {shape !== "original" && (
        <>
          <img
            src={shown}
            alt="How the crop will look"
            style={{ aspectRatio: RATIO[shape], objectPosition: POSITION[focus] }}
            className="border-border w-full rounded-md border object-cover"
          />
          <Segmented
            ariaLabel="Part to keep"
            testId="image-crop.focus"
            size="sm"
            className="w-full [&>*]:flex-1"
            value={focus}
            onChange={setFocus}
            options={[
              { value: "start", label: "Start", testId: "image-crop.start" },
              { value: "center", label: "Middle", testId: "image-crop.center" },
              { value: "end", label: "End", testId: "image-crop.end" },
            ]}
          />
          <p data-testid="image-crop.scope" className="text-muted-foreground text-xs">
            {scopeOf(message, element.file, "written")}
          </p>
          <Button
            size="sm"
            data-testid="image-crop.apply"
            data-editor-control=""
            disabled={blocked || working}
            onClick={() => void crop(shape)}
            className="justify-self-start"
          >
            {working ? "Cropping…" : "Crop image"}
          </Button>
        </>
      )}
      {problem !== null && (
        <p role="alert" className="text-status-error text-xs">
          {problem}
        </p>
      )}
    </div>
  );
}
