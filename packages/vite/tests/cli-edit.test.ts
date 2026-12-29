import { readFile, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";

import { runCli } from "../src/cli";
import { cleanupProjects, htmlProject, LOGO, tempProject } from "./support/project";

afterEach(cleanupProjects);

const EMAIL = "templates/parcel/email.html";

const run = async (root: string, ...argv: readonly string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, root, {
    out: (text) => void out.push(text),
    err: (text) => void err.push(text),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
};

const answered = async (root: string, ...argv: readonly string[]) => {
  const { code, out, err } = await run(root, ...argv, "--json");
  expect(err).toBe("");
  return { code, ...JSON.parse(out) };
};

const codes = (findings: readonly { readonly code: string }[]) => findings.map((item) => item.code);

const started = async () => {
  const root = await tempProject(htmlProject());
  return { root, text: (path: string) => readFile(join(root, path), "utf8") };
};

describe("sml edit", () => {
  it("says what an edit would do, does it, and takes it back", async () => {
    const { root, text } = await started();
    const source = await text(EMAIL);
    const words = ["parcel/email", "--replace", "Open parcel", "--with", "See parcel"];
    const plan = await run(root, "edit", ...words, "--dry-run");
    expect(plan).toMatchObject({ code: 0, err: "" });
    expect(plan.out).toContain(`Would write ${EMAIL}`);
    expect(plan.out).toContain('link  "Open parcel (https://example.com/p/1)" → "See parcel');
    expect(plan.out).toContain("Not reached: notice-email, parcel-sms, parcel-whatsapp");
    expect(await text(EMAIL)).toBe(source);

    expect((await run(root, "edit", ...words)).out).toContain(`Wrote ${EMAIL}`);
    expect(await text(EMAIL)).toBe(source.replace("Open parcel", "See parcel"));
    expect((await run(root, "undo")).code).toBe(0);
    expect(await text(EMAIL)).toBe(source);
    expect((await run(root, "undo", "--redo")).code).toBe(0);
    expect(await text(EMAIL)).toContain("See parcel");
  });

  it("carries a patch from what inspect reports to every message it reaches", async () => {
    const { root, text } = await started();
    const { templates } = await answered(root, "inspect", "parcel/email", "--target", "action");
    const label = templates[0].values.find((value: { text?: string }) => value.text !== undefined);
    const patch = {
      template: templates[0].id,
      revision: templates[0].revision,
      file: label.source.file,
      replacements: [
        {
          start: label.source.start,
          end: label.source.end,
          before: label.source.written,
          after: "See parcel",
        },
      ],
    };
    await writeFile(join(root, "label.patch"), JSON.stringify(patch));
    const result = await answered(root, "edit", "--patch", "label.patch");
    expect(result).toMatchObject({ code: 0, ok: true, written: true, file: EMAIL, findings: [] });
    const checked = await answered(root, "check", "parcel/email");
    expect(checked.templates[0].revision).toBe(result.templates[0].after);
    expect(await text(EMAIL)).toContain(">See parcel</a>");
    // The same patch again is about a revision that is gone.
    const again = await answered(root, "edit", "--patch", "label.patch");
    expect(again).toMatchObject({ code: 1, ok: false, written: false, kind: "stale" });
    expect(codes(again.findings)).toEqual(["stale-edit"]);
  });

  it("refuses an edit read from another revision, and takes a shortened one", async () => {
    const { root } = await started();
    const { templates } = await answered(root, "check", "parcel/email");
    const edit = (revision: string) =>
      answered(
        root,
        ...["edit", "parcel/email", "--replace", "Hello", "--with", "Hi"],
        ...["--revision", revision, "--dry-run"],
      );
    expect(await edit("0123456789ab")).toMatchObject({ code: 1, kind: "stale" });
    expect(await edit(templates[0].revision.slice(0, 12))).toMatchObject({ code: 0, ok: true });
  });

  it.each([
    [["edit"], "invalid-arguments"],
    [["edit", "parcel/email"], "invalid-arguments"],
    [["edit", "parcel/email", "--replace", "Hello"], "invalid-arguments"],
    [["edit", "parcel", "--replace", "a", "--with", "b"], "ambiguous-template"],
    [["edit", "parsel/email", "--replace", "a", "--with", "b"], "unknown-template"],
    [["edit", "parcel/email", "--replace", "Goodbye", "--with", "b"], "text-not-found"],
    [["edit", "parcel/email", "--replace", "parcel", "--with", "b"], "text-ambiguous"],
    [["edit", "parcel/email", "--with-file", "x.png"], "invalid-arguments"],
    [["edit", "--patch", "package.json"], "invalid-patch"],
    [["edit", "parcel/email", "--patch", "package.json"], "invalid-arguments"],
    [["undo", "parcel"], "invalid-arguments"],
    [["compare"], "invalid-arguments"],
    [["compare", "nowhere"], "invalid-arguments"],
    [["capture", "nowhere.html"], "invalid-arguments"],
  ])("answers %j with one finding and its fix", async (argv, code) => {
    const { root, text } = await started();
    const source = await text(EMAIL);
    const result = await answered(root, ...argv);
    expect(result).toMatchObject({ code: 2, ok: false });
    expect(codes(result.findings)).toEqual([code]);
    expect(result.findings[0].fix).not.toBe("");
    expect(await text(EMAIL)).toBe(source);
  });

  it("explains an edit that would break a message where it would break", async () => {
    const { root, text } = await started();
    const source = await text(EMAIL);
    const result = await answered(
      root,
      ...["edit", "parcel/email", "--replace", "parcel.url", "--with", "parcel.link"],
    );
    expect(result).toMatchObject({ code: 1, kind: "refused", written: false });
    expect(result.findings[0]).toMatchObject({ file: EMAIL, line: 5 });
    expect(await text(EMAIL)).toBe(source);
  });
});

describe("sml edit of a project that has to be fixed first", () => {
  it("names the configuration, not the template", async () => {
    const { root } = await started();
    await writeFile(join(root, "sml.json"), "{");
    const result = await answered(
      root,
      ...["edit", "parcel/email", "--replace", "Hello", "--with", "Hi"],
    );
    expect(result.code).toBe(1);
    expect(codes(result.findings)).toEqual(["invalid-project-config"]);
  });

  it("refuses an example no email may show", async () => {
    const { root, text } = await started();
    const example = "templates/parcel/examples/usual.json";
    const source = await text(example);
    const result = await answered(
      root,
      ...["edit", "parcel/email", "--file", example],
      ...["--replace", "https://example.com/p/1", "--with", "http://example.com/p/1"],
    );
    expect(result).toMatchObject({ code: 1, kind: "refused", written: false });
    expect(codes(result.findings)).toContain("unsafe-url");
    expect(await text(example)).toBe(source);
  });
});

describe("sml compare and sml capture", () => {
  const parcelEmail = <A extends { readonly template: string }>(messages: readonly A[]) =>
    messages.find((message) => message.template === "parcel-email")!;
  const exported = async () => {
    const project = await started();
    await run(project.root, "build", "--out", "before");
    await run(
      project.root,
      ...["edit", "parcel/email", "--replace", "Open parcel", "--with", "See parcel"],
    );
    return project;
  };
  const picture = async (root: string, side: string, ...extra: readonly string[]) => {
    await writeFile(join(root, "shot.png"), LOGO);
    await utimes(join(root, "shot.png"), 1_800_000_000, 1_800_000_000);
    return answered(
      root,
      ...["capture", `${side}/templates/parcel-email/usual.html`, "--image", "shot.png"],
      ...["--client", "Apple Mail 18", "--platform", "macOS 27", "--viewport", "600x900"],
      ...["--kind", "client", ...extra],
    );
  };

  it("lists the words and links that changed since an export", async () => {
    const { root } = await exported();
    const text = await run(root, "compare", "before");
    expect(text).toMatchObject({ code: 0, err: "" });
    expect(text.out).toContain("changed parcel-email  usual  email");
    expect(text.out).toContain("1 of 4 rendered examples differ.");
    const { messages } = await answered(root, "compare", "before");
    expect(messages.map((item: { status: string }) => item.status)).toEqual([
      "same",
      "changed",
      "same",
      "same",
    ]);
    expect(
      parcelEmail<{ template: string; changes: { part: string }[] }>(messages).changes.map(
        (item) => item.part,
      ),
    ).toEqual(["link"]);
  });

  it("pairs captures taken the same way and says what kind each is", async () => {
    const { root, text } = await exported();
    await run(root, "build", "--out", "after");
    const kept = await picture(root, "before");
    expect(kept.capture).toMatchObject({
      kind: "client",
      capturedAt: "2027-01-15T08:00:00.000Z",
      message: { template: "parcel-email", entry: EMAIL, example: "usual", target: "email" },
    });
    await picture(root, "after");
    await picture(root, "after", "--kind", "synthetic", "--theme", "dark");
    const { code, messages } = await answered(root, "compare", "before", "after");
    expect(code).toBe(0);
    const [client, synthetic] = parcelEmail<{
      template: string;
      captures: [{ before?: unknown }, { before?: unknown }];
    }>(messages).captures;
    expect(client).toMatchObject({ before: { kind: "client" }, after: { kind: "client" } });
    expect(synthetic).toMatchObject({ after: { kind: "synthetic", theme: "dark" } });
    expect(synthetic.before).toBeUndefined();

    await run(root, "compare", "before", "after", "--out", "report/index.html");
    const page = await text("report/index.html");
    expect(page).toContain("Synthetic example, not evidence");
    expect(page).toContain("Exported files in this browser, not an inbox test");
    expect(page).toContain('src="../after/templates/parcel-email/usual.html"');
    expect(page).not.toContain("parcel-sms");
  });

  it("leaves out a capture of another version, another picture or another export", async () => {
    const { root, text } = await exported();
    const stem = async (...extra: readonly string[]) =>
      `before/captures/${(await picture(root, "before", ...extra)).capture.image.file.slice(0, -4)}`;
    const usual = await stem();
    const dark = await stem("--theme", "dark");
    const blocked = await stem("--images", "blocked");
    const amend = async (path: string, from: string, to: string) =>
      writeFile(join(root, path), (await text(path)).replace(from, to));
    await amend(`${usual}.json`, '"digest": "', '"digest": "0');
    await amend(`${blocked}.json`, "parcel-email", "elsewhere");
    await writeFile(join(root, `${dark}.png`), "other");
    const { code, findings, messages } = await answered(root, "compare", "before");
    expect(code).toBe(1);
    expect(codes(findings)).toEqual(["altered-capture", "stale-capture", "unrelated-capture"]);
    expect(parcelEmail<{ template: string; captures: unknown[] }>(messages).captures).toEqual([]);
  });

  it("keeps the captures of two clients apart, and only pictures", async () => {
    const { root } = await exported();
    const names = new Set<string>();
    for (const client of ["メール", "受信箱", "Mail (18)", "Mail 18"])
      // oxlint-disable-next-line no-await-in-loop -- one picture file, kept once for each client
      names.add((await picture(root, "before", "--client", client)).capture.image.file);
    expect(names.size).toBe(4);
    await writeFile(join(root, "notes.png"), "not a picture");
    for (const extra of [
      ["--image", "notes.png"],
      ["--image", "package.json"],
      ["--viewport", "390x844x9"],
      ["--viewport", "Infinityx844"],
      ["--kind", "inbox"],
    ])
      // oxlint-disable-next-line no-await-in-loop -- one command at a time
      expect((await picture(root, "before", ...extra)).code).toBe(2);
  });

  it.each(["html", "txt"])(
    "does not compare an exported .%s file someone changed",
    async (kind) => {
      const { root } = await exported();
      await writeFile(join(root, `before/templates/parcel-email/usual.${kind}`), "<p>Other</p>");
      const { code, findings } = await answered(root, "compare", "before");
      expect(code).toBe(1);
      expect(codes(findings)).toEqual(["export-altered"]);
    },
  );

  it("reads no file outside the export its catalog is in", async () => {
    const { root, text } = await exported();
    await writeFile(join(root, "secret.txt"), "Not yours");
    const catalog = await text("before/catalog.json");
    await writeFile(
      join(root, "before/catalog.json"),
      catalog.replace('"text": "templates/parcel-email/usual.txt"', '"text": "../secret.txt"'),
    );
    const { out, err, code } = await run(root, "compare", "before");
    expect(code).toBe(1);
    expect(`${out}${err}`).not.toContain("Not yours");
  });

  const statuses = (messages: readonly { template: string; status: string }[]) =>
    Object.fromEntries(messages.map(({ template, status }) => [template, status]));

  /** The project with an example value its email cannot do without taken away, or put back. */
  const withUrl = async (root: string, given: boolean) => {
    const path = join(root, "templates/parcel/examples/usual.json");
    const example = JSON.parse(await readFile(path, "utf8"));
    const { url: _url, ...rest } = example.parcel;
    const parcel = given ? { ...rest, url: "https://example.com/p/1" } : rest;
    await writeFile(path, JSON.stringify({ ...example, parcel }));
  };

  it("does not call a message removed when it stopped compiling", async () => {
    const { root, text } = await exported();
    await writeFile(join(root, EMAIL), (await text(EMAIL)).replace("parcel.url", "parcel.link"));
    const { code, ok, findings, messages } = await answered(root, "compare", "before");
    expect({ code, ok }).toEqual({ code: 1, ok: false });
    expect(findings[0]).toMatchObject({ file: EMAIL, export: "after" });
    expect(statuses(messages)).toMatchObject({ "parcel-email": "failed", "parcel-sms": "same" });
  });

  it.each([
    ["after", "second"],
    ["before", "first"],
  ])("reads the errors the %s export was written with", async (side, which) => {
    const { root, text } = await started();
    // Another example keeps the message compiling without it.
    await writeFile(
      join(root, "templates/parcel/examples/whole.json"),
      await text("templates/parcel/examples/usual.json"),
    );
    await withUrl(root, side === "after");
    await run(root, "build", "--out", "before");
    await withUrl(root, side === "before");
    await run(root, "build", "--out", "after");
    // Mended since: only the export still knows.
    await withUrl(root, true);

    const { code, ok, findings, messages } = await answered(root, "compare", "before", "after");
    expect({ code, ok }).toEqual({ code: 1, ok: false });
    expect(findings.map((item: { export: string }) => item.export)).toEqual([side]);
    expect(findings[0]).toMatchObject({ severity: "error", examples: ["usual"] });
    expect(findings[0].message).toContain("url");
    expect(
      messages.map((item: { template: string; example: string; status: string }) =>
        [item.template, item.example, item.status].join(" "),
      ),
    ).toEqual([
      "notice-email standard same",
      "parcel-email usual failed",
      "parcel-email whole same",
      "parcel-sms usual same",
      "parcel-sms whole same",
      "parcel-whatsapp usual same",
      "parcel-whatsapp whole same",
    ]);

    const terminal = await run(root, "compare", "before", "after", "--out", "report.html");
    expect(terminal.code).toBe(1);
    expect(terminal.err).toContain(`In ${side}:`);
    expect(terminal.err).toContain(findings[0].message);
    expect(terminal.out).toContain(`Not in the ${which} export because of an error there`);
    expect(terminal.out).toContain("0 of 7 rendered examples differ.\n1 could not be compared.");
    expect(terminal.out).not.toMatch(/removed|added/);
    const page = await text("report.html");
    expect(page).toContain(`Errors in ${side}`);
    expect(page).toContain("Not compared");
    expect(page).not.toMatch(/Removed|Added/);
  });

  it("does not guess what an older export with errors was missing", async () => {
    const { root, text } = await started();
    await withUrl(root, false);
    await run(root, "build", "--out", "before");
    const catalog = JSON.parse(await text("before/catalog.json"));
    expect(catalog.incomplete).toEqual([EMAIL]);
    const { incomplete: _incomplete, ...older } = catalog;
    await writeFile(join(root, "before/catalog.json"), JSON.stringify(older));
    await withUrl(root, true);
    const { code, messages } = await answered(root, "compare", "before");
    expect(code).toBe(1);
    expect(statuses(messages)).toMatchObject({ "parcel-email": "failed" });
  });

  it("still says a message was removed, or added, when both exports are whole", async () => {
    const { root } = await started();
    await run(root, "build", "--out", "before");
    await rm(join(root, "templates/parcel/sms.txt"));
    await run(root, "build", "--out", "after");
    const removed = await answered(root, "compare", "before", "after");
    expect(removed.code).toBe(0);
    expect(statuses(removed.messages)).toMatchObject({ "parcel-sms": "removed" });
    const added = await answered(root, "compare", "after", "before");
    expect(statuses(added.messages)).toMatchObject({ "parcel-sms": "added" });
  });

  it("says when an example was given other data, and keeps the values to itself", async () => {
    const { root, text } = await started();
    const path = "templates/parcel/examples/usual.json";
    const example = JSON.parse(await text(path));
    const write = (value: unknown) => writeFile(join(root, path), JSON.stringify(value));
    await run(root, "build", "--out", "before");
    const { parcel, reader } = example;
    // The same data written in another order is the same data.
    await write({ parcel, reader });
    expect(parcelEmail((await answered(root, "compare", "before")).messages)).toMatchObject({
      status: "same",
      input: "same",
    });
    // The text message names no reader: its bytes are the same, and its input is not.
    await write({ reader: { name: "Zoe" }, parcel });
    await run(root, "build", "--out", "after");
    expect(await text("after/catalog.json")).not.toContain("Zoe");
    const { code, ok, messages } = await answered(root, "compare", "before", "after");
    expect({ code, ok }).toEqual({ code: 0, ok: true });
    expect(
      messages.map((item: { template: string; status: string; input: string }) => [
        item.template,
        item.status,
        item.input,
      ]),
    ).toEqual([
      ["notice-email", "same", "same"],
      ["parcel-email", "changed", "changed"],
      ["parcel-sms", "same", "changed"],
      ["parcel-whatsapp", "changed", "changed"],
    ]);
    expect(parcelEmail<{ template: string; changes: unknown[] }>(messages).changes).toEqual([
      { part: "text", before: "Hello, Ada.", after: "Hello, Zoe." },
    ]);
    const { out } = await run(root, "compare", "before", "after", "--out", "report.html");
    const page = await text("report.html");
    for (const said of [out, page]) {
      expect(said).toContain("The example data differs between the two");
      expect(said).toContain("parcel-sms");
    }

    await writeFile(
      join(root, "before/catalog.json"),
      (await text("before/catalog.json")).replaceAll(/,\s*"input": "[\da-f]{64}"/g, ""),
    );
    const older = await answered(root, "compare", "before", "after");
    expect(parcelEmail(older.messages)).toMatchObject({ status: "changed", input: "unknown" });
    expect((await run(root, "compare", "before", "after")).out).toContain(
      "An older version wrote one of these exports",
    );
  });

  it("finds nothing changed in a project exported for its own image address", async () => {
    const { root } = await started();
    await run(root, "build", "--out", "before", "--asset-base", "https://cdn.example.com/mail");
    const { out } = await run(root, "compare", "before");
    expect(out).toContain("0 of 4 rendered examples differ.");
  });

  it("links a report to exports whose folders have marks an address reads", async () => {
    const { root, text } = await started();
    await run(root, "build", "--out", "be#fore 50%");
    await run(root, "edit", "parcel/email", "--replace", "Hello", "--with", "Hi");
    await run(root, "build", "--out", "after");
    await run(root, "compare", "be#fore 50%", "after", "--out", "report.html");
    const page = await text("report.html");
    expect(page).toContain('src="be%23fore%2050%25/templates/parcel-email/usual.html"');
    expect(page).toContain("Before is be#fore 50% and after is after.");
  });
});

describe("a message longer than Gmail shows", () => {
  it("is a warning on the example that is too long, and no failure", async () => {
    const root = await tempProject(
      htmlProject({
        "templates/parcel/examples/long.json": JSON.stringify({
          reader: { name: "Ada" },
          parcel: {
            code: "P-9",
            url: "https://example.com/p/9",
            lines: Array.from({ length: 1500 }, (_, index) => ({
              id: `line-${index}`,
              label: `A long line of a very long order, number ${index}, with a description beside it that nobody reads`,
            })),
          },
        }),
      }),
    );
    const { code, templates } = await answered(root, "check", "parcel/email");
    expect(code).toBe(0);
    const long = templates[0].examples.find((item: { name: string }) => item.name === "long");
    expect(codes(long.findings)).toEqual(["email-clipped"]);
  });
});
