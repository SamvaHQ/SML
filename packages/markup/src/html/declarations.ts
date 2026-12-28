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

/** A length along a line: a percentage of the room there is, and pixels added to it. */
export interface Size {
  readonly share: number;
  readonly px: number;
}

/** A length, a percentage, or a `calc()` of the two; `undefined` for any other size. */
export const sizeOf = (value: string | undefined): Size | undefined => {
  const tokens =
    (value ?? "").match(/calc\(|[()*/]|[+-](?=\s)|[+-]?\d*\.?\d+(?:%|[a-z]+)?|\S/gi) ?? [];
  let next = 0;
  // A plain number stands apart, since only a number can scale a length.
  type Term = Size & { readonly number: boolean };
  const factor = (): Term | undefined => {
    const token = tokens[next++] ?? "";
    if (token === "(" || token.toLowerCase() === "calc(") {
      const inner = sum();
      return tokens[next++] === ")" ? inner : undefined;
    }
    if (/^[+-]?\d*\.?\d+$/.test(token)) return { share: 0, px: Number(token), number: true };
    const negative = token.startsWith("-");
    const share = percent(token.replace(/^[+-]/, ""));
    if (share !== undefined) return { share: negative ? -share : share, px: 0, number: false };
    const px = pixels(token);
    return px === undefined ? undefined : { share: 0, px, number: false };
  };
  const product = (): Term | undefined => {
    let left = factor();
    while (left !== undefined && /^[*/]$/.test(tokens[next] ?? "")) {
      const divides = tokens[next++] === "/";
      const right = factor();
      if (right === undefined || (divides ? !right.number : !left.number && !right.number))
        return undefined;
      const scale: number = divides ? 1 / right.px : right.number ? right.px : left.px;
      const scaled: Term = divides || right.number ? left : right;
      left = { share: scaled.share * scale, px: scaled.px * scale, number: scaled.number };
    }
    return left;
  };
  const sum = (): Term | undefined => {
    let left = product();
    while (left !== undefined && /^[+-]$/.test(tokens[next] ?? "")) {
      const sign = tokens[next++] === "-" ? -1 : 1;
      const right = product();
      if (right === undefined || right.number !== left.number) return undefined;
      left = {
        share: left.share + sign * right.share,
        px: left.px + sign * right.px,
        number: left.number,
      };
    }
    return left;
  };
  const size = sum();
  if (size === undefined || next !== tokens.length) return undefined;
  if (size.number && size.px !== 0) return undefined;
  return Number.isFinite(size.share) && Number.isFinite(size.px)
    ? { share: size.share, px: size.px }
    : undefined;
};

/** A length in pixels, worked out where it is a `calc()` of lengths alone. */
export const lengthOf = (value: string | undefined): number | undefined => {
  const size = pixels(value) ?? sizeOf(value);
  return typeof size === "number" ? size : size?.share === 0 ? size.px : undefined;
};

export type Direction = "ltr" | "rtl";
export interface Edges {
  readonly top: string | undefined;
  readonly right: string | undefined;
  readonly bottom: string | undefined;
  readonly left: string | undefined;
}

/** `margin` or `padding` on each side, whichever way it is written. */
export const edgesOf = (
  style: Declarations,
  name: "margin" | "padding",
  direction: Direction,
): Edges => {
  const edges: Record<keyof Edges, string | undefined> = {
    top: undefined,
    right: undefined,
    bottom: undefined,
    left: undefined,
  };
  const [start, end] =
    direction === "ltr" ? (["left", "right"] as const) : (["right", "left"] as const);
  for (const [property, value] of style) {
    if (property !== name && !property.startsWith(`${name}-`)) continue;
    const parts = splitTop(value, /\s/);
    const [first, second = first, third = first, fourth = second] = parts;
    switch (property.slice(name.length + 1)) {
      case "":
        Object.assign(edges, { top: first, right: second, bottom: third, left: fourth });
        break;
      case "inline":
        edges[start] = first;
        edges[end] = second;
        break;
      case "block":
        edges.top = first;
        edges.bottom = second;
        break;
      case "inline-start":
        edges[start] = value;
        break;
      case "inline-end":
        edges[end] = value;
        break;
      case "block-start":
      case "top":
        edges.top = value;
        break;
      case "block-end":
      case "bottom":
        edges.bottom = value;
        break;
      case "left":
      case "right":
        edges[property.endsWith("left") ? "left" : "right"] = value;
        break;
    }
  }
  return edges;
};

const BORDER_WIDTHS: Readonly<Record<string, number>> = { thin: 1, medium: 3, thick: 5 };

/** How many pixels the borders take across an element and down it. */
export const bordersOf = (
  style: Declarations,
): { readonly across: number; readonly down: number } => {
  const width = { top: 0, right: 0, bottom: 0, left: 0 };
  const drawn = { top: false, right: false, bottom: false, left: false };
  const sides = ["top", "right", "bottom", "left"] as const;
  const measured = (part: string | undefined): number | undefined =>
    BORDER_WIDTHS[part ?? ""] ?? lengthOf(part);
  for (const [property, value] of style) {
    const match =
      /^border(?:-(top|right|bottom|left|inline|block)(?:-(?:start|end))?)?(?:-(width|style))?$/.exec(
        property,
      );
    if (match === null) continue;
    const [, side, part] = match;
    const parts = splitTop(value, /\s/);
    for (const [at, name] of sides.entries()) {
      if (
        side === "inline"
          ? at % 2 === 0
          : side === "block"
            ? at % 2 === 1
            : side !== undefined && side !== name
      )
        continue;
      // Four values run clockwise from the top; with fewer, a side takes the one across from it.
      const own = parts[at] ?? parts[at - 2] ?? parts[0];
      if (part === "width") width[name] = measured(own) ?? 0;
      else if (part === "style") drawn[name] = own !== "none" && own !== "hidden";
      else {
        width[name] = parts.map(measured).find((length) => length !== undefined) ?? 3;
        drawn[name] = !/\b(?:none|hidden)\b/.test(value) && /\s|^\w+$/.test(value) && value !== "0";
      }
    }
  }
  const taken = (side: (typeof sides)[number]): number => (drawn[side] ? width[side] : 0);
  return { across: taken("left") + taken("right"), down: taken("top") + taken("bottom") };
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

export type Track =
  | { readonly px: number }
  | { readonly fr: number }
  | { readonly share: number }
  | "auto";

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
    else if (share !== undefined) tracks.push({ share });
    else if (length !== undefined) tracks.push({ px: length });
    else if (["auto", "min-content", "max-content"].includes(minmax)) tracks.push("auto");
    else return `email cannot size a column as \`${part}\``;
  }
  return tracks.length > 24 ? "it has more than 24 columns" : tracks;
};

/** How a flex item sizes itself along its row. */
export const flexItem = (
  style: Declarations,
): { readonly grow: number; readonly shrink: number; readonly basis: string | undefined } => {
  let grow = 0;
  let shrink = 1;
  let basis: string | undefined;
  for (const [property, value] of style) {
    if (property === "flex-grow") grow = Number(value) || 0;
    else if (property === "flex-shrink") shrink = Number(value) || 0;
    else if (property === "flex-basis") basis = value;
    else if (property === "flex") {
      const parts = splitTop(value, /\s/);
      if (value === "none" || value === "initial") {
        grow = 0;
        shrink = value === "none" ? 0 : 1;
        basis = "auto";
      } else if (value === "auto") {
        grow = 1;
        shrink = 1;
        basis = "auto";
      } else {
        const factors = parts.filter((part) => /^\d*\.?\d+$/.test(part));
        grow = Number(factors[0] ?? 1);
        shrink = Number(factors[1] ?? 1);
        basis = parts.find((part) => !factors.includes(part)) ?? "0%";
      }
    }
  }
  return { grow, shrink, basis: basis === "auto" || basis === "content" ? undefined : basis };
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
