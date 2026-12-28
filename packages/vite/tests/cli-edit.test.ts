import { readFile, utimes, writeFile } from "node:fs/promises";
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
    expect(plan.out).toContain('text  "Open parcel (https://example.com/p/1)" → "See parcel');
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

describe("sml compare and sml capture", () => {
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
      ...extra,
    );
  };

  it("lists the words and links that changed since an export", async () => {
    const { root } = await exported();
    const text = await run(root, "compare", "before");
    expect(text).toMatchObject({ code: 0, err: "" });
    expect(text.out).toContain("changed parcel-email  usual  email");
    expect(text.out).toContain("1 of 3 rendered examples differ.");
    const { messages } = await answered(root, "compare", "before");
    expect(messages.map((item: { status: string }) => item.status)).toEqual([
      "changed",
      "same",
      "same",
    ]);
    expect(messages[0].changes.map((item: { part: string }) => item.part)).toEqual([
      "text",
      "link",
    ]);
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
    const [client, synthetic] = messages[0].captures;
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
    await picture(root, "before");
    await picture(root, "before", "--theme", "dark");
    await picture(root, "before", "--images", "blocked");
    const stem = "before/captures/parcel-email.usual.email.apple-mail-18.macos-27.600x900";
    const amend = async (path: string, from: string, to: string) =>
      writeFile(join(root, path), (await text(path)).replace(from, to));
    await amend(`${stem}.light.json`, '"digest": "', '"digest": "0');
    await amend(`${stem}.light.no-images.json`, "parcel-email", "elsewhere");
    await writeFile(join(root, `${stem}.dark.png`), "other");
    const { code, findings, messages } = await answered(root, "compare", "before");
    expect(code).toBe(1);
    expect(codes(findings)).toEqual(["altered-capture", "stale-capture", "unrelated-capture"]);
    expect(messages[0].captures).toEqual([]);
  });

  it("does not compare an exported file someone changed", async () => {
    const { root } = await exported();
    await writeFile(join(root, "before/templates/parcel-email/usual.html"), "<p>Other</p>");
    const { code, findings } = await answered(root, "compare", "before");
    expect(code).toBe(1);
    expect(codes(findings)).toEqual(["export-altered"]);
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
