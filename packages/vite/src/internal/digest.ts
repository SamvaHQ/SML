import { createHash } from "node:crypto";

import { isObject } from "./guards";

export const digestOf = (content: string | Uint8Array): string =>
  createHash("sha256").update(content).digest("hex");

/** The digest of a JSON value, whatever order its fields were written in. */
export const digestOfJson = (value: unknown): string =>
  digestOf(
    JSON.stringify(value, (_key, item: unknown) =>
      isObject(item)
        ? Object.fromEntries(
            Object.entries(item).toSorted(([left], [right]) => (left < right ? -1 : 1)),
          )
        : item,
    ) ?? "",
  );
