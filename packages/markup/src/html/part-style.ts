import { isContent } from "./edit";
import { literalOf, type HtmlElement } from "./parse";

// The styles a person sets on one part without writing CSS: its space, size, surface, alignment,
// where it shows, and how two columns share the page. They are utility classes, so the authored
// file stays the only record of them, and a value is read back from the classes it was written as.

/** `phone` holds only what a narrow screen shows differently. */
export type DesignScope = "base" | "phone";

/** Where a phone's own styles begin to apply, in pixels: below this width. */
export const PHONE_STYLES_BELOW = 480;
/**
 * Where two columns become one. A message is at most this wide, so columns never squeeze into less,
 * and the tables mail clients get stack at the same width.
 */
export const COLUMNS_STACK_BELOW = 600;

const PHONE = `max-[${PHONE_STYLES_BELOW}px]`;
const STACKED = `max-[${COLUMNS_STACK_BELOW}px]`;

export type PartAlign = "left" | "center" | "right";
/** `tint` is the theme's muted color; `solid` its primary one, with the text color that goes on it. */
export type PartSurface = "tint" | "solid";
export type ShownOn = "both" | "desktop" | "phone";
/** Two columns on a phone: one above the other, in the other order, or still side by side. */
export type PhoneLayout = "stack" | "reverse" | "side";

/** Lengths are pixels and `lineHeight` is a percentage of the text size. */
export interface PartStyle {
  /** Inside, above and below the content. */
  readonly padding?: number;
  /** Inside, at both sides of the content. */
  readonly inset?: number;
  /** Outside, before the part. */
  readonly above?: number;
  /** Outside, after the part. */
  readonly below?: number;
  readonly radius?: number;
  readonly border?: number;
  readonly fontSize?: number;
  readonly lineHeight?: number;
  readonly align?: PartAlign;
  readonly surface?: PartSurface;
}
export type StyleField = keyof PartStyle;
/** Each named field takes its value; `null` gives up the part's own one. */
export type StyleChange = { readonly [Field in StyleField]?: PartStyle[Field] | null };

/** What a field may hold. Every control and every planned change keeps to it. */
export const STYLE_LIMITS = {
  padding: { min: 0, max: 48, step: 4 },
  inset: { min: 0, max: 64, step: 4 },
  above: { min: 0, max: 96, step: 4 },
  below: { min: 0, max: 96, step: 4 },
  radius: { min: 0, max: 48, step: 4 },
  border: { min: 0, max: 5, step: 1 },
  fontSize: { min: 10, max: 64, step: 2 },
  lineHeight: { min: 90, max: 220, step: 10 },
} as const;
export type MeasuredField = keyof typeof STYLE_LIMITS;

export const isMeasured = (field: StyleField): field is MeasuredField =>
  Object.hasOwn(STYLE_LIMITS, field);

interface Utility {
  /** Everything before the utility, such as `max-[480px]`, or nothing. */
  readonly variant: string;
  /** The utility itself, without its importance. */
  readonly name: string;
  readonly written: string;
}

const utilityOf = (written: string): Utility => {
  let depth = 0;
  let colon = -1;
  for (const [at, character] of [...written].entries()) {
    if (character === "[" || character === "(") depth += 1;
    else if (character === "]" || character === ")") depth -= 1;
    else if (character === ":" && depth === 0) colon = at;
  }
  return {
    written,
    variant: colon < 0 ? "" : written.slice(0, colon),
    name: written.slice(colon + 1).replace(/^!|!$/g, ""),
  };
};

/** The class names an element writes, or undefined when its list reads the input. */
export const classesOf = (element: HtmlElement): readonly string[] | undefined => {
  const attribute = element.attributes.find(({ name }) => name === "class");
  const literal = attribute === undefined ? "" : literalOf(attribute);
  return literal?.split(/\s+/).filter((name) => name !== "");
};

