import { readFile, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { createServer } from "vite";

import { buildTemplates } from "../src/build";
import { EditorFileStore, type StoreChange } from "../src/editor-store";
import { samvaEditor } from "../src/index";
import { UNSERVED } from "../src/local-assets";
import type { ProjectEdit } from "../src/project";
import { cleanupProjects, htmlProject, LOGO, tempProject } from "./support/project";

afterEach(cleanupProjects);

const EMAIL = "templates/parcel/email.html";
const SMS = "templates/parcel/sms.txt";
const SHELL = "components/plain-shell.html";
const EXAMPLE = "templates/parcel/examples/usual.json";
const MARK = "assets/mark.png";
const CLIENT = "tab-1";

const started = async () => {
  const root = await tempProject(
    htmlProject({
      [MARK]: LOGO,
      [SHELL]: `<main><img src="../${MARK}" width="36" height="36" alt="Parcels" /><slot></slot><p>Written by hand.</p></main>\n`,
    }),
  );
  const store = new EditorFileStore({ root, assetBase: "/api/assets" });
  const text = (path: string) => readFile(join(root, path), "utf8");
  const email = async () => {
    const snapshot = (await store.open(EMAIL))!;
    if (snapshot.channel !== "email" || snapshot.message === undefined || snapshot.render === null)
      expect.unreachable();
    return { ...snapshot, message: snapshot.message, render: snapshot.render };
  };
  const replace = async (file: string, before: string, after: string): Promise<ProjectEdit> => {
    const { message } = await email();
    const start = (await text(file)).indexOf(before);
    return {
      template: message.template,
      revision: message.trace.revision,
      file,
      replacements: [{ start, end: start + before.length, before, after }],
    };
  };
  const apply = async (edit: ProjectEdit) =>
    store.editProject(EMAIL, { action: "apply", edit }, CLIENT);
  return { root, store, text, email, replace, apply };
};

describe("an HTML message in the local editor", () => {
  it("comes with the source behind it and who else reads each file", async () => {
    const { email, store } = await started();
    const { message, rev } = await email();
    expect(message.template).toBe("parcel-email");
    expect(message.trace.revision).toBe(rev);
    expect(Object.keys(message.files)).toContain(SHELL);
    expect(Object.keys(message.files)).not.toContain(MARK);
    expect(message.readers[SHELL]).toEqual(["notice-email", "parcel-email"]);
    expect(message.readers[EMAIL]).toEqual(["parcel-email"]);
    expect((await store.open(SMS))?.message?.readers[EXAMPLE]).toEqual([
      "parcel-email",
      "parcel-sms",
      "parcel-whatsapp",
    ]);
  });

  it("tells a change to an image it reads from a change to anything else", async () => {
    const { root, email, store, replace, apply } = await started();
    const first = (await email()).message.images;
    expect(Object.keys(first)).toEqual([MARK]);
    expect(
      await apply(await replace(SHELL, "Written by hand.", "Written together.")),
    ).toMatchObject({
      ok: true,
    });
    expect((await email()).message.images).toEqual(first);
    await writeFile(join(root, MARK), new Uint8Array([...LOGO, 9]));
    await store.refreshAll();
    expect((await email()).message.images[MARK]).not.toBe(first[MARK]);
  });

  it("is edited in the file that owns the words, and only its own page hears it as its own", async () => {
    const { store, replace, apply, email, text } = await started();
    const before = await email();
    const changes: StoreChange[] = [];
    store.subscribe((change) => changes.push(change));
    const edit = await replace(EXAMPLE, '"P-1"', '"P-9"');
    const planned = await store.editProject(EMAIL, { action: "plan", edit }, CLIENT);
    expect(planned).toMatchObject({ ok: true, written: false, rev: before.rev });
    expect(changes).toEqual([]);

    const applied = await apply(edit);
    expect(applied).toMatchObject({ ok: true, written: true, rev: (await email()).rev });
    expect(await text(EXAMPLE)).toContain('"P-9"');
    expect(await text(EMAIL)).toBe(before.origin.authoredSource);
    expect(changes.map(({ id, sourceClient }) => [id, sourceClient])).toEqual([
      [EMAIL, CLIENT],
      [SMS, undefined],
      ["templates/parcel/whatsapp.html", undefined],
    ]);
    expect(await store.history()).toMatchObject({ undo: { file: EXAMPLE } });

    expect(await store.editProject(EMAIL, { action: "undo" }, CLIENT)).toMatchObject({
      ok: true,
      rev: before.rev,
    });
    expect((await email()).render).toEqual(before.render);
  });

  it("refuses an edit read from an earlier state and shows the newer one", async () => {
    const { root, replace, apply, email, text } = await started();
    const edit = await replace(EMAIL, "Open parcel", "Track it");
    await writeFile(join(root, SHELL), (await text(SHELL)).replace("by hand", "slowly"));
    expect(await apply(edit)).toMatchObject({ ok: false, kind: "stale" });
    expect(await text(EMAIL)).toContain("Open parcel");
    expect((await email()).render.html).toContain("Written slowly.");
  });

  it.each(["plan", "apply", "undo"] as const)(
    "hears a change a stale %s found as somebody else's, and saves its own text after it",
    async (action) => {
      const { root, store, replace, apply, email, text } = await started();
      await apply(await replace(SHELL, "by hand", "at sea"));
      const edit = await replace(EMAIL, "Open parcel", "Track it");
      const changes: StoreChange[] = [];
      store.subscribe((change) => changes.push(change));
      await writeFile(join(root, SHELL), (await text(SHELL)).replace("at sea", "slowly"));
      const answer = await store.editProject(
        EMAIL,
        action === "undo" ? { action } : { action, edit },
        CLIENT,
      );
      expect(answer).toMatchObject({ ok: false, kind: "stale" });
      expect(changes.map(({ id, sourceClient }) => [id, sourceClient])).toContainEqual([
        EMAIL,
        undefined,
      ]);
      expect(changes.every(({ sourceClient }) => sourceClient === undefined)).toBe(true);
      // The page follows what it was told, with nothing read again.
      const { rev } = changes.find(({ id }) => id === EMAIL)!;
      const source = (await email()).origin.authoredSource;
      const mine = source.replace("Open parcel", "See parcel");
      expect(await store.saveSource(EMAIL, rev, mine, CLIENT)).toMatchObject({ ok: true });
      expect(await text(EMAIL)).toBe(mine);
      expect((await email()).render.html).toContain("Written slowly.");
    },
  );

  it("can still be mended after an example it cannot show", async () => {
    const { root, store, email, text, replace, apply } = await started();
    const good = await email();
    const source = await text(EXAMPLE);
    const broken = source.replace("https://example.com/p/1", "javascript:x");
    await writeFile(join(root, EXAMPLE), broken);
    await store.refreshAll();
    const shown = await email();
    expect(shown.preview.status).toBe("stale");
    expect(shown.render.html).toBe(good.render.html);
    expect(shown.message.trace.revision).toBe(shown.rev);
    expect(shown.message.files[EXAMPLE]).toBe(broken);

    const mended = await apply(await replace(EXAMPLE, "javascript:x", "https://example.com/p/1"));
    expect(mended).toMatchObject({ ok: true, written: true });
    expect((await email()).preview.status).toBe("current");
    expect(await text(EXAMPLE)).toBe(source);
  });

  it("keeps the last good render while its source, a component or its example is broken", async () => {
    const { root, store, email, text } = await started();
    const good = await email();
    for (const [file, broken] of [
      [EMAIL, "<title>Parcel</title><plain-shell><p>Half"],
      [SHELL, "<main><slot></slot><slot></slot></main>"],
      [EXAMPLE, "{"],
    ] as const) {
      const source = await text(file);
      // oxlint-disable-next-line no-await-in-loop -- one broken file at a time
      await writeFile(join(root, file), broken);
      // oxlint-disable-next-line no-await-in-loop
      await store.refreshAll();
      // oxlint-disable-next-line no-await-in-loop
      const behind = await email();
      expect(behind.preview.status, file).toBe("stale");
      expect(behind.render, file).toEqual(good.render);
      // Source that has no compile is read as it was; an example that does not parse, as it is.
      if (file === EXAMPLE) expect(behind.message.files[EXAMPLE]).toBe(broken);
      else expect(behind.message, file).toEqual(good.message);
      expect(behind.rev, file).not.toBe(good.rev);
      // oxlint-disable-next-line no-await-in-loop
      expect(await store.page(EMAIL, "usual"), file).toBeNull();
      // oxlint-disable-next-line no-await-in-loop
      await writeFile(join(root, file), source);
      // oxlint-disable-next-line no-await-in-loop
      await store.refreshAll();
      // oxlint-disable-next-line no-await-in-loop
      expect(await email(), file).toEqual(good);
    }
  });

  it("renders the web page of the same build", async () => {
    const { store, email } = await started();
    const { rev } = await email();
    const page = (await store.page(EMAIL, "usual"))!;
    expect(page).toMatchObject({ kind: "page", revision: rev });
    expect(page.html).toContain("Hello, Ada.");
    expect(page.html).toContain('src="/api/assets/');
    expect(await store.page(EMAIL, "absent")).toBeNull();
    expect(await store.page(SMS, "usual")).toBeNull();
  });

  it("compares with an earlier build under the example on screen, its image included", async () => {
    const { store, email, replace, apply, root } = await started();
    const first = await email();
    const oldImage = /src="\/api\/assets\/([^"]+)"/.exec(first.render.html)![1]!;
    await apply(await replace(EMAIL, "Open parcel", "Track it"));
    await writeFile(join(root, MARK), new Uint8Array([...LOGO, 9, 9]));
    await store.refreshAll();
    const earlier = await store.earlier(EMAIL);
    expect(earlier.map(({ revision }) => revision)).toEqual([
      expect.not.stringMatching(first.rev),
      first.rev,
    ]);
    const comparison = (await store.compare(EMAIL, first.rev, "usual"))!;
    expect(comparison.before).toEqual({ ...first.render, sentBytes: undefined });
    expect(comparison.changes?.map(({ part }) => part)).toEqual(["link", "image"]);
    expect(comparison.changes?.[0]).toEqual({
      part: "link",
      before: "Open parcel (https://example.com/p/1)",
      after: "Track it (https://example.com/p/1)",
    });
    expect(store.asset(oldImage)?.bytes).toEqual(LOGO);
    expect(await store.compare(EMAIL, "unknown", "usual")).toBeUndefined();
  });

  it("says nothing about what changed when either message cannot show the example", async () => {
    const { root, store, email, text } = await started();
    const opened = await email();
    const rename = async (path: string, from: string, to: string) =>
      writeFile(join(root, path), (await text(path)).replaceAll(from, to));
    // A field renamed in every message and its example: the message opened needs the old name.
    for (const path of [EMAIL, "templates/parcel/whatsapp.html"])
      // oxlint-disable-next-line no-await-in-loop -- one file at a time
      await rename(path, "parcel.url", "parcel.link");
    await rename(EXAMPLE, '"url"', '"link"');
    await store.refreshAll();
    expect((await email()).preview.status).toBe("current");
    expect(await store.compare(EMAIL, opened.rev, "usual")).toMatchObject({
      before: null,
      changes: null,
    });
    // And the other way round: the message as it is now links to what is no address.
    await rename(EXAMPLE, '"link"', '"url"');
    await rename("templates/parcel/whatsapp.html", "parcel.link", "parcel.url");
    await rename(EMAIL, "parcel.link", "parcel.code");
    await store.refreshAll();
    expect((await email()).preview.status).toBe("stale");
    const refused = (await store.compare(EMAIL, opened.rev, "usual"))!;
    expect(refused.before).toMatchObject({ html: opened.render.html });
    expect(refused.changes).toBeNull();
  });

  describe("compared with a build whose schema was another", () => {
    const WHATSAPP = "templates/parcel/whatsapp.html";
    const SCHEMA = "templates/parcel/schema.json";
    const MESSAGES = [EMAIL, SMS, WHATSAPP];
    const text = { type: "string" };
    const schema = (codes: readonly string[]) => ({
      type: "object",
      required: ["reader", "parcel"],
      additionalProperties: false,
      properties: {
        reader: { type: "object", properties: { name: text } },
        parcel: {
          type: "object",
          required: ["code", "url", "lines"],
          properties: {
            code: { enum: codes },
            url: text,
            lines: {
              type: "array",
              items: {
                type: "object",
                required: ["id", "label"],
                properties: { id: text, label: text },
              },
            },
          },
        },
      },
    });
    const opened = async (code: string, codes: readonly string[]) => {
      const project = await started();
      const { root, store } = project;
      const example = await project.text(EXAMPLE);
      const write = async (next: {
        readonly code?: string;
        readonly codes?: readonly string[];
      }) => {
        if (next.code !== undefined)
          await writeFile(join(root, EXAMPLE), example.replace('"P-1"', JSON.stringify(next.code)));
        if (next.codes !== undefined)
          await writeFile(join(root, SCHEMA), JSON.stringify(schema(next.codes)));
        await store.refreshAll();
      };
      await write({ code, codes });
      const revisions = new Map<string, string>();
      for (const id of MESSAGES)
        // oxlint-disable-next-line no-await-in-loop -- one document at a time
        revisions.set(id, (await store.open(id))!.rev);
      const compared = (id: string) => store.compare(id, revisions.get(id)!, "usual");
      return { ...project, write, compared };
    };

    it.each(MESSAGES)("shows no %s the earlier schema refuses", async (id) => {
      const { store, write, compared } = await opened("P-1", ["P-1"]);
      await write({ code: "P-2", codes: ["P-1", "P-2"] });
      expect((await store.open(id))!.preview.status).toBe("current");
      expect(await compared(id)).toMatchObject({ before: null, changes: null });
    });

    it.each(MESSAGES)("shows an earlier %s with an example it does allow", async (id) => {
      const { write, compared } = await opened("P-1", ["P-1", "P-2"]);
      await write({ code: "P-2", codes: ["P-1", "P-2", "P-3"] });
      const comparison = (await compared(id))!;
      expect(JSON.stringify(comparison.before)).toContain("P-2");
      expect(comparison.changes).toEqual([]);
    });

    it.each(MESSAGES)("shows an earlier %s whose own example was refused", async (id) => {
      const { store, write, compared } = await opened("P-9", ["P-1"]);
      expect((await store.open(id))!.diagnostics.map(({ code }) => code)).toContain(
        "fixture-invalid",
      );
      await write({ code: "P-1" });
      const comparison = (await compared(id))!;
      expect(JSON.stringify(comparison.before)).toContain("P-1");
      expect(comparison.changes).toEqual([]);
    });

    it.each(MESSAGES)("does not say what changed in %s once its example is refused", async (id) => {
      const { store, write, compared } = await opened("P-1", ["P-1", "P-2"]);
      await write({ code: "P-2", codes: ["P-1"] });
      expect((await store.open(id))!.diagnostics.map(({ code }) => code)).toContain(
        "fixture-invalid",
      );
      const comparison = (await compared(id))!;
      expect(JSON.stringify(comparison.before)).toContain("P-2");
      expect(comparison.changes).toBeNull();
    });
  });

  it("says nothing about what changed while the open source does not compile", async () => {
    const { root, store, email, text, replace, apply } = await started();
    const opened = await email();
    await apply(await replace(EMAIL, "Open parcel", "Track it"));
    const good = await email();
    const source = await text(EMAIL);
    await writeFile(join(root, EMAIL), source.replace("Track it", "{{ parcel. }}"));
    await store.refreshAll();
    const broken = await email();
    // The last message that compiled stays on screen, and is not what the source says now.
    expect(broken.preview.status).toBe("stale");
    expect(broken.render.html).toBe(good.render.html);
    expect(await store.compare(EMAIL, opened.rev, "usual")).toMatchObject({
      before: { html: opened.render.html },
      changes: null,
    });
    await writeFile(join(root, EMAIL), source);
    await store.refreshAll();
    expect((await store.compare(EMAIL, opened.rev, "usual"))?.changes).toMatchObject([
      { part: "link" },
    ]);
  });

  it("lists the message it was opened with once, whatever was undone on the way", async () => {
    const { store, email, replace, apply } = await started();
    const opened = (await email()).rev;
    await apply(await replace(EMAIL, "Open parcel", "Track it"));
    const tracked = (await email()).rev;
    await store.editProject(EMAIL, { action: "undo" }, CLIENT);
    expect((await store.earlier(EMAIL)).map(({ revision }) => revision)).toEqual([tracked]);
    await apply(await replace(EMAIL, "Open parcel", "See parcel"));
    expect(
      (await store.earlier(EMAIL)).map(({ revision, opened: first }) => [revision, first]),
    ).toEqual([
      [opened, true],
      [tracked, false],
    ]);
    for (let count = 0; count < 14; count += 1)
      // oxlint-disable-next-line no-await-in-loop -- each edit needs the revision of the last
      await apply(await replace(SHELL, "Written", `Written ${count}`));
    const kept = await store.earlier(EMAIL);
    expect(new Set(kept.map(({ revision }) => revision)).size).toBe(kept.length);
    expect(kept.filter(({ opened: first }) => first)).toEqual([
      expect.objectContaining({ revision: opened }),
    ]);
  });

  it("weighs the email as `sml check` does, whatever the editor adds to show it", async () => {
    const { root, store, email, text } = await started();
    const row = (index: number) => {
      const name = `row-${String(index).padStart(4, "0")}`;
      return { id: name, label: `${name} `.repeat(12) };
    };
    const example = JSON.parse(await text(EXAMPLE));
    const weigh = async (rows: number, pad = "") => {
      const lines = Array.from({ length: rows }, (_, index) => row(index));
      const parcel = { ...example.parcel, code: `P-1${pad}`, lines };
      await writeFile(join(root, EXAMPLE), JSON.stringify({ ...example, parcel }));
      await store.refreshAll();
      const { render } = await email();
      const { files } = await buildTemplates({ root, assetBase: UNSERVED });
      const [example_] = files.find(({ id }) => id === EMAIL)!.template!.fixtures;
      const sent = Buffer.byteLength(example_!.email!.html);
      const clipped = example_!.diagnostics.some(({ code }) => code === "email-clipped");
      return { sent, clipped, sentBytes: render.sentBytes!, shown: Buffer.byteLength(render.html) };
    };
    const LIMIT = 102 * 1024;
    const [ten, twenty] = [await weigh(10), await weigh(20)];
    const each = (twenty.sent - ten.sent) / 10;
    // As close under the limit as whole rows come, then to the byte with a longer title.
    const rows = 10 + Math.floor((LIMIT - ten.sent) / each) - 2;
    const under = await weigh(rows);
    expect(under.sent).toBeLessThan(LIMIT);
    expect(under.shown).toBeGreaterThan(LIMIT);
    const wide = await weigh(rows, "x");
    const pad = "x".repeat(Math.floor((LIMIT - under.sent) / (wide.sent - under.sent)));
    const near = await weigh(rows, pad);
    const over = await weigh(rows, `${pad}x`);
    expect(LIMIT - near.sent).toBeLessThan(wide.sent - under.sent);
    for (const { sent, sentBytes, clipped } of [ten, under, near, over]) {
      expect(sentBytes).toBe(sent);
      expect(clipped).toBe(sentBytes > LIMIT);
    }
    expect([near.clipped, over.clipped]).toEqual([false, true]);
  }, 30_000);

  it("takes quick saves of one file from one page as one step", async () => {
    const { store, email, text } = await started();
    const source = await text(EMAIL);
    for (const word of ["Trac", "Track", "Track it"]) {
      // oxlint-disable-next-line no-await-in-loop -- each save needs the revision of the last
      const { rev, origin } = await email();
      const next = origin.authoredSource.replace(/>[^<]*<\/a>/, `>${word}</a>`);
      // oxlint-disable-next-line no-await-in-loop
      expect(await store.saveSource(EMAIL, rev, next, CLIENT)).toMatchObject({ ok: true });
    }
    await store.editProject(EMAIL, { action: "undo" }, CLIENT);
    expect(await text(EMAIL)).toBe(source);
    expect((await store.history()).undo).toBeUndefined();
    await store.editProject(EMAIL, { action: "redo" }, CLIENT);
    expect(await text(EMAIL)).toContain(">Track it</a>");
  });

  it("takes quick edits of text somebody is typing as one step, and any other as its own", async () => {
    const { store, text, replace } = await started();
    const source = await text(EMAIL);
    for (const [from, to] of [
      ["Open parcel", "Trac"],
      ["Trac", "Track it"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- each edit needs the revision of the last
      const edit = await replace(EMAIL, `>${from}<`, `>${to}<`);
      // oxlint-disable-next-line no-await-in-loop
      const made = await store.editProject(EMAIL, { action: "apply", edit, typing: true }, CLIENT);
      expect(made?.ok).toBe(true);
    }
    const typed = await text(EMAIL);
    const edit = await replace(EMAIL, ">Track it<", ">See it<");
    await store.editProject(EMAIL, { action: "apply", edit }, CLIENT);
    await store.editProject(EMAIL, { action: "undo" }, CLIENT);
    expect(await text(EMAIL)).toBe(typed);
    await store.editProject(EMAIL, { action: "undo" }, CLIENT);
    expect(await text(EMAIL)).toBe(source);
  });
});

describe("the project route", () => {
  it("makes edits for the editor's own page alone, images included", async () => {
    const { root, store, replace, text } = await started();
    const server = await createServer({
      root,
      logLevel: "silent",
      server: { middlewareMode: true, hmr: false },
      plugins: [samvaEditor()],
    });
    const http = createHttpServer(server.middlewares);
    await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    const post = (body: unknown, from = origin) =>
      fetch(`${origin}/api/project?id=${EMAIL}&client=${CLIENT}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: from },
        body: JSON.stringify(body),
      });
    const edit = await replace(SHELL, "by hand", "slowly");
    expect((await post({ action: "apply", edit }, "https://elsewhere.example")).status).toBe(403);
    for (const action of ["undo", "redo"])
      expect((await post({ action }, "http://127.0.0.1:1")).status).toBe(403);
    expect((await post({ action: "apply", edit: { ...edit, file: 1 } })).status).toBe(400);
    expect(await (await post({ action: "apply", edit })).json()).toMatchObject({ ok: true });
    expect(await text(SHELL)).toContain("Written slowly.");

    await store.refreshAll();
    const { template, revision } = await replace(EMAIL, "Open", "Open");
    const bytes = new Uint8Array([...LOGO, 7]);
    const image = {
      template,
      revision,
      file: MARK,
      contentBase64: Buffer.from(bytes).toString("base64"),
    };
    expect(await (await post({ action: "apply", edit: image })).json()).toMatchObject({
      ok: true,
      file: MARK,
      templates: [{ id: "notice-email" }, { id: "parcel-email" }],
    });
    expect(new Uint8Array(await readFile(join(root, MARK)))).toEqual(bytes);
    const history = await fetch(`${origin}/api/project?id=${EMAIL}`).then((r) => r.json());
    expect(history).toMatchObject({ undo: { file: MARK } });
    const page = await fetch(`${origin}/api/page?id=${EMAIL}&fixture=usual`).then((r) => r.json());
    expect(page).toMatchObject({ kind: "page" });
    const earlier = await fetch(`${origin}/api/earlier?id=${EMAIL}`).then((r) => r.json());
    expect(earlier).toHaveLength(2);

    // Files added with a replacement cross as the other bytes and text do.
    await store.refreshAll();
    const bytesAdded = new Uint8Array([...LOGO, 5]);
    const card = '<div><img src="../assets/hero.png" width="36" height="36" alt="Offer" /></div>\n';
    const insert = await replace(
      EMAIL,
      "</plain-shell>",
      "<promo-card></promo-card></plain-shell>",
    );
    const adds = [
      { file: "components/promo-card.html", content: card },
      { file: "assets/hero.png", contentBase64: Buffer.from(bytesAdded).toString("base64") },
    ];
    for (const wrong of [
      "assets/hero.png",
      [{ file: "assets/hero.png" }],
      [{ ...adds[0], contentBase64: "" }],
      [{ file: 1, content: card }],
    ])
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      expect((await post({ action: "apply", edit: { ...insert, adds: wrong } })).status).toBe(400);
    const large = { file: "assets/big.png", contentBase64: "A".repeat(7 * 1024 * 1024) };
    expect((await post({ action: "apply", edit: { ...insert, adds: [large] } })).status).toBe(413);
    expect(await (await post({ action: "apply", edit: { ...insert, adds } })).json()).toMatchObject(
      { ok: true, file: EMAIL },
    );
    expect(await text("components/promo-card.html")).toBe(card);
    expect(new Uint8Array(await readFile(join(root, "assets/hero.png")))).toEqual(bytesAdded);
    expect(await (await post({ action: "undo" })).json()).toMatchObject({ ok: true });
    await expect(text("components/promo-card.html")).rejects.toThrow();

    await server.close();
    await new Promise((done) => http.close(done));
  }, 30_000);
});
