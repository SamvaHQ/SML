// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { CompiledElement, CompiledNode } from "../compiled-template";
import { DARK_CLASS_PREFIX } from "../email/cascade";
import { PRIMITIVE_CLASSES } from "../email/primitive-css";
import { mapEmailPresentation } from "../ir/email-presentation";
import {
  isValueNode,
  type EmailLayout,
  type EmailLayoutCell,
  type EmailLayoutFrame,
} from "../ir/nodes";
import { drawEmailLayout, type CellPaint } from "../lower/email-layout";
import {
  bordersOf,
  edgesOf,
  flexItem,
  gapsOf,
  lengthOf,
  readDeclarations,
  sizeOf,
  splitTop,
  tracksOf,
  type Declarations,
  type Direction,
  type Track,
} from "./declarations";
import { buttonOf, checkOverlap, dress } from "./email-appearance";
import { commonColumns, flexLine, flexLines, gridLines, lengthIn, trackSizes } from "./flex-line";
import {
  classesOf,
  isPainted,
  LayoutEdits,
  readRaw,
  type EmailAdaptation,
  type LayoutPlanning,
} from "./layout-edits";
import {
  holdsOneList,
  isPhrase,
  leavesOf,
  PHRASES,
  placedOf,
  staticText,
  type Leaf,
} from "./layout-leaves";
import { ARRANGES, ITEM, viewsOf, type Views } from "./layout-views";
import {
  PHONE_LINE,
  portion,
  rowWidths,
  type Room,
  type RowItem,
  type RowWidths,
} from "./row-widths";

// Decides how email shows what an author laid out with modern CSS. The author's styles are first
// resolved as a browser would, at the width of a desktop reading pane and of a phone; from those,
// each flex or grid container becomes a table, each padded link a button Outlook can draw, and
// each gradient gets a solid color behind it. A web page keeps the CSS as written. What no table
// can show, such as two things on top of each other, is reported where it is written.

export interface PlannedLayout {
  readonly body: CompiledNode;
  readonly styled: CompiledNode;
  readonly adaptations: readonly EmailAdaptation[];
}

/** The reading panes and the phone a message is measured in. */
const SCREEN: Room = { narrow: 640, wide: 1920, phone: 375 };

/** Elements that can hold a table. */
const BOXES: ReadonlySet<string> = new Set([
  "div",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "center",
  "blockquote",
  "td",
  "th",
  "li",
]);

const VERTICAL: Readonly<Record<string, EmailLayoutCell["valign"]>> = {
  center: "middle",
  end: "bottom",
  "flex-end": "bottom",
  "self-end": "bottom",
  baseline: "top",
  start: "top",
  "flex-start": "top",
};

const FULL_WIDTH = "On a phone each of these takes the width of the screen, whatever its own.";

type Side = "start" | "center" | "end";
type Aligned = "left" | "center" | "right";

/** Which side a word of `justify-*`, `align-*` or `text-align` names, for a text direction. */
const sideOf = (value: string | undefined, direction: Direction): Side | undefined => {
  switch (value) {
    case "center":
      return "center";
    case "end":
    case "flex-end":
    case "self-end":
      return "end";
    case "start":
    case "flex-start":
    case "self-start":
      return "start";
    case "right":
    case "left":
      return (value === "right") === (direction === "ltr") ? "end" : "start";
    default:
      return undefined;
  }
};

const physical = (side: Side, direction: Direction): Aligned =>
  side === "center" ? "center" : (side === "end") === (direction === "ltr") ? "right" : "left";

const isStretched = (value: string | undefined): boolean =>
  value === undefined || value === "normal" || value === "stretch" || value === "auto";

const selfOr = (value: string | undefined, inherited: string | undefined): string | undefined =>
  value === undefined || value === "auto" ? inherited : value;

const flowOf = (style: Declarations): string =>
  style.get("flex-direction") ?? splitTop(style.get("flex-flow") ?? "", /\s/)[0] ?? "row";
/** The direction items follow each other in, which a reversed row turns around. */
const mainOf = (style: Declarations, direction: Direction): Direction =>
  flowOf(style) === "row-reverse" ? (direction === "ltr" ? "rtl" : "ltr") : direction;
const wrapOf = (style: Declarations): string =>
  style.get("flex-wrap") ?? splitTop(style.get("flex-flow") ?? "", /\s/)[1] ?? "nowrap";
const isFlex = (style: Declarations): boolean =>
  /^(?:inline-)?flex$/.test(style.get("display") ?? "");
const isGrid = (style: Declarations): boolean =>
  /^(?:inline-)?grid$/.test(style.get("display") ?? "");
const isInline = (style: Declarations): boolean =>
  (style.get("display") ?? "").startsWith("inline");
const isHidden = (style: Declarations): boolean => style.get("display") === "none";

/** Whether a box this wide would make a phone scroll once it stands on a line of its own. */
const outgrows = (width: number | string | undefined, stack: boolean): boolean =>
  stack && typeof width === "number" && width > PHONE_LINE;

/** How the cells of a layout follow each other on a phone. */
interface PhoneLines {
  /** One below the other, or as they stand on a desktop; `other` is neither. */
  readonly kind: "stacked" | "same" | "other";
  readonly gap: number | undefined;
  /** Where each stacked cell stands in its line. */
  readonly side: (leaf: Leaf) => Side | undefined;
}

/** What a cell does with the child it holds. */
interface Held {
  /** The layout gives the cell its width, so the child's own is dropped. */
  readonly sized?: boolean;
  /** The child is as wide as its cell. */
  readonly fills: boolean;
  readonly width?: string;
}

interface Container {
  readonly element: CompiledElement;
  readonly leaves: readonly Leaf[];
  readonly direction: Direction;
  /** The room inside it, when it is known. */
  readonly room: Room | undefined;
}

class Planner {
  readonly edits: LayoutEdits;
  readonly layouts = new Map<CompiledElement, EmailLayout>();
  /** Children whose color and border the cell around them shows. */
  readonly painted = new Set<CompiledElement>();
  private readonly views: ReadonlyMap<CompiledElement, Views>;
  /** The width a layout gives an element, whatever its own styles say. */
  private readonly rooms = new Map<CompiledElement, Room | undefined>();

  constructor(private readonly input: LayoutPlanning) {
    this.edits = new LayoutEdits(input);
    this.views = viewsOf(input.styled, input.sheet, input.resolve);
  }

  private view(element: CompiledElement): Views {
    return this.views.get(element)!;
  }

  private readonly hides = (element: CompiledElement): boolean =>
    isHidden(this.view(element).desktop);

  /** Read every element of the message, containers before what they hold. */
  visit(nodes: readonly CompiledNode[], direction: Direction, room: Room | undefined): void {
    for (const node of nodes) {
      if (isValueNode(node)) continue;
      if ("if" in node) {
        this.visit(node.then, direction, room);
        this.visit(node.else ?? [], direction, room);
      } else if ("each" in node) this.visit(node.children, direction, room);
      else if ("el" in node) {
        const written = node.attrs?.dir;
        const inner: Direction = written === "rtl" ? "rtl" : written === "ltr" ? "ltr" : direction;
        const inside = this.roomIn(node, room, inner);
        this.element(node, inner, inside);
        this.visit(node.children ?? [], inner, inside);
      }
    }
  }

