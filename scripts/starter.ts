/**
 * What the release and its proof share about the starter project. `examples/email-starter` pins the
 * published packages. A starter that needs a release not yet on npm is staged beside it in
 * `examples/email-starter-next`, without pins, lockfile or manifest, and the first refresh after
 * that release puts it in place.
 */

import { createHash } from "node:crypto";
import { cp, lstat, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

export const STARTER = "email-starter";
export const NEXT_STARTER = "email-starter-next";
const MANIFEST = "starter-manifest.json";

/** Written by an install, a build or `samva brands pull`, and never part of the payload. */
const GENERATED = new Set([".git", "node_modules", "dist", ".vite", ".samva"]);

export interface Pins {
  readonly markup: string;
  readonly vite: string;
}

type Manifest = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse(await readFile(path, "utf8")) as T;

const writeJson = (path: string, value: unknown): Promise<void> =>
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`);

export const exists = async (path: string): Promise<boolean> =>
  (await lstat(path).catch(() => undefined)) !== undefined;

/** The starter's payload, in the order its `tests/starter-manifest.test.js` walks it. */
const payloadFiles = async (root: string): Promise<readonly string[]> => {
  const walk = async (directory: string, prefix: string): Promise<readonly string[]> => {
    const entries = await readdir(directory, { withFileTypes: true });
    const nested = await Promise.all(
      entries
        .filter(({ name }) => !GENERATED.has(name) && name !== MANIFEST)
        .map((entry) =>
          entry.isDirectory()
            ? walk(join(directory, entry.name), `${prefix}${entry.name}/`)
            : [`${prefix}${entry.name}`],
        ),
    );
    return nested.flat();
  };
  return [...(await walk(root, ""))].sort();
};

const describePayload = async (root: string) => {
  const files = await payloadFiles(root);
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(await readFile(join(root, file)));
    hash.update("\0");
  }
  return { version: 1, files, sha256: hash.digest("hex") };
};

export const copyStarter = (from: string, to: string): Promise<void> =>
  cp(from, to, {
    recursive: true,
    filter: (path) => path === from || !GENERATED.has(basename(path)),
  });

const withDependency = (
  dependencies: Record<string, string> | undefined,
  name: string,
  version: string,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries({ ...dependencies, [name]: version }).sort(([a], [b]) => (a < b ? -1 : 1)),
  );

const pin = async (root: string, { markup, vite }: Pins): Promise<void> => {
  const path = join(root, "package.json");
  const { dependencies, devDependencies, ...manifest } = await readJson<Manifest>(path);
  await writeJson(path, {
    ...manifest,
    dependencies: withDependency(dependencies, "@samva/markup", markup),
    devDependencies: withDependency(devDependencies, "@samva/vite", vite),
  });
};

/**
 * Pin the starter, resolve its lockfile and rewrite its manifest. Everything is prepared in a
 * directory of its own first, so a registry that fails leaves the starter as it was.
 *
 * With a staged starter, its whole tree replaces the published one and the staged directory goes, so
 * this happens once: later refreshes change the pins, the lockfile and the manifest, and nothing an
 * author wrote. A published starter whose files no longer match its manifest holds work the staged
 * one would discard, and is refused.
 */
export const refreshStarter = async (options: {
  readonly examples: string;
  readonly pins: Pins;
  /** Write `bun.lock` for the pinned project in this directory. */
  readonly resolveLock: (root: string) => Promise<void>;
}): Promise<{ readonly adopted: boolean }> => {
  const { examples, pins, resolveLock } = options;
  const live = join(examples, STARTER);
  const next = join(examples, NEXT_STARTER);
  const adopted = await exists(next);
  const source = adopted ? next : live;
  const started = { live: await describePayload(live), source: await describePayload(source) };
  if (adopted) {
    const recorded = await readJson<unknown>(join(live, MANIFEST));
    if (!Bun.deepEquals(recorded, started.live))
      throw new Error(
        `${STARTER} has changes its ${MANIFEST} does not record. Move them to ${NEXT_STARTER} or record them before replacing it.`,
      );
  }

  const work = await mkdtemp(join(examples, `.${STARTER}-`));
  try {
    const prepared = join(work, "prepared");
    await copyStarter(source, prepared);
    await pin(prepared, pins);
    await resolveLock(prepared);
    // The registry can take minutes, and an edit made meanwhile is in neither the copy nor its digest.
    const now = { live: await describePayload(live), source: await describePayload(source) };
    if (!Bun.deepEquals(now, started))
      throw new Error(
        "The starter changed while its lockfile was resolved. Run the refresh again.",
      );
    await writeJson(join(prepared, MANIFEST), await describePayload(prepared));

    if (adopted) {
      await rm(join(prepared, "node_modules"), { recursive: true, force: true });
      const previous = join(work, "previous");
      await rename(live, previous);
      try {
        await rename(prepared, live);
      } catch (failure) {
        await rename(previous, live);
        throw failure;
      }
      await rm(next, { recursive: true });
    } else {
      for (const file of ["package.json", "bun.lock", MANIFEST])
        await cp(join(prepared, file), join(live, file));
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return { adopted };
};

/** Copy the starters of `examples` to `target`, for a rehearsal that leaves the checkout alone. */
export const copyStarters = async (examples: string, target: string): Promise<void> => {
  for (const name of [STARTER, NEXT_STARTER]) {
    const from = join(examples, name);
    if (await exists(from)) await copyStarter(from, join(target, name));
  }
};
