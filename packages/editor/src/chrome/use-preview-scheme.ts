import { useSyncExternalStore } from "react";

import { useEditorStore } from "../state/context";
import type { PreviewScheme } from "../state/store";

const DARK = "(prefers-color-scheme: dark)";

const subscribe = (changed: () => void): (() => void) => {
  if (typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(DARK);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

const deviceIsDark = (): boolean =>
  typeof window.matchMedia === "function" && window.matchMedia(DARK).matches;

/** The appearance the preview is drawn in: the one chosen, else this device's own. */
export const usePreviewScheme = (): PreviewScheme => {
  const chosen = useEditorStore((state) => state.previewScheme);
  const dark = useSyncExternalStore(subscribe, deviceIsDark, () => false);
  return chosen ?? (dark ? "dark" : "light");
};