  /** The room an element has for what it holds. */
  roomIn(
    element: CompiledElement,
    outer: Room | undefined,
    direction: Direction,
  ): Room | undefined {
    const given = this.rooms.has(element);
    const around = given ? this.rooms.get(element) : outer;
    if (around === undefined) return undefined;
    const { desktop, phone } = this.view(element);
    const within = (style: Declarations, room: number): number => {
      const margin = edgesOf(style, "margin", direction);
      const padding = edgesOf(style, "padding", direction);
      const edges =
        (lengthOf(padding.left) ?? 0) + (lengthOf(padding.right) ?? 0) + bordersOf(style).across;
      if (given) return room - edges;
      const size = sizeOf(style.get("width"));
      const most = sizeOf(style.get("max-width"));
      if (size === undefined && isInline(style)) return Number.NaN;
      const free = room - (lengthOf(margin.left) ?? 0) - (lengthOf(margin.right) ?? 0);
      const width = Math.min(
        size === undefined ? free : lengthIn(size, room),
        most === undefined ? Number.POSITIVE_INFINITY : lengthIn(most, room),
      );
      return style.get("box-sizing") === "content-box" && size !== undefined
        ? width
        : width - edges;
    };
    const room = {
      narrow: within(desktop, around.narrow),
      wide: within(desktop, around.wide),
      phone: within(phone, around.phone),
    };
    // The width of a cell the author drew is the table's to decide.
    return element.el === "tr" || room.narrow > 0 === false || room.wide > 0 === false
      ? undefined
      : { ...room, phone: Math.max(1, room.phone || 1) };
  }

  private element(element: CompiledElement, direction: Direction, room: Room | undefined): void {
    const views = this.view(element);
    const { base, desktop, phone } = views;
    checkOverlap(this.edits, element, [base, desktop, phone]);
    const container: Container = {
      element,
      leaves: leavesOf(element.children ?? []),
      direction,
      room,
    };
    if (isFlex(desktop)) this.flex(container);
    else if (isGrid(desktop)) this.grid(container);
    else if ((isFlex(phone) || isGrid(phone)) && !this.hides(element))
      this.edits.refuse(
        element,
        "This is laid out with flex or grid on a phone only, and a table cannot change into blocks.",
        "Use the same layout at every width.",
      );
    dress(this.edits, element, views, this.input.imageSize);
    if (element.el === "a" && !this.layouts.has(element)) {
      const button = buttonOf(this.edits, element, views);
      if (button !== undefined) this.layouts.set(element, button);
    }
  }

  /** Take the container's own layout away; the table takes its place. */
  private release(element: CompiledElement): void {
    const { base, phone, desktop, swapped } = this.view(element);
    const edit = this.edits.of(element);
    const kept = isHidden(base) || swapped || (isHidden(phone) && !isHidden(desktop));
    for (const property of base.keys())
      if (ARRANGES.test(property) || (property === "display" && !isHidden(base)))
        edit.drop.add(property);
    if (!isHidden(base) && isInline(desktop)) edit.set.set("display", "inline-block");
    else if (!isHidden(base) && PHRASES.has(element.el)) edit.set.set("display", "block");
    // A condition that shows or hides the element still has to.
    edit.without.push(ARRANGES, ...(kept ? [] : [/^display$/]));
  }

  /** Take away what placed an element in its container, and make it the block a flex item is. */
  private releaseItem(
    element: CompiledElement,
    direction: Direction,
    { sized = false, fills, width }: Held,
  ): void {
    const { base, desktop } = this.view(element);
    const edit = this.edits.of(element);
    edit.without.push(ITEM);
    for (const property of base.keys()) if (ITEM.test(property)) edit.drop.add(property);
    if (sized) {
      edit.without.push(/^width$/);
      edit.drop.add("width");
    }
    if (width !== undefined) edit.set.set("width", width);
    const margin = edgesOf(desktop, "margin", direction);
    if (margin.left === "auto" || margin.right === "auto") {
      edit.without.push(/^margin(?:-(?:left|right|inline.*))?$/);
      for (const property of base.keys())
        if (/^margin(?:-|$)/.test(property)) edit.drop.add(property);
      for (const side of ["top", "right", "bottom", "left"] as const) {
        const value = margin[side];
        if (value !== undefined && value !== "auto" && lengthOf(value) !== 0)
          edit.set.set(`margin-${side}`, value);
      }
    }
    if (isHidden(base) || this.hides(element)) return;
    // An image in a line of text leaves room below it for the letters it has no use for.
    if (element.el === "img") {
      if (base.get("display") === undefined) edit.set.set("display", "block");
    } else if (PHRASES.has(element.el)) edit.set.set("display", fills ? "block" : "inline-block");
    else if (!fills && isPainted(desktop) && sizeOf(desktop.get("width")) === undefined)
      edit.set.set("display", "inline-block");
  }

  /** The size of a child as an item of a flex row. */
  private item(
    { element, certain, looped }: Leaf,
    screen: "desktop" | "phone",
    direction: Direction,
  ): RowItem {
    const nothing = {
      basis: undefined,
      grow: 0,
      shrink: 1,
      min: undefined,
      max: undefined,
      margins: 0,
      pushed: { start: false, end: false },
      steady: undefined,
      certain,
      looped,
    };
    if (element === undefined) return nothing;
    const style = this.view(element)[screen];
    const { grow, shrink, basis } = flexItem(style);
    const attribute = element.el === "img" ? element.attrs?.width : undefined;
    const size =
      sizeOf(basis ?? style.get("width")) ??
      (typeof attribute === "string" && /^\d+$/.test(attribute)
        ? { share: 0, px: Number(attribute) }
        : undefined);
    const margin = edgesOf(style, "margin", direction);
    const padding = edgesOf(style, "padding", direction);
    const margins = (lengthOf(margin.left) ?? 0) + (lengthOf(margin.right) ?? 0);
    const [start, end] =
      direction === "ltr" ? [margin.left, margin.right] : [margin.right, margin.left];
    const words = staticText(element.children ?? []);
    // Room enough for its words in an ordinary font, which is wider than most letters need.
    const text =
      words === undefined
        ? undefined
        : words.trim().length * (lengthOf(style.get("font-size")) ?? 16) * 0.6 +
          (lengthOf(padding.left) ?? 0) +
          (lengthOf(padding.right) ?? 0) +
          bordersOf(style).across;
    const written = size?.share === 0 ? size.px : size === undefined ? text : undefined;
    return {
      ...nothing,
      basis: size,
      grow,
      shrink,
      min: sizeOf(style.get("min-width")),
      max: sizeOf(style.get("max-width")),
      margins,
      pushed: { start: start === "auto", end: end === "auto" },
      steady: written === undefined ? undefined : written + margins,
    };
  }

  /** Lay one line of text and small pieces out as text, which is all it needs. */
  private asText({ element, leaves, direction }: Container): void {
    const { desktop } = this.view(element);
    const { column, row } = gapsOf(desktop);
    this.release(element);
    const edit = this.edits.of(element);
    const side = sideOf(desktop.get("justify-content"), direction);
    if (side === "center" || side === "end") edit.set.set("text-align", physical(side, direction));
    const align = desktop.get("align-items");
    const height = this.innerHeight(desktop);
    if (align === "center" && height !== undefined) edit.set.set("line-height", `${height}px`);
    const wraps = wrapOf(desktop).startsWith("wrap");
    const [after, before] =
      direction === "ltr"
        ? (["margin-right", "margin-left"] as const)
        : (["margin-left", "margin-right"] as const);
    for (const [index, { element: piece, looped }] of leaves.entries()) {
      if (piece === undefined) continue;
      const { base, desktop: style } = this.view(piece);
      const boxed = leaves.length > 1 || edgesOf(style, "padding", direction).left !== undefined;
      this.releaseItem(piece, direction, { fills: false });
      if (this.hides(piece) || isHidden(base)) continue;
      const own = this.edits.of(piece);
      if (!boxed) {
        if (piece.el !== "img") own.set.delete("display");
        continue;
      }
      own.set.set("display", "inline-block");
      own.set.set("vertical-align", VERTICAL[align ?? ""] ?? "top");
      const margin = edgesOf(style, "margin", direction);
      const space = (name: "margin-left" | "margin-right", amount: number): void => {
        const written = margin[name === "margin-left" ? "left" : "right"];
        own.set.set(name, `${amount + (lengthOf(written) ?? 0)}px`);
      };
      const last = index === leaves.length - 1 && !looped && !wraps;
      if (column !== undefined && column > 0 && !last && leaves.length + Number(looped) > 1) {
        // On lines that are centered, or end together, the space must not push them to one side.
        if (wraps && side === "center") {
          space(after, column / 2);
          space(before, column / 2);
        } else space(wraps && side === "end" ? before : after, column);
      }
      if (wraps && row !== undefined && row > 0) own.set.set("margin-bottom", `${row}px`);
    }
  }

