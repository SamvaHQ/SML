import { randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";

import { isObject } from "./guards";

/**
 * Atomically replace a file that still holds `expected`, keeping its mode; `false` when it no
 * longer does or `mayWrite` says no. The final check and the rename are not one filesystem
 * operation, so a writer that lands between them is overwritten.
 */
export const replaceFile = async (
  path: string,
  expected: string | Uint8Array,
  next: string | Uint8Array,
  mayWrite: () => Promise<boolean>,
): Promise<boolean> => {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const mode = (await stat(path)).mode;
  const file = await open(temporary, "wx", mode);
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- filesystem resource cleanup boundary
  try {
    await file.writeFile(next);
    await file.chmod(mode);
    await file.sync();
    await file.close();
    if (!(await mayWrite()) || !Buffer.from(expected).equals(await readFile(path))) return false;
    await rename(temporary, path);
    return true;
  } finally {
    await file.close().finally(() => rm(temporary, { force: true }));
  }
};

/** Atomically make a file that is not there; `false` when something is, or `mayWrite` says no. */
export const createFile = async (
  path: string,
  content: string | Uint8Array,
  mayWrite: () => Promise<boolean>,
): Promise<boolean> => {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  const file = await open(temporary, "wx");
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- filesystem resource cleanup boundary
  try {
    await file.writeFile(content);
    await file.sync();
    await file.close();
    if (!(await mayWrite())) return false;
    // A link is refused where a file already is, which a rename would replace.
    return await link(temporary, path).then(
      () => true,
      (cause: unknown) =>
        isObject(cause) && cause["code"] === "EEXIST" ? false : Promise.reject(cause),
    );
  } finally {
    await file.close().finally(() => rm(temporary, { force: true }));
  }
};

/** Take away a file that still holds `expected`; `false` when it does not, or `mayWrite` says no. */
export const removeFile = async (
  path: string,
  expected: string | Uint8Array,
  mayWrite: () => Promise<boolean>,
): Promise<boolean> => {
  const disk = await readFile(path).catch(() => undefined);
  if (disk === undefined || !Buffer.from(expected).equals(disk) || !(await mayWrite()))
    return false;
  await rm(path);
  return true;
};
