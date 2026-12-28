import type { MessageSource } from "@samva/editor/host";

// Where the words of a file are after the file changed. An offset says nothing across a change, and
// several may arrive as one, so the values a message shows of the file are matched instead: by
// their words and the markup before them, in the order they are written. That is a few passes over
// the values of one file, never a comparison of its text.

/** The files of a message and what it shows of them. */
export type ReadMessage = Pick<MessageSource, "files" | "trace">;

export interface FollowedPlace {
  readonly start: number;
  /** Whether it can be no other place. The same words can stand in more places than before. */
  readonly sure: boolean;
}

interface Place {
  readonly start: number;
  /** The kind of value: its element, its attribute, and whether it is written here or read. */
  readonly kind: string;
  /** The same with its own words. */
  readonly words: string;
  /** The same with the markup before it, from the start of its tag. */
  readonly element: string;
  readonly whole: string;
}

const placesOf = ({ files, trace }: ReadMessage, file: string): ReadonlyArray<Place> => {
  const source = files[file] ?? "";
  const fold = (text: string): string => text.replaceAll(/\s+/g, " ").trim();
  const places = new Map<number, Place>();
  for (const { source: at, attribute, text, translation } of trace.values) {
    if (at.file !== file || places.has(at.start)) continue;
    const words = fold(source.slice(at.start, at.end));
    // Space between two elements is layout.
    if (words === "" && attribute === undefined) continue;
    const tag = at.start === 0 ? -1 : source.lastIndexOf("<", at.start - 1);
    const before = tag === -1 ? "" : fold(source.slice(tag, at.start));
    const written = text !== undefined && translation === undefined;
    const kind = JSON.stringify([/^<\/?[\w-]+/.exec(before)?.[0], attribute, written]);
    places.set(at.start, {
      start: at.start,
      kind,
      words: `${kind}${words}`,
      element: `${kind}${before}`,
      whole: `${kind}${before}\n${words}`,
    });
  }
  return [...places.values()].toSorted((left, right) => left.start - right.start);
};

type Key = "kind" | "words" | "element" | "whole";
type Pair = readonly [old: Place, now: Place];

/** Places between two that are matched, in the file before and after. */
interface Gap {
  readonly old: ReadonlyArray<Place>;
  readonly now: ReadonlyArray<Place>;
}

/** The places that are alike and as many as before, in turn; or only those there is one of. */
const alike = ({ old, now }: Gap, key: Key, single: boolean): ReadonlyArray<Pair> => {
  const [were, are] = [old, now].map((places) => Map.groupBy(places, (place) => place[key]));
  return [...were!].flatMap(([name, places]) => {
    const others = are!.get(name) ?? [];
    return places.length === others.length && (!single || places.length === 1)
      ? places.map((place, index): Pair => [place, others[index]!])
      : [];
  });
};

/** The most pairs that are in the same order in both files. */
const inOrder = (pairs: ReadonlyArray<Pair>): ReadonlyArray<Pair> => {
  interface Chain {
    readonly pair: Pair;
    readonly before: Chain | undefined;
  }
  // The chain of each length that ends the earliest.
  const chains: Chain[] = [];
  for (const pair of pairs.toSorted(([left], [right]) => left.start - right.start)) {
    let [low, high] = [0, chains.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (chains[middle]!.pair[1].start < pair[1].start) low = middle + 1;
      else high = middle;
    }
    chains[low] = { pair, before: chains[low - 1] };
  }
  const longest: Pair[] = [];
  for (let chain = chains.at(-1); chain !== undefined; chain = chain.before)
    longest.push(chain.pair);
  return longest.toReversed();
};

/** What is left between pairs that are in order. */
const between = ({ old, now }: Gap, pairs: ReadonlyArray<Pair>): ReadonlyArray<Gap> => {
  let [from, to] = [0, 0];
  const gaps: Gap[] = [];
  for (const [was, is] of pairs) {
    const [end, until] = [old.indexOf(was, from), now.indexOf(is, to)];
    gaps.push({ old: old.slice(from, end), now: now.slice(to, until) });
    [from, to] = [end + 1, until + 1];
  }
  gaps.push({ old: old.slice(from), now: now.slice(to) });
  return gaps.filter((gap) => gap.old.length > 0 && gap.now.length > 0);
};

/** Places whose own words changed, where nothing else can have taken their turn. */
const rewritten = (gap: Gap): ReadonlyArray<Pair> => {
  const { old, now } = gap;
  if (old.length === now.length && old.every(({ kind }, index) => kind === now[index]!.kind))
    return old.map((place, index): Pair => [place, now[index]!]);
  const words = new Set(now.map((place) => place.words));
  const only = (["element", "kind"] as const)
    .map((key) => alike(gap, key, true).filter(([place]) => !words.has(place.words)))
    .find((pairs) => pairs.length > 0);
  return only === undefined ? [] : inOrder(only);
};

/**
 * Where each place of a file is after a change, by its offset before. One that is gone is left out,
 * and one that can be in several places is at the likeliest, without being sure.
 */
export const followPlaces = (
  file: string,
  before: ReadMessage,
  after: ReadMessage,
): ReadonlyMap<number, FollowedPlace> => {
  const found = new Map<number, FollowedPlace>();
  const note = ([old, now]: Pair, sure = true) => found.set(old.start, { start: now.start, sure });
  const all: Gap = { old: placesOf(before, file), now: placesOf(after, file) };

  // Words there is one of are followed wherever they went, past others too.
  const single = alike(all, "whole", true);
  const kept = inOrder(single);
  const stay = new Set(kept);
  const moved = new Set(single.filter((pair) => !stay.has(pair)).flat());
  const still = (places: ReadonlyArray<Place>) => places.filter((place) => !moved.has(place));
  for (const pair of single) note(pair);
  let gaps = between({ old: still(all.old), now: still(all.now) }, kept);

  const settle = (match: (gap: Gap) => ReadonlyArray<Pair>) => {
    gaps = gaps.flatMap((gap) => {
      const pairs = match(gap);
      for (const pair of pairs) note(pair);
      return between(gap, pairs);
    });
  };
  settle((gap) => inOrder(alike(gap, "words", true)));
  settle((gap) => inOrder(alike(gap, "whole", false)));
  settle((gap) => inOrder(alike(gap, "words", false)));
  settle(rewritten);

  for (const { old, now } of gaps) {
    const others = Map.groupBy(now, ({ words }) => words);
    for (const [words, places] of Map.groupBy(old, (place) => place.words)) {
      const same = others.get(words);
      if (same === undefined) continue;
      for (const [index, place] of places.entries())
        note([place, same[Math.min(index, same.length - 1)]!], false);
    }
  }
  return found;
};