const TEXT_SIZES: Readonly<Record<string, number>> = {
  xs: 12,
  sm: 14,
  base: 16,
  lg: 18,
  xl: 20,
  "2xl": 24,
  "3xl": 30,
  "4xl": 36,
  "5xl": 48,
  "6xl": 60,
};
const LEADING: Readonly<Record<string, number>> = {
  none: 100,
  tight: 125,
  snug: 137.5,
  normal: 150,
  relaxed: 162.5,
  loose: 200,
};

const arbitraryPixels = (value: string): number | undefined => {
  const match = /^\[(\d*\.?\d+)(px|rem|em)\]$/.exec(value);
  return match === null ? undefined : Number(match[1]) * (match[2] === "px" ? 1 : 16);
};
/** A step of the spacing scale, `px`, or a length in brackets. */
const space = (value: string): number | undefined =>
  value === "px" ? 1 : /^\d+(?:\.\d+)?$/.test(value) ? Number(value) * 4 : arbitraryPixels(value);

const SIDES: Readonly<Record<string, readonly string[]>> = {
  "": ["t", "b", "s", "e"],
  y: ["t", "b"],
  x: ["s", "e"],
  t: ["t"],
  b: ["b"],
  l: ["s"],
  s: ["s"],
  r: ["e"],
  e: ["e"],
};
const SPACING = /^(-?)([pm])([trblxyse]?)-(.+)$/;
/** The sides a field is about. */
const ABOUT: Readonly<Partial<Record<StyleField, { box: "p" | "m"; sides: readonly string[] }>>> = {
  padding: { box: "p", sides: ["t", "b"] },
  inset: { box: "p", sides: ["s", "e"] },
  above: { box: "m", sides: ["t"] },
  below: { box: "m", sides: ["b"] },
};

const SIZE = /^text-(?:(xs|sm|base|lg|[2-9]?xl)|(\[[\d.]+(?:px|rem|em)\]))(?:\/.+)?$/;
const BORDER_WIDTH = /^border(?:-(?:\d+|\[\d*\.?\d+px\]))?$/;
const BORDER = /^border(?:-|$)/;
const ALIGN = /^text-(left|center|right|start|end|justify)$/;
const ON_SOLID = "**:text-primary-foreground";

const spacing = ({ name }: Utility, field: StyleField): string | undefined => {
  const about = ABOUT[field];
  const match = SPACING.exec(name);
  return about !== undefined &&
    match?.[2] === about.box &&
    SIDES[match[3]!]!.some((side) => about.sides.includes(side))
    ? match[3]
    : undefined;
};

/** Whether a utility decides some of a field. */
const decides = (utility: Utility, field: StyleField): boolean => {
  const { name } = utility;
  switch (field) {
    case "fontSize":
      return SIZE.test(name);
    case "lineHeight":
      return name.startsWith("leading-");
    case "align":
      return ALIGN.test(name);
    case "radius":
      return /^rounded(?:-|$)/.test(name);
    case "border":
      return BORDER.test(name);
    case "surface":
      return name.startsWith("bg-") || name === "text-primary-foreground";
    default:
      return spacing(utility, field) !== undefined;
  }
};

const read = (utility: Utility, field: StyleField): PartStyle[StyleField] => {
  const { name } = utility;
  switch (field) {
    case "fontSize": {
      const match = SIZE.exec(name);
      return match?.[1] === undefined ? arbitraryPixels(match?.[2] ?? "") : TEXT_SIZES[match[1]];
    }
    case "lineHeight": {
      const value = name.slice("leading-".length);
      const written = /^\[(\d*\.?\d+)(%?)\]$/.exec(value);
      return written === null
        ? LEADING[value]
        : Number(written[1]) * (written[2] === "%" ? 1 : 100);
    }
    case "align": {
      const side = ALIGN.exec(name)?.[1];
      return side === "left" || side === "center" || side === "right" ? side : undefined;
    }
    case "radius":
      return name === "rounded-none" ? 0 : space(/^rounded-(\[.+\])$/.exec(name)?.[1] ?? "");
    case "border":
      return name === "border"
        ? 1
        : BORDER_WIDTH.test(name)
          ? (arbitraryPixels(name.slice("border-".length)) ?? Number(name.slice("border-".length)))
          : undefined;
    case "surface":
      return name === "bg-muted" ? "tint" : name === "bg-primary" ? "solid" : undefined;
    default: {
      const match = SPACING.exec(name);
      const size = space(match?.[4] ?? "");
      return size === undefined || match?.[1] !== "-" ? size : -size;
    }
  }
};

