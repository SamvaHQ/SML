import type { PreviewScheme } from "../state/store";

/**
 * Simulate a `prefers-color-scheme` regardless of the OS theme by rewriting the
 * rendered `@media (prefers-color-scheme: dark)` gate: "dark" → `@media all` (the
 * dark rules always match), "light" → `@media not all` (they never match). There
 * is no browser API to set an iframe's effective prefers-color-scheme, which is
 * why the document itself is transformed. Callers pass the ORIGINAL text each
 * time, never a prior rewrite, so toggling is symmetric and reversible.
 */
const DARK_GATE = /@media\s*\(\s*prefers-color-scheme:\s*dark\s*\)/g;

export const forceScheme = (text: string, scheme: PreviewScheme): string =>
  text.replace(DARK_GATE, scheme === "dark" ? "@media all" : "@media not all");
