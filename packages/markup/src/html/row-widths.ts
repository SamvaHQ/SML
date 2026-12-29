import { FONT_SPREAD, type Extent } from "./content-width";
import type { Size } from "./declarations";
import { flexLine, lengthIn, type FlexItem } from "./flex-line";

// Turns the sizes a browser gives the items of one flex line into table cells. A size the source
// knows becomes a width; text that keeps its line gets a cell that fits it; and the free space of
// the line goes to empty cells, which every mail client makes equally wide.

/** The width of a container at the narrowest and the widest reading pane, and on a phone. */
export interface Room {
  readonly narrow: number;
  readonly wide: number;
  readonly phone: number;
}

export interface RowItem extends FlexItem {
  /** An `auto` margin takes the free space on this side. */
  readonly pushed: { readonly start: boolean; readonly end: boolean };
  /** The width of its content without its margins, when the source says it. */
  readonly extent: Extent | undefined;
  /** It has the width it is given whatever stands beside it, as a picture does. */
  readonly rigid: boolean;
  /** A color, a border or aligned text shows how wide it is. */
  readonly shows: boolean;
  readonly certain: boolean;
  readonly looped: boolean;
}

export interface RowCell {
  readonly width?: number | string;
  readonly nowrap?: true;
  /** Where in a cell wider than itself the item stands. */
  readonly side?: "center" | "end";
  /** The item is as wide as its cell. */
  readonly fills: boolean;
  /** Free space opens before it. */
  readonly free?: true;
}

export interface RowWidths {
  readonly cells: readonly RowCell[];
  readonly width?: "100%";
  /** Free space opens between any two items. */
  readonly between?: true;
  /** Free space opens after the last item. */
  readonly trail?: true;
  /** Where the row stands in a container it does not fill. */
  readonly align?: "center" | "end";
  /** The items with their margins, at the two widths of a reading pane. */
  readonly sizes?: { readonly narrow: readonly number[]; readonly wide: readonly number[] };
  /** What the table does not get right. */
  readonly loss?: string;
}

export interface Line {
  readonly gap: number;
  readonly justify: string;
  readonly room: Room | undefined;
  /** The container, or a box around it, is as wide as what it holds. */
  readonly hugs: "self" | "around" | undefined;
  /** The items follow each other down the page on a phone. */
  readonly stacked: boolean;
}

/** The narrowest phone, less the padding around its content. */
export const PHONE_LINE = 280;
/** The part of its room a line has on the narrowest phone. */
const NARROWEST = 0.84;
/** Pixels nobody sees a column move by. */
const UNSEEN = 5;
/** A room to try a line in when its own is not known. */
const TRIAL = 300;

const UNEVEN =
  "Email spreads these by the length of their text, so the space between them differs.";
const UNEQUAL =
  "Email gives these columns the width their text needs, not equal parts of the row. Give each a width, or use a grid with equal columns.";
const SQUEEZED =
  "The text here is long enough that the web narrows what stands beside it, which email does by other amounts. Add shrink-0 to what should keep its width, and flex-1 to the text.";
/** What a container its content sizes cannot hold. */
export const HUGGED =
  "This container is as wide as its content, so a part of it is not a width email can tell. Give the container a width.";
const PIXELS =
  "Email turns the percentage beside this text into pixels, which a phone keeps as far as it has room.";

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

/** A part of a whole as a percentage, never more than it. */
export const portion = (part: number, whole: number): string =>
  `${whole <= 0 ? 100 : Math.max(0, Math.min(100, Math.floor((part / whole) * 10_000 + 0.01) / 100))}%`;

const isShare = (size: Size | undefined): boolean => size !== undefined && size.share !== 0;

/** The items as a browser sizes them, were the font this much wider than the estimate. */
export const measured = (items: readonly RowItem[], spread = 1): readonly RowItem[] =>
  items.map((item) =>
    item.extent === undefined
      ? item
      : {
          ...item,
          basis: item.basis ?? { share: 0, px: item.extent.most * spread },
          floor: { ...item.floor, content: item.floor.content * spread },
        },
  );

/** The places where free space opens, counted from the one before the first item. */
const freePlaces = (items: readonly RowItem[], justify: string): readonly number[] => {
  const places = Array.from({ length: items.length + 1 }, (_, at) => at);
  if (items.some(({ pushed }) => pushed.start || pushed.end))
    return places.filter(
      (at) => items[at]?.pushed.start === true || items[at - 1]?.pushed.end === true,
    );
  const last = items.length;
  switch (justify) {
    case "space-between":
      return last === 1 ? [last] : places.slice(1, -1);
    case "space-around":
    case "space-evenly":
      return places;
    case "center":
      return [0, last];
    case "end":
      return [0];
    default:
      return [last];
  }
};