  /** The height an element keeps for what it holds. */
  private innerHeight(style: Declarations): number | undefined {
    const height = Math.max(
      lengthOf(style.get("height")) ?? 0,
      lengthOf(style.get("min-height")) ?? 0,
    );
    const padding = edgesOf(style, "padding", "ltr");
    const inner =
      height -
      (lengthOf(padding.top) ?? 0) -
      (lengthOf(padding.bottom) ?? 0) -
      bordersOf(style).down;
    return height === 0 || inner <= 0 ? undefined : Math.round(inner);
  }

  /** The height a layout is centered in, or set at the bottom of. */
  private frame(
    element: CompiledElement,
    vertical: string | undefined,
  ): EmailLayoutFrame | undefined {
    const { desktop, phone } = this.view(element);
    const valign = VERTICAL[vertical ?? ""];
    if (valign === undefined || valign === "top") return undefined;
    const height = this.innerHeight(desktop);
    if (height === undefined) {
      const written = desktop.get("min-height") ?? desktop.get("height");
      if (/\d[ds]?v[hwb]|\d(?:vmin|vmax)/.test(written ?? ""))
        this.edits.note(
          element,
          "loss",
          "height",
          `Email has no screen to measure, so \`${written}\` leaves this as tall as what it holds. Use a height in px.`,
        );
      return undefined;
    }
    if (!isHidden(phone) && this.innerHeight(phone) !== height)
      this.edits.note(
        element,
        "loss",
        "height",
        `Email keeps this at least ${height}px tall on a phone too.`,
      );
    return { height, valign };
  }

  private flex(container: Container): void {
    const { element, leaves, direction } = container;
    const { desktop, phone } = this.view(element);
    if (leaves.length === 0) return this.release(element);
    if (!this.ordered(container)) return;
    const flow = flowOf(desktop);
    const wrap = wrapOf(desktop);
    if (
      flow === "column-reverse" ||
      wrap === "wrap-reverse" ||
      (isFlex(phone) &&
        (flowOf(phone) === "column-reverse" ||
          (flowOf(phone) === "row-reverse" && flow !== "row-reverse")))
    )
      return this.edits.refuse(
        element,
        "Email shows these in the order they are written, at every width.",
        "Write them in the order they should be read, without a reversed direction.",
      );
    const gaps = gapsOf(desktop);
    if (gaps.row === undefined || gaps.column === undefined)
      return this.edits.refuse(
        element,
        "This gap is not a length email can draw.",
        "Use a length in px or rem.",
      );
    if (flow === "column") {
      this.column(container, gaps.row, desktop.get("align-items"), desktop.get("justify-content"));
      return;
    }
    const { leaves: shown } = placedOf(leaves, this.hides);
    const main = mainOf(desktop, direction);
    const items = shown.map((leaf) => this.item(leaf, "desktop", main));
    const several = shown.length > 1 || shown.some((leaf) => leaf.looped);
    const wraps = wrap === "wrap";
    const spaced = (desktop.get("justify-content") ?? "").startsWith("space-") && several;
    const pieces = leaves.every(
      (leaf) =>
        leaf.text || (PHRASES.has(leaf.element!.el) && isPhrase(leaf.element!.children ?? [])),
    );
    /** Whether each is as wide as its content, or as its own pixels, wherever it stands. */
    const loose =
      !spaced &&
      !(flow === "row-reverse" && several) &&
      items.every(
        ({ grow, basis, pushed }) =>
          grow === 0 && (basis?.share ?? 0) === 0 && !pushed.start && !pushed.end,
      );
    const text = !several && shown[0]!.text;
    const height = this.innerHeight(desktop);
    // The height of a line centers a few letters, and would pull longer text apart.
    const lined =
      height === undefined ||
      desktop.get("align-items") !== "center" ||
      !BOXES.has(element.el) ||
      sizeOf(desktop.get("width"))?.share === 0 ||
      isInline(desktop);
    if (
      pieces &&
      lined &&
      (loose || !several) &&
      (text || isInline(desktop) || !BOXES.has(element.el) || (wraps && loose))
    ) {
      if (leaves.length > 1)
        this.edits.note(element, "fallback", "flex", "Email sets these pieces in a line of text.");
      return this.asText(container);
    }
    if (!BOXES.has(element.el)) return this.noTable(element);
    const row = { gap: gaps.column, rowGap: gaps.row, items };
    if (wraps && several && this.wraps(container, shown, row, loose)) return;
    this.row(container, row);
  }

  /** Lay a row out that may break. Gives whether it is done; otherwise it stands on one line. */
  private wraps(
    container: Container,
    leaves: readonly Leaf[],
    row: { readonly gap: number; readonly rowGap: number; readonly items: readonly RowItem[] },
    loose: boolean,
  ): boolean {
    const { element, room } = container;
    const { items, gap } = row;
    const looped = leaves.some((leaf) => leaf.looped);
    const lines = this.lines(leaves, items, gap, room);
    if (lines?.length === 1 && !looped) return false;
    if (lines !== undefined && this.wrapped(container, row, lines)) return true;
    if (loose) {
      this.edits.note(
        element,
        "loss",
        "flex-wrap",
        "Outlook on Windows shows these below each other; elsewhere they fill each line as on the web.",
      );
      this.asText(container);
      // A box as wide as a phone has no room there for the space after it, so it takes the line.
      const wide = leaves.filter(
        ({ element: child }, at) =>
          child !== undefined && (items[at]!.basis?.px ?? 0) + gap > PHONE_LINE,
      );
      for (const { element: child } of wide)
        this.edits.of(child!).added.push(PRIMITIVE_CLASSES.stack);
      if (wide.length > 0) this.edits.note(element, "loss", "phone width", FULL_WIDTH);
      return true;
    }
    const known = items.reduce(
      (sum, { basis, margins }) => sum + (basis === undefined ? 0 : basis.px + margins),
      gap * (items.length - 1),
    );
    if (
      lines === undefined &&
      !looped &&
      items.every(({ grow, basis }) => grow === 0 && (basis?.share ?? 0) === 0) &&
      items.some(({ basis }) => basis === undefined) &&
      known < (room?.narrow ?? 600)
    ) {
      this.edits.note(
        element,
        "loss",
        "flex-wrap",
        "Email keeps these on one line, and breaks the text inside them where the web moves an item to the next line.",
      );
      return false;
    }
    this.edits.refuse(
      element,
      "Email cannot tell where this row breaks.",
      "Give the items widths that fill each line, such as calc(50% - 8px) with a gap of 16px, or use a grid with equal columns, such as grid grid-cols-2.",
    );
    return true;
  }

