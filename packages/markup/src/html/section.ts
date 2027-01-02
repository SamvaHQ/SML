import type { SourceRange, SourceReplacement } from "../source-edit";
import { elementStarting } from "./authored-text";
import { attributeOf, encodeAttribute, isContent, lineIndent, newlineOf } from "./edit";
import { BRAND_TAGS } from "./lower";
import { elementsOf, parseHtml, type HtmlElement, type HtmlNode } from "./parse";
import { columnsIn } from "./part-style";

// The parts a person adds to a message and moves around in it. A section is a whole authored
// element that stands on its own among others, so taking it out or putting it elsewhere leaves
// valid markup behind.

/** The parts the editor can start for someone. */
export type BlockKind = "heading" | "text" | "image" | "button" | "note" | "columns" | "divider";

const BLOCKS: Readonly<Record<Exclude<BlockKind, "image">, string>> = {
  heading:
    '<h2 class="mt-8 mb-3 font-heading text-2xl font-semibold text-foreground">New heading</h2>',
  text: '<p class="my-4 text-base text-foreground">Write your message here.</p>',
  button: `<p class="my-6">
  <a
    class="inline-block rounded bg-primary px-6 py-3 text-base font-semibold text-primary-foreground no-underline"
    href="https://example.com"
    >Open the page</a
  >
</p>`,
  note: `<div class="my-6 rounded bg-muted p-4">
  <p class="m-0 text-sm text-muted-foreground">Add a short note.</p>
</div>`,
  columns: `<div class="my-6 flex gap-4 max-[600px]:flex-col">
  <div class="w-[50%] min-w-0 max-[600px]:w-full">
    <p class="m-0 text-base text-foreground">Write the first column here.</p>
  </div>
  <div class="w-[50%] min-w-0 max-[600px]:w-full">
    <p class="m-0 text-base text-foreground">Write the second column here.</p>
  </div>
</div>`,
  divider: '<hr class="my-8 border-0 border-t border-solid border-border" />',
};

/** The source of a new part, in the theme's own colors and type. An image needs its file: see `imageMarkup`. */
export const blockMarkup = (kind: Exclude<BlockKind, "image">): string => BLOCKS[kind];

/** The source of an image as wide as the text around it. */
export const imageMarkup = (image: {
  /** An address, or the path of a project image from the file it goes into. */
  readonly src: string;
  readonly alt: string;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}): string => {
  const size = (["width", "height"] as const)
    .flatMap((name) => (image[name] === undefined ? [] : [` ${name}="${Math.round(image[name])}"`]))
    .join("");
  const [src, alt] = [image.src, image.alt].map((value) => encodeAttribute(value, '"'));
  return `<img class="my-6 block h-auto w-full" src="${src}"${size} alt="${alt}" />`;
};

/** Elements that sit inside a line of text. */
const INLINE: ReadonlySet<string> = new Set([
  "a",
  "abbr",
  "b",
  "br",
  "cite",
  "code",
  "del",
  "em",
  "i",
  "img",
  "ins",
  "kbd",
  "mark",
  "q",
  "s",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
]);
/** Elements that only mean something inside the one around them. */
const PARTS_OF: Readonly<Record<string, ReadonlySet<string>>> = {
  table: new Set(["caption", "colgroup", "col", "thead", "tbody", "tfoot", "tr", "td", "th"]),
  list: new Set(["li", "dt", "dd"]),
};
const LISTS: ReadonlySet<string> = new Set(["ul", "ol", "dl"]);
const HEADINGS = /^h[1-6]$/;
/** Elements that only draw a box around what they hold, as a note does. */
const BOXES: ReadonlySet<string> = new Set(["div", "section", "center", "blockquote"]);

/** A component of the project, rather than a part the compiler or WhatsApp defines. */
export const isComponentTag = (tag: string): boolean => tag.includes("-") && !tag.startsWith("wa-");

/** The elements from the outermost to the one that starts here. */
export const wayTo = (
  nodes: readonly HtmlNode[],
  start: number,
): readonly HtmlElement[] | undefined => {
  for (const node of nodes) {
    if (node.kind !== "element" || start < node.start || start >= node.end) continue;
    if (node.start === start) return [node];
    const inside = wayTo(node.children, start);
    return inside === undefined ? undefined : [node, ...inside];
  }
  return undefined;
};

/** Whether everything a block holds belongs to one run of text. */
const holdsOneLine = (element: HtmlElement): boolean =>
  !isComponentTag(element.tag) &&
  !PARTS_OF["table"]!.has(element.tag) &&
  isContent(element) &&
  element.children.every((node) => node.kind === "text" || INLINE.has(node.tag));

const partsIn = (nodes: readonly HtmlNode[]): number =>
  nodes.filter((node) =>
    node.kind === "element"
      ? isContent(node)
      : node.parts.some((part) => part.kind === "path" || part.text.trim() !== ""),
  ).length;

/** A table that lists facts, rather than one that lays out the message around other parts. */
const isDataTable = (table: HtmlElement): boolean =>
  !elementsOf(table.children).some(
    ({ tag }) => tag === "table" || tag === "slot" || HEADINGS.test(tag) || isComponentTag(tag),
  );

/**
 * The section an element is or belongs to: the paragraph around a link, the table around a cell.
 * Undefined for the message itself, its metadata and the layout that holds everything.
 */