class LineWidths {
  private readonly keys: readonly number[];
  /** As wide as its content, which stays on one line on a phone too. */
  private tight: ReadonlySet<number> = new Set();
  private readonly places: readonly number[];

  constructor(
    private readonly items: readonly RowItem[],
    private readonly line: Line,
  ) {
    this.keys = [...items.keys()];
    this.places = freePlaces(items, line.justify);
  }

  /** Keep the text of these on its line, if that leaves a phone its width. */
  private hold(texts: readonly number[]): boolean {
    const holds = texts.length === 0 || this.fitsPhone(texts);
    this.tight = new Set(holds ? texts : []);
    return holds;
  }

  private get gaps(): number {
    return this.line.gap * (this.items.length - 1);
  }

  /** Whether the row keeps inside a phone with the text of these on one line. */
  private fitsPhone(texts: readonly number[]): boolean {
    const wide = (at: number): number => {
      const { extent, margins } = this.items[at]!;
      return extent!.most * FONT_SPREAD[2] + margins;
    };
    if (this.line.stacked) return texts.every((at) => wide(at) <= PHONE_LINE);
    const { room } = this.line;
    const least = this.keys.map((at) => {
      const item = this.items[at]!;
      if (texts.includes(at)) return wide(at);
      const px = item.basis?.px ?? 0;
      if (item.rigid) return px + item.margins;
      return Math.max(item.edges, item.extent?.firm ?? Math.min(px || 40, 40)) + item.margins;
    });
    return sum(least) + this.gaps <= (room === undefined ? PHONE_LINE : room.phone * NARROWEST);
  }

  /** The cell of an item no other changes the size of. */
  private own(at: number): RowCell {
    const { basis, margins } = this.items[at]!;
    if (basis === undefined)
      return this.tight.has(at) ? { width: 1, nowrap: true, fills: true } : { fills: true };
    if (!isShare(basis))
      return {
        width: Math.max(0, Math.round(Math.max(basis.px, this.items[at]!.edges) + margins)),
        fills: true,
      };
    const wide = this.line.room?.wide ?? TRIAL;
    return { width: portion(lengthIn(basis, wide) + margins, wide), fills: true };
  }

  private get ends(): Pick<RowWidths, "align"> {
    const [first, last] = [this.places[0], this.places.at(-1)];
    return first !== 0 ? {} : { align: last === this.items.length ? "center" : "end" };
  }

  /** Free space stands at the ends of the line only, so the line can be a table that fits it. */
  private get gathered(): boolean {
    return this.places.every((at) => at === 0 || at === this.items.length);
  }

  /** The row with an empty cell wherever free space opens. */
  private opened(cells: readonly RowCell[]): RowWidths {
    const { justify } = this.line;
    const pushed = this.items.some((item) => item.pushed.start || item.pushed.end);
    const between = !pushed && justify === "space-between" && this.items.length > 1;
    const around = !pushed && justify === "space-around";
    return {
      cells: cells.map((cell, at) =>
        !between && this.places.includes(at) ? { ...cell, free: true } : cell,
      ),
      width: "100%",
      ...(between || around ? { between: true } : {}),
      ...(!between && this.places.includes(this.items.length) ? { trail: true } : {}),
    };
  }

  /** A line in a container its content sizes, where no free space opens. */
  private hugged(): RowWidths {
    return {
      cells: this.items.map(({ basis, grow }, at) =>
        basis === undefined || grow > 0 || isShare(basis) ? { fills: true } : this.own(at),
      ),
    };
  }