const FIELDS: readonly StyleField[] = [
  "padding",
  "inset",
  "above",
  "below",
  "radius",
  "border",
  "fontSize",
  "lineHeight",
  "align",
  "surface",
];

const variantOf = (scope: DesignScope): string => (scope === "phone" ? PHONE : "");

/** The values an element's classes set in one scope. What they leave to the theme or CSS is absent. */
export const styleOf = (classes: readonly string[], scope: DesignScope): PartStyle => {
  const utilities = classes.map(utilityOf).filter(({ variant }) => variant === variantOf(scope));
  return Object.fromEntries(
    FIELDS.flatMap((field) => {
      const found = utilities
        .filter((utility) => decides(utility, field))
        .map((utility) => read(utility, field))
        .filter((value) => value !== undefined)
        .at(-1);
      return found === undefined ? [] : [[field, found]];
    }),
  );
};

const px = (value: number): string => (value === 0 ? "0" : `[${value}px]`);

const write = (
  field: StyleField,
  value: NonNullable<PartStyle[StyleField]>,
  rest: readonly Utility[],
): readonly string[] => {
  switch (field) {
    case "padding":
      return [`py-${px(Number(value))}`];
    case "inset":
      return [`px-${px(Number(value))}`];
    case "above":
      return [`mt-${px(Number(value))}`];
    case "below":
      return [`mb-${px(Number(value))}`];
    case "radius":
      return [`rounded-${value === 0 ? "none" : px(Number(value))}`];
    case "border": {
      if (value === 0) return ["border-0"];
      const own = rest.map(({ name }) => name).filter((name) => BORDER.test(name));
      const styled = own.some((name) => /^border-(?:solid|dashed|dotted|double)$/.test(name));
      const colored = own.some(
        (name) => !BORDER_WIDTH.test(name) && !/^border-(?:solid|dashed|dotted|double)$/.test(name),
      );
      return [
        `border-${px(Number(value))}`,
        ...(styled ? [] : ["border-solid"]),
        ...(colored ? [] : ["border-border"]),
      ];
    }
    case "fontSize":
      return [`text-${px(Number(value))}`];
    case "lineHeight":
      return [`leading-[${value}%]`];
    case "align":
      return [`text-${value}`];
    case "surface":
      return value === "tint" ? ["bg-muted"] : ["bg-primary", "text-primary-foreground", ON_SOLID];
  }
};

/** What a spacing utility still says once the sides of one field are taken out of it. */
const without = (utility: Utility, field: StyleField): readonly string[] => {
  const about = ABOUT[field];
  const match = SPACING.exec(utility.name);
  if (about === undefined || match === null) return [];
  const important = /^!|!$/.test(utility.written.slice(utility.variant.length).replace(/^:/, ""));
  const left = SIDES[match[3]!]!.filter((side) => !about.sides.includes(side));
  const sides =
    left.length < 2
      ? left
      : left.includes("s") && left.includes("e")
        ? ["x", ...left.filter((side) => side !== "s" && side !== "e")]
        : ["y"];
  return sides.map(
    (side) =>
      `${utility.variant === "" ? "" : `${utility.variant}:`}${match[1]}${match[2]}${side}-${match[4]}${important ? "!" : ""}`,
  );
};

/**
 * The class list once a change is made in one scope, in place of what decided those fields there.
 * `force` marks the new classes important, for a part that a project's own rule styles too.
 */
