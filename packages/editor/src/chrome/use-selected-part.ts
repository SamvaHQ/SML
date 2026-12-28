import type { EmailElementSelection } from "@samva/markup/edit";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { partName, placeInMessage } from "./message-outline";

/** What the selected element is to a reader of an HTML message; undefined for any other. */
export const useSelectedPart = (selected: EmailElementSelection | null): string | undefined => {
  const { outline, parts, html } = useEditorStore(
    useShallow((state) => ({
      outline: state.outline,
      parts: state.messageOutline,
      html: state.render?.html ?? "",
    })),
  );
  return useMemo(
    () =>
      selected === null || outline === null || parts === null
        ? undefined
        : partName(placeInMessage(outline, parts, html, selected).part),
    [selected, outline, parts, html],
  );
};
