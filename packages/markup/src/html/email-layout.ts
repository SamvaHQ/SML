// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { CompiledElement, CompiledNode, CompiledSource } from "../compiled-template";
import { PRIMITIVE_CLASSES } from "../email/primitive-css";
import { mapEmailPresentation } from "../ir/email-presentation";
import {
  isValueNode,
  type EmailLayout,
  type EmailLayoutCell,
  type EmailLayoutFrame,
} from "../ir/nodes";
import { drawEmailLayout, paintsCell, type CellPaint } from "../lower/email-layout";
import {
  areEven,
  breaksWords,
  contentOf,
  evenColumn,
  fontSizeOf,
  FONT_SPREAD,
  spanOf,
  wordsOf,
  type Extent,
} from "./content-width";
import {
  bordersOf,
  edgesOf,
  flexItem,
  gapsOf,
  lengthOf,
  readDeclarations,
  sizeOf,
  tracksOf,
  type Declarations,
  type Direction,
  type Track,
} from "./declarations";
import { buttonOf, checkOverlap, dress } from "./email-appearance";
import { contentCell, paintPage } from "./email-page";
import { commonColumns, flexLine, flexLines, gridLines, lengthIn, trackSizes } from "./flex-line";
import { isPainted, LayoutEdits, type EmailAdaptation, type LayoutPlanning } from "./layout-edits";
import { holdsOneList, isPhrase, leavesOf, PHRASES, placedOf, type Leaf } from "./layout-leaves";
import { ARRANGES, ITEM, viewsOf, type Views } from "./layout-views";
import {
  VERTICAL,
  sideOf,
  physical,
  isStretched,
  selfOr,
  flowOf,
  mainOf,
  wrapOf,
  isFlex,
  isGrid,
  isInline,
  isBlank,
  isHidden,
  type Aligned,
  type Side,
} from "./layout-words";
import {
  measured,
  PHONE_LINE,
  portion,
  rowWidths,
  HUGGED,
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

/** The narrowest phone a message has to fit. */
const NARROWEST_PHONE = 320;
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

const CROWDED =
  "A word or a picture here is wider than the column it stands in. On the web it hangs over; email makes the column wider.";
/** Pixels a reader may see a column move by. */
const SEEN = 4;
const WIDENS =
  "The narrowest phones have no room for these columns, so the email gets wider than the screen. Show fewer of them there, as grid-cols-1 sm:grid-cols-2 or flex-col sm:flex-row does, or let long words break with overflow-wrap: anywhere.";
const FULL_WIDTH = "On a phone each of these takes the width of the screen, whatever its own.";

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
}

/** How wide an element is on the inside. */
interface Place {
  /** `undefined` when neither the source nor the layout around it says. */
  readonly room: Room | undefined;
  /** Its content decides its width, or that of a box around it. */
  readonly hugs?: "self" | "around" | undefined;
  /** Nothing around it squeezes it below what its content asks for. */
  readonly roomy?: boolean | undefined;
  /** Pixels it has on the narrowest phone, at most, whether or not `room` is known. */
  readonly small?: number;
  /** It holds one element and nothing else. */
  readonly only?: boolean;
}

/** What an element hands down to what it holds. */
interface Flow extends Place {
  readonly direction: Direction;
  /** The side its text stands at. */
  readonly text: Side;
  /** Pixels its text is tall. */
  readonly font: number;
  /** An element around it breaks its words at any letter. */
  readonly breaks?: boolean;
  /** A table around it, which is measured with all it holds, keeps its columns on a phone. */
  readonly held?: boolean;
  /** A cell around it keeps its text on one line. */
  readonly nowrap?: boolean;
  /** What the nearest layout around it is. */
  readonly within?: "flex" | "grid";
}

interface Container extends Flow {
  readonly element: CompiledElement;
  readonly leaves: readonly Leaf[];
}

/** Elements a browser gives space above and below. */
const SPACED: ReadonlySet<string> = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "dl",
  "blockquote",
  "pre",
  "figure",
  "hr",
]);

class Planner {
  readonly edits: LayoutEdits;
  readonly layouts = new Map<CompiledElement, EmailLayout>();
  /** Children whose color and border the cell around them shows. */
  readonly painted = new Set<CompiledElement>();
  private readonly views: ReadonlyMap<CompiledElement, Views>;
  /** The width a layout gives an element, whatever its own styles say. */
  private readonly rooms = new Map<CompiledElement, Place>();
  /** Items whose cell keeps their text on one line. */
  private readonly nowrap = new Set<CompiledElement>();
  /** Items whose cell gives way before their width in pixels does. */
  private readonly yielding = new Set<CompiledElement>();
  /** Containers that stand on one line on a phone, whether or not the web breaks them there. */
  private readonly unbroken = new Set<CompiledElement>();
  /** Items as tall as the row they stand in. */
  private readonly stretched = new Set<CompiledElement>();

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
  visit(nodes: readonly CompiledNode[], flow: Flow): void {
    for (const node of nodes) {
      if (isValueNode(node)) continue;
      if ("if" in node) {
        this.visit(node.then, flow);
        this.visit(node.else ?? [], flow);
      } else if ("each" in node) this.visit(node.children, flow);
      else if ("el" in node) {
        const written = node.attrs?.dir;
        const direction: Direction =
          written === "rtl" ? "rtl" : written === "ltr" ? "ltr" : flow.direction;
        const { desktop } = this.view(node);
        let inside: Flow = {
          ...this.placeIn(node, flow, direction),
          direction,
          text:
            sideOf(desktop.get("text-align"), direction) ??
            (node.el === "center" ? "center" : flow.text),
          font: fontSizeOf(node, desktop, flow.font),
          breaks: breaksWords(desktop, flow.breaks === true),
          held: flow.held === true,
          only: (node.children ?? []).filter((child) => !isBlank(child)).length === 1,
          nowrap: this.nowrap.has(node) || flow.nowrap === true,
          ...(flow.within === undefined ? {} : { within: flow.within }),
        };
        // What the author gave a width of its own breaks its text there.
        if (inside.nowrap === true && !this.nowrap.has(node) && desktop.has("width")) {
          if (node.el !== "img" && !desktop.has("white-space"))
            this.edits.of(node).set.set("white-space", "normal");
          inside = { ...inside, nowrap: false };
        }
        this.element(node, inside);
        const layout = this.layouts.get(node);
        const holds = layout !== undefined && layout.kind !== "button";
        const stacks = holds && layout.kind === "row" && layout.stack;
        this.visit(
          node.children ?? [],
          holds
            ? {
                ...inside,
                within: isGrid(desktop) ? "grid" : "flex",
                held: !stacks || inside.held === true,
              }
            : inside,
        );
        if (holds && !stacks && flow.held !== true) this.widens(node, inside);
      }
    }
  }