export const styledClasses = (
  classes: readonly string[],
  scope: DesignScope,
  change: StyleChange,
  force = false,
): readonly string[] => {
  const variant = variantOf(scope);
  const wear = (name: string): string =>
    `${variant === "" ? "" : `${variant}:`}${name}${force ? "!" : ""}`;
  let next = classes;
  for (const field of FIELDS) {
    const value = change[field];
    if (value === undefined) continue;
    const old = next.map(utilityOf);
    // A width of its own keeps the color and the line a border already has.
    const keeps = field === "border" && value !== null && value !== 0;
    const gone = old.filter(
      (utility) =>
        utility.variant === variant &&
        decides(utility, field) &&
        (!keeps || BORDER_WIDTH.test(utility.name)),
    );
    const solid = `${variant === "" ? "" : `${variant}:`}${ON_SOLID}`;
    const rest = old.filter(
      (utility) =>
        !gone.includes(utility) &&
        !(field === "surface" && utility.written.replace(/!$/, "") === solid),
    );
    const at = next.findIndex((_, index) => gone.includes(old[index]!));
    const added = [
      ...gone.flatMap((utility) => without(utility, field)),
      ...(value === null
        ? []
        : write(
            field,
            value,
            rest.filter((item) => item.variant === variant),
          ).map(wear)),
    ];
    const kept = rest.map(({ written }) => written);
    const before =
      at < 0 ? kept.length : old.slice(0, at).filter((item) => rest.includes(item)).length;
    next = [...kept.slice(0, before), ...added, ...kept.slice(before)];
  }
  return next;
};

/** How an element shows when nothing hides it. */
const displayOf = (tag: string): string =>
  tag === "table"
    ? "table"
    : tag === "img" || tag === "a" || tag === "span"
      ? "inline-block"
      : "block";

const DISPLAYS = /^(?:hidden|block|inline-block|inline|table|flex|grid)$/;

/** The screens an element shows on, as its classes say. */
export const shownOn = (classes: readonly string[]): ShownOn => {
  const utilities = classes.map(utilityOf);
  const on = (variant: string): string | undefined =>
    utilities.findLast((item) => item.variant === variant && DISPLAYS.test(item.name))?.name;
  const phone = on(PHONE);
  if (on("") === "hidden") return phone === undefined || phone === "hidden" ? "both" : "phone";
  return phone === "hidden" ? "desktop" : "both";
};

/** The class list that shows an element on the chosen screens. */
export const shownClasses = (
  classes: readonly string[],
  tag: string,
  on: ShownOn,
): readonly string[] => {
  const utilities = classes.map(utilityOf);
  const phone = utilities.findLast((item) => item.variant === PHONE && DISPLAYS.test(item.name));
  const rest = utilities.filter(
    (item) =>
      !(item.variant === PHONE && DISPLAYS.test(item.name)) &&
      !(item.variant === "" && item.name === "hidden"),
  );
  const own =
    rest.findLast((item) => item.variant === "" && DISPLAYS.test(item.name))?.name ??
    (phone === undefined || phone.name === "hidden" ? displayOf(tag) : phone.name);
  const written = rest.map((item) => item.written);
  if (on === "desktop") return [...written, `${PHONE}:hidden`];
  // The layout it has goes to the phone, since two displays on one element would be a toss-up.
  return on === "phone"
    ? [
        ...rest
          .filter((item) => item.variant !== "" || item.name !== own)
          .map((item) => item.written),
        "hidden",
        `${PHONE}:${own}`,
      ]
    : /^(?:flex|grid)$/.test(own) && !written.includes(own)
      ? [...written, own]
      : written;
};

// ── Two columns ───────────────────────────────────────────────────────────────

/** How two columns share the page. `ratio` is the left one's part of it on a desktop, in percent. */
export interface ColumnLayout {
  readonly ratio: number;
  readonly phone: PhoneLayout;
  readonly gap: number;
}

