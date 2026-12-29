import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";

import {
  compileProject,
  exportProject,
  loadProject,
  readProjectFiles,
  renderEmailFixtures,
  templateDirectories,
} from "../src/project";
import {
  cleanupProjects,
  emailMessage,
  LOGO,
  multiChannelMessage,
  tempProject,
  THEME,
} from "./support/project";

// A project is a folder of messages: HTML and text files, the components they
// share, an app's own code beside them, and the images they read, which become
// content-addressed assets. Nothing is evaluated, and nothing here needs a Samva
// credential or the network.

afterEach(cleanupProjects);

const withSignature = (id: string, copy: string) =>
  emailMessage(`templates/${id}`, copy, {
    body: `<p class="text-brand">${copy}, {{ name }}</p>\n<team-signature></team-signature>`,
  });

const withLogo = emailMessage("templates/logo", "Hello", {
  body: '<img src="../../assets/logo.png" alt="Samva" width="12" height="12">',
});

describe("template directories", () => {
  it("scans templates/ and emails/ when both exist, and only the configured dir when set", async () => {
    const root = await tempProject({
      ...emailMessage("templates/a"),
      ...emailMessage("emails/b"),
      ...emailMessage("other/c"),
    });
    expect((await templateDirectories(root)).map((dir) => dir.slice(root.length))).toEqual([
      "/templates",
      "/emails",
    ]);
    const both = await loadProject({ root });
    expect(both.catalog.templates.map((entry) => entry.entryPath)).toEqual([
      "templates/a/email.html",
      "emails/b/email.html",
    ]);
    const only = await loadProject({ root, dir: "other" });
    expect(only.catalog.templates.map((entry) => entry.entryPath)).toEqual(["other/c/email.html"]);
  });

  it("recognizes emails/ on its own and finds nothing in a project with neither", async () => {
    const emails = await tempProject(emailMessage("emails/b"));
    expect(
      (await loadProject({ root: emails })).catalog.templates.map((entry) => entry.id),
    ).toEqual(["b-email"]);
    const empty = await tempProject({});
    expect((await loadProject({ root: empty })).catalog.templates).toEqual([]);
  });

  it("refuses a templates directory outside the project root", async () => {
    const root = await tempProject({});
    await expect(templateDirectories(root, "../elsewhere")).rejects.toThrow(
      /outside the project root/,
    );
  });
});