  /** Refuse a layout only a table can draw where no table can be. */
  private noTable(element: CompiledElement): void {
    this.edits.refuse(
      element,
      `Email draws this layout as a table, and <${element.el}> cannot hold one.`,
      `Put the layout on a <div>${element.el === "a" ? ", with the link inside it" : ""}.`,
    );
  }

  /** Refuse children that are read in another order than they are shown. */
  private ordered({ leaves }: Container): boolean {
    for (const { element: child } of leaves) {
      if (child === undefined) continue;
      const { desktop, phone } = this.view(child);
      if ([desktop, phone].every((style) => /^\+?0$/.test(style.get("order") ?? "0"))) continue;
      this.edits.refuse(
        child,
        "Email shows these in the order they are written, so `order` cannot move this.",
        "Write it where it should be read.",
      );
      return false;
    }
    return true;
  }

  /**
   * How many items each line of a wrapping row holds, when that is the same in every reading pane.
   * A repeated item gives the count of a full line.
   */
  private lines(
    leaves: readonly Leaf[],
    items: readonly RowItem[],
    gap: number,
    room: Pick<Room, "narrow" | "wide"> | undefined,
  ): readonly number[] | undefined {
    const [first] = items;
    const list = leaves.length === 1 && leaves[0]!.looped;
    if (first === undefined || (!list && leaves.some((leaf) => !leaf.certain))) return undefined;
    if (
      room === undefined &&
      items.some(({ basis, min, max, margins }) =>
        [basis?.px ?? 1, min?.px ?? 0, max?.px ?? 0, margins].some((px) => px !== 0),
      )
    )
      return undefined;
    const counts = [room?.narrow ?? 600, room?.wide ?? 600].map((width) => {
      const found = flexLines(list ? Array.from({ length: 24 }, () => first) : items, gap, width);
      return list ? found?.slice(0, 1) : found;
    });
    return counts[0]?.join() === counts[1]?.join() ? counts[0] : undefined;
  }

  /** Draw a wrapping row whose lines are known as rows of columns, if its items line up in some. */
  private wrapped(
    container: Container,
    row: { readonly gap: number; readonly rowGap: number; readonly items: readonly RowItem[] },
    lines: readonly number[],
  ): boolean {
    const { element, leaves, room, direction } = container;
    const { desktop } = this.view(element);
    const looped = leaves.some((leaf) => leaf.looped);
    if (looped && !holdsOneList(element)) return false;
    const width = room?.wide ?? 600;
    const justify = desktop.get("justify-content") ?? "normal";
    let from = 0;
    const sizes = lines.flatMap((count) => {
      const line = looped
        ? Array.from({ length: count }, () => row.items[0]!)
        : row.items.slice(from, (from += count));
      return flexLine(line, row.gap, width) ?? [];
    });
    const most = Math.max(...lines);
    if (most < 2) {
      // Each has a line of its own, on which it keeps the size a basis gave it.
      for (const [at, { element: child }] of placedOf(leaves, this.hides).leaves.entries()) {
        const { grow, basis } = row.items[at]!;
        if (child !== undefined && grow === 0 && basis !== undefined && basis.share < 100)
          this.edits
            .of(child)
            .set.set("width", basis.px === 0 ? `${basis.share}%` : `${Math.round(sizes[at]!)}px`);
      }
      this.column(container, row.rowGap, desktop.get("justify-content"), undefined);
      return true;
    }
    const [size = 0] = sizes;
    const even =
      sizes.every((other) => Math.abs(other - size) < 0.5) &&
      lines.slice(0, -1).every((count) => count === most);
    const taken = size * most + row.gap * (most - 1);
    const common = even
      ? { columns: most, spans: sizes.map(() => 1) }
      : commonColumns(sizes, row.gap, width);
    if (common === undefined || (justify.startsWith("space-") && taken < width - 1)) return false;
    const full = !even || taken >= width - 1;
    const pixel = even && !full && row.items.every(({ basis }) => basis?.share === 0);
    const side = sideOf(justify, direction);
    if (
      (looped || lines.at(-1)! < most) &&
      even &&
      ((side !== undefined && side !== "start") ||
        justify.startsWith("space-") ||
        row.items.some((item) => item.grow > 0))
    )
      this.edits.note(
        element,
        "loss",
        "flex-wrap",
        "The items of a last line that is not full keep the columns above them.",
      );
    this.rows(container, {
      tracks: Array.from({ length: common.columns }, () =>
        pixel
          ? Math.round(size)
          : even
            ? portion(size, full ? width : taken)
            : portion((width + row.gap) / common.columns - row.gap, width),
      ),
      spans: common.spans,
      widths: sizes.map((other) =>
        pixel ? Math.round(other) : portion(other, full ? width : taken),
      ),
      ...(full ? { width: "100%" } : pixel ? {} : { width: portion(taken, width) }),
      ...(full || side === undefined || side === "start" ? {} : { side }),
      gap: row.gap,
      rowGap: row.rowGap,
      lines: looped ? [most] : lines,
      feature: "flex",
    });
    return true;
  }

  /** Read a container as a phone shows it. */
  private onPhone(
    { element, direction, room }: Container,
    leaves: readonly Leaf[],
    desktopLines: readonly number[],
  ): PhoneLines {
    const { phone } = this.view(element);
    const styleOf = (leaf: Leaf): Declarations | undefined =>
      leaf.element === undefined ? undefined : this.view(leaf.element).phone;
    const gaps = gapsOf(phone);
    const none = (): undefined => undefined;
    if (isHidden(phone)) return { kind: "same", gap: gaps.row, side: none };
    // One that is left by itself takes the line.
    if (leaves.length > 1 && leaves.filter((leaf) => !isHidden(styleOf(leaf) ?? phone)).length <= 1)
      return { kind: "stacked", gap: 0, side: none };
    if (!isFlex(phone) && !isGrid(phone)) {
      const flowing = leaves.every((leaf) => {
        const display = styleOf(leaf)?.get("display");
        return (
          leaf.element === undefined ||
          (display ?? (PHRASES.has(leaf.element.el) ? "inline" : "block")).startsWith("inline")
        );
      });
      return { kind: flowing ? "same" : "stacked", gap: 0, side: none };
    }
    if (isFlex(phone) && flowOf(phone) === "column") {
      const side = (leaf: Leaf): Side | undefined => {
        const style = styleOf(leaf);
        const { pushed } = this.item(leaf, "phone", direction);
        return pushed.start
          ? pushed.end
            ? "center"
            : "end"
          : sideOf(selfOr(style?.get("align-self"), phone.get("align-items")), direction);
      };
      return { kind: "stacked", gap: gaps.row, side };
    }
    let lines: readonly number[] | undefined;
    if (isGrid(phone)) {
      const tracks = tracksOf(phone.get("grid-template-columns"));
      if (typeof tracks !== "string") {
        const columns = Math.max(1, tracks.length);
        const spans = leaves.map((leaf) => this.spanOf(styleOf(leaf), columns) ?? 1);
        lines = gridLines(
          leaves[0]?.looped === true ? Array.from({ length: columns }, () => spans[0]!) : spans,
          columns,
        );
      }
    } else if (!wrapOf(phone).startsWith("wrap")) lines = [leaves.length];
    else {
      const width = room === undefined ? undefined : { narrow: room.phone, wide: room.phone };
      lines = this.lines(
        leaves,
        leaves.map((leaf) => this.item(leaf, "phone", direction)),
        gaps.column ?? 0,
        width,
      );
    }
    const kind =
      lines === undefined || lines.join() === desktopLines.join()
        ? "same"
        : lines.every((count) => count === 1)
          ? "stacked"
          : "other";
    return { kind, gap: gaps.row, side: none };
  }

