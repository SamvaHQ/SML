import { useState } from "react";

/** Every surface that was opened so far, which stays mounted as it was left. */
export const useOpened = (shown: string | undefined): ReadonlySet<string> => {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  if (shown === undefined || opened.has(shown)) return opened;
  const next = new Set([...opened, shown]);
  setOpened(next);
  return next;
};
