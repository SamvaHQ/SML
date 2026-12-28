import type { Size, Track } from "./declarations";

// The arithmetic a browser does to size what stands on one line, done while the message compiles
// so that a table can be told the result.

export interface FlexItem {
  /** Its size before the line shares out its room; `undefined` when its content decides. */
  readonly basis: Size | undefined;
  readonly grow: number;
  readonly shrink: number;
  readonly min: Size | undefined;
  readonly max: Size | undefined;
  /** Pixels its margins take beside it. */
  readonly margins: number;
  /** Pixels its padding and borders take, which it never gets narrower than. */
  readonly edges: number;
  /** Without a `min-width`, an item stops shrinking at its content, or at the width it asks for. */
  readonly floor: { readonly content: number; readonly width: Size | undefined };
}

export const lengthIn = ({ share, px }: Size, room: number): number => (share * room) / 100 + px;

const clamped = (item: FlexItem, size: number, room: number): number =>
  Math.max(
    item.edges,
    item.min === undefined
      ? Math.min(
          item.floor.content,
          item.floor.width === undefined
            ? Number.POSITIVE_INFINITY
            : lengthIn(item.floor.width, room),
        )
      : lengthIn(item.min, room),
    item.max === undefined ? size : Math.min(size, lengthIn(item.max, room)),
  );

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

/** Size a flex line: each item with its margins, or `undefined` when content decides one. */
export const flexLine = (
  items: readonly FlexItem[],
  gap: number,
  room: number,
): readonly number[] | undefined => {
  const bases: number[] = [];
  for (const { basis, edges } of items) {
    if (basis === undefined) return undefined;
    bases.push(Math.max(edges, lengthIn(basis, room)));
  }
  const taken = gap * (items.length - 1) + sum(items.map((item) => item.margins));
  const wanted = items.map((item, at) => clamped(item, bases[at]!, room));
  const grows = sum(wanted) + taken < room;
  const factors = items.map((item, at) =>
    grows ? item.grow : item.shrink * (bases[at]! - item.edges),
  );
  const settled = items.map((_, at): number | undefined =>
    factors[at] === 0 || (grows ? bases[at]! > wanted[at]! : bases[at]! < wanted[at]!)
      ? wanted[at]!
      : undefined,
  );
  for (let open = settled.indexOf(undefined); open >= 0; open = settled.indexOf(undefined)) {
    const share = sum(factors.filter((_, at) => settled[at] === undefined));
    const free = room - taken - sum(settled.map((size, at) => size ?? bases[at]!));
    const parts = grows && share < 1 ? free * share : free;
    const sizes = items.map(
      (_, at) => settled[at] ?? bases[at]! + (share === 0 ? 0 : (parts * factors[at]!) / share),
    );
    const limited = items.map((item, at) => settled[at] ?? clamped(item, sizes[at]!, room));
    const violation = sum(limited) - sum(sizes);
    for (const at of items.keys())
      if (
        settled[at] === undefined &&
        (Math.abs(violation) < 0.001 ||
          (violation > 0 ? limited[at]! > sizes[at]! : limited[at]! < sizes[at]!))
      )
        settled[at] = limited[at]!;
  }
  return settled.map((size, at) => size! + items[at]!.margins);
};

/** Where a wrapping row breaks: how many items each line holds. */
export const flexLines = (
  items: readonly FlexItem[],
  gap: number,
  room: number,
): readonly number[] | undefined => {
  const lines: number[] = [];
  let used = Number.POSITIVE_INFINITY;
  for (const item of items) {
    if (item.basis === undefined) return undefined;
    const size =
      clamped(item, Math.max(item.edges, lengthIn(item.basis, room)), room) + item.margins;
    // Percentages are written with few digits, so three thirds may pass the whole by a hair.
    if (used + gap + size > room + 0.1) {
      lines.push(0);
      used = -gap;
    }
    used += gap + size;
    lines[lines.length - 1]!++;
  }
  return lines;
};

/** The columns of a grid in pixels; `undefined` for one its content sizes. */
export const trackSizes = (
  tracks: readonly Track[],
  gap: number,
  room: number,
): readonly (number | undefined)[] => {
  const fixed = tracks.map((track) =>
    typeof track !== "object" || "fr" in track
      ? undefined
      : "px" in track
        ? track.px
        : (track.share * room) / 100,
  );
  if (tracks.includes("auto")) return fixed;
  const fractions = tracks.map((track) =>
    typeof track === "object" && "fr" in track ? track.fr : 0,
  );
  const free = Math.max(0, room - gap * (tracks.length - 1) - sum(fixed.map((size) => size ?? 0)));
  return tracks.map((_, at) => fixed[at] ?? (free * fractions[at]!) / Math.max(1, sum(fractions)));
};

/** How many cells each row of a grid holds. */
export const gridLines = (spans: readonly number[], columns: number): readonly number[] => {
  const lines: number[] = [];
  let used = columns;
  for (const span of spans) {
    if (used + span > columns) {
      lines.push(0);
      used = 0;
    }
    used += span;
    lines[lines.length - 1]!++;
  }
  return lines;
};

/**
 * The columns that sizes on several lines have in common, as how many each size covers. Lines that
 * line up in no such columns have none.
 */
export const commonColumns = (
  sizes: readonly number[],
  gap: number,
  room: number,
): { readonly columns: number; readonly spans: readonly number[] } | undefined => {
  for (let columns = 1; columns <= 24; columns++) {
    const covered = sizes.map((size) => ((size + gap) / (room + gap)) * columns);
    if (covered.every((count) => count > 0.5 && Math.abs(count - Math.round(count)) < 0.02))
      return { columns, spans: covered.map(Math.round) };
  }
  return undefined;
};