  /** Say what a phone shows otherwise, once per container. */
  private phoneLosses(
    { element }: Container,
    leaves: readonly Leaf[],
    phone: PhoneLines,
    stack: boolean,
  ): void {
    if (phone.kind === "other")
      this.edits.note(
        element,
        "loss",
        "phone columns",
        "On a phone the web shows these in another number of columns; email shows them below each other.",
      );
    if (
      !stack &&
      leaves.some(
        ({ element: child }) =>
          child !== undefined && !this.hides(child) && isHidden(this.view(child).phone),
      )
    )
      this.edits.note(
        element,
        "loss",
        "phone columns",
        "One of these is hidden on a phone, where its space stays empty.",
      );
  }

  /**
   * Where each cell puts its child, on a desktop and stacked on a phone. A cell as wide as its
   * child can take the side the phone asks for, since no desktop shows it.
   */
  private sides(
    { element, direction }: Container,
    leaves: readonly Leaf[],
    desktop: readonly { readonly side: Side | undefined; readonly snug: boolean }[],
    phone: PhoneLines | undefined,
    main: Direction = direction,
  ): readonly (Aligned | undefined)[] {
    let lost = false;
    const cells = leaves.map((leaf, at) => {
      const { side, snug } = desktop[at]!;
      const wide = side === undefined || side === "start" ? undefined : physical(side, main);
      if (phone === undefined) return wide;
      const stacked = phone.side(leaf) ?? "start";
      const narrow = stacked === "start" ? undefined : physical(stacked, direction);
      if (snug) return narrow;
      lost ||= narrow !== wide;
      return wide;
    });
    if (lost)
      this.edits.note(
        element,
        "loss",
        "phone alignment",
        "Stacked on a phone, these stand at the side of their line they have on a desktop.",
      );
    return cells;
  }

  /** Whether a child is a picture or a line of text, as wide as the cell that fits it. */
  private isLine({ element }: Leaf, width: number | string | undefined): boolean {
    return (
      element === undefined ||
      element.el === "img" ||
      (width === undefined && isPhrase(element.children ?? []))
    );
  }

  private row(
    container: Container,
    { gap, items }: { readonly gap: number; readonly items: readonly RowItem[] },
  ): void {
    const { element, leaves: children, direction, room } = container;
    const { desktop } = this.view(element);
    const { leaves, spread } = placedOf(children, this.hides);
    const reverse = flowOf(desktop) === "row-reverse";
    const main = mainOf(desktop, direction);
    const justify = desktop.get("justify-content") ?? "normal";
    const phone = this.onPhone(container, leaves, [leaves.length]);
    const widths = rowWidths(
      items,
      gap,
      isInline(desktop) ? undefined : room,
      justify,
      phone.kind === "stacked",
    );
    const full = widths.width !== undefined;
    const several = leaves.length > 1 || leaves.some((leaf) => leaf.looped);
    const flexible =
      items.some(
        ({ grow, basis, pushed }) =>
          grow > 0 || (basis?.share ?? 0) !== 0 || pushed.start || pushed.end,
      ) || justify.startsWith("space-");
    const steady =
      items.reduce((sum, item) => sum + (item.steady ?? Number.NaN), 0) + gap * (leaves.length - 1);
    // A small mark leaves the text beside it room enough on a phone.
    const mark =
      leaves.length === 2 &&
      items.filter(({ basis }) => basis?.share === 0 && basis.px <= 64).length === 1;
    const stack =
      several &&
      (phone.kind !== "same" ||
        !(
          flexible ||
          isInline(desktop) ||
          /\bnowrap\b/.test(desktop.get("flex-wrap") ?? desktop.get("flex-flow") ?? "") ||
          steady <= PHONE_LINE ||
          mark
        ));
    this.phoneLosses(container, leaves, phone, stack);
    if (widths.loss !== undefined) this.edits.note(element, "loss", "flex", widths.loss);
    const held = widths.cells;
    const aligned = this.sides(
      container,
      leaves,
      held.map(({ side, width }, at) => ({
        side,
        snug:
          (!full || (side === undefined && typeof width !== "string")) &&
          this.isLine(leaves[at]!, width),
      })),
      stack ? phone : undefined,
      main,
    );
    const across = widths.align ?? sideOf(justify, main) ?? "start";
    const alignment = full ? "left" : physical(across, main);
    const start = physical("start", direction);
    const align = full || alignment === start ? undefined : alignment;
    const vertical = desktop.get("align-items");
    const frame = this.frame(element, vertical);
    const paints = this.paints(container, leaves, (at) => held[at]!.fills, vertical, stack);
    const px = held.reduce((sum, { width }) => sum + (typeof width === "number" ? width : 0), 0);
    const rigid = stack || px + gap * (leaves.length - 1) <= PHONE_LINE;
    const cells = leaves.map((leaf, at): EmailLayoutCell => {
      const { width, nowrap } = held[at]!;
      const self =
        leaf.element === undefined ? undefined : this.view(leaf.element).desktop.get("align-self");
      const side = aligned[at] ?? (stack && align !== undefined ? start : undefined);
      return {
        ...(width === undefined ? {} : { width }),
        ...(typeof width === "number" && rigid && width <= PHONE_LINE
          ? { rigid: true as const }
          : {}),
        ...(side === undefined ? {} : { align: side }),
        valign: VERTICAL[selfOr(self, vertical) ?? ""] ?? "top",
        ...(paints[at] === undefined ? {} : { height: paints[at] }),
        ...(nowrap === true ? { nowrap } : {}),
      };
    });
    for (const [at, { element: child }] of leaves.entries())
      if (child !== undefined)
        this.rooms.set(child, this.cellRoom(room, widths, items[at]!, at, stack));
    const drawn = held.map(({ fills, width, own: part }, at): Held => ({
      // A phone that puts it at a side of its line shows it as wide as its content.
      fills: fills && (!stack || phone.side(leaves[at]!) === undefined),
      sized:
        outgrows(width, stack) ||
        (typeof width === "string" &&
          (fills || part !== undefined) &&
          items[at]!.basis !== undefined),
      ...(part === undefined ? {} : { width: part }),
    }));
    this.draw(container, spread(drawn, { fills: false }), {
      kind: "row",
      cells: spread<EmailLayoutCell>(cells, { joined: true }),
      ...(gap === 0 ? {} : { gap }),
      ...(widths.between === undefined ? {} : { between: widths.between }),
      stack,
      ...(stack && phone.gap !== undefined && phone.gap !== gap ? { stackGap: phone.gap } : {}),
      ...(widths.width === undefined ? {} : { width: widths.width }),
      ...(align === undefined ? {} : { align }),
      ...(frame === undefined ? {} : { frame }),
      ...(reverse ? { reverse: direction } : {}),
    });
    this.edits.note(
      element,
      "fallback",
      "flex",
      `Email draws this row as a table${stack ? ", which stacks on a phone" : ""}.`,
    );
  }

  /** The room a cell leaves its child, when the sizes of its line are known. */
  private cellRoom(
    room: Room | undefined,
    { sizes }: RowWidths,
    { basis, margins }: RowItem,
    at: number,
    stack: boolean,
  ): Room | undefined {
    if (room === undefined || sizes === undefined) return undefined;
    const wide = sizes.wide[at]!;
    const phone = stack
      ? room.phone
      : basis?.share === 0 && basis.px > 0
        ? Math.min(room.phone, basis.px + margins)
        : (wide / room.wide) * room.phone;
    return {
      narrow: sizes.narrow[at]! - margins,
      wide: wide - margins,
      phone: Math.max(1, phone - margins),
    };
  }

