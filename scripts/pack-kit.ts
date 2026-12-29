#!/usr/bin/env bun

/**
 * Write a private, self-contained kit of the public packages and example projects to `--out`, for
 * testing a release candidate on a machine with no access to this repository.
 *
 * The candidate version is one npm does not have, and every `@samva/*` dependency in the kit is that
 * exact version or a relative `file:` tarball, so an install cannot substitute a published package.
 * Only the staged copies of the manifests are rewritten.
 *
 * `--no-build` packs the `dist` directories as they are.
 */

import { createHash } from "node:crypto";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

type Dependencies = Record<string, string>;

type Manifest = {
  name: string;
  version: string;
  private?: boolean;
  publishConfig?: unknown;
  dependencies?: Dependencies;
  devDependencies?: Dependencies;
  peerDependencies?: Dependencies;
  optionalDependencies?: Dependencies;
  overrides?: Dependencies;
};

type Tarball = {
  readonly name: string;
  readonly version: string;
  readonly file: string;
  readonly sha256: string;
  readonly size: number;
};

/** `verify.mjs` reads the same name. */
const schema = "samva.sml.local-kit/1";
const repositoryRoot = resolve(import.meta.dir, "..");
const templates = join(import.meta.dir, "kit");
/** Build order: the Vite build embeds the editor app, which imports markup. */
const packageRoots = ["packages/markup", "packages/editor", "packages/vite"] as const;
const exampleProjects = [
  { directory: "minimal", source: "examples/minimal", about: "one email in one file" },
  {
    directory: "project",
    source: "examples/fieldwork",
    about: "a shop's welcome, password reset, order confirmation, shipping update and terms notice",
  },
  {
    directory: "project-full",
    source: "examples/fieldwork-full",
    about: "grouped rows, three languages and more WhatsApp forms",
  },
] as const;
const dependencyFields = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;
const viteRange = "~8.3.5";

