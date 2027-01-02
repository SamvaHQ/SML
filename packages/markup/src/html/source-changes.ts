import type { SourceReplacement } from "../source-edit";

// What changed between two versions of one file, as exact replacements. Whole lines are matched
// first, so a moved part reads as one part taken out and put back, and then the words of a line that
// only changed in place, so a new class name is the only thing an edit of it touches.

interface Hunk {
  readonly from: number;
  readonly to: number;
  readonly was: number;
  readonly now: number;
}

/** Above this many comparisons the middle of the file is one change. */
const LIMIT = 4_000_000;

/** The runs of units that differ, by the longest common run through both lists. */
const hunksOf = (before: readonly string[], after: readonly string[]): readonly Hunk[] => {
  let lead = 0;
  while (lead < before.length && lead < after.length && before[lead] === after[lead]) lead += 1;
  let tail = 0;
  while (
    tail < before.length - lead &&
    tail < after.length - lead &&
    before.at(-1 - tail) === after.at(-1 - tail)
  )
    tail += 1;
  const rows = before.length - lead - tail;
  const columns = after.length - lead - tail;
  if (rows === 0 && columns === 0) return [];
  if (rows === 0 || columns === 0 || rows * columns > LIMIT)
    return [{ from: lead, to: lead + rows, was: lead, now: lead + columns }];
  const width = columns + 1;
  const common = new Uint32Array((rows + 1) * width);
  for (let row = rows - 1; row >= 0; row -= 1)
    for (let column = columns - 1; column >= 0; column -= 1)
      common[row * width + column] =
        before[lead + row] === after[lead + column]
          ? common[(row + 1) * width + column + 1]! + 1
          : Math.max(common[(row + 1) * width + column]!, common[row * width + column + 1]!);
  const hunks: Hunk[] = [];
  let [row, column] = [0, 0];
  while (row < rows || column < columns) {
    if (row < rows && column < columns && before[lead + row] === after[lead + column]) {
      row += 1;
      column += 1;
      continue;
    }
    const [from, was] = [row, column];
    while (
      (row < rows || column < columns) &&
      !(row < rows && column < columns && before[lead + row] === after[lead + column])
    )
      if (
        column >= columns ||
        (row < rows && common[(row + 1) * width + column]! >= common[row * width + column + 1]!)
      )
        row += 1;
      else column += 1;
    hunks.push({ from: lead + from, to: lead + row, was: lead + was, now: lead + column });
  }
  return hunks;
};

const lines = (text: string): readonly string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
/** A class name, an attribute, a tag or a whole run of text. */
const WORDS = /(?<=>)[^<>]+(?=<)|[^\s"'<>=]+|\s+|["'<>=]/g;
const words = (text: string): readonly string[] => text.match(WORDS) ?? [];

const offsets = (units: readonly string[]): readonly number[] => {
  const starts = [0];
  for (const unit of units) starts.push(starts.at(-1)! + unit.length);
  return starts;
};

/** The smallest exact replacements that turn one text into another, in order. */
export const sourceChanges = (before: string, after: string): readonly SourceReplacement[] => {
  const [old, next] = [lines(before), lines(after)];
  const [oldAt, nextAt] = [offsets(old), offsets(next)];
  return hunksOf(old, next).flatMap(({ from, to, was, now }): readonly SourceReplacement[] => {
    const start = oldAt[from]!;
    const whole: SourceReplacement = {
      start,
      end: oldAt[to]!,
      before: before.slice(start, oldAt[to]),
      after: after.slice(nextAt[was], nextAt[now]),
    };
    if (to - from !== now - was) return [whole];
    const pairs = Array.from({ length: to - from }, (_, line) => {
      const [left, right] = [words(old[from + line]!), words(next[was + line]!)];
      const [leftAt, rightAt] = [offsets(left), offsets(right)];
      const found = hunksOf(left, right);
      const kept = left.length - found.reduce((sum, hunk) => sum + hunk.to - hunk.from, 0);
      // Two lines that share little are two different lines, not one that changed.
      if (found.length > 0 && kept * 2 < left.length) return undefined;
      return found.map((hunk): SourceReplacement => {
        const at = oldAt[from + line]! + leftAt[hunk.from]!;
        return {
          start: at,
          end: oldAt[from + line]! + leftAt[hunk.to]!,
          before: old[from + line]!.slice(leftAt[hunk.from], leftAt[hunk.to]),
          after: next[was + line]!.slice(rightAt[hunk.was], rightAt[hunk.now]),
        };
      });
    });
    return pairs.every((pair) => pair !== undefined) ? pairs.flat() : [whole];
  });
};
