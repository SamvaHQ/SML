import type { MessageSource } from "@samva/editor/host";

// Text typed for a value of the message and not saved yet. It belongs to the place the value is
// written, not to the element that shows it, so another example, a reordered row or a paragraph
// added above leaves it with the words it was typed for.

/** `base` is the text it replaces, so a change underneath shows. */
export interface ValueDraft {
  readonly base: string;
  readonly text: string;
  /** Saved; it stands in until the message that holds it arrives. */
  readonly saved?: boolean | undefined;
}

export type ValueDrafts = ReadonlyMap<string, ValueDraft>;

/** The draft of words written at one place of a file. */
export const writtenId = (file: string, start: number): string => `written:${file}:${start}`;

export const placeOf = (
  id: string,
): { readonly file: string; readonly start: number } | undefined => {
  const [, file, start] = /^written:(.+):(\d+)$/.exec(id) ?? [];
  return file === undefined ? undefined : { file, start: Number(start) };
};

/** The one span two texts differ in. */
export const changedSpan = (before: string, after: string) => {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start])
    start += 1;
  let same = 0;
  while (
    same < before.length - start &&
    same < after.length - start &&
    before[before.length - 1 - same] === after[after.length - 1 - same]
  )
    same += 1;
  const end = before.length - same;
  return {
    start,
    end,
    before: before.slice(start, end),
    after: after.slice(start, after.length - same),
  };
};

/** The text as a text field holds it, every line ending a line feed. */
export const fieldText = (source: string): string => source.replaceAll(/\r\n?/g, "\n");

/**
 * What `source` becomes when the field showing it holds `typed`. Only what was typed changes: the
 * other lines keep the endings they have, and a new line takes the one the file uses.
 */
export const typedInto = (source: string, typed: string): string => {
  if (!source.includes("\r")) return typed;
  const { start, end, after } = changedSpan(fieldText(source), typed);
  // Offsets of the field in the file, where a CRLF is two characters.
  let [from, to] = [0, 0];
  for (let index = 0, shown = 0; shown <= end; shown += 1) {
    if (shown === start) from = index;
    if (shown === end) to = index;
    index += source.startsWith("\r\n", index) ? 2 : 1;
  }
  const ending = source.includes("\r\n") ? "\r\n" : "\r";
  return source.slice(0, from) + after.replaceAll("\n", ending) + source.slice(to);
};

/**
 * How many characters of the old text stand before what changed. Text put in or taken out can
 * share its first characters with what follows it; it counts as starting where it could first.
 */
const untouched = (before: string, after: string): { readonly end: number } => {
  const span = changedSpan(before, after);
  const [text, moved] = span.before === "" ? [after, span.after] : [before, span.before];
  if (span.before !== "" && span.after !== "") return { end: span.end };
  let start = span.start;
  while (start > 0 && text[start - 1] === text[start - 1 + moved.length]) start -= 1;
  return { end: start + span.before.length };
};

/** The drafts at the places their words have after the message's files changed. */
export const carryDrafts = (
  drafts: ValueDrafts,
  before: Pick<MessageSource, "files">,
  after: Pick<MessageSource, "files" | "trace">,
): ValueDrafts => {
  const carried = [...drafts].map(([id, draft]): readonly [string, ValueDraft] => {
    const place = placeOf(id);
    const old = place && before.files[place.file];
    const now = place && after.files[place.file];
    if (place === undefined || old === undefined || now === undefined || old === now)
      return [id, draft];
    const isWritten = (start: number): boolean =>
      after.trace.values.some(({ source }) => source.file === place.file && source.start === start);
    const moved = place.start + now.length - old.length;
    return place.start >= untouched(old, now).end && isWritten(moved)
      ? [writtenId(place.file, moved), draft]
      : [id, draft];
  });
  return new Map(carried);
};

/** The drafts someone still has to save or give up. */
export const unsavedDrafts = (drafts: ValueDrafts): ReadonlyArray<ValueDraft> =>
  [...drafts.values()].filter(({ saved }) => saved !== true);