  /** The least pixels a container takes on a phone, as a browser or as its table lays it out. */
  private least(
    element: CompiledElement,
    { font, small, breaks }: Pick<Flow, "font" | "small" | "breaks">,
    drawn: boolean,
  ): Extent {
    const style = (child: CompiledElement): Declarations => {
      const { phone } = this.view(child);
      if (!drawn) return phone;
      const layout = this.layouts.get(child);
      return new Map([
        ...[...phone].filter(([property]) => property !== "width" || !this.yielding.has(child)),
        ...(this.nowrap.has(child) ? [["white-space", "nowrap"] as const] : []),
        ...(this.unbroken.has(child) ? [["flex-wrap", "nowrap"] as const] : []),
        ...(layout?.kind === "row" && layout.stack
          ? ([
              ["display", "flex"],
              ["flex-direction", "column"],
            ] as const)
          : []),
      ]);
    };
    return contentOf(element, { style, atLeast: true, breaks: breaks === true }, font, small)!;
  }

  /** Pixels an element has on the narrowest phone, with its own padding and borders. */
  private phoneRoom(element: CompiledElement, small: number): number {
    const { phone } = this.view(element);
    const padding = edgesOf(phone, "padding", "ltr");
    return (
      small +
      (lengthOf(padding.left) ?? 0) +
      (lengthOf(padding.right) ?? 0) +
      bordersOf(phone).across
    );
  }

  /** Say where a table needs more than a phone has, though a browser finds a way to fit. */
  private widens(element: CompiledElement, flow: Flow): void {
    if (flow.small === undefined) return;
    const given = this.phoneRoom(element, flow.small);
    const email = this.least(element, flow, true).firm;
    // What hangs over on the web may do so in the space beside the message.
    const beside = (NARROWEST_PHONE - given) / 2;
    if (email > given + 1 && email > this.least(element, flow, false).least - beside + 1)
      this.edits.note(element, "loss", "phone width", WIDENS);
  }

  /** The room an element has for what it holds. */
  placeIn(element: CompiledElement, outer: Place, direction: Direction): Place {
    const own = this.rooms.get(element);
    const given = own?.room !== undefined;
    const around = (own ?? outer).room ?? {
      narrow: Number.NaN,
      wide: Number.NaN,
      phone: Number.NaN,
    };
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
    const small =
      outer.small === undefined ? {} : { small: this.smallest(phone, outer.small, direction) };
    // The width of a cell the author drew is the table's to decide.
    if (element.el === "tr") return { room: undefined };
    if (room.narrow > 0 && room.wide > 0)
      return {
        ...small,
        room: { ...room, phone: Math.max(1, room.phone || Math.min(room.narrow, 320)) },
      };
    if (own?.hugs === "self" || isInline(desktop))
      return { ...small, room: undefined, hugs: "self", roomy: own?.roomy };
    if (outer.hugs === undefined) return { ...small, room: undefined, roomy: false };
    const self = outer.hugs === "self" && outer.only === true;
    return {
      ...small,
      room: undefined,
      hugs: self ? "self" : "around",
      roomy: self && outer.roomy,
    };
  }

  /**
   * The most an element can take for its content on the narrowest phone before the message gets
   * wider than the screen. A width of its own is no limit: a table in it grows past that.
   */
  private smallest(style: Declarations, around: number, direction: Direction): number {
    const sides = ["margin", "padding"].map((edge) => edgesOf(style, edge as "margin", direction));
    return sides.reduce(
      (room, { left, right }) => room - (lengthOf(left) ?? 0) - (lengthOf(right) ?? 0),
      around - bordersOf(style).across,
    );
  }

  private element(element: CompiledElement, flow: Flow): void {
    if (this.input.generated.has(element)) return;
    const views = this.view(element);
    const { base, desktop, phone } = views;
    checkOverlap(this.edits, element, [base, desktop, phone]);
    const container: Container = { ...flow, element, leaves: leavesOf(element.children ?? []) };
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
    { sized = false, fills }: Held,
  ): void {
    const { base, desktop } = this.view(element);
    const edit = this.edits.of(element);
    edit.without.push(ITEM);
    for (const property of base.keys()) if (ITEM.test(property)) edit.drop.add(property);
    if (sized) {
      edit.set.delete("width");
      edit.without.push(/^width$/);
      edit.drop.add("width");
    }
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
    else if (!fills && isPainted(element, desktop) && sizeOf(desktop.get("width")) === undefined)
      edit.set.set("display", "inline-block");
  }

