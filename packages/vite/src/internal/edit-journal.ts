import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { AddedFile } from "../edit-analysis";
import { SAMVA_DIR } from "../layout";
import { isAddedPath } from "./added-files";
import { digestOf } from "./digest";
import { isObject } from "./guards";

// What the project's own tools wrote, so an undo outlives the page or process that made the edit.
// An entry names a file and the bytes on both sides of one edit, and the files the edit made beside
// it; the bytes are kept by content address beside the index. A step back or forward happens only
// while the files still hold exactly the bytes the journal expects, so it can never take away what
// another program wrote.

const DIRECTORY = `${SAMVA_DIR}/edits`;
const INDEX = "journal.json";
const LONGEST = 50;

export interface JournalEntry {
  readonly id: string;
  /** Project-relative path of the file. */
  readonly file: string;
  /** The edit made the file, so going back takes it away. `before` is then the digest of no bytes. */
  readonly created?: true | undefined;
  /** SHA-256 of the file before and after. */
  readonly before: string;
  readonly after: string;
  /** When it was written, as an ISO time. */
  readonly at: string;
  /** Who is typing it, while quick saves of one file may still join this one step. */
  readonly burst?: string | undefined;
  /** The files the edit made beside this one, which going back takes away. */
  readonly added?: ReadonlyArray<{ readonly file: string; readonly digest: string }> | undefined;
}

export interface Journal {
  /** Oldest first. */
  readonly entries: readonly JournalEntry[];
  /** How many of them are in the files now; the rest can be redone. */
  readonly applied: number;
}

/** How long a pause ends one burst of typing. */
const BURST_MS = 1500;

const EMPTY: Journal = { entries: [], applied: 0 };

const isDigest = (value: unknown): boolean => /^[\da-f]{64}$/.test(String(value));

const isAdded = (value: unknown): boolean =>
  isObject(value) &&
  typeof value["file"] === "string" &&
  isAddedPath(value["file"]) &&
  isDigest(value["digest"]);

const isEntry = (value: unknown): value is JournalEntry =>
  isObject(value) &&
  ["id", "file", "before", "after", "at"].every((key) => typeof value[key] === "string") &&
  [undefined, true].includes(value["created"] as true | undefined) &&
  [value["before"], value["after"]].every(isDigest) &&
  (value["added"] === undefined ||
    (Array.isArray(value["added"]) && value["added"].every(isAdded)));

/** The journal, or an empty one when there is none this version can read. */
export const readJournal = async (root: string): Promise<Journal> => {
  const text = await readFile(join(root, DIRECTORY, INDEX), "utf8").catch(() => undefined);
  if (text === undefined) return EMPTY;
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- JSON.parse is the platform's JSON reader; a journal that does not parse is one with nothing to undo.
  try {
    const value: unknown = JSON.parse(text);
    if (!isObject(value) || value["version"] !== 1 || !Array.isArray(value["entries"]))
      return EMPTY;
    const { entries, applied } = value;
    if (!entries.every(isEntry) || !Number.isInteger(applied)) return EMPTY;
    return { entries, applied: Math.max(0, Math.min(Number(applied), entries.length)) };
  } catch {
    return EMPTY;
  }
};

const writeJournal = async (root: string, journal: Journal): Promise<void> => {
  const directory = join(root, DIRECTORY);
  const temporary = join(directory, `${randomUUID()}.tmp`);
  await writeFile(temporary, `${JSON.stringify({ version: 1, ...journal }, null, 2)}\n`);
  await rename(temporary, join(directory, INDEX));
  const kept = new Set(
    journal.entries.flatMap((entry) => [
      entry.before,
      entry.after,
      ...(entry.added ?? []).map(({ digest }) => digest),
    ]),
  );
  const names = await readdir(directory);
  await Promise.all(
    names
      .filter((name) => /^[\da-f]{64}$/.test(name) && !kept.has(name))
      .map((name) => rm(join(directory, name), { force: true })),
  );
};

/** The bytes a journal kept under a digest; `undefined` when they are gone or were altered. */
export const journalContent = async (
  root: string,
  digest: string,
): Promise<Uint8Array | undefined> => {
  const content = await readFile(join(root, DIRECTORY, digest)).catch(() => undefined);
  return content !== undefined && digestOf(content) === digest ? content : undefined;
};

/** Note that the writer took the step `readJournal` offered, back or forward. */
export const noteStep = async (root: string, direction: "undo" | "redo"): Promise<void> => {
  const journal = await readJournal(root);
  await writeJournal(root, {
    ...journal,
    applied: journal.applied + (direction === "undo" ? -1 : 1),
  });
};

/**
 * Note one write that has happened. Going back to the bytes the last edit started from is an undo
 * of it, whoever wrote them, and going forward again is a redo; anything else is a new edit, and
 * what had been undone can no longer be redone. Saves of one file under one `burst` name, each soon
 * after the last, are one step, as typing is one step in any editor. An edit that made files, or
 * the step over one, is none of these: only `noteStep` moves across it. Called while the project's
 * writer is held.
 */
export const noteEdit = async (
  root: string,
  edit: {
    readonly file: string;
    /** Absent when the edit made the file. */
    readonly before?: string | Uint8Array | undefined;
    readonly after: string | Uint8Array;
    readonly burst?: string | undefined;
    /** The files the edit made beside this one. */
    readonly added?: ReadonlyArray<AddedFile> | undefined;
  },
): Promise<void> => {
  const created = edit.before === undefined;
  const source = edit.before ?? "";
  const before = digestOf(source);
  const after = digestOf(edit.after);
  const added = edit.added ?? [];
  const alone = added.length === 0;
  const burst = alone ? edit.burst : undefined;
  if (before === after && !created && alone) return;
  const journal = await readJournal(root);
  const last = journal.entries[journal.applied - 1];
  const next = journal.entries[journal.applied];
  if (
    alone &&
    last?.file === edit.file &&
    last.added === undefined &&
    last.created !== true &&
    last.after === before &&
    last.before === after
  )
    return writeJournal(root, { ...journal, applied: journal.applied - 1 });
  if (
    alone &&
    next?.file === edit.file &&
    next.added === undefined &&
    (next.created === true) === created &&
    next.before === before &&
    next.after === after
  )
    return writeJournal(root, { ...journal, applied: journal.applied + 1 });
  const directory = join(root, DIRECTORY);
  await mkdir(directory, { recursive: true });
  await Promise.all([
    // The journal holds copies of source, which a project that does not ignore `.samva/` must not commit.
    writeFile(join(directory, ".gitignore"), "*\n"),
    writeFile(join(directory, before), source),
    writeFile(join(directory, after), edit.after),
    ...added.map(({ content }) => writeFile(join(directory, digestOf(content)), content)),
  ]);
  const continues =
    !created &&
    burst !== undefined &&
    last?.burst === burst &&
    last.file === edit.file &&
    last.created !== true &&
    last.after === before &&
    Date.now() - Date.parse(last.at) < BURST_MS;
  const entries = [
    ...journal.entries.slice(0, continues ? journal.applied - 1 : journal.applied),
    {
      id: randomUUID(),
      file: edit.file,
      ...(created ? { created: true as const } : {}),
      before: continues ? last.before : before,
      after,
      at: new Date().toISOString(),
      ...(burst === undefined ? {} : { burst }),
      ...(alone
        ? {}
        : { added: added.map(({ file, content }) => ({ file, digest: digestOf(content) })) }),
    },
  ].slice(-LONGEST);
  await writeJournal(root, { entries, applied: entries.length });
};
