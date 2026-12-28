import type { Size } from "./declarations";
import { flexLine, lengthIn, type FlexItem } from "./flex-line";

// Turns the sizes a browser gives the items of one flex line into the widths of table cells.

/** The width of a container at the narrowest and the widest reading pane, and on a phone. */
export interface Room {
  readonly narrow: number;
  readonly wide: number;
  readonly phone: number;
}

export interface RowItem extends FlexItem {
  /** An `auto` margin takes the free space on this side. */
  readonly pushed: { readonly start: boolean; readonly end: boolean };
  /** Pixels it needs to stay on its line, when that is known and small. */
  readonly steady: number | undefined;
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
  /** The part of its cell the item takes, when its own percentage no longer says that. */
  readonly own?: string;
}

export interface RowWidths {
  readonly cells: readonly RowCell[];
  readonly width?: string;
  readonly between?: string;
  /** Where the row stands in a container it does not fill. */
  readonly align?: "center" | "end";
  /** The items with their margins, at the two widths of a reading pane. */
  readonly sizes?: { readonly narrow: readonly number[]; readonly wide: readonly number[] };
  /** What the table does not get right. */
  readonly loss?: string;
}

/** The narrowest phone, less the padding around its content. */
export const PHONE_LINE = 280;

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

/** A part of a whole as a percentage, never more than it. */
export const portion = (part: number, whole: number): string =>
  `${Math.min(100, Math.floor((part / whole) * 10_000 + 0.01) / 100)}%`;

const isShare = (size: Size | undefined): boolean => size !== undefined && size.share !== 0;

const UNEVEN =
  "Email spreads these by the length of their text, so the space between them differs.";

/** Free space around each item, as `justify-content` and `auto` margins give it out. */
const spread = (
  items: readonly RowItem[],
  justify: string,
  spare: number,
): readonly { readonly before: number; readonly after: number }[] => {
  const autos = sum(items.map(({ pushed }) => Number(pushed.start) + Number(pushed.end)));
  if (autos > 0)
    return items.map(({ pushed }) => ({
      before: pushed.start ? spare / autos : 0,
      after: pushed.end ? spare / autos : 0,
    }));
  const each = spare / items.length / 2;
  return items.map(() =>
    justify === "space-around" || justify === "space-evenly"
      ? { before: each, after: each }
      : { before: 0, after: 0 },
  );
};

/** Every size is known: each cell gets what a browser would give the item. */
const knownWidths = (
  items: readonly RowItem[],
  gap: number,
  justify: string,
  narrow: { readonly room: number; readonly sizes: readonly number[] },
  wide: { readonly room: number; readonly sizes: readonly number[] },
): RowWidths => {
  const fixed = (at: number): number | undefined => {
    const { basis, margins } = items[at]!;
    if (basis === undefined || isShare(basis) || basis.px === 0) return undefined;
    const size = basis.px + margins;
    return [narrow, wide].every(({ sizes }) => Math.abs(sizes[at]! - size) < 0.5)
      ? Math.round(size)
      : undefined;
  };
  const taken = sum(wide.sizes) + gap * (items.length - 1);
  const spare = wide.room - taken;
  const sizes = { narrow: narrow.sizes, wide: wide.sizes };
  if (spare <= 1)
    return {
      cells: items.map((_, at) => ({
        width: fixed(at) ?? portion(wide.sizes[at]!, wide.room),
        fills: true,
      })),
      width: "100%",
      sizes,
    };
  if (justify === "space-between" && items.length > 1)
    return {
      cells: items.map((_, at) => ({
        width: fixed(at) ?? portion(wide.sizes[at]!, wide.room),
        fills: true,
      })),
      width: "100%",
      between: portion(spare / (items.length - 1) + gap, wide.room),
      sizes,
    };
  const around = spread(items, justify, spare);
  if (around.some(({ before, after }) => before + after > 0))
    return {
      cells: items.map((item, at) => {
        const { before, after } = around[at]!;
        const size = wide.sizes[at]!;
        const cell = size + before + after;
        const side =
          before === 0 ? undefined : after === 0 ? ("end" as const) : ("center" as const);
        return {
          width: (cell === size ? fixed(at) : undefined) ?? portion(cell, wide.room),
          fills: cell === size,
          ...(side === undefined ? {} : { side }),
          ...(cell === size || !isShare(item.basis) ? {} : { own: portion(size, cell) }),
        };
      }),
      width: "100%",
      sizes,
      ...(justify === "space-evenly" && items.length > 1
        ? { loss: "Email gives the first and the last of these less space at the ends of the row." }
        : {}),
    };
  if (items.every((_, at) => fixed(at) !== undefined))
    return { cells: items.map((_, at) => ({ width: fixed(at)!, fills: true })), sizes };
  return {
    cells: items.map((_, at) => ({
      width: fixed(at) ?? portion(wide.sizes[at]!, taken),
      fills: true,
    })),
    width: portion(taken, wide.room),
    sizes,
  };
};