describe("project catalog", () => {
  it("discovers messages and leaves components and an app's code out", async () => {
    const root = await tempProject({
      ...withSignature("welcome", "Welcome"),
      ...withSignature("receipt", "Receipt"),
      "components/team-signature.html": "<p>The Samva team</p>\n",
      "templates/helpers.tsx": "export const noteOf = 'text';\n",
      "sml.json": '{ "ids": { "templates/receipt/email.html": "order-receipt" } }\n',
      "theme.css": THEME,
    });
    const { catalog, diagnostics } = await loadProject({ root });

    // An id comes from the path unless sml.json pins one.
    expect(catalog.templates.map((entry) => entry.id)).toEqual(["order-receipt", "welcome-email"]);
    expect(catalog.failures).toEqual([]);
    expect(diagnostics.filter((item) => item.severity === "error")).toEqual([]);
    const welcome = catalog.templates.find((entry) => entry.id === "welcome-email")!;
    expect(welcome.channels).toEqual(["email"]);
    expect(Object.keys(welcome.fixtures)).toEqual(["first", "second"]);
    const [first] = renderEmailFixtures(welcome);
    expect(first?.rendered?.html).toContain("Welcome, Ada");
    expect(first?.rendered?.html).toContain("The Samva team");
    expect(first?.rendered?.html).toContain("#123456");
  });

  it("reports two entries with one id, keeping the first by path", async () => {
    const root = await tempProject({
      ...emailMessage("templates/one"),
      ...emailMessage("templates/two", "Other"),
      "sml.json": '{ "ids": { "templates/two/email.html": "one-email" } }\n',
    });
    const { catalog } = await loadProject({ root });
    expect(catalog.templates.map((entry) => entry.entryPath)).toEqual(["templates/one/email.html"]);
    expect(catalog.diagnostics.map((item) => item.code)).toEqual(["duplicate-template-id"]);
  });

  it("keeps a failing template in the catalog with its findings and compiles the rest", async () => {
    const root = await tempProject({
      ...emailMessage("templates/good"),
      ...emailMessage("templates/bad", "Hello", { body: "<p>{{ nmae }}</p>" }),
      "templates/bad/schema.json": JSON.stringify({
        type: "object",
        required: ["name"],
        properties: { name: { type: "string" } },
      }),
    });
    const { catalog } = await loadProject({ root });
    expect(catalog.templates.map((entry) => entry.id)).toEqual(["good-email"]);
    expect(catalog.failures.map((entry) => entry.entryPath)).toEqual(["templates/bad/email.html"]);
    expect(catalog.failures[0]?.diagnostics.map((item) => item.code)).toContain("unknown-field");
  });

  it("does not run a project's code, so top-level code has no effect", async () => {
    const effect = "globalThis.samvaViteEvaluated = true;\n";
    const root = await tempProject({
      ...emailMessage("templates/side-effect"),
      "templates/side-effect/prepare.js": `${effect}export function prepare() {\n  return {};\n}\n`,
      "templates/old.tsx": `import { defineTemplate } from "@samva/markup";\n${effect}export default defineTemplate({});\n`,
    });
    await loadProject({ root });
    expect("samvaViteEvaluated" in globalThis).toBe(false);
  });

  it("reports a defineEmail entry as an error, not as an app's code", async () => {
    const root = await tempProject({
      "templates/legacy.tsx": `import { defineEmail } from "@samva/markup";\nexport default defineEmail({});\n`,
    });
    const { diagnostics } = await loadProject({ root });
    expect(diagnostics.map((item) => [item.code, item.severity])).toEqual([
      ["legacy-tsx-template", "error"],
    ]);
  });

  it("reads each channel of a message as an entry of its own", async () => {
    const root = await tempProject(multiChannelMessage("templates/order"));
    const { catalog } = await loadProject({ root });
    expect(catalog.templates.map((entry) => [entry.id, entry.family, entry.channels])).toEqual([
      ["order-email", "order", ["email"]],
      ["order-sms", "order", ["sms"]],
      ["order-whatsapp", "order", ["whatsapp"]],
    ]);
  });

  it("resolves imported assets to content-addressed files under the asset base", async () => {
    const root = await tempProject({ "assets/logo.png": LOGO, ...withLogo });
    const project = await loadProject({ root, assetBase: "https://assets.samva.test/p" });
    expect(project.catalog.assets).toHaveLength(1);
    const asset = project.catalog.assets[0]!;
    const [first] = renderEmailFixtures(project.catalog.templates[0]!);
    expect(first?.rendered?.html).toContain(`https://assets.samva.test/p/${asset.fileName}`);
  });

  it("reads messages, stylesheets and assets but not hidden folders or node_modules", async () => {
    const root = await tempProject({
      ...emailMessage("templates/a"),
      "templates/a/prepare.js": "export function prepare() {\n  return {};\n}\n",
      "templates/old.tsx": "export const Old = () => <p />;\n",
      "src/server.ts": "export {};\n",
      "theme.css": THEME,
      "assets/logo.png": LOGO,
      "README.md": "# readme\n",
      ".samva/brands/x.json": "{}",
      "node_modules/pkg/index.js": "export {}",
    });
    const files = await readProjectFiles(root);
    expect(Object.keys(files).sort()).toEqual([
      "assets/logo.png",
      "package.json",
      "templates/a/email.html",
      "templates/a/examples/first.json",
      "templates/a/examples/second.json",
      "templates/a/prepare.js",
      "templates/old.tsx",
      "theme.css",
    ]);
    expect(files["assets/logo.png"]).toBeInstanceOf(Uint8Array);
  });

  it("compiles the same files to the same catalog", async () => {
    const root = await tempProject(emailMessage("templates/a"));
    const files = await readProjectFiles(root);
    const input = { files, entries: ["templates/a/email.html"], assetBase: "" };
    expect(await compileProject(input)).toEqual(await compileProject(input));
  });
});

describe("exportProject", () => {
  it("writes browsable pages, channel files and the asset manifest", async () => {
    const root = await tempProject({
      "assets/logo.png": LOGO,
      ...withLogo,
      ...multiChannelMessage("templates/order"),
    });
    const out = join(root, "out");
    const receipt = await exportProject({ root, out });

    expect(receipt.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
    expect(receipt.templates.map((entry) => entry.id)).toEqual([
      "logo-email",
      "order-email",
      "order-sms",
      "order-whatsapp",
    ]);
    const page = await readFile(join(out, "templates/logo-email/first.html"), "utf8");
    const asset = receipt.assets.assets[0]!;
    expect(page).toContain(`../../assets/${asset.fileName}`);
    expect(await readdir(join(out, "assets"))).toEqual([asset.fileName]);
    expect(await readFile(join(out, "templates/order-sms/first.sms.txt"), "utf8")).toContain(
      "Hi Ada, your order shipped.",
    );
    expect(
      JSON.parse(await readFile(join(out, "templates/order-whatsapp/first.whatsapp.json"), "utf8")),
    ).toMatchObject({ body: "Hi Ada, your order shipped.", language: "en_US" });
    const manifest = JSON.parse(await readFile(join(out, "catalog.json"), "utf8"));
    expect(manifest.assets.assets[0].url).toBe(`../../assets/${asset.fileName}`);
  });
});
