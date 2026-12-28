// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { CompiledElement, CompiledNode } from "../compiled-template";
import { isValueNode } from "../ir/nodes";
import {
  bordersOf,
  edgesOf,
  gapsOf,
  lengthOf,
  sizeOf,
  tracksOf,
  flexItem,
  type Declarations,
  type Track,
} from "./declarations";
import { PHRASES } from "./layout-leaves";

// How wide the words and pictures of a message are, as far as the source says. No mail client's
// font is known here, so a width is an estimate from the proportions most sans-serif fonts share.

export interface Extent {
  /** Broken wherever it can be: the longest word, or the widest picture. */
  readonly least: number;
  /** The same where a table lays it out, whose columns grow with a word a browser lets hang over. */
  readonly firm: number;
  /** Without a line break of its own accord. */
  readonly most: number;
  /** One line of text, or one picture, when it is not broken. */
  readonly single: boolean;
}

/** How far the letters of one font may be wider or narrower than the estimate. */
export const FONT_SPREAD = [0.93, 1, 1.07] as const;

/** Thousandths of the font size each letter takes. */
const LETTERS: readonly (readonly [string, number])[] = [
  ["ijl'|", 222],
  ["ft.,:;!/\\I[] ", 278],
  ['r()-`"*', 333],
  ["ckvxyzJ", 500],
  ["FTZ", 611],
  ["ABEKPSVXY&", 667],
  ["CDHNRUw", 722],
  ["GOQ", 778],
  ["mM", 833],
  ["%W@", 940],
];
const WIDTHS = new Map(
  LETTERS.flatMap(([letters, width]) => [...letters].map((one) => [one, width])),
);

const lettersWidth = (text: string, size: number): number => {
  let width = 0;
  for (const letter of text)
    width += WIDTHS.get(letter) ?? (letter.codePointAt(0)! < 0x250 ? 556 : 1000);
  return (width * size) / 1000;
};

const HEADINGS: Readonly<Record<string, number>> = {
  h1: 2,
  h2: 1.5,
  h3: 1.17,
  h4: 1,
  h5: 0.83,
  h6: 0.67,
};

/** Elements whose content has a width of its own making. */
const OPAQUE: ReadonlySet<string> = new Set(["table", "ul", "ol", "dl", "hr", "pre"]);

/** The size of the text inside an element, from that of the text around it. */
export const fontSizeOf = (element: CompiledElement, style: Declarations, around: number): number =>
  lengthOf(style.get("font-size")) ?? around * (HEADINGS[element.el] ?? 1);

/** How the elements of a message are read when their content is measured. */
export interface Reading {
  readonly style: (element: CompiledElement) => Declarations;
  /**
   * Count what the source does not say as nothing, and what an input repeats or may leave out as
   * there once, so the result is what the content takes at least.
   */
  readonly atLeast?: true;
  /** Words break at any letter, as an element around these asks. */
  readonly breaks?: boolean;
}

/** Whether the words of an element break at any letter when their line has no room for them. */
export const breaksWords = (style: Declarations, around: boolean): boolean => {
  const wrap = style.get("overflow-wrap") ?? style.get("word-wrap");
  const word = style.get("word-break");
  if (wrap === undefined && word === undefined) return around;
  return wrap === "anywhere" || word === "break-word" || word === "break-all";
};

const NOTHING: Extent = { least: 0, firm: 0, most: 0, single: true };

/** The elements and values among some nodes, with what a condition or a list shows at its fullest. */
const shown = (nodes: readonly CompiledNode[]): readonly CompiledNode[] =>
  nodes.flatMap((node) =>
    isValueNode(node) || "el" in node
      ? [node]
      : "if" in node
        ? shown(node.then)
        : "each" in node
          ? shown(node.children)
          : [],
  );

/** The words and pictures directly in a box, line by line. */
export const wordsOf = (
  nodes: readonly CompiledNode[],
  reading: Reading,
  size: number,
): Extent | undefined => {
  let least = 0;
  let firm = 0;
  let most = 0;
  let line = 0;
  let lines = 0;
  const { style: read, atLeast = false, breaks = false } = reading;
  const end = (): void => {
    if (line > 0) lines++;
    most = Math.max(most, line);
    line = 0;
  };
  const words = (text: string): void => {
    const flat = text.replace(/\s+/g, " ");
    line += lettersWidth(line === 0 ? flat.trimStart() : flat, size);
    for (const word of breaks ? flat : flat.split(/[ -]/))
      least = Math.max(least, lettersWidth(word, size));
    // Table cells are whole pixels wide.
    firm = Math.max(firm, Math.ceil(least));
  };
  for (const node of atLeast ? shown(nodes) : nodes) {
    if (typeof node === "string" || typeof node === "number") words(String(node));
    else if (isValueNode(node) || !("el" in node)) {
      if (!atLeast) return undefined;
    } else if (node.el === "br") end();
    else {
      const display = read(node).get("display") ?? "inline";
      const flows = PHRASES.has(node.el) && !/^(?:block|flex|grid)$/.test(display);
      // Text that runs on with the rest has no width of its own.
      const plain = flows && node.el !== "img" && !display.startsWith("inline-");
      const inner = plain ? contentOf(node, reading, size) : extentOf(node, reading, size);
      if (inner === undefined) return undefined;
      if (!flows) end();
      line += inner.most;
      least = Math.max(least, inner.least);
      firm = Math.max(firm, inner.firm);
      if (!inner.single) lines++;
      if (!flows) end();
    }
  }
  end();
  return { least, firm, most, single: lines <= 1 };
};