/** Content decides some size: one cell takes what is left where nothing beside it gets squeezed. */
const estimatedWidths = (
  items: readonly RowItem[],
  gap: number,
  room: Room | undefined,
  justify: string,
  prefersFirst: boolean,
): RowWidths => {
  const count = items.length;
  const written = (at: number): number | string | undefined => {
    const { basis, margins, grow } = items[at]!;
    if (basis === undefined || grow > 0) return undefined;
    if (!isShare(basis)) return Math.round(basis.px + margins);
    return room === undefined
      ? `${basis.share}%`
      : portion(lengthIn(basis, room.wide) + margins, room.wide);
  };
  /** Whether everything but these keeps its line on a phone. */
  const calmBeside = (open: readonly number[]): boolean =>
    items.every((item, at) => open.includes(at) || (item.steady !== undefined && !item.looped)) &&
    sum(items.map((item, at) => (open.includes(at) ? 0 : item.steady!))) + gap * (count - 1) <= 200;
  const besideOpen = (at: number): RowCell => {
    const width = written(at);
    return { ...(width === undefined ? { nowrap: true } : { width }), fills: true };
  };
  /** One cell takes all the free space, and its item stands at one side of it. */
  const claimed = (open: number, side?: RowCell["side"]): readonly RowCell[] =>
    items.map((_, at) =>
      at === open
        ? { width: "100%", fills: false, ...(side === undefined ? {} : { side }) }
        : besideOpen(at),
    );
  const plain = (sides: readonly RowCell["side"][]): readonly RowCell[] =>
    items.map((_, at): RowCell => {
      const width = written(at);
      const side = sides[at];
      return {
        ...(width === undefined ? {} : { width }),
        ...(side === undefined ? {} : { side }),
        fills: width !== undefined && side === undefined,
      };
    });
  const growing = [...items.keys()].filter((at) => items[at]!.grow > 0);
  if (growing.length > 0) {
    const total = sum(growing.map((at) => items[at]!.grow));
    const once = growing.every((at) => !items[at]!.looped);
    if (
      once &&
      calmBeside(growing) &&
      (growing.length === 1 || items.every((item) => item.certain))
    )
      return {
        cells: items.map((item, at) =>
          growing.includes(at) ? { width: portion(item.grow, total), fills: true } : besideOpen(at),
        ),
        width: "100%",
      };
    const last = growing.at(-1)!;
    const cells = plain(items.map((_, at) => (at > last ? "end" : undefined)));
    return {
      cells: cells.map((cell, at) => (growing.includes(at) ? { fills: true } : cell)),
      width: "100%",
      ...(growing.length === 1 && once
        ? {}
        : {
            loss: "Email gives these columns the width their text needs, not equal parts of the row.",
          }),
    };
  }
  const pushes = items.map(({ pushed }) => pushed);
  const auto = pushes.some(({ start, end }) => start || end);
  const spaced = !auto && justify.startsWith("space-") && count > 1;
  if (auto || spaced) {
    /** The places where free space opens, counted from the one before the first item. */
    const free = Array.from({ length: count + 1 }, (_, at) => at).filter((at) =>
      auto
        ? pushes[at]?.start === true || pushes[at - 1]?.end === true
        : justify !== "space-between" || (at > 0 && at < count),
    );
    const [first, second = first] = free as [number, ...number[]];
    const last = free.at(-1)!;
    if (free.every((at) => at === 0 || at === count))
      return {
        cells: items.map((_, at) => {
          const width = written(at);
          return { ...(width === undefined ? {} : { width }), fills: true };
        }),
        ...(first === count ? {} : { align: last === 0 ? "end" : "center" }),
      };
    if (free.length === 1) {
      const before = first - 1;
      const kept = calmBeside([before]);
      if (calmBeside([first]) && !(prefersFirst && kept))
        return { cells: claimed(first, "end"), width: "100%" };
      if (kept) return { cells: claimed(before), width: "100%" };
    }
    if (free.length === 2 && second === first + 1 && calmBeside([first]))
      return { cells: claimed(first, "center"), width: "100%" };
    if (first === 0 && last === count && calmBeside([]))
      return {
        cells: items.map(() => ({ width: portion(1, count), side: "center", fills: false })),
        width: "100%",
        ...(count > 1 ? { loss: UNEVEN } : {}),
      };
    return {
      cells: plain(items.map((_, at) => (at < first ? undefined : at >= last ? "end" : "center"))),
      width: "100%",
      ...(count > 2 ? { loss: UNEVEN } : {}),
    };
  }
  const shared = items.some((item) => isShare(item.basis));
  return {
    cells: items.map((_, at) => {
      const width = written(at);
      return { ...(width === undefined ? {} : { width }), fills: width !== undefined || !shared };
    }),
    ...(shared ? { width: "100%" } : {}),
  };
};

/** The cells a line of flex items becomes. `prefersFirst` keeps items at their start in a cell. */
export const rowWidths = (
  items: readonly RowItem[],
  gap: number,
  room: Room | undefined,
  justify: string,
  prefersFirst: boolean,
): RowWidths => {
  if (items.every((item) => item.certain)) {
    if (room !== undefined) {
      const narrow = flexLine(items, gap, room.narrow);
      const wide = flexLine(items, gap, room.wide);
      if (narrow !== undefined && wide !== undefined)
        return knownWidths(
          items,
          gap,
          justify,
          { room: room.narrow, sizes: narrow },
          { room: room.wide, sizes: wide },
        );
    } else if (items.every(({ basis, margins }) => basis?.px === 0 && margins === 0)) {
      // Percentages of a width that is not known: the gaps take theirs from every cell alike.
      const at = { room: 1000, sizes: flexLine(items, 0, 1000)! };
      const { sizes: _sizes, ...widths } = knownWidths(items, 0, justify, at, at);
      void _sizes;
      return widths;
    }
  }
  return estimatedWidths(items, gap, room, justify, prefersFirst);
};