export const COLUMN_RATIOS = [35, 50, 65] as const;
export const COLUMN_LIMITS = {
  ratio: { min: 20, max: 80 },
  gap: { min: 0, max: 48, step: 4 },
} as const;

const WIDTH = /^w-\[(\d+(?:\.\d+)?)%\]$/;
const widthOf = (classes: readonly string[]): number | undefined => {
  const written = classes.map((name) => WIDTH.exec(name)?.[1]).find((value) => value !== undefined);
  return written === undefined ? undefined : Number(written);
};

export const columnClasses = ({ phone, gap }: ColumnLayout): readonly string[] => [
  "flex",
  ...(phone === "reverse" ? ["flex-row-reverse"] : []),
  `gap-${px(gap)}`,
  phone === "side" ? "flex-nowrap" : `${STACKED}:flex-col`,
];

/** The classes of one column that takes this part of the row. */
export const cellClasses = (share: number, { phone }: ColumnLayout): readonly string[] => [
  `w-[${share}%]`,
  "min-w-0",
  ...(phone === "side" ? [] : [`${STACKED}:w-full`]),
];

/** The layout of a row whose classes are the ones above, from its own list and its two columns'. */
export const columnLayoutOf = (
  row: readonly string[],
  cells: readonly (readonly string[])[],
): ColumnLayout | undefined => {
  const [first, second] = cells.map(widthOf);
  const utilities = row.map(utilityOf);
  const gap = utilities
    .filter(({ variant }) => variant === "")
    .map(({ name }) => /^gap-(.+)$/.exec(name)?.[1])
    .find((value) => value !== undefined);
  if (
    cells.length !== 2 ||
    first === undefined ||
    second === undefined ||
    !(row.includes("flex") || row.includes(`${PHONE}:flex`))
  )
    return undefined;
  const reversed = row.includes("flex-row-reverse");
  const stacks = row.includes(`${STACKED}:flex-col`);
  if (!stacks && !row.includes("flex-nowrap")) return undefined;
  return {
    ratio: reversed ? second : first,
    phone: stacks ? (reversed ? "reverse" : "stack") : "side",
    gap: gap === undefined ? 0 : (space(gap) ?? 0),
  };
};

const ROW = new RegExp(
  `^(?:flex-row-reverse|flex-nowrap|gap-.+|${STACKED.replaceAll(/[[\]]/g, "\\$&")}:flex-col)$`,
);
const CELL = new RegExp(`^(?:w-\\[[\\d.]+%\\]|${STACKED.replaceAll(/[[\]]/g, "\\$&")}:w-full)$`);

/** A row's list under another layout. Everything else on it stays. */
export const arrangedRow = (
  classes: readonly string[],
  layout: ColumnLayout,
): readonly string[] => {
  const rest = classes.filter((name) => !ROW.test(name));
  const wanted = columnClasses(layout).filter((name) => name !== "flex");
  const at = rest.indexOf("flex");
  return at < 0
    ? [...rest, ...wanted]
    : [...rest.slice(0, at + 1), ...wanted, ...rest.slice(at + 1)];
};

export const arrangedCell = (
  classes: readonly string[],
  share: number,
  layout: ColumnLayout,
): readonly string[] => {
  const rest = classes.filter((name) => !CELL.test(name) && name !== "min-w-0");
  return [...cellClasses(share, layout), ...rest];
};

/** Two columns an element lays out, when its classes are the ones above. */
export const columnsIn = (
  element: HtmlElement,
): { readonly layout: ColumnLayout; readonly cells: readonly HtmlElement[] } | undefined => {
  const cells = element.children.filter(
    (node): node is HtmlElement => node.kind === "element" && isContent(node),
  );
  const row = classesOf(element);
  const lists = cells.map(classesOf);
  if (row === undefined || lists.some((list) => list === undefined)) return undefined;
  const layout = columnLayoutOf(
    row,
    lists.map((list) => list ?? []),
  );
  return layout === undefined ? undefined : { layout, cells };
};
