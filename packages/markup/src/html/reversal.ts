import type { SourceRange, SourceReplacement } from "../source-edit";
import { elementsOf, parseHtml } from "./parse";

// Taking back one edit among others. What an edit wrote is followed through every later one, and
// goes back only where nobody has written since. A later edit wins even when it wrote the same
// words, because whoever made it chose them.

/** Exact replacements of one file, each against the text the edit before it left. */
export interface WrittenEdit {
  readonly replacements: readonly SourceReplacement[];
}
export interface SkippedReversal extends SourceRange {
  /** What stands there now. */
  readonly text: string;
  readonly reason: string;
}
export interface Reversal {
  /** Against the source as it is now. Empty when nothing is left to take back. */
  readonly replacements: readonly SourceReplacement[];
  /** What stays, and why, in the order it stands in the file. */
  readonly skipped: readonly SkippedReversal[];
}

const LATER = "This was changed again later, and the later change stays.";
const TOGETHER = "Part of what was moved or added here was changed later, so it stays as it is.";

interface Followed {
  readonly before: string;
  readonly markup: boolean;
  /** The text or value the words belong to, which has one last writer. */
  place: SourceRange;
  field: SourceRange;
  touched: boolean;
}

const overlaps = (left: SourceRange, right: SourceRange): boolean =>
  left.start === left.end || right.start === right.end
    ? left.start <= right.end && right.start <= left.end
    : left.start < right.end && right.start < left.end;

/** Ranges of an edit in the text it leaves. */
const written = (edits: readonly SourceReplacement[]): readonly SourceRange[] => {
  let by = 0;
  return [...edits]
    .toSorted((left, right) => left.start - right.start)
    .map(({ start, end, after }) => {
      const range = { start: start + by, end: start + by + after.length };
      by += after.length - (end - start);
      return range;
    });
};

const through = (range: SourceRange, edits: readonly SourceReplacement[]): SourceRange => {
  const shift = (offset: number, edge: "start" | "end"): number =>
    edits.reduce((by, { start, end, after }) => {
      const past = start === end && edge === "end" ? start < offset : end <= offset;
      // An edit inside the range moves its end, and one before it moves both.
      return past ? by + after.length - (end - start) : by;
    }, offset);
  const start = shift(range.start, "start");
  return { start, end: Math.max(start, shift(range.end, "end")) };
};

/** The text run or attribute value around a range. A class name has a last writer of its own. */
const fieldAround = (source: string, file: string, range: SourceRange): SourceRange => {
  if (!file.endsWith(".html")) return range;
  for (const element of elementsOf(parseHtml(file, source).children)) {
    for (const { name, valueStart, valueEnd } of element.attributes)
      if (valueStart <= range.start && range.end <= valueEnd)
        return name === "class" ? range : { start: valueStart, end: valueEnd };
    for (const node of element.children)
      if (node.kind === "text" && node.start <= range.start && range.end <= node.end)
        return { start: node.start, end: node.end };
  }
  return range;
};

/**
 * Plan taking back `edit` from the source as it is now. `written` is the source the edit left, and
 * `later` every edit since, in order.
 */
export const planReversal = ({
  file,
  source,
  written: left,
  edit,
  later,
}: {
  readonly file: string;
  readonly source: string;
  readonly written: string;
  readonly edit: WrittenEdit;
  readonly later: readonly WrittenEdit[];
}): Reversal => {
  const sorted = [...edit.replacements].toSorted((a, b) => a.start - b.start);
  const ranges = written(sorted);
  const followed = sorted.map(({ before, after }, at): Followed => {
    const place = ranges[at]!;
    const markup = /[<>]/.test(before) || /[<>]/.test(after);
    return {
      before,
      markup,
      place,
      field: markup ? place : fieldAround(left, file, place),
      touched: false,
    };
  });
  for (const { replacements } of later)
    for (const item of followed) {
      item.touched ||= replacements.some((change) => overlaps(change, item.field));
      item.place = through(item.place, replacements);
      item.field = through(item.field, replacements);
    }
  const torn = followed.some(({ markup, touched }) => markup && touched);
  const replacements: SourceReplacement[] = [];
  const skipped: SkippedReversal[] = [];
  for (const { before, markup, place, touched } of followed) {
    const text = source.slice(place.start, place.end);
    if (touched || (markup && torn))
      skipped.push({ ...place, text, reason: touched ? LATER : TOGETHER });
    else if (text !== before) replacements.push({ ...place, before: text, after: before });
  }
  return { replacements, skipped };
};
