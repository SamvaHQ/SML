import type { SourceReplacement } from "@samva/markup/edit";

import type { SourceEdit } from "../edit-analysis";
import { isObject } from "./guards";

const isReplacement = (value: unknown): value is SourceReplacement =>
  isObject(value) &&
  Number.isInteger(value["start"]) &&
  Number.isInteger(value["end"]) &&
  typeof value["before"] === "string" &&
  typeof value["after"] === "string";

/** An edit as `sml edit --patch` and the local editor send it, or `undefined` when it is not one. */
export const readSourceEdit = (value: unknown): SourceEdit | undefined => {
  if (!isObject(value)) return undefined;
  const { template, revision, file, replacements } = value;
  return typeof template === "string" &&
    typeof revision === "string" &&
    typeof file === "string" &&
    Array.isArray(replacements) &&
    replacements.length > 0 &&
    replacements.every(isReplacement)
    ? { template, revision, file, replacements }
    : undefined;
};
