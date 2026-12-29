import { followPlaces, type FollowedPlace, type ReadMessage } from "./written-places";

// Text typed for a value of the message and not saved yet. It belongs to the place the value is
// written, not to the element that shows it, so another example, a reordered row or a paragraph
// added above leaves it with the words it was typed for.

/** Where words were when they were last in a file, and the message that showed them there. */
interface LostPlace {
  readonly file: string;
  readonly start: number;
  readonly message: ReadMessage;
}

/** `base` is the text it replaces, so a change underneath shows. */
export interface ValueDraft {
  readonly base: string;
  readonly text: string;
  /** Only an unchanged example can identify a row by its position. */
  readonly rowSource?: string | undefined;
  /** Saved; it stands in until the message that holds it arrives. */
  readonly saved?: boolean | undefined;
  /** The words it replaces are in several places by now, and it may be for another of them. */
  readonly unsure?: boolean | undefined;
  /** The words it replaces are in no place now. */
  readonly lost?: LostPlace | undefined;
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

const lostId = ({ file, start, message }: LostPlace): string =>
  `lost:${message.trace.revision}:${file}:${start}`;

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
 * The drafts at the places their words have after the message's files changed. A draft whose words
 * are nowhere stands apart, where no other words can be taken for them, until they are back.
 */
export const carryDrafts = (
  drafts: ValueDrafts,
  before: ReadMessage,
  after: ReadMessage,
): ValueDrafts => {
  const followed = new Map<string, ReturnType<typeof followPlaces>>();
  const placeAfter = ({ file, start, message }: LostPlace): FollowedPlace | undefined => {
    if (message.files[file] === after.files[file]) return { start, sure: true };
    if (after.files[file] === undefined) return undefined;
    if (message !== before) return followPlaces(file, message, after).get(start);
    const places = followed.get(file) ?? followPlaces(file, before, after);
    followed.set(file, places);
    return places.get(start);
  };
  const carried = new Map<string, ValueDraft>();
  for (const [id, draft] of drafts) {
    const { lost: _, ...typed } = draft;
    const place = placeOf(id);
    const from = draft.lost ?? (place && { ...place, message: before });
    if (from === undefined || from.message.files[from.file] === undefined) {
      carried.set(id, draft);
      continue;
    }
    const now = placeAfter(from);
    const next = now && writtenId(from.file, now.start);
    if (next === undefined || carried.has(next))
      carried.set(lostId(from), { ...typed, lost: from });
    else carried.set(next, now?.sure === true ? typed : { ...typed, unsure: true });
  }
  return carried;
};

/** The drafts someone still has to save or give up. */
export const unsavedDrafts = (drafts: ValueDrafts): ReadonlyArray<ValueDraft> =>
  [...drafts.values()].filter(({ saved }) => saved !== true);