  /** Every size is known, or estimated from words the source holds. */
  private settled(): RowWidths {
    const { items, keys } = this;
    const { gap } = this.line;
    const room = this.line.room ?? { narrow: TRIAL, wide: TRIAL, phone: PHONE_LINE };
    const still = (spread: number): readonly RowItem[] =>
      measured(items, spread).map((item) => ({ ...item, grow: 0, shrink: 0 }));
    const sizes = FONT_SPREAD.map((spread) => flexLine(measured(items, spread), gap, room.narrow)!);
    const wanted = FONT_SPREAD.map((spread) => flexLine(still(spread), gap, room.narrow)!);
    const wide = flexLine(measured(items), gap, room.wide)!;
    const known = this.line.room === undefined ? {} : { sizes: { narrow: sizes[1]!, wide } };
    const fits = wanted.every((line) => sum(line) + this.gaps <= room.narrow + 0.5);
    const growing = fits ? keys.filter((at) => items[at]!.grow > 0) : [];
    const spare = room.wide - sum(wide) - this.gaps;
    const texts = keys.filter((at) => items[at]!.basis === undefined);
    const short = (at: number): boolean => items[at]!.extent!.most <= 120;
    // A few words keep their line unless it is clear that they cannot.
    const changed = keys.filter((at) =>
      (texts.includes(at) && short(at) ? [1] : [0, 1, 2]).some(
        (spread) => Math.abs(sizes[spread]![at]! - wanted[spread]![at]!) > 0.5,
      ),
    );
    const calm = this.hold(texts.filter((at) => !changed.includes(at)));
    if (
      this.gathered &&
      !items.some((item) => isShare(item.basis) || item.grow > 0) &&
      (fits || texts.length > 0)
    ) {
      // A table shrinks its cells much as a line shrinks its items, though not by the same amounts.
      const near = FONT_SPREAD.every((spread, at) =>
        tableLine(measured(items, spread), gap, room.narrow).every(
          (width, cell) => Math.abs(width - sizes[at]![cell]!) <= UNSEEN,
        ),
      );
      return {
        cells: keys.map((at) => (texts.includes(at) ? { fills: true } : this.own(at))),
        ...this.ends,
        ...known,
        ...(near ? {} : { loss: SQUEEZED }),
      };
    }
    const whole =
      this.line.room === undefined
        ? sum((fits && growing.length === 0 ? keys : changed).map((at) => wide[at]!))
        : room.wide;
    /** A few words that may have to break on a phone: a little more than they are thought to need. */
    const about = (at: number): RowCell => ({
      width: portion(wide[at]! * 1.04, whole),
      fills: true,
    });
    if (fits && growing.length === 0) {
      const cells = keys.map((at) => this.own(at));
      if (spare <= 1) return { cells, width: "100%", ...known };
      if (calm || texts.every(short))
        return {
          ...this.opened(
            calm ? cells : keys.map((at) => (texts.includes(at) ? about(at) : cells[at]!)),
          ),
          ...known,
        };
      return { ...known, ...this.open() };
    }
    // One cell without a width takes what the others leave.
    if (changed.length === 1 && calm) {
      const only = changed[0]!;
      const pushed = texts.includes(only) && items[only]!.grow === 0 && this.places.includes(only);
      const side = this.places.includes(only + 1) ? "center" : "end";
      return {
        cells: keys.map((at) =>
          at !== only ? this.own(at) : pushed ? { side, fills: false } : { fills: true },
        ),
        width: "100%",
        ...known,
      };
    }
    const held = texts.filter((at) => !changed.includes(at));
    const shaky =
      texts.length > 0 &&
      keys.some((at) => {
        const found = sizes.map((line) => line[at]!);
        return (
          (changed.includes(at) || !fits) && Math.max(...found) - Math.min(...found) > 4 * UNSEEN
        );
      });
    // Text that keeps its line here gets some of what is left over, should its letters be wider.
    const ease = Math.max(0, spare / keys.length / 2);
    // What the held words get beyond their estimate comes from the items that change.
    const lent =
      fits && !calm ? sum(held.map((at) => wide[at]! * 0.04)) / Math.max(1, changed.length) : 0;
    const cells = keys.map((at) =>
      changed.includes(at) || (!fits && texts.includes(at))
        ? {
            width: portion(wide[at]! + (texts.includes(at) ? ease : 0) - lent, whole),
            fills: true,
          }
        : fits && !calm && held.includes(at)
          ? about(at)
          : this.own(at),
    );
    return {
      ...(spare > 1 && growing.length === 0
        ? this.opened(cells)
        : { cells, width: "100%" as const }),
      ...known,
      ...(fits && !calm && !held.every(short)
        ? { loss: UNEQUAL }
        : shaky
          ? { loss: fits ? UNEQUAL : SQUEEZED }
          : {}),
    };
  }