const run = (
  command: ReadonlyArray<string>,
  cwd = repositoryRoot,
  env: Record<string, string | undefined> = process.env,
): string => {
  const result = Bun.spawnSync({ cmd: [...command], cwd, env, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(
      `${command.join(" ")} failed\n${result.stdout.toString()}${result.stderr.toString()}`,
    );
  }
  return result.stdout.toString();
};

const readManifest = async (path: string): Promise<Manifest> =>
  JSON.parse(await readFile(path, "utf8")) as Manifest;

const writeJson = (path: string, value: unknown): Promise<void> =>
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`);

const sha256 = async (path: string): Promise<string> =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");

/** Every regular file below `root`, as sorted `/`-separated paths relative to it. */
const listFiles = async (root: string): Promise<Array<string>> => {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .sort();
};

const pack = (directory: string, destination: string): string => {
  const output = run(
    ["bun", "pm", "pack", "--ignore-scripts", "--destination", destination, "--quiet"],
    directory,
  )
    .trim()
    .split("\n")
    .at(-1);
  if (!output) throw new Error(`bun pm pack produced no tarball for ${directory}`);
  return join(destination, basename(output));
};

/**
 * Pack a package as a release would, which applies its `files` list, then repack the extracted copy
 * under the candidate version.
 */
const packCandidate = async (
  root: string,
  version: string,
  stable: string,
  work: string,
  destination: string,
): Promise<Tarball> => {
  const staging = join(work, basename(root));
  await mkdir(staging, { recursive: true });
  run(["tar", "-xzf", pack(join(repositoryRoot, root), staging), "-C", staging]);
  const directory = join(staging, "package");
  const manifest = await readManifest(join(directory, "package.json"));
  manifest.version = version;
  manifest.private = true;
  delete manifest.publishConfig;
  for (const field of dependencyFields) {
    const dependencies = manifest[field];
    for (const name of Object.keys(dependencies ?? {})) {
      if (dependencies && name.startsWith("@samva/")) dependencies[name] = version;
    }
  }
  await writeJson(join(directory, "package.json"), manifest);
  const tarball = pack(directory, destination);

  const packed = run(["tar", "-xOf", tarball, "package/package.json"]);
  if (/workspace:|catalog:/.test(packed) || packed.includes(stable)) {
    throw new Error(`${basename(tarball)} still names a workspace range or ${stable}`);
  }
  for (const path of await listFiles(directory)) {
    if (!/\.(?:js|d\.ts|json|md|css|html)$/.test(path)) continue;
    if ((await readFile(join(directory, path), "utf8")).includes(repositoryRoot)) {
      throw new Error(`${basename(tarball)} embeds the build checkout path in ${path}`);
    }
  }
  return {
    name: manifest.name,
    version,
    file: `packages/${basename(tarball)}`,
    sha256: await sha256(tarball),
    size: (await stat(tarball)).size,
  };
};

/** Copy an example's source files, leaving out whatever Git ignores, and point it at the tarballs. */
const stageProject = async (
  source: string,
  target: string,
  tarballs: ReadonlyArray<Tarball>,
): Promise<void> => {
  const files = run([
    "git",
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    source,
  ])
    .split("\0")
    .filter((path) => path !== "" && basename(path) !== "bun.lock");
  for (const file of files) {
    const from = join(repositoryRoot, file);
    // A tracked file deleted in a dirty tree is not part of the candidate.
    const status = await lstat(from).catch(() => undefined);
    if (status === undefined) continue;
    if (!status.isFile()) throw new Error(`${file} is not a regular file`);
    const to = join(target, relative(source, file));
    await mkdir(dirname(to), { recursive: true });
    await cp(from, to);
  }

  const specifier = (name: string): string => {
    const tarball = tarballs.find((candidate) => candidate.name === name);
    if (!tarball) throw new Error(`${source} depends on ${name}, which the kit does not pack`);
    return `file:../${tarball.file}`;
  };
  const manifest = await readManifest(join(target, "package.json"));
  const samva = new Set(["@samva/markup", "@samva/vite"]);
  let vite: string | undefined;
  for (const field of dependencyFields) {
    const dependencies = manifest[field];
    if (!dependencies) continue;
    vite ??= dependencies.vite;
    delete dependencies.vite;
    for (const name of Object.keys(dependencies)) {
      if (!name.startsWith("@samva/")) continue;
      samva.add(name);
      delete dependencies[name];
    }
  }
  manifest.devDependencies = {
    ...manifest.devDependencies,
    ...Object.fromEntries([...samva].sort().map((name) => [name, specifier(name)])),
    vite: vite ?? viteRange,
  };
  // `@samva/vite` asks for `@samva/markup` by version, which only the override can satisfy.
  manifest.overrides = { ...manifest.overrides, "@samva/markup": specifier("@samva/markup") };
  await writeJson(join(target, "package.json"), manifest);

  const readme = join(target, "README.md");
  if (await Bun.file(readme).exists()) {
    const text = (await readFile(readme, "utf8"))
      .replaceAll("](../fieldwork-full", "](../project-full")
      .replaceAll("](../fieldwork", "](../project");
    await writeFile(
      readme,
      "> In this kit the dependencies are already set: run `bun install` here and follow " +
        "[the kit guide](../README.md). Skip any step below that installs from a repository.\n\n" +
        text,
    );
  }
};

/** Whether `out` holds an earlier kit. Anything else that is not an empty directory is refused. */
const inspectOutput = async (out: string): Promise<"absent" | "empty" | "kit"> => {
  const status = await lstat(out).catch(() => undefined);
  if (status === undefined) return "absent";
  if (!status.isDirectory()) throw new Error(`${out} exists and is not a directory`);
  if ((await readdir(out)).length === 0) return "empty";
  const manifest = await readFile(join(out, "manifest.json"), "utf8")
    .then((text) => JSON.parse(text) as { readonly schema?: unknown })
    .catch(() => undefined);
  if (manifest?.schema !== schema) {
    throw new Error(`${out} is not empty and is not an earlier kit`);
  }
  return "kit";
};

const { values } = parseArgs({
  options: { out: { type: "string" }, "no-build": { type: "boolean", default: false } },
});
if (!values.out) throw new Error("Usage: bun scripts/pack-kit.ts [--no-build] --out <dir>");
const out = resolve(values.out);
const previous = await inspectOutput(out);

// Read before building or writing, so the kit's own output never marks the tree dirty.
const commit = run(["git", "rev-parse", "HEAD"]).trim();
const dirty = run(["git", "status", "--porcelain"]).trim() !== "";

if (!values["no-build"]) run(["bun", "run", "build"]);

const stable = (await readManifest(join(repositoryRoot, "packages/markup/package.json"))).version;
const [major, minor] = stable.split(".").map(Number);
if (major === undefined || minor === undefined) throw new Error(`Unreadable version ${stable}`);
const version = `${major}.${minor + 1}.0-local.g${commit.slice(0, 12)}${dirty ? ".dirty" : ""}`;

await mkdir(dirname(out), { recursive: true });
const work = await mkdtemp(join(tmpdir(), "sml-kit-"));
// Beside `out`, so the finished kit moves into place with one rename.
const kit = await mkdtemp(`${out}.staging-`);
try {
  await mkdir(join(kit, "packages"));
  const tarballs: Array<Tarball> = [];
  for (const root of packageRoots) {
    tarballs.push(await packCandidate(root, version, stable, work, join(kit, "packages")));
  }

  const projects: Array<(typeof exampleProjects)[number]> = [];
  for (const project of exampleProjects) {
    if (!(await Bun.file(join(repositoryRoot, project.source, "package.json")).exists())) {
      console.error(`Skipping ${project.directory}/: ${project.source} does not exist.`);
      continue;
    }
    const target = join(kit, project.directory);
    await stageProject(project.source, target, tarballs);
    // A private cache, so no earlier install of the same file names can leak into the lockfile.
    run(["bun", "install", "--lockfile-only"], target, {
      ...process.env,
      BUN_INSTALL_CACHE_DIR: join(work, "cache"),
    });
    await rm(join(target, "node_modules"), { recursive: true, force: true });
    const lockfile = await readFile(join(target, "bun.lock"), "utf8");
    if ([repositoryRoot, homedir(), work, kit].some((path) => lockfile.includes(path))) {
      throw new Error(`${project.directory}/bun.lock holds an absolute path`);
    }
    projects.push(project);
  }

  const guide = (await readFile(join(templates, "README.md"), "utf8"))
    .replaceAll("{{version}}", version)
    .replaceAll("{{commit}}", commit)
    .replaceAll(
      "{{tree}}",
      dirty ? "with uncommitted changes, so the commit alone does not reproduce it" : "clean",
    )
    .replaceAll(
      "{{projects}}",
      projects.map(({ directory, about }) => `- \`${directory}/\`: ${about}`).join("\n"),
    );
  await writeFile(join(kit, "README.md"), guide);
  await cp(join(templates, "verify.mjs"), join(kit, "verify.mjs"));
  await writeJson(join(kit, "package.json"), {
    name: "samva-local-kit",
    private: true,
    type: "module",
    scripts: { verify: "node verify.mjs" },
  });
  await writeJson(join(kit, "manifest.json"), {
    schema,
    version,
    source: { commit, dirty, built: !values["no-build"] },
    tools: { bun: Bun.version, node: run(["node", "--version"]).trim().replace(/^v/, "") },
    packages: tarballs,
    projects,
  });

  const sums: Array<string> = [];
  for (const path of await listFiles(kit)) {
    sums.push(`${await sha256(join(kit, path))}  ${path}`);
  }
  await writeFile(join(kit, "SHA256SUMS"), `${sums.join("\n")}\n`);

  // An earlier kit may hold edits to its projects, so it is set aside rather than removed.
  if (previous === "kit") {
    const aside = `${out}.previous-${Date.now()}`;
    await rename(out, aside);
    console.error(`Moved the earlier kit to ${aside}.`);
  } else if (previous === "empty") {
    await rm(out, { recursive: true });
  }
  await rename(kit, out);
} finally {
  await rm(work, { recursive: true, force: true });
  await rm(kit, { recursive: true, force: true });
}

console.log(`Kit ${version} written to ${out}`);
