// Reads the resolved inline style the cascade wrote on an element, for the decisions the email
// layout is made from.

export type Declarations = ReadonlyMap<string, string>;

/** Split at a separator outside parentheses and quotes. */
export const splitTop = (text: string, separator: RegExp): readonly string[] => {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (const character of text) {
    if (quote !== "") {
      if (character === quote) quote = "";
    } else if (character === '"' || character === "'") quote = character;
    else if (character === "(") depth++;
    else if (character === ")") depth--;
    else if (depth === 0 && separator.test(character)) {
      parts.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part !== "");
};

/** The winning value of each property, in the order the declarations stand. */
export const readDeclarations = (style: unknown): Declarations => {
  const found = new Map<string, string>();
  if (typeof style !== "string") return found;
  for (const part of splitTop(style, /;/)) {
    const at = part.indexOf(":");
    const property = part.slice(0, at).trim().toLowerCase();
    found.delete(property);
    found.set(
      property,
      part
        .slice(at + 1)
        .replace(/\s*!important\s*$/, "")
        .trim(),
    );
  }
  return found;
};

/** A length in pixels. A relative length whose base is not the root is not one. */
export const pixels = (value: string | undefined): number | undefined => {
  const match = /^(-?\d*\.?\d+)(px|rem|pt)?$/.exec(value ?? "");
  if (match === null) return undefined;
  const amount = Number(match[1]);
  if (match[2] === undefined) return amount === 0 ? 0 : undefined;
  const scale = match[2] === "rem" ? 16 : match[2] === "pt" ? 4 / 3 : 1;
  return Math.round(amount * scale * 100) / 100;
};

/** A percentage as a number. */
export const percent = (value: string | undefined): number | undefined => {
  const match = /^(\d*\.?\d+)%$/.exec(value ?? "");
  return match === null ? undefined : Number(match[1]);
};

/** `gap` and its longhands in pixels; `undefined` for a length email cannot draw. */
export const gapsOf = (
  style: Declarations,
): { readonly row: number | undefined; readonly column: number | undefined } => {
  let row: number | undefined = 0;
  let column: number | undefined = 0;
  const length = (value: string | undefined): number | undefined =>
    value === "normal" ? 0 : pixels(value);
  for (const [property, value] of style) {
    if (property === "gap") {
      const [first, second = first] = splitTop(value, /\s/);
      row = length(first);
      column = length(second);
    } else if (property === "row-gap") row = length(value);
    else if (property === "column-gap") column = length(value);
  }
  return { row, column };
};

export type Track = { readonly px: number } | { readonly fr: number } | "auto";

/** The columns of a grid, or why they cannot be read. */
export const tracksOf = (value: string | undefined): readonly Track[] | string => {
  if (value === undefined || value === "none" || value === "initial") return [];
  const tracks: Track[] = [];
  for (const part of splitTop(value, /\s/)) {
    const repeat = /^repeat\(\s*([^,]+),([\s\S]+)\)$/.exec(part);
    if (repeat !== null) {
      const count = Number(repeat[1]);
      if (!Number.isInteger(count))
        return "how many columns it has depends on the width of the screen";
      const inner = tracksOf(repeat[2]);
      if (typeof inner === "string") return inner;
      for (let at = 0; at < count && tracks.length <= 24; at++) tracks.push(...inner);
      continue;
    }
    if (part.startsWith("[")) continue;
    const minmax = /^minmax\([^,]+,([\s\S]+)\)$/.exec(part)?.[1]?.trim() ?? part;
    const fraction = /^(\d*\.?\d+)fr$/.exec(minmax);
    const length = pixels(minmax);
    const share = percent(minmax);
    if (fraction !== null) tracks.push({ fr: Number(fraction[1]) });
    else if (share !== undefined) tracks.push({ fr: share / 100 });
    else if (length !== undefined) tracks.push({ px: length });
    else if (["auto", "min-content", "max-content"].includes(minmax)) tracks.push("auto");
    else return `email cannot size a column as \`${part}\``;
  }
  return tracks.length > 24 ? "it has more than 24 columns" : tracks;
};

/** How a flex item sizes itself along its row. */
export const flexItem = (
  style: Declarations,
): { readonly grow: number; readonly basis: string | undefined } => {
  let grow = 0;
  let basis: string | undefined;
  for (const [property, value] of style) {
    if (property === "flex-grow") grow = Number(value) || 0;
    else if (property === "flex-basis") basis = value;
    else if (property === "flex") {
      const parts = splitTop(value, /\s/);
      if (value === "none" || value === "initial") {
        grow = 0;
        basis = "auto";
      } else if (value === "auto") {
        grow = 1;
        basis = "auto";
      } else {
        grow = Number(parts[0]) || 0;
        const last = parts.at(-1) ?? "";
        basis = /^\d*\.?\d+$/.test(last) ? "0%" : last;
      }
    }
  }
  return { grow, basis: basis === "auto" || basis === "content" ? undefined : basis };
};

const COLOR = /#[0-9a-f]{3,8}\b|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]*\)|\b[a-z]+\b/gi;
const NOT_COLORS = new Set([
  "to",
  "in",
  "at",
  "from",
  "circle",
  "ellipse",
  "closest",
  "farthest",
  "side",
  "corner",
  "center",
  "left",
  "right",
  "top",
  "bottom",
  "deg",
  "turn",
  "oklab",
  "oklch",
  "srgb",
  "hsl",
  "lab",
  "lch",
  "transparent",
  "longer",
  "shorter",
  "hue",
]);

/** The first color of a gradient, which stands for it where gradients are not drawn. */
export const firstStop = (value: string | undefined): string | undefined => {
  const at = /(?:linear|radial|conic)-gradient\(/i.exec(value ?? "");
  if (value === undefined || at === null) return undefined;
  return value
    .slice(at.index + at[0].length)
    .match(COLOR)
    ?.find((color) => !NOT_COLORS.has(color.toLowerCase()));
};
