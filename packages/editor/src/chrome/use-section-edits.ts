import type { AddedFile, MessageSource, ProjectEditResult } from "@samva/editor/host";
import {
  blockMarkup,
  imageMarkup,
  insertBeside,
  moveBeside,
  structuralReplacements,
  type BlockKind,
  type SourceRange,
  type SourceReplacement,
} from "@samva/markup/edit";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { imageFile, pathFrom } from "./image-files";
import { elementAt, sectionOf, sectionsOf, type MessageSection } from "./message-parts";
import { useEditBlock } from "./use-check";

// Changes to the parts a message is made of. Each is an exact change to the message's own file and
// one step of the project's history, and the part it touched is selected once the message shows it.

/** The parts that need nothing but their markup. */
export type PlainBlock = Exclude<BlockKind, "image">;

export interface SectionEdits {
  readonly message: MessageSource;
  /** What the message writes itself, in reading order. */
  readonly sections: ReadonlyArray<MessageSection>;
  /** Why nothing can be changed right now. */
  readonly blocked: string | null;
  /** Another change is on its way, so the next one waits for it. */
  readonly busy: boolean;
  /** New files may come with an edit, so an image can be added. */
  readonly takesFiles: boolean;
  readonly move: (
    section: SourceRange,
    beside: SourceRange,
    side: "before" | "after",
  ) => Promise<ProjectEditResult | null>;
  readonly duplicate: (section: SourceRange) => void;
  readonly remove: (section: SourceRange) => void;
  readonly add: (kind: PlainBlock, after: SourceRange) => void;
  readonly addImage: (chosen: File, after: SourceRange) => Promise<ProjectEditResult | null>;
}

/** The section before another in reading order, or the one after it. */
export const neighbour = (
  sections: ReadonlyArray<MessageSection>,
  section: SourceRange,
  direction: "up" | "down",
): MessageSection | undefined =>
  direction === "up"
    ? sections.findLast(({ end }) => end <= section.start)
    : sections.find(({ start }) => start >= section.end);

/** Null for a message that cannot be edited part by part. */
export const useSectionEdits = (): SectionEdits | null => {
  const { message, outline, takesFiles } = useEditorStore(
    useShallow((state) => ({
      message:
        state.projectHistory !== null && state.doc?.channel === "email"
          ? state.doc.message
          : undefined,
      outline: state.messageOutline,
      takesFiles: state.projectAddsFiles,
    })),
  );
  const { applyProjectEdit } = useEditorStore((state) => state.actions);
  const busy = useEditorStore((state) => state.projectBusy);
  const block = useEditBlock();
  return useMemo(() => {
    const source = message?.files[message.trace.entry];
    if (message === undefined || outline === null || source === undefined) return null;
    const { template, trace } = message;
    const file = trace.entry;
    const make = (
      replacements: ReadonlyArray<SourceReplacement> | null,
      from: number,
      adds?: ReadonlyArray<AddedFile>,
    ): Promise<ProjectEditResult | null> =>
      replacements === null || replacements.length === 0
        ? Promise.resolve(null)
        : applyProjectEdit(
            {
              template,
              revision: trace.revision,
              file,
              replacements,
              ...(adds === undefined ? {} : { adds }),
            },
            undefined,
            { file, from },
          );
    const restructure = (section: SourceRange, kind: "duplicate" | "delete") => {
      const target = elementAt(source, file, section.start);
      void make(
        target === null ? null : structuralReplacements(source, target, { kind }),
        kind === "duplicate" ? section.end : section.start,
      );
    };
    return {
      message,
      sections: sectionsOf(message, outline),
      blocked: block,
      busy,
      takesFiles,
      move: (section, beside, side) => {
        const edits = moveBeside(source, section, beside, side);
        const taken = (edits ?? []).find(({ after }) => after === "");
        const to = side === "after" ? beside.end : beside.start;
        const shift = taken !== undefined && taken.end <= to ? taken.end - taken.start : 0;
        return make(edits, to - shift);
      },
      duplicate: (section) => restructure(section, "duplicate"),
      remove: (section) => restructure(section, "delete"),
      add: (kind, after) =>
        void make(insertBeside(source, after, "after", blockMarkup(kind)), after.end),
      addImage: async (chosen, after) => {
        const image = await imageFile(chosen);
        if (image === null) return null;
        const markup = imageMarkup({
          src: pathFrom(file, image.file),
          alt: image.alt,
          ...image.size,
        });
        return make(insertBeside(source, after, "after", markup), after.end, [
          { file: image.file, content: image.content },
        ]);
      },
    };
  }, [message, outline, takesFiles, block, busy, applyProjectEdit]);
};

/** Where a new part goes: after the selected one, or at the end of the message. */
export const usePlaceForPart = (edits: SectionEdits): SourceRange | undefined => {
  const selected = useEditorStore((state) =>
    state.selection.kind === "element"
      ? state.outline?.index.get(state.selection.instancePath)
      : undefined,
  );
  return (
    (selected === undefined ? undefined : sectionOf(edits.message, selected)) ??
    edits.sections.at(-1)
  );
};
