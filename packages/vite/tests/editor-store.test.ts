import {
  chmod,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { DIAGNOSTIC_CODES } from "@samva/markup/diagnostics";
// oxlint-disable-next-line eslint/no-restricted-imports -- inject a disk-sync failure or concurrent writer while retaining real filesystem I/O.
import { vi } from "vitest";

import { buildTemplates } from "../src/build";
import {
  EDITOR_MAX_SOURCE_BYTES,
  EDITOR_SOURCE_TOO_LARGE_MESSAGE,
  EditorFileStore,
  type StoreChange,
} from "../src/editor-store";
import {
  cleanupProjects,
  emailMessage,
  multiChannelMessage,
  tempProject,
  writeFiles,
} from "./support/project";

const diskSync = vi.hoisted(() => ({ before: undefined as (() => Promise<void>) | undefined }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...fs,
    open: async (...args: Parameters<typeof fs.open>) => {
      const file = await fs.open(...args);
      if (String(args[0]).endsWith(".tmp")) {
        const sync = file.sync.bind(file);
        file.sync = async () => {
          await diskSync.before?.();
          await sync();
        };
      }
      return file;
    },
  };
});

const EMAIL = "templates/welcome/email.html";
const ORDER = "templates/nested/order";
const SIGNATURE = "<p>The Samva team</p>\n";
const SIGNATURE_PATH = "components/team-signature.html";

const message = emailMessage("templates/welcome", "Welcome", {
  body: '<p class="text-brand">Welcome, {{ name }}</p>\n<team-signature></team-signature>',
});
const WELCOME = message[EMAIL]!;
/** What the message takes, so a placeholder it does not declare stops the compile. */
const SCHEMA = JSON.stringify({
  type: "object",
  required: ["name"],
  properties: { name: { type: "string" } },
});