  /**
   * Let the cells of a line show the color and the border of what they hold, since a flex or grid
   * item is as tall as its line. Gives the height a cell keeps where the container has one.
   */
  private paints(
    { element, direction, room }: Container,
    leaves: readonly Leaf[],
    fills: (at: number) => boolean,
    vertical: string | undefined,
    stack: boolean,
  ): readonly (number | undefined)[] {
    const height = stack ? undefined : this.innerHeight(this.view(element).desktop);
    let uneven = false;
    let wider = false;
    const cells = leaves.map(({ element: child }, at) => {
      if (child === undefined || PHRASES.has(child.el)) return undefined;
      const { base, desktop } = this.view(child);
      if (!isPainted(desktop) || !isStretched(selfOr(desktop.get("align-self"), vertical)))
        return undefined;
      if (leaves.length === 1 && !leaves[0]!.looped && height === undefined) return undefined;
      const margin = edgesOf(desktop, "margin", direction);
      if (
        !fills(at) ||
        isHidden(base) ||
        Object.values(margin).some((side) => side !== undefined && lengthOf(side) !== 0)
      ) {
        uneven = true;
        return undefined;
      }
      this.painted.add(child);
      const width = lengthOf(this.view(child).phone.get("width"));
      wider ||= stack && width !== undefined && width < (room?.phone ?? PHONE_LINE);
      return height;
    });
    if (wider) this.edits.note(element, "loss", "phone width", FULL_WIDTH);
    if (uneven)
      this.edits.note(
        element,
        "loss",
        "equal height",
        "A color or a border here is as tall as what it holds, where the web makes it as tall as its row.",
      );
    return cells;
  }

  /** Draw cells in rows of columns. */
  private rows(
    container: Container,
    grid: {
      readonly tracks: readonly (number | string | null)[];
      /** One per cell. */
      readonly spans: readonly number[];
      readonly widths: readonly (number | string | undefined)[];
      readonly steady?: readonly boolean[];
      readonly rooms?: readonly (Room | undefined)[];
      readonly width?: string;
      readonly side?: Side;
      readonly gap: number;
      readonly rowGap: number;
      /** How many cells each line holds. */
      readonly lines: readonly number[];
      readonly feature: "flex" | "grid";
    },
  ): void {
    const { element, leaves: children, direction } = container;
    const { desktop } = this.view(element);
    const { leaves, spread } = placedOf(children, this.hides);
    const vertical = desktop.get("align-items");
    const horizontal = grid.feature === "grid" ? desktop.get("justify-items") : undefined;
    const phone = this.onPhone(container, leaves, grid.lines);
    const stack = phone.kind !== "same";
    this.phoneLosses(container, leaves, phone, stack);
    if (
      stack &&
      grid.rowGap > 0 &&
      phone.gap !== grid.rowGap &&
      (grid.lines.length > 1 || leaves[0]!.looped)
    )
      this.gapLoss(element, grid.rowGap, phone.gap);
    const held = leaves.map(({ element: child }, at) => {
      const style = child === undefined ? undefined : this.view(child).desktop;
      const { pushed } = this.item(leaves[at]!, "desktop", direction);
      const placed = selfOr(style?.get("justify-self"), horizontal);
      const side: Side | undefined = pushed.start
        ? pushed.end
          ? "center"
          : "end"
        : sideOf(placed, direction);
      // A grid item that is placed is as wide as its content; a stretched one fills its columns.
      const fills = side === undefined && isStretched(placed) && !pushed.end;
      return { side, fills, snug: false };
    });
    const aligned = this.sides(container, leaves, held, stack ? phone : undefined);
    const paints = this.paints(container, leaves, (at) => held[at]!.fills, vertical, stack);
    const cells = leaves.map(({ element: child }, at): EmailLayoutCell => {
      const width = grid.widths[at];
      const side = aligned[at];
      const span = grid.spans[at]!;
      const self = child === undefined ? undefined : this.view(child).desktop.get("align-self");
      return {
        ...(width === undefined ? {} : { width }),
        ...(typeof width === "number" &&
        width <= PHONE_LINE &&
        this.rigid(grid.tracks, grid.gap, stack)
          ? { rigid: true as const }
          : {}),
        ...(side === undefined ? {} : { align: side }),
        valign: VERTICAL[selfOr(self, vertical) ?? ""] ?? "top",
        ...(span === 1 ? {} : { span }),
        ...(grid.steady?.[at] === true ? { nowrap: true as const } : {}),
        ...(paints[at] === undefined ? {} : { height: paints[at] }),
      };
    });
    for (const [at, { element: child }] of leaves.entries())
      if (child !== undefined) this.rooms.set(child, grid.rooms?.[at]);
    this.draw(
      container,
      spread<Held>(
        held.map(({ fills }, at) => ({
          fills,
          sized:
            outgrows(grid.widths[at], stack) ||
            (grid.feature === "flex" && typeof grid.widths[at] === "string"),
        })),
        { fills: false },
      ),
      {
        kind: "row",
        cells: spread<EmailLayoutCell>(cells, { joined: true }),
        tracks: grid.tracks,
        // Browsers do not agree on the columns under a cell that covers several.
        ...(grid.spans.some((span) => span > 1) && !grid.widths.includes(undefined)
          ? { apart: true as const }
          : {}),
        ...(grid.gap === 0 ? {} : { gap: grid.gap }),
        ...(grid.rowGap === 0 ? {} : { rowGap: grid.rowGap }),
        stack,
        ...(stack && phone.gap !== undefined && phone.gap !== grid.gap
          ? { stackGap: phone.gap }
          : {}),
        ...(grid.width === undefined ? {} : { width: grid.width }),
        ...(grid.side === undefined ? {} : { align: physical(grid.side, direction) }),
      },
    );
    this.edits.note(
      element,
      "fallback",
      grid.feature,
      `Email draws this ${grid.feature === "grid" ? "grid" : "row"} as a table of ${grid.tracks.length} columns${stack ? ", which stacks on a phone" : ""}.`,
    );
  }

  /** Whether columns in pixels keep their width on a phone without pushing the message wider. */
  private rigid(tracks: readonly (number | string | null)[], gap: number, stack: boolean): boolean {
    const px = tracks.reduce<number>(
      (sum, track) => sum + (typeof track === "number" ? track : 0),
      gap * (tracks.length - 1),
    );
    return stack || px <= PHONE_LINE;
  }

  private gapLoss(element: CompiledElement, desktop: number, phone: number | undefined): void {
    this.edits.note(
      element,
      "loss",
      "gap",
      `Email keeps ${desktop}px between these rows on a phone too, where the web shows ${phone ?? 0}px.`,
    );
  }

  /** How many columns a cell covers, or `undefined` for one placed at a line of its grid. */
  private spanOf(style: Declarations | undefined, columns: number): number | undefined {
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
  }

