import { randomUUID } from "node:crypto";
import { open, readFile, rename, rm, stat } from "node:fs/promises";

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
