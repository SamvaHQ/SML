// New image files an edit brings with it: a picture somebody adds, or a crop of one that is there.
// A name says what the picture is and carries a digest of its bytes, so two never collide.

/** The widest an image is shown in a message. */
const WIDEST = 600;

/** `assets/hero.png` as `templates/welcome/email.html` writes it: `../../assets/hero.png`. */
export const pathFrom = (from: string, to: string): string => {
  const [folder, target] = [from.split("/").slice(0, -1), to.split("/")];
  let shared = 0;
  while (shared < folder.length && folder[shared] === target[shared]) shared += 1;
  const up = folder.slice(shared).map(() => "..");
  return [...(up.length === 0 ? ["."] : up), ...target.slice(shared)].join("/");
};

const slug = (name: string): string =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 40) || "image";

/** FNV-1a: `crypto.subtle` is missing where the editor is opened over plain HTTP from another device. */
const digest = (content: Uint8Array): string => {
  let hash = 0x811c9dc5;
  for (const byte of content) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
};

/** The types a mail client shows, by their usual ending. */
const ENDINGS: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
};
export const IMAGE_TYPES = Object.keys(ENDINGS).join(",");

export interface NewImage {
  readonly file: string;
  readonly content: Uint8Array<ArrayBuffer>;
  /** The size to write on it: as wide as the message at most. */
  readonly size: { readonly width: number; readonly height: number };
  readonly alt: string;
}

const fitted = (width: number, height: number): NewImage["size"] => {
  const shown = Math.min(WIDEST, width);
  return { width: shown, height: Math.max(1, Math.round((height * shown) / width)) };
};

const pictureOf = (blob: Blob): Promise<ImageBitmap | null> =>
  createImageBitmap(blob).catch(() => null);

/** A chosen picture as a file of the project; null when the browser cannot read it as one. */
export const imageFile = async (chosen: File): Promise<NewImage | null> => {
  const ending = ENDINGS[chosen.type];
  const picture = ending === undefined ? null : await pictureOf(chosen);
  if (ending === undefined || picture === null) return null;
  const { width, height } = picture;
  picture.close();
  const content = new Uint8Array(await chosen.arrayBuffer());
  const name = chosen.name.replace(/\.[^.]*$/, "");
  return {
    file: `assets/${slug(name)}-${digest(content)}${ending}`,
    content,
    size: fitted(width, height),
    // The file's own name is a start; the description is the next thing the author is shown.
    alt: name.replaceAll(/[-_]+/g, " ").trim(),
  };
};

export type CropShape = "banner" | "square";
export type CropFocus = "start" | "center" | "end";
const RATIOS: Readonly<Record<CropShape, number>> = { banner: 3, square: 1 };

/** The largest part of a picture with this shape, kept to one end or the middle of it. */
export const cropBox = (
  width: number,
  height: number,
  shape: CropShape,
  focus: CropFocus,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } => {
  const ratio = RATIOS[shape];
  const wide = width / height > ratio;
  const [w, h] = wide
    ? [Math.round(height * ratio), height]
    : [width, Math.max(1, Math.round(width / ratio))];
  const at = { start: 0, center: 0.5, end: 1 }[focus];
  return { x: Math.round((width - w) * at), y: Math.round((height - h) * at), width: w, height: h };
};

/** The kinds a browser can write back. A drawing has no fixed pixels, and a GIF would stop moving. */
export const canCrop = (file: string): boolean => /\.(?:png|jpe?g|webp)$/i.test(file);

const typeOf = (file: string): string =>
  /\.png$/i.test(file) ? "image/png" : /\.webp$/i.test(file) ? "image/webp" : "image/jpeg";

/** A new file beside an image, holding one part of it. Null when its pixels cannot be read here. */
export const croppedImage = async (
  file: string,
  address: string,
  shape: CropShape,
  focus: CropFocus,
): Promise<Omit<NewImage, "alt"> | null> => {
  const blob = await fetch(address).then(
    (response) => (response.ok ? response.blob() : null),
    () => null,
  );
  const picture = blob === null ? null : await pictureOf(blob);
  if (picture === null) return null;
  const box = cropBox(picture.width, picture.height, shape, focus);
  const canvas = document.createElement("canvas");
  canvas.width = box.width;
  canvas.height = box.height;
  canvas
    .getContext("2d")
    ?.drawImage(picture, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
  picture.close();
  const type = typeOf(file);
  const made = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  // A browser that cannot write this kind writes PNG instead, which the name would misstate.
  if (made === null || made.type !== type) return null;
  const content = new Uint8Array(await made.arrayBuffer());
  const dot = file.lastIndexOf(".");
  const base = file.slice(0, dot).replace(/-(?:banner|square)-[0-9a-f]{8}$/, "");
  return {
    file: `${base}-${shape}-${digest(content)}${file.slice(dot)}`,
    content,
    size: fitted(box.width, box.height),
  };
};
