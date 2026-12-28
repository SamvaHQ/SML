import { readFile, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { createServer } from "vite";

import { EditorFileStore, type StoreChange } from "../src/editor-store";
import { samvaEditor } from "../src/index";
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
    expect(comparison.before).toEqual(first.render);
    expect(comparison.changes.map(({ part }) => part)).toEqual(["link", "image"]);
    expect(comparison.changes[0]).toEqual({
      part: "link",
      before: "Open parcel (https://example.com/p/1)",
      after: "Track it (https://example.com/p/1)",
    });
    expect(store.asset(oldImage)?.bytes).toEqual(LOGO);
    expect(await store.compare(EMAIL, "unknown", "usual")).toBeUndefined();
  });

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

    await server.close();
    await new Promise((done) => http.close(done));
  }, 30_000);
});