export const sectionAround = (
  source: string,
  file: string,
  element: Pick<SourceRange, "start">,
): SourceRange | undefined => {
  if (!file.endsWith(".html")) return undefined;
  const { children, damage } = parseHtml(file, source);
  const way = damage.length > 0 ? undefined : wayTo(children, element.start);
  if (way === undefined) return undefined;
  let at = way.length - 1;
  const parent = (): HtmlElement | undefined => way[at - 1];
  /** A column holds parts. It is none itself, even around a single one. */
  const inColumn = (): boolean => at > 1 && columnsIn(way[at - 2]!) !== undefined;
  while (
    !inColumn() &&
    INLINE.has(way[at]!.tag) &&
    parent() !== undefined &&
    holdsOneLine(parent()!)
  )
    at -= 1;
  if (PARTS_OF["list"]!.has(way[at]!.tag)) while (at > 0 && !LISTS.has(way[at]!.tag)) at -= 1;
  const cell = way.slice(0, at + 1).findLastIndex(({ tag }) => PARTS_OF["table"]!.has(tag));
  // The words of a cell belong to its table; a paragraph inside one stands on its own.
  if (cell >= 0 && (cell === at || INLINE.has(way[at]!.tag))) {
    while (at > 0 && way[at]!.tag !== "table") at -= 1;
    if (way[at]!.tag !== "table" || !isDataTable(way[at]!)) return undefined;
  }
  // A box around one part, among others, goes with that part: without it, it would stand empty.
  while (
    at > 0 &&
    !inColumn() &&
    BOXES.has(way[at - 1]!.tag) &&
    attributeOf(way[at - 1]!, "data-each") === undefined &&
    partsIn(way[at - 1]!.children) === 1 &&
    partsIn(at > 1 ? way[at - 2]!.children : children) > 1
  )
    at -= 1;
  const found = way[at]!;
  const holdsMessage =
    at === 0 &&
    partsIn(children) === 1 &&
    elementsOf(found.children).some((inner) => isContent(inner) && !INLINE.has(inner.tag));
  return holdsMessage ||
    !isContent(found) ||
    found.tag === "slot" ||
    found.tag.startsWith("wa-") ||
    elementsOf([found]).some(({ tag }) => tag === "slot")
    ? undefined
    : { start: found.start, end: found.end };
};

/**
 * The block around an element that holds nothing else, such as the paragraph a button stands in.
 * Where the element sits across the page is written there.
 */
export const boxHolding = (
  source: string,
  file: string,
  element: Pick<SourceRange, "start">,
): SourceRange | undefined => {
  if (!file.endsWith(".html")) return undefined;
  const { children, damage } = parseHtml(file, source);
  const box = damage.length > 0 ? undefined : wayTo(children, element.start)?.at(-2);
  return box === undefined || isComponentTag(box.tag) || partsIn(box.children) !== 1
    ? undefined
    : { start: box.start, end: box.end };
};

/** Move markup from one indentation to another. Preformatted text keeps every character. */
export const reindented = (markup: string, from: string, to: string, newline: string): string => {
  const [first, ...rest] = markup.split(/\r\n?|\n/);
  if (/<pre[\s>]/i.test(markup)) return markup;
  return [
    first,
    ...rest.map((line) =>
      line.trim() === "" ? "" : `${to}${line.startsWith(from) ? line.slice(from.length) : line}`,
    ),
  ].join(newline);
};

const placed = (
  source: string,
  beside: SourceRange,
  side: "before" | "after",
  markup: string,
  indented: string,
): SourceReplacement => {
  const indent = lineIndent(source, beside.start);
  const line = `${newlineOf(source)}${indent}`;
  const text = reindented(markup, indented, indent, newlineOf(source));
  const at = side === "before" ? beside.start : beside.end;
  return {
    start: at,
    end: at,
    before: "",
    after: side === "before" ? `${text}${line}` : `${line}${text}`,
  };
};

/** Put markup on its own line beside an authored element, indented as that element is. */
export const insertBeside = (
  source: string,
  beside: SourceRange,
  side: "before" | "after",
  markup: string,
): readonly SourceReplacement[] => [placed(source, beside, side, markup, "")];

/** An element with the lines it alone takes up. */
export const wholeLines = (source: string, element: SourceRange): SourceRange => {
  const indent = lineIndent(source, element.start);
  const start = element.start - indent.length;
  const alone = start === 0 || /[\r\n]/.test(source[start - 1]!);
  const tail = /^[ \t]*(?:\r\n|\n|\r)/.exec(source.slice(element.end))?.[0];
  return alone && source.slice(start, element.start) === indent && tail !== undefined
    ? { start, end: element.end + tail.length }
    : element;
};

/**
 * Move an authored element beside another one of the same file. Empty when it stands there already,
 * and null when it would have to go inside itself.
 */
export const moveBeside = (
  source: string,
  element: SourceRange,
  beside: SourceRange,
  side: "before" | "after",
): readonly SourceReplacement[] | null => {
  if (beside.start === element.start && beside.end === element.end) return [];
  if (beside.start >= element.start && beside.end <= element.end) return null;
  const between =
    side === "before"
      ? source.slice(element.end, Math.max(element.end, beside.start))
      : source.slice(beside.end, Math.max(beside.end, element.start));
  const inPlace = side === "before" ? element.end <= beside.start : beside.end <= element.start;
  if (inPlace && between.trim() === "") return [];
  const gone = wholeLines(source, element);
  return [
    { ...gone, before: source.slice(gone.start, gone.end), after: "" },
    placed(
      source,
      beside,
      side,
      source.slice(element.start, element.end),
      lineIndent(source, element.start),
    ),
  ].toSorted((left, right) => left.start - right.start);
};

/** Whether the brand supplies this tag. */
export const isBrandTag = (tag: string): boolean => Object.hasOwn(BRAND_TAGS, tag);

/** The element written at exactly this range. */
export const sectionElement = (
  source: string,
  file: string,
  range: SourceRange,
): HtmlElement | undefined => {
  const found = elementStarting(source, file, range);
  return found?.end === range.end ? found : undefined;
};
