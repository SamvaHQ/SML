// The pixel size of an image, read from its header. Outlook sizes an image from its attributes, so
// the compiler works out the one an author's CSS leaves out.

export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

const ascii = (bytes: Uint8Array, start: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(start, start + length));

const sized = (width: number, height: number): ImageSize | undefined =>
  width > 0 && height > 0 ? { width, height } : undefined;

const jpeg = (view: DataView): ImageSize | undefined => {
  let at = 2;
  while (at + 9 < view.byteLength) {
    if (view.getUint8(at) !== 0xff) return undefined;
    const marker = view.getUint8(at + 1);
    // Every start-of-frame marker but the three that share its range.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return sized(view.getUint16(at + 7), view.getUint16(at + 5));
    at += marker === 0xff ? 1 : 2 + view.getUint16(at + 2);
  }
  return undefined;
};

const webp = (bytes: Uint8Array, view: DataView): ImageSize | undefined => {
  if (bytes.length < 30) return undefined;
  switch (ascii(bytes, 12, 4)) {
    case "VP8 ":
      return sized(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    case "VP8L": {
      const bits = view.getUint32(21, true);
      return sized((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
    }
    case "VP8X":
      return sized(
        1 + (view.getUint16(24, true) | (view.getUint8(26) << 16)),
        1 + (view.getUint16(27, true) | (view.getUint8(29) << 16)),
      );
    default:
      return undefined;
  }
};

/** The size a PNG, GIF, JPEG or WebP declares, or `undefined` when the header says none. */
export const imageSize = (bytes: Uint8Array): ImageSize | undefined => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && ascii(bytes, 1, 3) === "PNG" && ascii(bytes, 12, 4) === "IHDR")
    return sized(view.getUint32(16), view.getUint32(20));
  if (bytes.length >= 10 && ascii(bytes, 0, 3) === "GIF")
    return sized(view.getUint16(6, true), view.getUint16(8, true));
  if (bytes.length >= 4 && view.getUint16(0) === 0xffd8) return jpeg(view);
  if (bytes.length >= 16 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP")
    return webp(bytes, view);
  return undefined;
};
