// Verifies the kit this file sits in: the file hashes, then a clean install, check and build of each
// project in a temporary directory. Runs under Node or Bun with no dependencies.
//
// Projects install one after another into one cache, so the loops await in turn.
// oxlint-disable eslint/no-await-in-loop

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = dirname(fileURLToPath(import.meta.url));
const bun = process.versions.bun ? process.execPath : "bun";
const node = process.versions.bun ? "node" : process.execPath;
const checks = ["install", "versions", "lockfile", "links", "check", "build"];

/** A command's failure as the last lines it printed, or nothing when it exits 0. */
const failure = async (command, args, options) => {
  try {
    await exec(command, args, { ...options, timeout: 600_000, maxBuffer: 64 * 1024 * 1024 });
    return [];
  } catch (error) {
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || error.message;
    return output.split("\n").slice(-15);
  }
};

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

/** The entries of `SHA256SUMS`, and every way the kit disagrees with it or the manifest. */
const checkHashes = async (manifest) => {
  const problems = [];
  const files = new Map();
  for (const line of (await readFile(join(root, "SHA256SUMS"), "utf8")).split("\n")) {
    if (line === "") continue;
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    const path = match?.[2];
    if (!match || isAbsolute(path) || path.split("/").includes("..")) {
      problems.push(`unreadable line in SHA256SUMS: ${line}`);
      continue;
    }
    files.set(path, match[1]);
    const actual = await readFile(join(root, path)).then(
      (bytes) => createHash("sha256").update(bytes).digest("hex"),
      () => "missing",
    );
    if (actual !== match[1]) {
      problems.push(`${path}: ${actual === "missing" ? "missing" : "changed"}`);
    }
  }
  for (const { file, sha256 } of manifest.packages) {
    if (files.get(file) !== sha256) problems.push(`${file}: manifest.json and SHA256SUMS differ`);
  }
  return { files, problems };
};

/**
 * Walk an installed `node_modules`, through symlinks that stay inside `temp`, collecting every
 * `@samva` package and every symlink that leaves it or leads nowhere.
 */
const inspectModules = async (directory, temp) => {
  const installed = [];
  const escaped = [];
  const visited = new Set();
  const walk = async (path) => {
    const real = await realpath(path);
    if (visited.has(real)) return;
    visited.add(real);
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      let isDirectory = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        const target = await realpath(child).catch(() => undefined);
        if (target === undefined || !target.startsWith(temp + sep)) {
          escaped.push(`${child.slice(temp.length + 1)} -> ${target ?? "nothing"}`);
          continue;
        }
        isDirectory = (await stat(child)).isDirectory();
      }
      if (isDirectory) await walk(child);
      if (basename(path) === "@samva") {
        const manifest = await readJson(join(child, "package.json"));
        installed.push({ name: manifest.name, version: manifest.version });
      }
    }
  };
  await walk(join(directory, "node_modules"));
  return { installed, escaped };
};

/** Every `@samva` entry of a lockfile that is not one of the kit's tarballs. */
const lockfileProblems = async (path, manifest) => {
  const text = await readFile(path, "utf8");
  // `bun.lock` is JSON with trailing commas.
  const { packages } = JSON.parse(text.replace(/,(\s*[}\]])/g, "$1"));
  const tarballs = new Set(manifest.packages.map(({ name, file }) => `${name}@../${file}`));
  const samva = Object.values(packages)
    .map(([resolution]) => resolution)
    .filter((resolution) => resolution.startsWith("@samva/"));
  if (samva.length === 0) return ["the lockfile names no @samva package"];
  return samva.filter((resolution) => !tarballs.has(resolution));
};

const verifyProject = async ({ directory }, files, manifest, temp) => {
  const base = join(temp, `copy of ${directory}`);
  for (const path of files.keys()) {
    if (!path.startsWith("packages/") && !path.startsWith(`${directory}/`)) continue;
    await mkdir(dirname(join(base, path)), { recursive: true });
    await cp(join(root, path), join(base, path));
  }
  const project = join(base, directory);
  // An empty cache of its own: nothing earlier is reused, and links into it stay inside `temp`.
  const env = { ...process.env, BUN_INSTALL_CACHE_DIR: join(temp, "cache") };
  const results = {};

  const frozen = files.has(`${directory}/bun.lock`) ? ["--frozen-lockfile"] : [];
  results.install = await failure(bun, ["install", ...frozen], { cwd: project, env });
  if (results.install.length > 0) return results;

  const { installed, escaped } = await inspectModules(project, temp);
  // A package reached through several links is reported once.
  results.versions = [
    ...new Set(
      installed
        .filter(({ version }) => version !== manifest.version)
        .map(({ name, version }) => `${name}@${version} is not ${manifest.version}`),
    ),
  ];
  for (const name of ["@samva/markup", "@samva/vite"]) {
    if (!installed.some((entry) => entry.name === name)) {
      results.versions.push(`${name} is not installed`);
    }
  }
  results.links = escaped;
  results.lockfile = await lockfileProblems(join(project, "bun.lock"), manifest);

  const sml = join(project, "node_modules", "@samva", "vite", "dist", "sml.js");
  const found = await stat(sml).catch(() => undefined);
  for (const command of ["check", "build"]) {
    results[command] = found
      ? await failure(node, [sml, command], { cwd: project, env })
      : ["the installed @samva/vite has no sml command"];
  }
  return results;
};

const manifest = await readJson(join(root, "manifest.json"));
if (manifest.schema !== "samva.sml.local-kit/1") {
  console.error(`Unknown kit schema: ${manifest.schema}`);
  process.exit(1);
}
console.log(`Verifying kit ${manifest.version}`);
const { files, problems } = await checkHashes(manifest);
console.log(`${problems.length === 0 ? "PASS" : "FAIL"}  hashes (${files.size} files)`);
if (problems.length > 0) {
  // Nothing from a kit that differs from its hashes is installed or run.
  console.log(problems.map((problem) => `      ${problem}`).join("\n"));
  process.exit(1);
}

// The space in the name exercises the paths a user's own folders can have.
const temp = await realpath(await mkdtemp(join(tmpdir(), "sml kit verify ")));
let failed = false;
try {
  const width = Math.max(...manifest.projects.map(({ directory }) => directory.length));
  console.log(`      ${"".padEnd(width)}  ${checks.join("  ")}`);
  const details = [];
  for (const project of manifest.projects) {
    const results = await verifyProject(project, files, manifest, temp);
    const cells = checks.map((check) => {
      const lines = results[check];
      const status = lines === undefined ? "skip" : lines.length === 0 ? "PASS" : "FAIL";
      if (status !== "PASS") failed = true;
      if (status === "FAIL") details.push(`${project.directory} ${check}:`, ...lines);
      return status.padEnd(check.length);
    });
    console.log(`      ${project.directory.padEnd(width)}  ${cells.join("  ")}`);
  }
  if (details.length > 0) console.log(details.join("\n"));
} finally {
  await rm(temp, { recursive: true, force: true });
}
console.log(failed ? "Verification failed." : "Verification passed.");
process.exitCode = failed ? 1 : 0;