  private grid(container: Container): void {
    const { element, leaves: children, direction, room } = container;
    const { desktop } = this.view(element);
    if (children.length === 0) return this.release(element);
    if (!this.ordered(container)) return;
    const stop = (reason: string, fix: string): void =>
      this.edits.refuse(element, `Email cannot draw this grid: ${reason}.`, fix);
    if (!BOXES.has(element.el))
      return stop(`<${element.el}> cannot hold a table`, "Put the grid on a <div>.");
    if (
      desktop.has("grid-template-areas") ||
      desktop.has("grid-template-rows") ||
      desktop.has("grid-template") ||
      desktop.has("grid") ||
      /column/.test(desktop.get("grid-auto-flow") ?? "")
    )
      return stop(
        "it places its cells by rows or by name",
        "Use grid-template-columns alone, and write the cells in the order they are read.",
      );
    const tracks = tracksOf(desktop.get("grid-template-columns"));
    if (typeof tracks === "string")
      return stop(tracks, "Name a number of columns, such as grid-cols-2.");
    const gaps = gapsOf(desktop);
    if (gaps.row === undefined || gaps.column === undefined)
      return stop("its gap is not a length", "Use a length in px or rem.");
    const { leaves } = placedOf(children, this.hides);
    if (tracks.length <= 1)
      return this.column(
        container,
        gaps.row,
        desktop.get("justify-items"),
        leaves.length === 1
          ? (desktop.get("align-items") ?? desktop.get("align-content"))
          : undefined,
      );
    const spans: number[] = [];
    for (const { element: child } of leaves) {
      const span = this.spanOf(
        child === undefined ? undefined : this.view(child).desktop,
        tracks.length,
      );
      if (span === undefined)
        return this.edits.refuse(
          child!,
          "This is placed at a line of its grid, where it could cover another cell.",
          "Write the cells in the order they are read; a cell may span columns with col-span-2.",
        );
      spans.push(span);
    }
    const looped = leaves.some((leaf) => leaf.looped);
    const even = tracks.every((track) => JSON.stringify(track) === JSON.stringify(tracks[0]));
    if (
      looped
        ? !holdsOneList(element) || !even || spans[0] !== 1
        : leaves.some((leaf) => !leaf.certain)
    )
      return stop(
        "where its cells land depends on the input",
        "Give a repeated element a grid of its own, with equal columns, and keep data-if inside a cell.",
      );
    this.gridRows(
      container,
      tracks,
      spans,
      { row: gaps.row, column: gaps.column },
      direction,
      room,
    );
  }

  private gridRows(
    container: Container,
    tracks: readonly Track[],
    spans: readonly number[],
    gaps: { readonly row: number; readonly column: number },
    direction: Direction,
    room: Room | undefined,
  ): void {
    const { element, leaves: children } = container;
    const { desktop } = this.view(element);
    const { leaves } = placedOf(children, this.hides);
    const looped = leaves[0]?.looped === true;
    const lines = looped ? [tracks.length] : gridLines(spans, tracks.length);
    const { column: gap } = gaps;
    const pixel = tracks.some((track) => typeof track === "object" && "px" in track);
    // Percentages of a width that is not known: the gaps take theirs from every column alike.
    const width = room?.wide ?? (pixel ? undefined : 1000);
    const sizesIn = (outer: number): readonly (number | undefined)[] =>
      trackSizes(tracks, room === undefined ? 0 : gap, outer);
    const sizes = sizesIn(width ?? 1000);
    const taken =
      sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0) + gap * (tracks.length - 1);
    const known = !sizes.includes(undefined);
    const fixed = tracks.every((track) => typeof track === "object" && "px" in track);
    const full = !known || width === undefined || taken >= width - 1;
    const whole = full ? (width ?? 1000) : taken;
    const fractions = tracks.filter((track) => typeof track === "object" && "fr" in track).length;
    let at = 0;
    /** The columns each cell covers. */
    const covered = spans.map((span) => {
      if (at + span > tracks.length) at = 0;
      const columns = Array.from({ length: span }, (_, next) => at + next);
      at = (at + span) % tracks.length;
      return columns;
    });
    const steady = leaves.map((leaf, cell) => {
      const { steady: needed } = this.item(leaf, "desktop", direction);
      return covered[cell]!.length === 1 && tracks[covered[cell]![0]!] === "auto"
        ? needed
        : undefined;
    });
    const calm = leaves.every(
      (_, cell) =>
        covered[cell]!.every((column) => tracks[column] !== "auto") || (steady[cell] ?? 999) <= 120,
    );
    const widthOf = (columns: readonly number[]): number | string | undefined => {
      const parts = columns.map((column) => tracks[column]!);
      if (parts.every((track) => typeof track === "object" && "px" in track))
        return columns.reduce((sum, column) => sum + sizes[column]!, gap * (columns.length - 1));
      if (parts.includes("auto")) return undefined;
      if (known && width !== undefined)
        return portion(
          columns.reduce(
            (sum, column) => sum + sizes[column]!,
            room === undefined ? 0 : gap * (columns.length - 1),
          ),
          whole,
        );
      // Beside a column its content sizes, or in a width that is not known.
      const total = tracks.reduce(
        (sum, track) => sum + (typeof track === "object" && "fr" in track ? track.fr : 0),
        0,
      );
      if (!known && fractions === 1 && !calm) return undefined;
      return portion(
        parts.reduce(
          (sum, track) => sum + (typeof track === "object" && "fr" in track ? track.fr : 0),
          0,
        ),
        total,
      );
    };
    const patterns = new Set<string>();
    let cell = 0;
    for (const count of lines) patterns.add(spans.slice(cell, (cell += count)).join());
    // Lines that break at the same places need no more columns than they have cells.
    const same = !looped && patterns.size === 1;
    const narrow = room === undefined ? undefined : sizesIn(room.narrow);
    const roomOf = (columns: readonly number[]): Room | undefined => {
      if (room === undefined || narrow === undefined || !known) return undefined;
      const gapped = gap * (columns.length - 1);
      const of = (list: readonly (number | undefined)[]): number =>
        columns.reduce((sum, column) => sum + (list[column] ?? 0), gapped);
      return {
        narrow: of(narrow),
        wide: of(sizes),
        phone: Math.min(room.phone, of(sizesIn(room.phone))),
      };
    };
    const side = sideOf(desktop.get("justify-content"), direction);
    if (!full && (desktop.get("justify-content") ?? "").startsWith("space-"))
      this.edits.note(
        element,
        "loss",
        "justify-content",
        "Email keeps the columns of this grid together at its start.",
      );
    this.rows(container, {
      tracks: same
        ? covered.slice(0, lines[0]).map((columns) => widthOf(columns) ?? null)
        : tracks.map((_, column) => widthOf([column]) ?? null),
      spans: same ? spans.map(() => 1) : spans,
      widths: covered.map(widthOf),
      steady: steady.map((needed) => calm && fractions > 0 && needed !== undefined),
      rooms: covered.map(roomOf),
      ...(full ? { width: "100%" } : fixed ? {} : { width: portion(taken, width) }),
      ...(full || side === undefined || side === "start" ? {} : { side }),
      gap,
      rowGap: gaps.row,
      lines,
      feature: "grid",
    });
  }

  private column(
    container: Container,
    gap: number,
    horizontal: string | undefined,
    vertical: string | undefined,
  ): void {
    const { element, leaves: children, direction, room } = container;
    const { desktop } = this.view(element);
    const { leaves, spread } = placedOf(children, this.hides);
    const self = isGrid(desktop) ? "justify-self" : "align-self";
    const held = leaves.map((leaf) => {
      const { pushed } = this.item(leaf, "desktop", direction);
      const style = leaf.element === undefined ? undefined : this.view(leaf.element).desktop;
      const placed = selfOr(style?.get(self), horizontal);
      const side: Side | undefined = pushed.start
        ? pushed.end
          ? "center"
          : "end"
        : pushed.end
          ? "start"
          : sideOf(placed, direction);
      return { side, fills: side === undefined && isStretched(placed), snug: false };
    });
    const phone = this.onPhone(
      container,
      leaves,
      leaves.map(() => 1),
    );
    const several = leaves.length > 1 || leaves.some((leaf) => leaf.looped);
    if (several && phone.kind === "other") this.phoneLosses(container, leaves, phone, true);
    if (several && gap > 0 && phone.gap !== undefined && phone.gap !== gap)
      this.gapLoss(element, gap, phone.gap);
    // A phone that shows blocks, or another column, may put them elsewhere in their line.
    const aligned = this.sides(
      container,
      leaves,
      held,
      isFlex(this.view(element).phone) && flowOf(this.view(element).phone) === "column"
        ? phone
        : undefined,
    );
    const pinned =
      (vertical ?? "").startsWith("space-") ||
      leaves.some(({ element: child }) => {
        if (child === undefined) return false;
        const margin = edgesOf(this.view(child).desktop, "margin", direction);
        return margin.top === "auto" || margin.bottom === "auto";
      });
    if (pinned && several)
      this.edits.note(
        element,
        "loss",
        "vertical space",
        "Email sets these one after the other from the top; none is pushed to the bottom.",
      );
    const frame = this.frame(element, vertical);
    for (const { element: child } of leaves)
      if (child !== undefined && room !== undefined) {
        const { desktop: style } = this.view(child);
        // An item that is not stretched is as wide as its content.
        if (sizeOf(style.get("width")) === undefined && !held.every(({ fills }) => fills))
          this.rooms.set(child, undefined);
      }
    if (
      (gap === 0 || !several) &&
      frame === undefined &&
      aligned.every((side) => side === undefined)
    ) {
      this.release(element);
      for (const [at, { element: child }] of children.entries())
        if (child !== undefined)
          this.releaseItem(child, direction, {
            fills: spread(held, { side: undefined, fills: true, snug: false })[at]!.fills,
          });
      return;
    }
    if (!BOXES.has(element.el)) return this.noTable(element);
    this.draw(container, spread<Held>(held, { fills: false }), {
      kind: "column",
      cells: spread<EmailLayoutCell>(
        aligned.map((align) => (align === undefined ? {} : { align })),
        { joined: true },
      ),
      ...(gap === 0 ? {} : { gap }),
      ...(frame === undefined ? {} : { frame }),
    });
    this.edits.note(
      element,
      "fallback",
      "flex",
      "Email draws this column as a table, with a row for each gap.",
    );
  }

  private draw(
    { element, leaves, direction }: Container,
    held: readonly Held[],
    layout: EmailLayout,
  ): void {
    this.release(element);
    for (const [index, { element: child }] of leaves.entries()) {
      if (child === undefined) continue;
      this.releaseItem(child, direction, held[index]!);
      const [selector] = this.input.positional.get(child) ?? [];
      if (selector !== undefined)
        this.edits.note(
          child,
          "loss",
          "selector",
          `\`${selector}\` depends on what the input repeats or leaves out, and this stands in a table cell, so email drops it. Style the items themselves, or use gap.`,
        );
    }
    this.layouts.set(element, layout);
  }
}