  /** The size of a child as an item of a flex row. */
  private item(
    { element, words, certain, looped }: Leaf,
    screen: "desktop" | "phone",
    { direction, font, breaks = false }: Container,
    main: Direction = direction,
  ): RowItem {
    const read = (child: CompiledElement): Declarations => this.view(child)[screen];
    const reading = { style: read, breaks };
    const extent =
      element === undefined
        ? wordsOf([words ?? ""], reading, font)
        : contentOf(element, reading, font);
    const nothing = {
      basis: undefined,
      grow: 0,
      shrink: 1,
      min: undefined,
      max: undefined,
      margins: 0,
      edges: 0,
      floor: { content: extent?.least ?? 0, width: undefined },
      pushed: { start: false, end: false },
      extent,
      rigid: false,
      shows: false,
      certain,
      looped,
    };
    if (element === undefined) return nothing;
    const style = read(element);
    const { grow, shrink, basis } = flexItem(style);
    const width = sizeOf(style.get("width"));
    const size =
      sizeOf(basis ?? style.get("width")) ??
      (element.el === "img" && extent !== undefined ? { share: 0, px: extent.most } : undefined);
    const margin = edgesOf(style, "margin", direction);
    const padding = edgesOf(style, "padding", direction);
    const [start, end] = main === "ltr" ? [margin.left, margin.right] : [margin.right, margin.left];
    const clips = /^(?:hidden|clip|auto|scroll)$/.test(style.get("overflow") ?? "");
    return {
      ...nothing,
      basis: size,
      grow,
      shrink,
      min: sizeOf(style.get("min-width")),
      max: sizeOf(style.get("max-width")),
      margins: (lengthOf(margin.left) ?? 0) + (lengthOf(margin.right) ?? 0),
      edges:
        (lengthOf(padding.left) ?? 0) + (lengthOf(padding.right) ?? 0) + bordersOf(style).across,
      floor: {
        content: clips ? 0 : (extent?.least ?? 0),
        width: element.el === "img" ? size : width,
      },
      pushed: { start: start === "auto", end: end === "auto" },
      rigid: size?.share === 0 && size.px > 0 && (element.el === "img" || shrink === 0),
      shows: this.shows(element),
    };
  }

  private showsAt({ element }: Leaf): boolean {
    return element !== undefined && this.shows(element);
  }

  /** Whether an element, or something in it, shows how wide the element is. */
  private shows(element: CompiledElement, inside = false): boolean {
    const { desktop, base } = this.view(element);
    return (
      isPainted(element, desktop, base) ||
      (desktop.get("text-align") ?? "start") !== "start" ||
      (inside && (isFlex(desktop) || isGrid(desktop))) ||
      (element.children ?? []).some(
        (child) => !isValueNode(child) && "el" in child && this.shows(child, true),
      )
    );
  }

  /** Pixels a child needs to stay on one line, when that is known. */
  private steady({ basis, extent, margins }: RowItem): number {
    return (basis?.share === 0 && basis.px > 0 ? basis.px : (extent?.most ?? Number.NaN)) + margins;
  }

  /**
   * The box a child stands in when its cell is wider than itself. The side of a cell is the side
   * of its text too, which is all a picture or a line of text needs.
   */
  private box(
    leaf: Leaf,
    side: Side | undefined,
    container: Container,
  ): { readonly box?: EmailLayoutCell["box"]; readonly side?: Side } {
    const { element } = leaf;
    const { text, direction, room } = container;
    const { extent, margins } = this.item(leaf, "desktop", container);
    const placed = side ?? "start";
    const given = Math.min(PHONE_LINE, room?.narrow ?? PHONE_LINE, room?.phone ?? PHONE_LINE);
    const line = extent?.single === true && extent.most * FONT_SPREAD[2] + margins <= given;
    const align = physical(text, direction);
    const plain = placed === "start" ? {} : { side: placed };
    if (element === undefined)
      return line || (placed === "start" && text === "start")
        ? plain
        : { side: placed, box: { align } };
    if (element.el === "img") return text === "start" ? plain : { side: placed };
    const { desktop } = this.view(element);
    const size = sizeOf(desktop.get("width"));
    if (size !== undefined) {
      const width =
        size.share === 0
          ? Math.round(size.px + margins)
          : size.px === 0 && margins === 0
            ? `${size.share}%`
            : room === undefined
              ? undefined
              : portion(lengthIn(size, room.wide) + margins, room.wide);
      return (placed === "start" && text === "start") || width === undefined
        ? plain
        : { side: placed, box: { width, align } };
    }
    if (
      line &&
      (PHRASES.has(element.el) || (!isPainted(element, desktop) && !desktop.has("text-align")))
    )
      return text === "start" ? plain : { side: placed };
    return placed === "start" && text === "start" && !this.shows(element)
      ? plain
      : { side: placed, box: { align } };
  }

  /** Lay one line of text and small pieces out as text, which is all it needs. */
  private asText(container: Container): void {
    const { element, leaves, direction } = container;
    const { desktop } = this.view(element);
    const { column, row } = gapsOf(desktop);
    this.release(element);
    const edit = this.edits.of(element);
    const side = sideOf(desktop.get("justify-content"), direction) ?? "start";
    if (side !== container.text) edit.set.set("text-align", physical(side, direction));
    const align = desktop.get("align-items");
    const height = this.innerHeight(desktop);
    if (align === "center" && height !== undefined) edit.set.set("line-height", `${height}px`);
    const wraps = wrapOf(desktop).startsWith("wrap") && !this.keepsLine(container, column ?? 0);
    const drops =
      wraps && leaves.length + Number(leaves[0]!.looped) > 1 && row !== undefined && row > 0;
    if (drops)
      this.edits.note(
        element,
        "loss",
        "gap",
        "Email leaves the gap between the lines below the last one too.",
      );
    const around = physical(container.text, direction);
    const [after, before] =
      direction === "ltr"
        ? (["margin-right", "margin-left"] as const)
        : (["margin-left", "margin-right"] as const);
    for (const [index, { element: piece, looped }] of leaves.entries()) {
      if (piece === undefined) continue;
      const { base, desktop: style } = this.view(piece);
      const boxed =
        leaves.length > 1 ||
        piece.el === "img" ||
        style.has("width") ||
        edgesOf(style, "padding", direction).left !== undefined;
      this.releaseItem(piece, direction, { fills: false });
      if (this.hides(piece) || isHidden(base)) continue;
      const own = this.edits.of(piece);
      if (!boxed) {
        own.set.delete("display");
        continue;
      }
      own.set.set("display", "inline-block");
      own.set.set("vertical-align", VERTICAL[align ?? ""] ?? "top");
      if (side !== container.text && piece.el !== "img" && !style.has("text-align"))
        own.set.set("text-align", around);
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
      if (drops) own.set.set("margin-bottom", `${row}px`);
    }
  }