type Fraction = Extract<Track, { readonly fr: number }>;

/** Whether every column of a grid gets the same part of it. */
export const areEven = (tracks: readonly Track[]): boolean =>
  tracks.every(
    (track) =>
      typeof track === "object" && "fr" in track && track.fr === (tracks[0] as Fraction).fr,
  );

/** How wide each of a grid's equal columns has to be for what its cells hold. */
export const evenColumn = (
  widths: readonly number[],
  spans: readonly number[],
  gap: number,
): number =>
  Math.max(0, ...widths.map((width, at) => (width - gap * (spans[at]! - 1)) / spans[at]!));

/** The least each column of a table can be, by the cells that stand in it. */
const columnsOf = (
  widths: readonly number[],
  spans: readonly number[],
  gap: number,
  count: number,
): readonly number[] => {
  const columns = Array.from({ length: count }, () => 0);
  let at = 0;
  for (const [cell, width] of widths.entries()) {
    const span = spans[cell]!;
    if (at + span > count) at = 0;
    for (let next = at; next < at + span; next++)
      columns[next] = Math.max(columns[next]!, (width - gap * (span - 1)) / span);
    at += span;
  }
  return columns;
};

/** How many columns a cell covers, or `undefined` for one placed at a line of its grid. */
export const spanOf = (style: Declarations | undefined, columns: number): number | undefined => {
  const written = style?.get("grid-column") ?? style?.get("grid-column-start");
  const span = /^span (\d+)(?:\s*\/\s*span \1)?$/.exec(written ?? "")?.[1];
  const placed =
    [...(style?.keys() ?? [])].some((name) => /^grid-(?:row|area)/.test(name)) ||
    style?.has("grid-column-end") === true ||
    (written !== undefined &&
      written !== "auto" &&
      span === undefined &&
      written !== "1 / -1" &&
      written !== "1/-1");
  if (placed) return undefined;
  return Math.min(written?.startsWith("1") === true ? columns : Number(span ?? 1), columns);
};

/** Children beside each other, or below, as `flex` and `grid` place them. */
const layoutExtent = (
  element: CompiledElement,
  style: Declarations,
  reading: Reading,
  size: number,
  shrinks: number | undefined,
): Extent | undefined => {
  const { style: read, atLeast = false } = reading;
  const nodes = element.children ?? [];
  const children = (atLeast ? shown(nodes) : nodes).filter(
    (node) => !(typeof node === "string" && node.trim() === ""),
  );
  const { column: gap = 0 } = gapsOf(style);
  const flexes =
    style.get("display")!.endsWith("flex") &&
    !(style.get("flex-direction") ?? "row").startsWith("column");
  const inner: Extent[] = [];
  for (const node of children) {
    const found =
      isValueNode(node) || !("el" in node)
        ? wordsOf([node], reading, size)
        : shrinks !== undefined && flexes
          ? itemExtent(node, reading, size, shrinks)
          : extentOf(node, reading, size);
    if (found === undefined) return undefined;
    inner.push(found);
  }
  const sum = (part: "least" | "firm" | "most"): number =>
    inner.reduce((total, extent) => total + extent[part], gap * (inner.length - 1));
  const widest = (part: "least" | "firm" | "most"): number =>
    Math.max(0, ...inner.map((extent) => extent[part]));
  const below = {
    least: widest("least"),
    firm: widest("firm"),
    most: widest("most"),
    single: false,
  };
  if (style.get("display")!.endsWith("grid")) {
    const tracks = tracksOf(style.get("grid-template-columns"));
    if (typeof tracks === "string") return atLeast ? below : undefined;
    if (tracks.length <= 1) return below;
    if (!areEven(tracks) && !atLeast) return undefined;
    const spans = children.flatMap(
      (node) =>
        spanOf(isValueNode(node) || !("el" in node) ? undefined : read(node), tracks.length) ?? [],
    );
    if (spans.length < children.length) return atLeast ? below : undefined;
    const gaps = gap * (tracks.length - 1);
    const needed = inner.map(({ firm }) => firm);
    const wanted = inner.map(({ most }) => most);
    // Equal columns are as wide as the widest needs, and shrink without a word to stop them.
    return {
      least: gaps,
      firm: columnsOf(needed, spans, gap, tracks.length).reduce(
        (total, width) => total + width,
        gaps,
      ),
      most: evenColumn(wanted, spans, gap) * tracks.length + gaps,
      single: false,
    };
  }
  if ((style.get("flex-direction") ?? "row").startsWith("column")) return below;
  const wraps = (style.get("flex-wrap") ?? "nowrap") !== "nowrap";
  return {
    least: wraps ? below.least : sum("least"),
    firm: wraps ? below.firm : sum("firm"),
    most: sum("most"),
    single: false,
  };
};

