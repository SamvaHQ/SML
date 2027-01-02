import { useEditorStore } from "../state/context";
import type { MessageBlock } from "./message-blocks";

/** The address the preview loads an artwork from. */
export const useThumbnail = (block: MessageBlock): string | undefined =>
  useEditorStore((state) => {
    if (block.role !== "artwork") return undefined;
    const shown = state.outline?.index.get(block.instancePath);
    if (shown === undefined || state.render === null) return undefined;
    const html = state.render.html.slice(shown.start, shown.end);
    return /<img\b[^>]*\ssrc="([^"]+)"/i.exec(html)?.[1];
  });