  /** Whether the pieces of a line that may break fit on it, on a phone as well. */
  private keepsLine(container: Container, gap: number): boolean {
    const { leaves, room } = container;
    const taken = leaves.map((leaf) => {
      const { extent, basis, margins, looped } = this.item(leaf, "desktop", container);
      if (looped || (basis?.share ?? 0) !== 0) return Number.POSITIVE_INFINITY;
      return basis === undefined
        ? (extent?.most ?? Number.POSITIVE_INFINITY) * FONT_SPREAD[2] + margins
        : basis.px + margins;
    });
    const given = Math.min(PHONE_LINE, room?.narrow ?? PHONE_LINE, room?.phone ?? PHONE_LINE);
    return taken.reduce((sum, width) => sum + width, gap * (leaves.length - 1)) <= given;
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
    const items = shown.map((leaf) => this.item(leaf, "desktop", container, main));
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
      (text || isInline(desktop) || !BOXES.has(element.el) || (wraps && loose && several))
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
      items.some(({ basis, min, max, margins, edges }) =>
        [basis?.px ?? 1, min?.px ?? 0, max?.px ?? 0, margins, edges].some((px) => px !== 0),
      )
    )
      return undefined;
    const counts = FONT_SPREAD.flatMap((spread) =>
      [room?.narrow ?? 600, room?.wide ?? 600].map((width) => {
        const line = measured(items, spread);
        const found = flexLines(
          list ? Array.from({ length: 24 }, () => line[0]!) : line,
          gap,
          width,
        );
        return list ? found?.slice(0, 1) : found;
      }),
    );
    return counts.every((found) => found?.join() === counts[0]?.join()) ? counts[0] : undefined;
  }

  /** Draw a wrapping row whose lines are known as rows of columns, if its items line up in some. */
  private wrapped(
    container: Container,
    row: { readonly gap: number; readonly rowGap: number; readonly items: readonly RowItem[] },
    lines: readonly number[],
  ): boolean {
    const { element, leaves, room, direction } = container;
    if (row.items.some(({ basis }) => basis === undefined)) return false;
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
      const whole = placedOf(leaves, this.hides).leaves.flatMap(({ element: child }, at) =>
        child !== undefined && row.items[at]!.grow > 0 ? [child] : [],
      );
      this.column(container, row.rowGap, justify, undefined, new Set(whole));
      return true;
    }
    const [size = 0] = sizes;
    const even =
      sizes.every((other) => Math.abs(other - size) < 0.5) &&
      lines.slice(0, -1).every((count) => count === most);
    const taken = even ? size * most + row.gap * (most - 1) : width;
    const common = even
      ? { columns: most, spans: sizes.map(() => 1) }
      : commonColumns(sizes, row.gap, width);
    if (common === undefined || (even && justify.startsWith("space-") && taken < width - 1))
      return false;
    const full = taken >= width - 1;
    const pixel = even && !full && row.items.every(({ basis }) => basis?.share === 0);
    const side = sideOf(justify, direction);
    let next = 0;
    const short = lines.some((count) => {
      const line = sizes.slice(next, (next += count));
      return line.reduce((sum, item) => sum + item, row.gap * (count - 1)) < taken - 1;
    });
    if (
      (looped || short) &&
      ((side !== undefined && side !== "start") ||
        justify.startsWith("space-") ||
        row.items.some((item) => item.grow > 0))
    )
      this.edits.note(
        element,
        "loss",
        "flex-wrap",
        "The items of a line that is not full keep the columns of the others.",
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
    container: Container,
    leaves: readonly Leaf[],
    desktopLines: readonly number[],
  ): PhoneLines {
    const { element, direction, room } = container;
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
        const { pushed } = this.item(leaf, "phone", container);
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
        const spans = leaves.map((leaf) => spanOf(styleOf(leaf), columns) ?? 1);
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
        leaves.map((leaf) => this.item(leaf, "phone", container)),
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
    const start = physical("start", direction);
    const cells = leaves.map((leaf, at) => {
      const { side, snug } = desktop[at]!;
      const wide = side === undefined ? undefined : physical(side, main);
      if (phone === undefined) return wide;
      const stacked = phone.side(leaf) ?? "start";
      const narrow = stacked === "start" ? undefined : physical(stacked, direction);
      if (snug) return narrow;
      lost ||= (narrow ?? start) !== (wide ?? start);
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
    const { element, leaves: children, direction, room, hugs, text } = container;
    const { desktop } = this.view(element);
    const { leaves, spread } = placedOf(children, this.hides);
    const reverse = flowOf(desktop) === "row-reverse";
    const main = mainOf(desktop, direction);
    const justify = desktop.get("justify-content") ?? "normal";
    const phone = this.onPhone(container, leaves, [leaves.length]);
    const several = leaves.length > 1 || leaves.some((leaf) => leaf.looped);
    const flexible =
      items.some(
        ({ grow, basis, pushed }) =>
          grow > 0 || (basis?.share ?? 0) !== 0 || pushed.start || pushed.end,
      ) || justify.startsWith("space-");
    const steady =
      items.reduce((sum, item) => sum + this.steady(item), 0) + gap * (leaves.length - 1);
    // A small mark leaves the text beside it room enough on a phone.
    const mark =
      leaves.length === 2 &&
      items.filter(({ basis }) => basis?.share === 0 && basis.px <= 64).length === 1;
    // The author wants one line, or a line is all this can be.
    const kept =
      isInline(desktop) ||
      /\bnowrap\b/.test(desktop.get("flex-wrap") ?? desktop.get("flex-flow") ?? "");
    // Measured on one line, which is how it is drawn unless it stacks.
    this.unbroken.add(element);
    const cramped =
      container.small !== undefined &&
      this.least(element, container, true).firm > this.phoneRoom(element, container.small) + 1;
    const stack =
      several &&
      (phone.kind !== "same" ||
        !(kept || (!cramped && (flexible || steady <= PHONE_LINE || mark))));
    this.phoneLosses(container, leaves, phone, stack);
    if (stack) this.unbroken.delete(element);
    const widths = rowWidths(items, {
      gap,
      justify: sideOf(justify, main) ?? justify,
      room,
      hugs,
      stacked: stack,
    });
    const full = widths.width !== undefined;
    // Squeezed by what stands around it, it has items that give way by amounts a table does not.
    const yields = items.some(
      ({ grow, shrink, basis, rigid }) =>
        grow > 0 || (basis !== undefined && basis.share === 0 && shrink > 0 && !rigid),
    );
    if (hugs === "self" && container.roomy === false && several && yields)
      this.edits.note(element, "loss", "flex", HUGGED);
    if (widths.loss !== undefined) this.edits.note(element, "loss", "flex", widths.loss);
    this.crowded(
      container,
      leaves,
      items,
      gap,
      widths,
      (at) => at < leaves.length - 1 || widths.align !== undefined || full,
    );
    const held = widths.cells;
    const boxes = leaves.map((leaf, at) =>
      held[at]!.fills ? {} : this.box(leaf, held[at]!.side, container),
    );
    const aligned = this.sides(
      container,
      leaves,
      held.map(({ side, width }, at) => ({
        side: boxes[at]!.side,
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
    if (several) this.stretch(leaves, vertical);
    const paints = this.paints(container, leaves, (at) => held[at]!.fills, vertical, stack);
    const least = items.reduce(
      (sum, { basis, margins, extent }) =>
        sum + Math.max(basis?.share === 0 ? basis.px : 0, extent?.firm ?? 0) + margins,
      gap * (leaves.length - 1),
    );
    // Percentages come first, and may leave a cell in pixels less than it asks for.
    const squeezed =
      stack ||
      room === undefined ||
      room.wide - room.narrow >= 1 ||
      held.some(({ width }) => typeof width === "string");
    const calm = stack || least <= Math.min(PHONE_LINE, (room?.phone ?? PHONE_LINE) - 55);
    // An item is no narrower than the widths written inside it, whatever stands beside it.
    const rigid = items.map(
      (item, at) =>
        item.rigid ||
        (calm && squeezed) ||
        (container.within === "flex" &&
          item.basis !== undefined &&
          (widths.sizes?.narrow[at] ?? 0) >= item.basis.px + item.margins - 1),
    );
    const cells = leaves.map((leaf, at): EmailLayoutCell => {
      const { width, nowrap } = held[at]!;
      const self =
        leaf.element === undefined ? undefined : this.view(leaf.element).desktop.get("align-self");
      const side =
        aligned[at] ??
        (align !== undefined && (stack || text !== "start")
          ? physical(text, direction)
          : undefined);
      return {
        ...(width === undefined ? {} : { width }),
        ...(typeof width === "number" && nowrap !== true && width <= PHONE_LINE && rigid[at]!
          ? { rigid: true as const }
          : {}),
        ...(side === undefined ? {} : { align: side }),
        valign: this.settle(leaf, selfOr(self, vertical)),
        ...(paints[at] === undefined ? {} : { height: paints[at] }),
        ...(nowrap === true ? { nowrap } : {}),
        ...(held[at]!.free === true ? { free: true as const } : {}),
        ...(boxes[at]!.box === undefined ? {} : { box: boxes[at]!.box }),
      };
    });
    for (const [at, { element: child }] of leaves.entries())
      if (child !== undefined && held[at]!.nowrap === true) this.nowrap.add(child);
    for (const [at, { element: child }] of leaves.entries())
      if (child !== undefined)
        this.rooms.set(child, this.cellRoom(container, leaves[at]!, widths, items[at]!, at, stack));
    const drawn = held.map(({ fills, width }, at): Held => {
      const { basis } = items[at]!;
      const { element: child } = leaves[at]!;
      const boxed = boxes[at]!.box !== undefined;
      return {
        // A phone that puts it at a side of its line shows it as wide as its content.
        fills: boxed || (fills && (!stack || phone.side(leaves[at]!) === undefined)),
        sized:
          boxed ||
          (basis !== undefined && child !== undefined && this.painted.has(child)) ||
          outgrows(width, stack) ||
          (width === undefined && fills && basis !== undefined) ||
          (typeof width === "string" && basis !== undefined) ||
          (typeof width === "number" && basis !== undefined && !rigid[at]!),
      };
    });
    for (const [at, { element: child }] of leaves.entries())
      if (child !== undefined && drawn[at]!.sized === true && boxes[at]!.box === undefined)
        this.yielding.add(child);
    this.draw(container, spread(drawn, { fills: false }), {
      kind: "row",
      cells: spread<EmailLayoutCell>(cells, { joined: true }),
      ...(gap === 0 ? {} : { gap }),
      ...(widths.between === undefined ? {} : { between: widths.between }),
      ...(widths.trail === undefined ? {} : { trail: widths.trail }),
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
      `Email draws this row as a table${stack ? `, which stacks on a phone${cramped && phone.kind === "same" ? ", where its words and pictures do not fit beside each other" : ""}` : ""}.`,
    );
  }

  /** The room a cell leaves its child. */
  private cellRoom(
    container: Container,
    leaf: Leaf,
    { sizes }: RowWidths,
    { basis, grow, margins }: RowItem,
    at: number,
    stack: boolean,
  ): Place {
    const { room } = container;
    if (basis === undefined && grow === 0) {
      const asked = this.item(leaf, "desktop", container).extent?.most;
      const roomy =
        asked === undefined ? undefined : (sizes?.narrow[at] ?? 0) - margins >= asked - 0.5;
      return { room: undefined, hugs: "self", roomy };
    }
    if (room === undefined || sizes === undefined) return { room: undefined };
    const wide = sizes.wide[at]!;
    const phone = stack
      ? room.phone
      : basis?.share === 0 && basis.px > 0
        ? Math.min(room.phone, basis.px + margins)
        : (wide / room.wide) * room.phone;
    return {
      room: {
        narrow: sizes.narrow[at]! - margins,
        wide: wide - margins,
        phone: Math.max(1, phone - margins),
      },
    };
  }

  /** Remember which items are as tall as the row they stand in. */
  private stretch(leaves: readonly Leaf[], vertical: string | undefined): void {
    for (const { element } of leaves)
      if (
        element !== undefined &&
        isStretched(selfOr(this.view(element).desktop.get("align-self"), vertical))
      )
        this.stretched.add(element);
  }

  /** Where down its cell a child stands, or what a child as tall as its cell holds. */
  private settle({ element }: Leaf, placed: string | undefined): "top" | "middle" | "bottom" {
    if (element !== undefined && this.stretched.has(element)) {
      const { desktop } = this.view(element);
      const inner =
        isFlex(desktop) && flowOf(desktop) !== "column"
          ? desktop.get("align-items")
          : isFlex(desktop)
            ? desktop.get("justify-content")
            : undefined;
      return VERTICAL[inner ?? ""] ?? "top";
    }
    return VERTICAL[placed ?? ""] ?? "top";
  }

  /** Say where a word or a picture is wider than the column it is given, which a table widens. */
  private crowded(
    { element, room }: Container,
    leaves: readonly Leaf[],
    items: readonly RowItem[],
    gap: number,
    { sizes }: Pick<RowWidths, "sizes">,
    followed: (at: number) => boolean,
  ): void {
    const crowded = leaves.some((_, at) => {
      const { extent, margins, shows } = items[at]!;
      // What hangs over with nothing beside it looks the same in a cell that is wider for it.
      const whole = extent?.single === true && extent.most <= extent.firm + 1;
      if (whole && !shows && !followed(at)) return false;
      const given = sizes?.narrow[at];
      return extent !== undefined && given !== undefined && extent.firm + margins > given + SEEN;
    });
    const whole =
      room !== undefined &&
      sizes !== undefined &&
      sizes.narrow.reduce((sum, size) => sum + size, gap * (leaves.length - 1)) > room.narrow + 1;
    if (crowded || whole) this.edits.note(element, "loss", "width", CROWDED);
  }

  /**
   * Let the cells of a line show the color and the border of what they hold, since a flex or grid
   * item is as tall as its line. Gives the height a cell keeps where the container has one.
   */
  private paints(
    container: Container,
    leaves: readonly Leaf[],
    fills: (at: number) => boolean,
    vertical: string | undefined,
    stack: boolean,
  ): readonly (number | undefined)[] {
    const { element, direction, room } = container;
    const height = stack ? undefined : this.innerHeight(this.view(element).desktop);
    let uneven = false;
    let wider = false;
    const cells = leaves.map(({ element: child }, at) => {
      if (child === undefined || PHRASES.has(child.el)) return undefined;
      const { base, desktop } = this.view(child);
      if (!isPainted(child, desktop) || !isStretched(selfOr(desktop.get("align-self"), vertical)))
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
    if (uneven && !this.level(container, leaves))
      this.edits.note(
        element,
        "loss",
        "equal height",
        "A color or a border here is as tall as what it holds, where the web makes it as tall as its row.",
      );
    return cells;
  }

  /** Whether every painted child is as tall as its row by itself, going by its one line of text. */
  private level(container: Container, leaves: readonly Leaf[]): boolean {
    if (this.innerHeight(this.view(container.element).desktop) !== undefined) return false;
    const heights = leaves.map((leaf) => {
      const { element } = leaf;
      const { extent, basis } = this.item(leaf, "desktop", container);
      if (element === undefined || extent?.single !== true) return undefined;
      const { desktop } = this.view(element);
      if (element.el === "img") {
        const height = Number(element.attrs?.height);
        return Number.isFinite(height) ? height : undefined;
      }
      if (basis !== undefined && !(basis.share === 0 && basis.px >= extent.most * FONT_SPREAD[2]))
        return undefined;
      const size = fontSizeOf(element, desktop, container.font);
      const [padding, margin] = [
        edgesOf(desktop, "padding", "ltr"),
        edgesOf(desktop, "margin", "ltr"),
      ];
      const space = SPACED.has(element.el) ? `${size}px` : "0";
      return [padding.top, padding.bottom, margin.top ?? space, margin.bottom ?? space].reduce(
        (sum, side) => sum + (lengthOf(side) ?? 0),
        (lengthOf(desktop.get("line-height")) ?? size * 1.2) + bordersOf(desktop).down,
      );
    });
    const most = Math.max(...heights.map((height) => height ?? Number.POSITIVE_INFINITY));
    return leaves.every(
      (leaf, at) =>
        leaf.element === undefined ||
        !isPainted(leaf.element, this.view(leaf.element).desktop) ||
        heights[at]! >= most - 1,
    );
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
    const { element, leaves: children, direction, hugs } = container;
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
      const { pushed } = this.item(leaves[at]!, "desktop", container);
      const placed = selfOr(style?.get("justify-self"), horizontal);
      const side: Side | undefined = pushed.start
        ? pushed.end
          ? "center"
          : "end"
        : sideOf(placed, direction);
      // A grid item that is placed is as wide as its content; a stretched one fills its columns.
      const fills = side === undefined && isStretched(placed) && !pushed.end;
      return {
        fills,
        snug: false,
        side: undefined,
        ...(fills ? {} : this.box(leaves[at]!, side, container)),
      };
    });
    if (leaves.length > 1) this.stretch(leaves, vertical);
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
        (hugs === undefined || container.nowrap === true) &&
        this.rigid(grid.tracks, grid.gap, stack)
          ? { rigid: true as const }
          : {}),
        ...(side === undefined ? {} : { align: side }),
        valign: this.settle(leaves[at]!, selfOr(self, vertical)),
        ...(span === 1 ? {} : { span }),
        ...(grid.steady?.[at] === true ? { nowrap: true as const } : {}),
        ...(paints[at] === undefined ? {} : { height: paints[at] }),
        ...(held[at]!.box === undefined ? {} : { box: held[at]!.box }),
      };
    });
    for (const [at, { element: child }] of leaves.entries())
      if (child !== undefined && cells[at]!.nowrap === true) this.nowrap.add(child);
    for (const [at, { element: child }] of leaves.entries())
      if (child !== undefined)
        this.rooms.set(
          child,
          held[at]!.fills || sizeOf(this.view(child).desktop.get("width")) !== undefined
            ? { room: grid.rooms?.[at] }
            : { room: undefined, hugs: "self" },
        );
    this.draw(
      container,
      spread<Held>(
        held.map(({ fills, box }, at) => ({
          fills: fills || box !== undefined,
          sized:
            box !== undefined ||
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
        ...(grid.width === undefined || hugs === "self" ? {} : { width: grid.width }),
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
    if (
      tracks.length <= 1 &&
      leaves.some(
        ({ element: child }) => child !== undefined && spanOf(this.view(child).desktop, 24) !== 1,
      )
    )
      return stop(
        "a cell spans columns it does not have",
        "Name its columns, such as grid-cols-2.",
      );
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
      const span = spanOf(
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
    const snug =
      container.hugs === undefined
        ? undefined
        : this.snugColumn(container, tracks, spans, gaps.column);
    if (container.hugs !== undefined && snug === undefined)
      this.edits.note(element, "loss", "grid", HUGGED);
    this.gridRows(
      container,
      snug === undefined ? tracks : tracks.map(() => ({ px: snug })),
      spans,
      { row: gaps.row, column: gaps.column },
      direction,
      room,
    );
  }

  /** The width of the equal columns of a grid that is as wide as what it holds. */
  private snugColumn(
    container: Container,
    tracks: readonly Track[],
    spans: readonly number[],
    gap: number,
  ): number | undefined {
    const { leaves } = placedOf(container.leaves, this.hides);
    const cells = leaves.flatMap((leaf) => {
      const { extent, margins, looped } = this.item(leaf, "desktop", container);
      return extent === undefined || looped ? [] : [extent.most + margins];
    });
    if (!areEven(tracks) || cells.length < leaves.length) return undefined;
    const column = evenColumn(cells, spans, gap);
    return column * tracks.length + gap * (tracks.length - 1) <= PHONE_LINE
      ? Math.ceil(column)
      : undefined;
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
      const needed = this.steady(this.item(leaf, "desktop", container));
      return covered[cell]!.length === 1 && tracks[covered[cell]![0]!] === "auto"
        ? needed || undefined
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
    const ends = looped ? tracks.length : covered[lines[0]! - 1]!.at(-1)! + 1;
    const same = !looped && patterns.size === 1 && (lines.length === 1 || ends === tracks.length);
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
    const rooms = covered.map(roomOf);
    const wide = leaves.map((leaf) => {
      const { extent, margins } = this.item(leaf, "desktop", container);
      return { least: (extent?.firm ?? 0) + margins, most: (extent?.most ?? 0) + margins };
    });
    // One word that hangs over looks the same in a wider column, if no other column gives way.
    const [first] = wide;
    const alone = leaves.length === 1 && covered[0]![0] === 0 && first!.most <= first!.least + 1;
    const crowds = rooms.some(
      (given, index) =>
        given !== undefined &&
        wide[index]!.least > given.narrow + SEEN &&
        (!alone || this.showsAt(leaves[index]!)),
    );
    if (crowds) this.edits.note(element, "loss", "width", CROWDED);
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
        ? [...covered.slice(0, lines[0]), ...tracks.map((_, column) => [column]).slice(ends)].map(
            (columns) => widthOf(columns) ?? null,
          )
        : tracks.map((_, column) => widthOf([column]) ?? null),
      spans: same ? spans.map(() => 1) : spans,
      widths: covered.map(widthOf),
      steady: steady.map(
        (needed) => container.roomy === true || (calm && fractions > 0 && needed !== undefined),
      ),
      rooms,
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
    /** The ones that take the whole line, wherever the others stand. */
    whole: ReadonlySet<CompiledElement> = new Set(),
  ): void {
    const { element, leaves: children, direction, room, hugs } = container;
    const { desktop } = this.view(element);
    const { leaves, spread } = placedOf(children, this.hides);
    const self = isGrid(desktop) ? "justify-self" : "align-self";
    const held = leaves.map((leaf) => {
      const { pushed } = this.item(leaf, "desktop", container);
      const style = leaf.element === undefined ? undefined : this.view(leaf.element).desktop;
      const placed = selfOr(style?.get(self), horizontal);
      const wide = leaf.element !== undefined && whole.has(leaf.element);
      const side: Side | undefined = wide
        ? undefined
        : pushed.start
          ? pushed.end
            ? "center"
            : "end"
          : pushed.end
            ? "start"
            : sideOf(placed, direction);
      const fills = wide || (side === undefined && isStretched(placed));
      return {
        fills,
        snug: false,
        side: undefined,
        ...(fills ? {} : this.box(leaf, side, container)),
      };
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
    const tall = this.innerHeight(desktop) !== undefined || this.stretched.has(element);
    const pinned =
      tall &&
      ((vertical ?? "").startsWith("space-") ||
        leaves.some(({ element: child }) => {
          if (child === undefined) return false;
          const margin = edgesOf(this.view(child).desktop, "margin", direction);
          return margin.top === "auto" || margin.bottom === "auto";
        }));
    if (pinned && several)
      this.edits.note(
        element,
        "loss",
        "vertical space",
        "Email sets these one after the other from the top; none is pushed to the bottom.",
      );
    if (
      hugs !== undefined &&
      leaves.some(
        ({ element: child }, at) =>
          child !== undefined &&
          (held[at]!.side !== undefined || this.shows(child)) &&
          (sizeOf(this.view(child).desktop.get("width"))?.share ?? 0) !== 0,
      )
    )
      this.edits.note(element, "loss", "width", HUGGED);
    const frame = this.frame(element, vertical);
    for (const [at, { element: child }] of leaves.entries())
      // An item that is not stretched is as wide as its content.
      if (
        child !== undefined &&
        !held[at]!.fills &&
        sizeOf(this.view(child).desktop.get("width")) === undefined
      )
        this.rooms.set(child, { room: undefined, hugs: "self" });
    const hangs = leaves.map((leaf, at) => {
      const item = this.item(leaf, "desktop", container);
      const { width } = item.floor;
      if (leaf.element === undefined || room === undefined) return false;
      const own = width === undefined ? room.narrow : lengthIn(width, room.narrow) + item.margins;
      const least = (item.extent?.firm ?? 0) + item.margins;
      // A box at a side grows with a word in it; one that starts its line lets the word hang over.
      return own > room.narrow + SEEN || (held[at]!.side !== undefined && least > own + SEEN);
    });
    if (hangs.includes(true)) this.edits.note(element, "loss", "width", CROWDED);
    if (
      (gap === 0 || !several) &&
      frame === undefined &&
      aligned.every((side) => side === undefined) &&
      held.every(({ box }) => box === undefined) &&
      !leaves.some(({ element: child }) => child !== undefined && this.leaks(child))
    ) {
      this.release(element);
      for (const { element: child } of children)
        if (child !== undefined) this.releaseItem(child, direction, { fills: true });
      // As wide as its line now, its text still stands where a box that fits it would.
      for (const [at, { element: child }] of leaves.entries())
        if (
          child !== undefined &&
          !held[at]!.fills &&
          this.view(child).desktop.has("text-align") &&
          !this.view(child).desktop.has("width")
        )
          this.edits.of(child).set.set("text-align", physical("start", direction));
      return;
    }
    if (!BOXES.has(element.el)) return this.noTable(element);
    const drawn = held.map(({ fills, box }) => ({
      fills: fills || box !== undefined,
      sized: box !== undefined,
    }));
    this.draw(container, spread<Held>(drawn, { fills: false }), {
      kind: "column",
      cells: spread<EmailLayoutCell>(
        aligned.map((align, at) => ({
          ...(align === undefined ? {} : { align }),
          ...(held[at]!.box === undefined ? {} : { box: held[at]!.box }),
        })),
        { joined: true },
      ),
      ...(gap === 0 ? {} : { gap }),
      ...(hugs === "self" ? { hugs: true as const } : {}),
      ...(frame === undefined ? {} : { frame }),
    });
    this.edits.note(
      element,
      "fallback",
      "flex",
      "Email draws this column as a table, with a row for each gap.",
    );
  }

  /** Whether the space above or below an element would run together with that of its neighbours. */
  private leaks(element: CompiledElement): boolean {
    const { desktop } = this.view(element);
    if (isInline(desktop) || PHRASES.has(element.el)) return false;
    const margin = edgesOf(desktop, "margin", "ltr");
    const space = SPACED.has(element.el) ? "1em" : "0";
    if ([margin.top ?? space, margin.bottom ?? space].some((side) => !/^0(?:px)?$/.test(side)))
      return true;
    if (isFlex(desktop) || isGrid(desktop)) return false;
    const inside = (element.children ?? []).filter(
      (node): node is CompiledElement => !isValueNode(node) && "el" in node,
    );
    return [inside[0], inside.at(-1)].some((child) => child !== undefined && this.leaks(child));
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

const placeOf = (tag: string, src: CompiledSource | undefined): string =>
  `${tag} ${src?.join(":") ?? ""}`;

/**
 * The elements a component drew: the brand's, and those a Markdown issue writes. Each carries the
 * source of its component, where the author wrote no element of that tag.
 */
const generatedElements = (
  body: CompiledNode,
  styled: CompiledNode,
): ReadonlySet<CompiledElement> => {
  const authored = new Set<string>();
  const note = (nodes: readonly CompiledNode[]): void => {
    for (const node of nodes) {
      if (isValueNode(node)) continue;
      if ("if" in node) {
        note(node.then);
        note(node.else ?? []);
        continue;
      }
      if ("type" in node && node.type !== "component") authored.add(placeOf(node.tag, node.src));
      if ("children" in node) note(node.children ?? []);
    }
  };
  note([body]);
  const generated = new Set<CompiledElement>();
  mapEmailPresentation([styled], (node) => {
    const element = node as CompiledElement;
    if ("el" in element && !authored.has(placeOf(element.el, element.src))) generated.add(element);
    return node;
  });
  return generated;
};

/** Plan every layout of a message, and write the plan into its body and its email elements. */
export const planEmailLayout = (message: Omit<LayoutPlanning, "generated">): PlannedLayout => {
  const generated = generatedElements(message.body, message.styled);
  const input = { ...message, generated };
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
  planner.visit(cell.children ?? [], {
    ...planner.placeIn(cell, { room: SCREEN, small: NARROWEST_PHONE }, direction),
    direction,
    text: sideOf(readDeclarations(cell.style).get("text-align"), direction) ?? "start",
    font: 16,
  });
  // Without what a component drew, the email elements follow the authored ones one to one.
  const order: CompiledElement[] = [];
  mapEmailPresentation(cell.children ?? [], (node) => {
    const element = node as CompiledElement;
    if ("el" in element && !generated.has(element)) order.push(element);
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
      const element = order[at++]!;
      const layout = planner.layouts.get(element);
      const bindsPaint = planner.painted.has(element) && node.styleBindings?.some(paintsCell);
      return {
        ...node,
        ...children(node.children),
        ...(layout === undefined ? {} : { emailLayout: layout }),
        ...(bindsPaint ? { emailCellPaint: true as const } : {}),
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