const isContentCell = (element: CompiledElement): boolean =>
  element.el === "td" && classesOf(element).includes(PRIMITIVE_CLASSES.email);

const contentCell = (nodes: readonly CompiledNode[]): CompiledElement | undefined => {
  for (const node of nodes) {
    if (isValueNode(node) || !("el" in node)) continue;
    const found = isContentCell(node) ? node : contentCell(node.children ?? []);
    if (found !== undefined) return found;
  }
  return undefined;
};

/** Give the page around the content cell the background the content cell came out with. */
const paintPage = (root: CompiledNode, cell: CompiledElement): CompiledNode => {
  const style = readDeclarations(cell.style);
  const plain = style.get("background");
  const color =
    style.get("background-color") ??
    (plain !== undefined && /^(?:[^\s(]+|(?:rgb|hsl)a?\([^()]*\))$/.test(plain)
      ? plain
      : undefined);
  if (color === undefined) return root;
  const dark = classesOf(cell).filter((name) => name.startsWith(DARK_CLASS_PREFIX));
  let inside = false;
  return mapEmailPresentation([root], (node) => {
    const element = node as CompiledElement;
    if (inside || (element.el !== "body" && element.el !== "table")) return node;
    inside = element.el === "table";
    const kept = [
      ...classesOf(element).filter((name) => !name.startsWith(DARK_CLASS_PREFIX)),
      ...dark,
    ];
    const { class: _class, ...attrs } = element.attrs ?? {};
    void _class;
    return {
      ...element,
      attrs: {
        ...attrs,
        ...(attrs.bgcolor === undefined ? {} : { bgcolor: color }),
        ...(kept.length === 0 ? {} : { class: kept.join(" ") }),
      },
      style: [...readRaw(element.style).entries()]
        .map(
          ([property, value]) => `${property}:${property === "background-color" ? color : value}`,
        )
        .join(";"),
    };
  })[0]!;
};

/** Plan every layout of a message, and write the plan into its body and its email elements. */
export const planEmailLayout = (input: LayoutPlanning): PlannedLayout => {
  const cell = contentCell([input.styled]);
  if (cell === undefined) return { body: input.body, styled: input.styled, adaptations: [] };
  const planner = new Planner(input);
  const { styled } = input;
  const written = !isValueNode(styled) && "el" in styled ? styled.attrs?.dir : undefined;
  const direction = written === "rtl" ? "rtl" : "ltr";
  if (/\b(?:flex|grid)$/.test(readDeclarations(cell.style).get("display") ?? ""))
    input.refuse(
      cell.src,
      "layout-unsupported",
      "The page itself cannot be laid out with flex or grid in email.",
      "Move the layout to a <div> inside <body>.",
    );
  planner.visit(cell.children ?? [], direction, planner.roomIn(cell, SCREEN, direction));
  // The content cell holds the message and nothing the compiler generated, so the semantic
  // elements and the email elements follow each other one to one.
  const order: CompiledElement[] = [];
  mapEmailPresentation(cell.children ?? [], (node) => {
    order.push(node as CompiledElement);
    return node;
  });
  let at = 0;
  const semantic = (nodes: readonly CompiledNode[]): CompiledNode[] =>
    nodes.map((node): CompiledNode => {
      if (isValueNode(node)) return node;
      if ("if" in node)
        return {
          ...node,
          then: semantic(node.then),
          ...(node.else === undefined ? {} : { else: semantic(node.else) }),
        };
      if ("each" in node) return { ...node, children: semantic(node.children) };
      if (!("type" in node)) return node;
      const children = (list: readonly CompiledNode[] | undefined) =>
        list === undefined ? {} : { children: semantic(list) };
      if (node.type === "component") return { ...node, ...children(node.children) };
      const layout = planner.layouts.get(order[at++]!);
      return {
        ...node,
        ...children(node.children),
        ...(layout === undefined ? {} : { emailLayout: layout }),
      };
    });
  const paints = new Map<CompiledNode, CellPaint>();
  const draw = (nodes: readonly CompiledNode[]): CompiledNode[] =>
    nodes.map((node): CompiledNode => {
      if (isValueNode(node)) return node;
      if ("if" in node)
        return {
          ...node,
          then: draw(node.then),
          ...(node.else === undefined ? {} : { else: draw(node.else) }),
        };
      if ("each" in node) return { ...node, children: draw(node.children) };
      if (!("el" in node)) return node;
      const element = {
        ...planner.edits.finished(node),
        ...(node.children === undefined ? {} : { children: draw(node.children) }),
      };
      const layout = planner.layouts.get(node);
      const drawn =
        layout === undefined
          ? element
          : drawEmailLayout(element, layout, (held) => paints.get(held));
      if (!planner.painted.has(node)) return drawn;
      const { element: bare, paint } = planner.edits.handOver(drawn);
      paints.set(bare, paint);
      return bare;
    });
  const [body] = semantic([input.body]);
  const [drawn] = draw([input.styled]);
  return {
    body: body!,
    styled: paintPage(drawn!, contentCell([drawn!])!),
    adaptations: planner.edits.adaptations,
  };
};
