#!/usr/bin/env bun

/**
 * Prove the starter against the packages of this checkout before they are on npm: rehearse, in a
 * temporary directory, the refresh that follows a release, then install and use the result as an
 * author would, from the packed tarballs and nothing of the repository.
 *
 * `bun scripts/check-starter.ts [<markup.tgz> <vite.tgz>]` takes tarballs already packed, and
 * otherwise builds and packs them. The checkout's own starters are only read.
 */

import { strict as assert } from "node:assert";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

import {
  copyStarter,
  copyStarters,
  exists,
  NEXT_STARTER,
  refreshStarter,
  STARTER,
} from "./starter";

const repositoryRoot = resolve(import.meta.dir, "..");
const checkoutExamples = join(repositoryRoot, "examples");

const run = async (
  cwd: string,
  command: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
): Promise<string> => {
  const child = Bun.spawn([...command], {
    cwd,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (exitCode !== 0) throw new Error(`${command.join(" ")} failed:\n${stdout}\n${stderr}`);
  return stdout;
};

const packed = async (): Promise<readonly [markup: string, vite: string]> => {
  const [markup, vite] = process.argv.slice(2);
  if (markup !== undefined && vite !== undefined) return [resolve(markup), resolve(vite)];
  if (markup !== undefined) throw new Error("Give both tarballs: <markup.tgz> <vite.tgz>");
  const output = await run(repositoryRoot, ["bun", "scripts/pack-local.ts"]);
  const { tarballs } = JSON.parse(output) as { readonly tarballs: Record<string, string> };
  const path = (name: string): string => {
    const specifier = tarballs[name];
    if (specifier === undefined) throw new Error(`${name} was not packed`);
    return specifier.slice("file:".length);
  };
  return [path("@samva/markup"), path("@samva/vite")];
};

const [markup, vite] = await packed();
const work = await realpath(await mkdtemp(join(tmpdir(), "sml-starter-")));
// A private cache, so an earlier pack of the same version is never installed in place of this one.
const cache = { BUN_INSTALL_CACHE_DIR: join(work, "cache") };

/** Lock the pinned project. Vite asks for markup by version, which only the override can satisfy. */
const resolveLock = async (root: string): Promise<void> => {
  const path = join(root, "package.json");
  const manifest = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  manifest.overrides = { "@samva/markup": `file:${markup}` };
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
  await run(root, ["bun", "install"], cache);
};
const pins = { markup: `file:${markup}`, vite: `file:${vite}` };

/** Every file below a directory of starters, by path, with nothing of a refresh left behind. */
const readStarters = async (root: string): Promise<Map<string, string>> => {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return new Map(
    await Promise.all(
      entries
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .sort()
        .map(async (path) => [relative(root, path), await readFile(path, "utf8")] as const),
    ),
  );
};

/** Type-check the published example and bundle the entire edit entry as a Node host would. */
const checkEdit = async (root: string): Promise<void> => {
  const readme = await readFile(join(root, "node_modules/@samva/vite/README.md"), "utf8");
  const example = /```ts\n(import [^\n]+ from "@samva\/vite\/edit";[\s\S]*?)```/.exec(readme)?.[1];
  assert.ok(example, "missing in-memory edit example");
  const entry = join(root, "edit.mts");
  await writeFile(entry, `${example}\nexport * from "@samva/vite/edit";\n`);
  await run(root, [
    join(repositoryRoot, "node_modules/.bin/tsc"),
    "--ignoreConfig",
    "--noEmit",
    "--strict",
    "--exactOptionalPropertyTypes",
    "--module",
    "nodenext",
    "--target",
    "es2024",
    entry,
  ]);
  const bundle = await Bun.build({
    entrypoints: [entry],
    target: "node",
    external: ["@samva/markup/*", "vite"],
  });
  assert.equal(bundle.outputs.length, 1);
  const source = await bundle.outputs[0]!.text();
  const { imports } = new Bun.Transpiler({ loader: "js" }).scan(source);
  for (const { path } of imports) assert.match(path, /^(?:node:(?:path|crypto)$|@samva\/markup\/)/);
  assert.doesNotMatch(source, /createRequire|\.samva\/edit\.lock/);
  const bundled = join(root, "edit.mjs");
  await writeFile(bundled, source);
  await run(root, ["node", bundled]);
};

/** Run `sml dev` in an installed project until it serves the editor. */
const servesEditor = async (root: string): Promise<void> => {
  const child = Bun.spawn([join(root, "node_modules/.bin/sml"), "dev", "--port", "0"], {
    cwd: root,
    stdout: "pipe",
    stderr: "inherit",
  });
  const timer = setTimeout(() => child.kill(), 60_000);
  try {
    let output = "";
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      output += chunk;
      const url = /http:\/\/(?:localhost|127\.0\.0\.1):\d+\//.exec(Bun.stripANSI(output))?.[0];
      if (url === undefined) continue;
      const response = await fetch(url);
      assert.equal(response.status, 200, `${url} answered ${response.status}`);
      assert.match(await response.text(), /<script/, "the editor page loads no script");
      return;
    }
    throw new Error(`sml dev ended before it served the editor:\n${output}`);
  } finally {
    clearTimeout(timer);
    child.kill();
    await child.exited;
  }
};

try {
  const examples = join(work, "examples");
  const live = join(examples, STARTER);
  const staged = await exists(join(checkoutExamples, NEXT_STARTER));

  /** A refresh that has to refuse, and leave both starters as they stand, the change included. */
  const refuses = async (
    name: string,
    reason: RegExp,
    change: { readonly file: string; readonly during: boolean },
  ): Promise<void> => {
    const root = join(work, name);
    await copyStarters(checkoutExamples, root);
    const file = join(root, change.file);
    const edit = () => writeFile(file, "An author's edit.\n");
    if (!change.during) await edit();
    const before = await readStarters(root);
    await assert.rejects(
      refreshStarter({ examples: root, pins, resolveLock: change.during ? edit : async () => {} }),
      reason,
    );
    const after = await readStarters(root);
    assert.equal(after.get(change.file), "An author's edit.\n");
    before.set(change.file, "An author's edit.\n");
    assert.deepEqual(after, before, `${name} changed the starters it refused`);
  };
  await refuses("edited-meanwhile", /changed while/, {
    file: `${STARTER}/theme.css`,
    during: true,
  });
  if (staged) {
    // Work in the published starter that its manifest does not know about is never replaced.
    await refuses("edited-before", /does not record/, {
      file: `${STARTER}/note.md`,
      during: false,
    });
    await refuses("staged-meanwhile", /changed while/, {
      file: `${NEXT_STARTER}/theme.css`,
      during: true,
    });
  }

  await copyStarters(checkoutExamples, examples);
  assert.deepEqual(await refreshStarter({ examples, pins, resolveLock }), { adopted: staged });
  assert.equal(
    await exists(join(examples, NEXT_STARTER)),
    false,
    "the staged starter is left over",
  );

  // A later release moves the pins and leaves what an author wrote.
  const authored = join(live, "components", "author-note.html");
  await writeFile(authored, "<p>An author's component.</p>\n");
  assert.deepEqual(await refreshStarter({ examples, pins, resolveLock }), { adopted: false });
  assert.equal(await readFile(authored, "utf8"), "<p>An author's component.</p>\n");

  await run(live, ["bun", "test", "./tests/starter-manifest.test.js"], {
    ...cache,
    SAMVA_STARTER_MARKUP_TARBALL: markup,
    SAMVA_STARTER_VITE_TARBALL: vite,
  });

  // The first message the installed skill teaches, in a project made from the starter.
  const project = join(work, "project");
  await copyStarter(live, project);
  await run(project, ["bun", "install", "--frozen-lockfile"], cache);
  await checkEdit(project);
  const skill = await readFile(
    join(project, "node_modules/@samva/markup/skills/sml/SKILL.md"),
    "utf8",
  );
  const block = (language: string): string => {
    const found = new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``).exec(skill)?.[1];
    if (found === undefined) throw new Error(`The skill shows no ${language}`);
    return found;
  };
  await mkdir(join(project, "templates/shipped/examples"), { recursive: true });
  await writeFile(join(project, "templates/shipped/email.html"), block("html"));
  await writeFile(join(project, "templates/shipped/examples/standard.json"), block("json"));
  const checked = await run(project, [
    "bun",
    "x",
    "sml",
    "check",
    "shipped",
    "--examples",
    "--json",
  ]);
  assert.match(checked, /"subject": "Order FW-2841 has shipped"/);
  assert.match(checked, /https:\/\/example\.com\/orders\/FW-2841/);
  await servesEditor(project);
} finally {
  await rm(work, { recursive: true, force: true });
}

console.log(`The starter installs, checks, builds and serves from ${markup} and ${vite}`);
