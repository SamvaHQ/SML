import type { SelectedContent } from "@samva/editor/host";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { selectedElement, selectedWhatsApp, type SelectedMessagePart } from "./selected-content";
import { useThemePalette } from "./theme-tokens";
import { useEditBlock } from "./use-check";

const whatsappWords = (
  render: {
    readonly header?: { readonly text: string } | undefined;
    readonly body: string;
    readonly footer?: string | undefined;
    readonly buttons: ReadonlyArray<object>;
  } | null,
  part: SelectedMessagePart,
): string => {
  if (render === null) return "";
  if (part === "body") return render.body;
  if (part === "header") return render.header?.text ?? "";
  if (part === "footer") return render.footer ?? "";
  return render.buttons
    .flatMap((button) => ("text" in button && typeof button.text === "string" ? [button.text] : []))
    .join(", ");
};

/**
 * What is selected, in terms of the source a host edits. Null while nothing is, while the preview
 * is behind the files, and for a message whose words the host does not trace.
 */
export const useSelectedContent = (): SelectedContent | null => {
  const { doc, render, outline, parts, selection, part, saves, traced } = useEditorStore(
    useShallow((state) => ({
      doc: state.doc,
      render: state.render,
      outline: state.outline,
      parts: state.messageOutline,
      selection: state.selection,
      part: state.messagePart,
      saves:
        state.sectionsCapability?.status === "ready" &&
        state.sectionsCapability.api.save !== undefined,
      traced: state.projectHistory !== null,
    })),
  );
  const editable = useEditBlock() === null;
  const { fonts } = useThemePalette(doc?.origin.authoredSource ?? "");
  return useMemo(() => {
    const message = traced ? doc?.message : undefined;
    if (doc === null || message === undefined || message.trace.revision !== doc.rev) return null;
    const example = doc.fixture ?? "";
    const can = { editable, saves };
    if (doc.channel === "whatsapp")
      return part === null
        ? null
        : selectedWhatsApp({
            message,
            part,
            example,
            excerpt: whatsappWords(doc.render, part),
            can,
          });
    const selected =
      selection.kind === "element" ? outline?.index.get(selection.instancePath) : undefined;
    if (selected === undefined || outline === null || parts === null || render === null)
      return null;
    return render.revision === doc.rev
      ? selectedElement({
          message,
          selection: selected,
          outline,
          parts,
          html: render.html,
          example,
          fonts,
          can,
        })
      : null;
  }, [doc, render, outline, parts, selection, part, saves, traced, editable, fonts]);
};