describe("EditorFileStore", () => {
  let root: string;
  let store: EditorFileStore;
  let welcomePath: string;

  beforeEach(async () => {
    diskSync.before = undefined;
    root = await tempProject({
      ...message,
      "templates/welcome/schema.json": SCHEMA,
      ...multiChannelMessage(ORDER),
      "templates/notes.md": "not a template\n",
      "templates/helpers.tsx": "export const x = 1;\n",
      [SIGNATURE_PATH]: SIGNATURE,
      "theme.css": "@theme { --color-brand: #123456; }\n",
    });
    welcomePath = join(root, EMAIL);
    store = new EditorFileStore({ root });
  });

  afterEach(cleanupProjects);

  it("lists one document per channel, sorted, with derived names", async () => {
    const list = await store.list();
    expect(list.map((template) => template.id)).toEqual([
      `${ORDER}/email.html`,
      `${ORDER}/sms.txt`,
      `${ORDER}/whatsapp.html`,
      EMAIL,
    ]);
    expect(list.map((template) => template.channel)).toEqual(["email", "sms", "whatsapp", "email"]);
    expect(list.map((template) => template.name)).toEqual([
      "Nested/order",
      "Nested/order",
      "Nested/order",
      "Welcome",
    ]);
  });

  it("scans emails/ as well as templates/", async () => {
    await writeFiles(root, emailMessage("emails/receipt"));
    const list = await new EditorFileStore({ root }).list();
    expect(list.map((template) => template.id)).toContain("emails/receipt/email.html");
    const only = await new EditorFileStore({ root, dir: "emails" }).list();
    expect(only.map((template) => template.id)).toEqual(["emails/receipt/email.html"]);
  });

  it("opens an email document as authored code plus one stamped render of a declared fixture", async () => {
    const snapshot = (await store.open(EMAIL))!;
    expect(snapshot).toMatchObject({
      id: null,
      name: "Welcome",
      channel: "email",
      preview: { status: "current" },
      fixtures: ["first", "second"],
      fixture: "first",
      variables: [{ name: "name", required: true }],
      origin: { kind: "html", file: EMAIL, authoredSource: WELCOME },
      access: { kind: "editable" },
      diagnostics: [],
    });
    expect(snapshot.channel === "email" && snapshot.render).toMatchObject({
      revision: snapshot.rev,
      subject: "Welcome, Ada",
      preheader: "Preview",
    });
    if (snapshot.channel !== "email" || snapshot.render === null)
      throw new Error("expected render");
    expect(snapshot.render.html).toContain("data-samva-instance=");
    expect(snapshot.render.html).toContain("#123456");
    expect(snapshot.render.html).toContain("The Samva team");
    // Every selection resolves to the authored element that produced it.
    const paragraph = snapshot.render.selections.find((item) => item.tag === "p" && item.authored);
    expect(paragraph?.origins[0]?.fileName).toBe(EMAIL);
  });

  it("opens the SMS and WhatsApp documents of a message on three channels", async () => {
    const sms = (await store.open(`${ORDER}/sms.txt`))!;
    expect(sms).toMatchObject({
      channel: "sms",
      fixtures: ["first"],
      fixture: "first",
      render: { text: "Hi Ada, your order shipped." },
      origin: { kind: "html", file: `${ORDER}/sms.txt` },
      access: { kind: "editable" },
    });
    const whatsapp = (await store.open(`${ORDER}/whatsapp.html`))!;
    expect(whatsapp).toMatchObject({
      channel: "whatsapp",
      render: {
        body: "Hi Ada, your order shipped.",
        language: "en_US",
        buttons: [{ type: "quick-reply", text: "Thanks" }],
      },
      origin: { kind: "html", file: `${ORDER}/whatsapp.html` },
    });
    expect(sms.rev).not.toBe(whatsapp.rev);
  });

  it("refuses ids outside the templates dir and files that are no entry", async () => {
    expect(await store.open("../secret.html")).toBeUndefined();
    expect(await store.open("templates/notes.md")).toBeUndefined();
    expect(await store.open("templates/helpers.tsx")).toBeUndefined();
    expect(await store.saveSource(SIGNATURE_PATH, "x", "<p>nope</p>")).toMatchObject({
      ok: false,
      kind: "missing",
    });
  });

  it("saves canonical source, attributes its change, and reopens the saved entry", async () => {
    const initial = (await store.open(EMAIL))!;
    const changes: StoreChange[] = [];
    store.subscribe((change) => changes.push(change));
    const source = `<!-- saved in editor -->\n${WELCOME}`;
    const saved = await store.saveSource(EMAIL, initial.rev, source, "local-tab");
    expect(saved.ok).toBe(true);
    expect(await readFile(welcomePath, "utf8")).toBe(source);
    const reopened = (await store.open(EMAIL))!;
    expect(reopened.origin.authoredSource).toBe(source);
    expect(reopened.rev).not.toBe(initial.rev);
    expect(changes).toContainEqual(
      expect.objectContaining({
        sourceClient: "local-tab",
        authoredSource: source,
        rev: reopened.rev,
      }),
    );
    expect(await store.saveSource(EMAIL, initial.rev, WELCOME)).toMatchObject({
      ok: false,
      kind: "conflict",
    });
  });

  it("recompiles on save so the new copy is what the document renders", async () => {
    const initial = (await store.open(EMAIL))!;
    await store.saveSource(
      EMAIL,
      initial.rev,
      WELCOME.replace(">Welcome, {{ name }}</p>", ">Greetings, {{ name }}</p>"),
    );
    const reopened = (await store.open(EMAIL))!;
    expect(reopened.channel === "email" && reopened.render?.html).toContain("Greetings, Ada");
  });

  it("saves from the SMS document into its own file and leaves the other channels", async () => {
    const path = join(root, ORDER, "sms.txt");
    const sms = (await store.open(`${ORDER}/sms.txt`))!;
    const email = (await store.open(`${ORDER}/email.html`))!;
    const changes: StoreChange[] = [];
    store.subscribe((change) => changes.push(change));
    const source = "Hi {{ name }}, it shipped.\n";
    const saved = await store.saveSource(`${ORDER}/sms.txt`, sms.rev, source, "tab");
    expect(saved.ok).toBe(true);
    expect(await readFile(path, "utf8")).toBe(source);
    expect(await store.open(`${ORDER}/sms.txt`)).toMatchObject({
      render: { text: "Hi Ada, it shipped." },
    });
    expect((await store.open(`${ORDER}/email.html`))!.rev).toBe(email.rev);
    expect(changes.map((change) => [change.id, change.sourceClient])).toEqual([
      [`${ORDER}/sms.txt`, "tab"],
    ]);
  });

  it.each(["email.html", "sms.txt", "whatsapp.html"])(
    "compares an earlier %s only under an example its schema allows",
    async (file) => {
      const id = `${ORDER}/${file}`;
      const write = async (name: string, names: readonly string[]) => {
        await writeFiles(root, {
          [`${ORDER}/schema.json`]: JSON.stringify({
            type: "object",
            required: ["name"],
            properties: { name: { type: "string", enum: names } },
          }),
          [`${ORDER}/examples/first.json`]: JSON.stringify({ name }),
        });
        await store.refreshAll();
        const snapshot = (await store.open(id))!;
        expect(snapshot.preview.status).toBe("current");
        return snapshot.rev;
      };
      const narrow = await write("Ada", ["Ada"]);
      const wide = await write("Ada", ["Ada", "Grace"]);
      await write("Grace", ["Ada", "Grace", "Joan"]);
      expect(await store.compare(id, narrow, "first")).toMatchObject({
        before: null,
        changes: null,
      });
      const allowed = (await store.compare(id, wide, "first"))!;
      expect(JSON.stringify(allowed.before)).toContain("Grace");
      expect(allowed.changes).toEqual([]);
    },
  );

  it("refuses an authored source over the byte limit with the shared message", async () => {
    const initial = (await store.open(EMAIL))!;
    expect(
      await store.saveSource(EMAIL, initial.rev, "x".repeat(EDITOR_MAX_SOURCE_BYTES + 1)),
    ).toEqual({ ok: false, kind: "refused", error: EDITOR_SOURCE_TOO_LARGE_MESSAGE });
    expect(EDITOR_SOURCE_TOO_LARGE_MESSAGE).toBe("Authored source exceeds the 1 MiB limit.");
  });

  it("replaces the file atomically, preserves its mode, and serializes competing saves", async () => {
    const initial = (await store.open(EMAIL))!;
    await chmod(welcomePath, 0o640);
    const original = await open(welcomePath, "r");
    const first = `<!-- first -->\n${WELCOME}`;
    const results = await Promise.all([
      store.saveSource(EMAIL, initial.rev, first),
      store.saveSource(EMAIL, initial.rev, `<!-- second -->\n${WELCOME}`),
    ]);
    expect(results).toMatchObject([{ ok: true }, { ok: false, kind: "conflict" }]);
    expect(await original.readFile("utf8")).toBe(WELCOME);
    await original.close();
    expect(await readFile(welcomePath, "utf8")).toBe(first);
    expect((await stat(welcomePath)).mode & 0o777).toBe(0o640);
    expect(
      (await readdir(join(root, "templates/welcome"))).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  });

  it("preserves an external write arriving while the replacement is being synced", async () => {
    const initial = (await store.open(EMAIL))!;
    const external = `<!-- changed during save -->\n${WELCOME}`;
    diskSync.before = () => writeFile(welcomePath, external);
    expect(await store.saveSource(EMAIL, initial.rev, "<p>local</p>")).toMatchObject({
      ok: false,
      kind: "conflict",
    });
    expect(await readFile(welcomePath, "utf8")).toBe(external);
    expect(
      (await readdir(join(root, "templates/welcome"))).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  });

  it("leaves the original intact and removes the temporary file when disk sync fails", async () => {
    const initial = (await store.open(EMAIL))!;
    diskSync.before = () => Promise.reject(new Error("disk sync failed"));
    await expect(store.saveSource(EMAIL, initial.rev, "<p>local</p>")).rejects.toThrow(
      "disk sync failed",
    );
    expect(await readFile(welcomePath, "utf8")).toBe(WELCOME);
    expect(
      (await readdir(join(root, "templates/welcome"))).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  });

  it("rejects an external disk change before the file watcher delivers it", async () => {
    const initial = (await store.open(EMAIL))!;
    const external = `<!-- external -->\n${WELCOME}`;
    await writeFile(welcomePath, external);
    expect(await store.saveSource(EMAIL, initial.rev, "<p>my edit</p>")).toMatchObject({
      ok: false,
      kind: "conflict",
    });
    expect(await readFile(welcomePath, "utf8")).toBe(external);
  });

  it("views another declared fixture at the same revision, attributed to the asking client", async () => {
    const opened = (await store.open(EMAIL))!;
    const changes: StoreChange[] = [];
    store.subscribe((change) => changes.push(change));

    expect(await store.viewFixture(EMAIL, "second", "client-a")).toEqual({
      ok: true,
    });

    expect(changes).toEqual([
      expect.objectContaining({
        id: EMAIL,
        rev: opened.rev,
        channel: "email",
        fixture: "second",
        sourceClient: "client-a",
      }),
    ]);
    expect(await store.open(EMAIL)).toMatchObject({
      rev: opened.rev,
      fixture: "second",
      render: { subject: "Welcome, Grace" },
    });
    // The viewed fixture survives a rebuild.
    await store.refreshAll({ documents: false });
    expect(await store.open(EMAIL)).toMatchObject({ fixture: "second" });
  });

  it("refuses a fixture the template does not declare and a document that is not here", async () => {
    await store.catalog();
    expect(await store.viewFixture(EMAIL, "nope")).toEqual({
      ok: false,
      kind: "refused",
      error: 'Template declares no fixture named "nope".',
    });
    expect(await store.viewFixture("templates/missing/email.html", "first")).toEqual({
      ok: false,
      kind: "missing",
      error: "template not found",
    });
  });

  it("carries upgrade recipes through build JSON, editor documents and catalog JSON", async () => {
    const file = `${ORDER}/whatsapp.html`;
    await store.open(file);
    await writeFile(
      join(root, file),
      '<wa-template name="order" language="en_US" category="utility">\n  <wa-body>Shipped.</wa-body>\n</wa-template>\n',
      "utf8",
    );
    const expected = {
      code: "whatsapp-template-name",
      upgrade: DIAGNOSTIC_CODES["whatsapp-template-name"].upgrade,
    };
    expect(expected.upgrade).toBeDefined();
    const built = await buildTemplates({ root });
    expect(JSON.parse(JSON.stringify(built)).files).toContainEqual(
      expect.objectContaining({ diagnostics: [expect.objectContaining(expected)] }),
    );
    const catalog = await store.refreshAll();
    expect(JSON.parse(JSON.stringify(catalog)).diagnostics).toContainEqual(
      expect.objectContaining({ file, ...expected }),
    );
    expect(await store.open(file)).toMatchObject({
      diagnostics: [expect.objectContaining(expected)],
    });
  });

  it("keeps a document that stops building on its last render, marked stale with the findings", async () => {
    const opened = (await store.open(EMAIL))!;
    const broken = WELCOME.replace(">Welcome, {{ name }}</p>", ">Welcome, {{ nmae }}</p>");
    await writeFile(welcomePath, broken, "utf8");
    const catalog = await store.refreshAll();

    expect(catalog.templates).toContainEqual(
      expect.objectContaining({ id: EMAIL, channel: "email" }),
    );
    expect(catalog.diagnostics).toContainEqual(
      expect.objectContaining({ file: EMAIL, code: "unknown-field" }),
    );
    const failed = (await store.open(EMAIL))!;
    expect(failed).toMatchObject({
      channel: "email",
      fixtures: opened.fixtures,
      fixture: "first",
      preview: { status: "stale", reason: expect.stringContaining("nmae") },
      render: opened.render,
      diagnostics: [expect.objectContaining({ code: "unknown-field" })],
      origin: { authoredSource: broken },
    });
    expect(failed.rev).not.toBe(opened.rev);

    await writeFile(welcomePath, WELCOME, "utf8");
    await store.refreshAll();
    expect(await store.open(EMAIL)).toMatchObject({
      preview: { status: "current" },
      fixture: "first",
      render: { subject: "Welcome, Ada" },
    });
  });

  it("drops a document when its file is renamed to no entry's name or is deleted", async () => {
    await store.catalog();
    const draft = join(root, "templates/welcome/draft.html");
    await rename(welcomePath, draft);
    expect((await store.refreshAll()).templates.map((item) => item.id)).not.toContain(EMAIL);
    await rename(draft, welcomePath);
    await store.refreshAll();
    await rm(welcomePath);
    await store.refreshAll();
    expect(await store.open(EMAIL)).toBeUndefined();
  });

  it("advances the source revision even when a source edit leaves rendered output unchanged", async () => {
    const opened = (await store.open(EMAIL))!;
    const changes: StoreChange[] = [];
    store.subscribe((change) => changes.push(change));

    const authored = `<!-- formatting only -->\n${WELCOME}`;
    await writeFile(welcomePath, authored, "utf8");
    await store.refreshAll();

    expect(changes).toContainEqual(
      expect.objectContaining({
        id: EMAIL,
        rev: expect.not.stringMatching(opened.rev),
        channel: "email",
        authoredSource: authored,
      }),
    );
  });

  it("recompiles the templates that use a component when it changes", async () => {
    const opened = (await store.open(EMAIL))!;
    const changes: StoreChange[] = [];
    store.subscribe((change) => changes.push(change));
    const partial = join(root, SIGNATURE_PATH);
    await writeFile(partial, SIGNATURE.replace("The Samva team", "A new signature"), "utf8");
    await store.refreshAll({ documents: true, changed: partial });

    expect(changes.map((change) => change.id)).toEqual([EMAIL]);
    const updated = (await store.open(EMAIL))!;
    expect(updated.rev).not.toBe(opened.rev);
    expect(updated.channel === "email" && updated.render?.html).toContain("A new signature");
    // The source did not move, only what it renders.
    expect(changes[0]).not.toHaveProperty("sourceClient");
  });

  it("recompiles every template when the theme changes", async () => {
    const opened = (await store.open(EMAIL))!;
    const theme = join(root, "theme.css");
    await writeFile(theme, "@theme { --color-brand: #abcdef; }\n", "utf8");
    await store.refreshAll({ documents: true, changed: theme });
    const updated = (await store.open(EMAIL))!;
    expect(updated.rev).not.toBe(opened.rev);
    expect(updated.channel === "email" && updated.render?.html).toContain("#abcdef");
  });

  it("treats the change event for its own write as already built, and an outside edit as a change", async () => {
    const opened = (await store.open(EMAIL))!;
    const changes: StoreChange[] = [];
    store.subscribe((change) => changes.push(change));

    const authored = `<!-- saved in the editor -->\n${WELCOME}`;
    expect(await store.saveSource(EMAIL, opened.rev, authored, "local-tab")).toMatchObject({
      ok: true,
    });
    expect(changes).toEqual([expect.objectContaining({ sourceClient: "local-tab" })]);

    // The watcher delivers the store's own write. Recompiling the project for it would
    // republish the document with no client, which is how a foreign edit reaches the editor.
    await store.refreshAll({ documents: true, changed: welcomePath });
    expect(changes).toHaveLength(1);

    // An edit this store did not make still rebuilds and still arrives unattributed.
    const outside = `<!-- another program -->\n${WELCOME}`;
    await writeFile(welcomePath, outside, "utf8");
    await store.refreshAll({ documents: true, changed: welcomePath });
    expect(changes).toHaveLength(2);
    expect(changes[1]).toMatchObject({ id: EMAIL, authoredSource: outside });
    expect(changes[1]).not.toHaveProperty("sourceClient");
  });

  it("keeps a fixture switch attributed when a rebuild overlaps it", async () => {
    await store.catalog();
    const changes: StoreChange[] = [];
    store.subscribe((change) => changes.push(change));

    // The reader switches fixtures while a rebuild is running. The switch has to be the only
    // thing that publishes the new fixture, and it has to carry the client that asked.
    const switched = store.viewFixture(EMAIL, "second", "client-a");
    const rebuilt = store.refreshAll({ documents: true });

    expect(await switched).toEqual({ ok: true });
    await rebuilt;
    expect(changes).toEqual([
      expect.objectContaining({
        id: EMAIL,
        fixture: "second",
        sourceClient: "client-a",
      }),
    ]);
  });

  it("serves the bytes of an imported asset by its content-addressed name", async () => {
    const withLogo = await tempProject({
      "assets/logo.png": new Uint8Array([137, 80, 78, 71, 1, 2, 3]),
      ...emailMessage("templates/logo", "Hello", {
        body: '<img src="../../assets/logo.png" alt="Samva" width="12" height="12">',
      }),
    });
    const assets = new EditorFileStore({ root: withLogo, assetBase: "/api/assets" });
    const logo = (await assets.open("templates/logo/email.html"))!;
    if (logo.channel !== "email" || logo.render === null) throw new Error("expected render");
    const match = /src="\/api\/assets\/([0-9a-f]+\.png)"/.exec(logo.render.html);
    expect(match).not.toBeNull();
    expect(assets.asset(match![1]!)).toMatchObject({ contentType: "image/png" });
    expect(assets.asset("missing.png")).toBeUndefined();
  });

  it("does not follow a symlink out of the templates dir", async () => {
    const secret = join(root, "secret.html");
    await writeFile(secret, WELCOME, "utf8");
    await mkdir(join(root, "templates/link"));
    await symlink(secret, join(root, "templates/link/email.html"));

    expect(await store.open("templates/link/email.html")).toBeUndefined();
    expect(await readFile(secret, "utf8")).toBe(WELCOME);
  });
});
