import { ASSET_CONTENT_TYPES } from "@samva/markup/brand";

/** The first bytes of each kind of file, so a photo cannot be saved as a PNG by its name. */
const SIGNATURES: Readonly<Record<string, readonly (readonly [number, string])[]>> = {
  "image/png": [[0, "\u0089PNG\r\n\u001A\n"]],
  "image/jpeg": [[0, "\u00FF\u00D8\u00FF"]],
  "image/gif": [[0, "GIF8"]],
  "image/webp": [
    [0, "RIFF"],
    [8, "WEBP"],
  ],
  "font/woff2": [[0, "wOF2"]],
};

/** What a file's name says it holds, for the kinds a message can carry. */
export const contentTypeOf = (file: string): string | undefined =>
  ASSET_CONTENT_TYPES[file.slice(file.lastIndexOf(".")).toLowerCase()];

/** True when the bytes do not start as the file's name says they should. */
export const isOtherKind = (file: string, content: Uint8Array): boolean => {
  const signature = SIGNATURES[contentTypeOf(file) ?? ""];
  return (
    signature !== undefined &&
    !signature.every(
      ([at, bytes]) =>
        Buffer.from(content.subarray(at, at + bytes.length)).toString("latin1") === bytes,
    )
  );
};
