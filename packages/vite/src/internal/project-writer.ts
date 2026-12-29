import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, utimes } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { SAMVA_DIR } from "../layout";
import { isObject } from "./guards";
import { createFile, removeFile, replaceFile } from "./replace-file";

// One writer at a time per project root, across processes: the editor's saves and `editProject`
// both read the project, decide, and write under this lock. It is a file the tools agree to
// respect, not an operating system lock, so a text editor or a formatter is not held back by it;
// the byte comparison `replaceFile` makes just before the rename is what notices those.

/** The lock, project-relative. It sits with the tool's own output, which no compile reads. */
export const EDIT_LOCK = `${SAMVA_DIR}/edit.lock`;

const RETRY_MS = 15;
const LONGEST_RETRY_MS = 500;

interface Timing {
  /** How often a holder shows that it is alive. */
  readonly heartbeat: number;
  /** How long a lock may go without a heartbeat before it counts as abandoned. */
  readonly abandoned: number;
  /** How long to wait in all, whatever the lock's state. */
  readonly giveUp: number;
}
const TIMING: Timing = { heartbeat: 2_000, abandoned: 15_000, giveUp: 30_000 };

export interface ProjectWriter {
  /** `replaceFile`, refused as well when this writer no longer holds the project. */
  readonly replace: (
    path: string,
    expected: string | Uint8Array,
    next: string | Uint8Array,
  ) => Promise<boolean>;
  /** `createFile`, under the same rule. */
  readonly create: (path: string, content: string | Uint8Array) => Promise<boolean>;
  /** `removeFile`, under the same rule. */
  readonly remove: (path: string, expected: string | Uint8Array) => Promise<boolean>;
}

const processIsGone = (pid: number): boolean => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- Node reports a missing process by throwing.
  try {
    process.kill(pid, 0);
    return false;
  } catch (cause) {
    return isObject(cause) && cause["code"] === "ESRCH";
  }
};

/** Whether the process named in a lock ran on this machine and has ended. */
const holderIsGone = (lock: string): boolean => {
  const [, pid, host] = lock.split("\n");
  return host === hostname() && /^\d+$/.test(pid ?? "") && processIsGone(Number(pid));
};

const read = (path: string): Promise<string | undefined> =>
  readFile(path, "utf8").catch(() => undefined);

const create = async (path: string, content: string): Promise<boolean> => {
  const file = await open(path, "wx").catch((cause: unknown) =>
    isObject(cause) && cause["code"] === "EEXIST" ? undefined : Promise.reject(cause),
  );
  if (file === undefined) return false;
  await file.writeFile(content, "utf8").finally(() => file.close());
  return true;
};

/**
 * Take away a lock whose holder ended, and say whether that happened. The rename moves whatever is there now, so when another
 * writer recovered it first and this took theirs, that writer finds its lock gone and writes nothing.
 */
const recover = async (path: string, abandoned: string): Promise<boolean> => {
  if ((await read(path)) !== abandoned) return false;
  const aside = `${path}.${randomUUID()}`;
  const moved = await rename(path, aside).then(
    () => true,
    () => false,
  );
  if (moved) await rm(aside, { force: true });
  return moved;
};

/* oxlint-disable eslint/no-await-in-loop -- each attempt depends on what the last one found. */
/** Wait for the lock and create it; `false` when it could not be had in time. */
const acquire = async (path: string, content: string, timing: Timing): Promise<boolean> => {
  const deadline = performance.now() + timing.giveUp;
  let seen = "";
  let seenAt = performance.now();
  let retry = RETRY_MS;
  while (!(await create(path, content))) {
    const lock = (await read(path)) ?? "";
    // The holder's clock may not be ours, so only a heartbeat that stands still counts.
    const beat = await stat(path).then(
      (entry) => `${entry.mtimeMs}\n${lock}`,
      () => "",
    );
    const now = performance.now();
    if (now >= deadline) return false;
    if (beat !== seen) {
      seen = beat;
      seenAt = now;
    }
    if (beat !== "" && (holderIsGone(lock) || now - seenAt > timing.abandoned)) {
      if (await recover(path, lock)) continue;
      // A lock that cannot be taken away now is unlikely to be a moment later.
      retry = Math.min(retry * 2, LONGEST_RETRY_MS);
    }
    const wait = retry + Math.random() * RETRY_MS;
    await sleep(Math.max(0, Math.min(wait, deadline - performance.now())));
  }
  return true;
};
/* oxlint-enable eslint/no-await-in-loop */

/**
 * Run one read-check-write of a project while no other cooperating writer runs one. Everything the
 * decision rests on must be read inside `task`. `undefined` when the lock could not be had in time.
 */
export const withProjectWriter = async <T>(
  root: string,
  task: (writer: ProjectWriter) => Promise<T>,
  timing: Timing = TIMING,
): Promise<{ readonly value: T } | undefined> => {
  const path = join(root, EDIT_LOCK);
  const content = [randomUUID(), process.pid, hostname()].join("\n");
  await mkdir(join(root, SAMVA_DIR), { recursive: true });
  if (!(await acquire(path, content, timing))) return undefined;
  const held = async (): Promise<boolean> => (await read(path)) === content;
  const heartbeat = setInterval(() => {
    const now = new Date();
    void utimes(path, now, now).catch(() => undefined);
  }, timing.heartbeat);
  heartbeat.unref();
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- the lock is released however the task ends.
  try {
    const value = await task({
      replace: (file, expected, next) => replaceFile(file, expected, next, held),
      create: (file, next) => createFile(file, next, held),
      remove: (file, expected) => removeFile(file, expected, held),
    });
    return { value };
  } finally {
    clearInterval(heartbeat);
    if (await held()) await rm(path, { force: true });
  }
};

/** What a writer says when `withProjectWriter` gave up. */
export const EDIT_LOCK_BUSY = `Another edit of this project has not finished, so nothing was written. Try again, and if no editor or tool is saving, delete ${EDIT_LOCK}.`;