/**
 * How wide an element is without its margins, were its width left to what it holds. Items of a
 * row give up a width of their own where the row `shrinks` to so many pixels.
 */
export const contentOf = (
  element: CompiledElement,
  reading: Reading,
  around: number,
  shrinks?: number,
): Extent | undefined => {
  const style = reading.style(element);
  const unknown = reading.atLeast === true ? NOTHING : undefined;
  if (style.get("display") === "none") return NOTHING;
  if (element.el === "img") {
    const width = sizeOf(style.get("width"));
    const attribute = element.attrs?.width;
    const px =
      width?.share === 0
        ? width.px
        : width === undefined && /^\d+$/.test(String(attribute))
          ? Number(attribute)
          : undefined;
    return px === undefined ? unknown : { least: px, firm: px, most: px, single: true };
  }
  if (OPAQUE.has(element.el)) return unknown;
  const size = fontSizeOf(element, style, around);
  const children = element.children ?? [];
  const inside = { ...reading, breaks: breaksWords(style, reading.breaks === true) };
  const content = /(?:flex|grid)$/.test(style.get("display") ?? "")
    ? layoutExtent(element, style, inside, size, shrinks)
    : wordsOf(
        style.get("text-transform") === "uppercase" ? uppercase(children) : children,
        inside,
        size,
      );
  if (content === undefined) return unknown;
  const padding = edgesOf(style, "padding", "ltr");
  const edges =
    (lengthOf(padding.left) ?? 0) + (lengthOf(padding.right) ?? 0) + bordersOf(style).across;
  const limit = sizeOf(style.get("max-width"));
  const most = Math.min(content.most, limit?.share === 0 ? limit.px : Number.POSITIVE_INFINITY);
  const kept = /^(?:nowrap|pre)$/.test(style.get("white-space") ?? "") ? most : content.least;
  return {
    least: kept + edges,
    firm: Math.max(kept, content.firm) + edges,
    most: most + edges,
    single: content.single && most === content.most,
  };
};

/** How wide an element is with its margins, or `undefined` when the input decides. */
const extentOf = (
  element: CompiledElement,
  reading: Reading,
  around: number,
): Extent | undefined => {
  const style = reading.style(element);
  const margin = edgesOf(style, "margin", "ltr");
  const outside = (lengthOf(margin.left) ?? 0) + (lengthOf(margin.right) ?? 0);
  const width = sizeOf(style.get("width"));
  const content = contentOf(element, reading, around);
  const wide = reading.atLeast === true ? (content ?? NOTHING) : NOTHING;
  const inner =
    width?.share === 0 && style.get("display") !== "none"
      ? {
          // What does not fit in a width of its own stands out of it all the same.
          least: Math.max(width.px, wide.least),
          firm: Math.max(width.px, wide.firm),
          most: width.px,
          single: element.el === "img",
        }
      : content;
  return inner === undefined
    ? undefined
    : {
        ...inner,
        least: inner.least + outside,
        firm: inner.firm + outside,
        most: inner.most + outside,
      };
};

/** How wide an item of a row is, which gives up a width of its own before it breaks a word. */
const itemExtent = (
  element: CompiledElement,
  reading: Reading,
  around: number,
  room: number,
): Extent | undefined => {
  const written = extentOf(element, reading, around);
  const style = reading.style(element);
  if (element.el === "img" || !style.has("width") || flexItem(style).shrink === 0) return written;
  const content = contentOf(element, reading, around);
  if (written === undefined || content === undefined) return written;
  const width = sizeOf(style.get("width"));
  if (width === undefined) return written;
  const own = (width.share * room) / 100 + width.px;
  const margins = written.most - (width.share === 0 ? width.px : content.most);
  return {
    ...written,
    least: Math.min(own, content.least) + margins,
    firm: content.firm + margins,
  };
};

const uppercase = (nodes: readonly CompiledNode[]): readonly CompiledNode[] =>
  nodes.map((node) => (typeof node === "string" ? node.toUpperCase() : node));
