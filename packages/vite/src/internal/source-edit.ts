import type { SourceReplacement } from "@samva/markup/edit";

import type { AddedFile, SourceEdit } from "../edit-analysis";
import { isObject } from "./guards";

const isReplacement = (value: unknown): value is SourceReplacement =>
  isObject(value) &&
  Number.isInteger(value["start"]) &&
  Number.isInteger(value["end"]) &&
  typeof value["before"] === "string" &&
  typeof value["after"] === "string";

/** A file to add, its text as `content` or its bytes as `contentBase64`. */
const readAddedFile = (value: unknown): AddedFile | undefined => {
  if (!isObject(value)) return undefined;
  const { file, content, contentBase64 } = value;
  if (typeof file !== "string") return undefined;
  if (typeof content === "string")
    return contentBase64 === undefined ? { file, content } : undefined;
  return typeof contentBase64 === "string" && content === undefined
    ? { file, content: Buffer.from(contentBase64, "base64") }
    : undefined;
};

/** An edit as `sml edit --patch` and the local editor send it, or `undefined` when it is not one. */
export const readSourceEdit = (value: unknown): SourceEdit | undefined => {
  if (!isObject(value)) return undefined;
  const { template, revision, file, replacements, adds = [] } = value;
  if (!Array.isArray(adds)) return undefined;
  const added = adds.map(readAddedFile).filter((add) => add !== undefined);
  if (added.length !== adds.length) return undefined;
  return typeof template === "string" &&
    typeof revision === "string" &&
    typeof file === "string" &&
    Array.isArray(replacements) &&
    replacements.length > 0 &&
    replacements.every(isReplacement)
    ? { template, revision, file, replacements, ...(added.length === 0 ? {} : { adds: added }) }
    : undefined;
};
