import { test } from "bun:test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Written by an install, a build or the editor, and never part of the starter. */
const GENERATED = [".git", "node_modules", "dist", ".vite", ".samva"];

const digestFiles = async (files) => {
  const hash = createHash("sha256");
  const contents = await Promise.all(files.map((file) => readFile(join(root, file))));
  for (const [index, file] of files.entries()) {
    hash.update(file);
    hash.update("\0");
    hash.update(contents[index]);
    hash.update("\0");
  }
  return hash.digest("hex");
};

const payloadFiles = async (directory = root, prefix = "") => {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries
      .filter(({ name }) => !GENERATED.includes(name) && name !== "starter-manifest.json")
      .map((entry) =>
        entry.isDirectory()
          ? payloadFiles(join(directory, entry.name), `${prefix}${entry.name}/`)
          : [`${prefix}${entry.name}`],
      ),
  );
  return nested.flat().sort();
};

const runBun = async (cwd, ...args) => {
  const child = Bun.spawn(["bun", ...args], { cwd, stderr: "pipe", stdout: "pipe" });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  assert.equal(exitCode, 0, `${["bun", ...args].join(" ")} failed:\n${stdout}\n${stderr}`);
  return stdout;
};

/** Hold every installed file to the bytes of the pack it was asked for. */
const verifyPackedInstall = async (destination, name, tarball) => {
  const extracted = await mkdtemp(join(tmpdir(), "samva-authoring-pack-"));
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- Remove only this test's package extraction after byte verification.
  try {
    const unpack = Bun.spawnSync(["tar", "-xzf", tarball, "-C", extracted]);
    assert.equal(unpack.exitCode, 0, "could not inspect local package artifact");
    const entries = await readdir(extracted, { recursive: true, withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(join(extracted, "package/").length));
    assert.ok(files.includes("package.json"), `${name} has no package.json`);
    await Promise.all(
      files.map(async (path) => {
        const [expected, installed] = await Promise.all([
          readFile(join(extracted, "package", path)),
          readFile(join(destination, "node_modules", name, path)),
        ]);
        assert.ok(expected.equals(installed), `${name}/${path} differs from the requested pack`);
      }),
    );
  } finally {
    await rm(extracted, { recursive: true, force: true });
  }
};

test("the starter manifest describes the exact canonical payload", async () => {
  const manifest = JSON.parse(await readFile(join(root, "starter-manifest.json"), "utf8"));
  assert.deepEqual(manifest.files, await payloadFiles());
  assert.equal(await digestFiles(manifest.files), manifest.sha256);
});

const RECEIPT = {
  "components/greeting-line.html": "<h1>Hello, {{ props.name }}</h1>\n",
  "templates/receipt/email.html": `<title>Receipt for {{ user.name }}</title>
<greeting-line data-bind-name="user.name"></greeting-line>
<ul data-if="view.hasItems"><li data-each="item in items">{{ item }}</li></ul>
<p data-if="view.isEmpty">No items</p>
`,
  "templates/receipt/prepare.js": `export function prepare({ items }) {
  return { hasItems: items.length > 0, isEmpty: items.length === 0 };
}
`,
  "templates/receipt/examples/empty.json": '{ "user": { "name": "Maya" }, "items": [] }\n',
  "templates/receipt/examples/ordered.json":
    '{ "user": { "name": "Sam" }, "items": ["Tea", "Coffee"] }\n',
};

/** The fields of the welcome email that a sender cannot leave empty, by the check a send makes. */
const REFUSED_WHEN_EMPTY = `
  import { checkInput } from "@samva/markup/compiler";
  import { loadProject } from "@samva/vite/project";
  const { catalog } = await loadProject({ root: "." });
  const { compiled, trace, fixtures } = catalog.templates.find(({ id }) => id === "welcome-email");
  const refused = (input) => checkInput(compiled, trace, input).map(({ code }) => code);
  for (const [name, input] of Object.entries(fixtures))
    if (refused(input).length > 0) throw new Error(name + " is refused: " + refused(input));
  const { standard } = fixtures;
  const fields = Object.keys(standard).filter((key) => refused({ ...standard, [key]: "" }).length > 0);
  console.log(fields.sort().join());
`;

const BUILD = `
  import { createHash } from "node:crypto";
  import { buildTemplates } from "@samva/vite/build";
  const { diagnostics, files } = await buildTemplates({ root: "." });
  const say = (value) => JSON.stringify(value, null, 2);
  if (diagnostics.some(({ severity }) => severity === "error")) throw new Error(say(diagnostics));
  const paths = files.map(({ id }) => id).sort();
  if (paths.join() !== "templates/receipt/email.html,templates/welcome/email.html")
    throw new Error("unexpected catalog: " + paths.join());
  const fixture = (id, name) => {
    const template = files.find((entry) => entry.id === id)?.template;
    const found = template?.fixtures.find((entry) => entry.name === name);
    if (!template?.ok || !found?.ok) throw new Error(id + " did not render " + name + ": " + say(template));
    return found.email;
  };
  const shows = (id, name, ...texts) => {
    const { html, subject } = fixture(id, name);
    for (const text of texts)
      if (!(subject + html).includes(text)) throw new Error(id + " lost " + text + " in " + name);
    return html;
  };
  const ordered = shows("templates/receipt/email.html", "ordered", "Receipt for Sam", "Hello, Sam", "Tea", "Coffee");
  const empty = shows("templates/receipt/email.html", "empty", "Hello, Maya", "No items");
  if (ordered.includes("No items") || empty.includes("<li")) throw new Error("a condition did not hold");
  shows("templates/welcome/email.html", "standard", "Northwind", "November 2, 2026", "https://app.example.com");
  shows("templates/welcome/email.html", "team", "Design team", "November 16, 2026", "https://app.example.com/team/settings/members");
  console.log(createHash("sha256").update(JSON.stringify(files)).digest("hex"));
`;

test("the complete starter installs and checks outside the repository", async () => {
  // Release auditing supplies both exact local packs; ordinary consumers verify the registry lock.
  // oxlint-disable-next-line node/no-process-env -- Standalone release audit supplies the exact local package artifact.
  const markupPack = process.env.SAMVA_STARTER_MARKUP_TARBALL;
  // oxlint-disable-next-line node/no-process-env -- Both release artifacts must be supplied together.
  const vitePack = process.env.SAMVA_STARTER_VITE_TARBALL;
  assert.equal(Boolean(markupPack), Boolean(vitePack), "provide both authoring tarballs");
  const destination = await mkdtemp(join(tmpdir(), "samva-email-starter-"));

  // oxlint-disable-next-line samva/no-try-catch-or-throw -- Node temp-directory cleanup must run after every adapter outcome.
  try {
    await cp(root, destination, {
      filter: (source) => source === root || !GENERATED.includes(basename(source)),
      recursive: true,
    });
    if (markupPack && vitePack) {
      const manifestPath = join(destination, "package.json");
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      manifest.dependencies["@samva/markup"] = resolve(markupPack);
      manifest.devDependencies["@samva/vite"] = resolve(vitePack);
      // The unpublished packs retain their workspace version; replace transitive registry
      // resolution too, so Vite cannot install the older published bytes under that version.
      manifest.overrides = { "@samva/markup": resolve(markupPack) };
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
      await runBun(destination, "install");
      await verifyPackedInstall(destination, "@samva/markup", resolve(markupPack));
      await verifyPackedInstall(destination, "@samva/vite", resolve(vitePack));
    } else {
      await runBun(destination, "install", "--frozen-lockfile");
    }

    await runBun(destination, "run", "verify");
    const built = await readdir(join(destination, "dist"), { recursive: true });
    assert.ok(
      built.some((path) => path.endsWith("team.html")),
      `the build wrote ${built.join(", ")}`,
    );

    // The import that `prepare.js` writes is a published module, so an author's tests can run it.
    const prepared = await runBun(
      destination,
      "-e",
      'import { prepare } from "./templates/welcome/prepare.js"; console.log(prepare({ trialEndsAt: "2026-11-02" }).trialEnds);',
    );
    assert.equal(prepared.trim(), "November 2, 2026");

    const refused = await runBun(destination, "-e", REFUSED_WHEN_EMPTY);
    assert.equal(refused.trim(), "ctaUrl,membersUrl,trialEndsAt");

    // A second message, with a component, a list, a preparation and two examples of its own.
    await Promise.all(
      Object.entries(RECEIPT).map(async ([path, content]) => {
        await mkdir(dirname(join(destination, path)), { recursive: true });
        await writeFile(join(destination, path), content);
      }),
    );
    const first = await runBun(destination, "-e", BUILD);
    assert.equal(first, await runBun(destination, "-e", BUILD), "output was not deterministic");
    await runBun(
      destination,
      "-e",
      `
      import { exportProject } from "@samva/vite/project";
      const { diagnostics } = await exportProject({ root: ".", out: "export" });
      if (diagnostics.some(({ severity }) => severity === "error")) throw new Error(JSON.stringify(diagnostics));
    `,
    );
    const exported = await readdir(join(destination, "export"), { recursive: true });
    const team = exported.find((path) => path.includes("welcome") && path.endsWith("team.html"));
    assert.ok(team, `the export wrote ${exported.join(", ")}`);
    assert.match(await readFile(join(destination, "export", team), "utf8"), /Design team/);
  } finally {
    await rm(destination, { force: true, recursive: true });
  }
}, 180_000);