  /** The input decides some size: a cell without a width takes the free space beside it. */
  private open(): RowWidths {
    const { items, keys, places } = this;
    const { room } = this.line;
    const growing = keys.filter((at) => items[at]!.grow > 0);
    const texts = keys.filter((at) => items[at]!.basis === undefined && !growing.includes(at));
    this.hold(texts.filter((at) => items[at]!.extent !== undefined && !items[at]!.looped));
    const loose = texts.filter((at) => !this.tight.has(at));
    if (growing.length > 0) {
      const last = growing.at(-1)!;
      const others = loose.filter((at) => !growing.includes(at));
      const exact =
        growing.length === 1 &&
        items[last]!.certain &&
        (others.length === 0 || (others.every((at) => at > last) && !items[last]!.shows));
      return {
        cells: keys.map((at): RowCell =>
          growing.includes(at)
            ? { fills: true }
            : at > last && others.includes(at)
              ? { side: "end", fills: false }
              : this.own(at),
        ),
        width: "100%",
        ...(exact ? this.beside(last) : { loss: UNEQUAL }),
      };
    }
    const shares = items.some((item) => isShare(item.basis));
    if (this.gathered && !shares) return { cells: keys.map((at) => this.own(at)), ...this.ends };
    const [only] = loose;
    const [first] = places as [number, ...number[]];
    const last = places.at(-1)!;
    const beside =
      (loose.length === 1 && places.every((at) => at === only || at === only! + 1)) ||
      (loose.length === 2 && places.length === 1 && loose[0] === first - 1 && loose[1] === first);
    if (!beside && this.gathered && room !== undefined && room.wide - room.narrow < 1)
      return {
        cells: keys.map((at) => {
          const { basis, margins } = items[at]!;
          return basis === undefined
            ? { fills: true }
            : { width: Math.round(lengthIn(basis, room.wide) + margins), fills: true };
        }),
        ...this.ends,
        loss: PIXELS,
      };
    return {
      cells: keys.map((at): RowCell => {
        if (!loose.includes(at)) return this.own(at);
        const before = beside ? places.includes(at) : at >= first;
        const after = beside ? places.includes(at + 1) : at < last;
        return {
          fills: false,
          ...(before ? { side: after ? ("center" as const) : ("end" as const) } : {}),
        };
      }),
      width: "100%",
      ...(beside ? {} : { loss: UNEVEN }),
    };
  }

  /** The sizes of a line in which one item takes what the others leave. */
  private beside(growing: number): Pick<RowWidths, "sizes"> {
    const { room, gap } = this.line;
    if (room === undefined) return {};
    const items = measured(
      this.items.map((item, at) =>
        at === growing ? { ...item, basis: { share: 0, px: 0 } } : item,
      ),
    );
    const [narrow, wide] = [room.narrow, room.wide].map((width) => flexLine(items, gap, width));
    return narrow === undefined || wide === undefined ? {} : { sizes: { narrow, wide } };
  }

  read(): RowWidths {
    const { items } = this;
    const { hugs } = this.line;
    const vague =
      hugs !== undefined &&
      (items.some((item) => isShare(item.basis)) ||
        items.filter((item) => item.grow > 0).length > 1);
    const known =
      items.every(
        (item) => !item.looped && (item.basis !== undefined || item.extent !== undefined),
      ) && items.every((item) => item.certain || (item.grow === 0 && !isShare(item.basis)));
    const found = hugs === "self" ? this.hugged() : known ? this.settled() : this.open();
    return vague ? { ...found, loss: HUGGED } : found;
  }
}

/**
 * How wide the cells of a row come out when a table has less room than they ask for: text gives
 * way down to its longest word, and only then do widths in pixels.
 */
const tableLine = (items: readonly RowItem[], gap: number, room: number): readonly number[] => {
  const cells = items.map((item) => {
    const most = Math.max(item.basis!.px, item.edges) + item.margins;
    const text = item.floor.width === undefined && !item.rigid;
    const least = item.rigid ? most : Math.min(most, (item.extent?.firm ?? 0) + item.margins);
    return { most, least, text };
  });
  const free = room - gap * (items.length - 1);
  const give = (from: readonly number[], to: readonly number[]): readonly number[] => {
    const [low, high] = [sum(from), sum(to)];
    const part = high <= low ? 1 : Math.min(1, Math.max(0, (free - low) / (high - low)));
    return from.map((size, at) => size + (to[at]! - size) * part);
  };
  const least = cells.map((cell) => cell.least);
  const written = cells.map((cell) => (cell.text ? cell.least : cell.most));
  return sum(written) >= free
    ? give(least, written)
    : give(
        written,
        cells.map((cell) => cell.most),
      );
};

/** The cells a line of flex items becomes. */
export const rowWidths = (items: readonly RowItem[], line: Line): RowWidths =>
  new LineWidths(items, line).read();
