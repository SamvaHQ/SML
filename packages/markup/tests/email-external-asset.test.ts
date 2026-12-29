import { describe, expect, it } from "@effect/vitest";

import { DIAGNOSTIC_CODES } from "../src/diagnostic-codes";
import { compileIssue } from "../src/issue";
import { compileTemplate } from "../src/sml/compile";

const ENTRY = "templates/external-asset/email.html";

const externalOf = <
  Result extends {
    readonly diagnostics: readonly { readonly code: string; readonly severity: string }[];
  },
>(
  compiled: Result,
): Result["diagnostics"] => {
  const found = compiled.diagnostics.filter((item) => item.code === "email-external-asset");
  // An external image is a warning: the message still compiles.
  if (found.length > 0)
    expect(compiled.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  return found;
};

const warningsFor = async (body: string, assetBase = "https://assets.example/t") =>
  externalOf(
    await compileTemplate({
      files: {
        [ENTRY]: `<title>External asset</title>\n${body}\n`,
        "templates/external-asset/logo.png": new TextEncoder().encode("png bytes"),
      },
      entry: ENTRY,
      assetBase,
    }),
  );

describe("email-external-asset", () => {
  it("warns on an external https <img>, naming the host and carrying the fix and location", async () => {
    const found = await warningsFor(`<img src="https://cdn.example.com/x.png" alt="x">`);
    expect(found).toHaveLength(1);
    const [warning] = found;
    expect(warning?.severity).toBe("warning");
    expect(warning?.message).toContain("cdn.example.com");
    expect(warning?.message).toContain("https://cdn.example.com/x.png");
    expect(warning?.fix).toContain("./assets/logo.png");
    expect(DIAGNOSTIC_CODES["email-external-asset"].fix).toContain("./assets/logo.png");
    expect(warning?.origins[0]).toMatchObject({ fileName: ENTRY, lineNumber: 2 });
  });

  it("warns on the Image primitive", async () => {
    const found = externalOf(
      await compileIssue({
        files: {
          "issue.md":
            '---\ntitle: News\nslug: news\ntopic: product\n---\n<Image src="https://cdn.example.com/a.png" alt="a" />\n',
          "layout.html": "<!doctype html><html><body><issue-content></issue-content></body></html>",
        },
        entry: "issue.md",
        assetBase: "https://assets.example/t",
      }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain("cdn.example.com");
  });

  it("does not warn on a project asset", async () => {
    expect(await warningsFor(`<img src="./logo.png" alt="logo">`)).toEqual([]);
    expect(await warningsFor(`<img src="logo.png" alt="logo">`, "./assets")).toEqual([]);
  });

  it("does not warn on a data URI, a relative path or a link href", async () => {
    expect(
      await warningsFor(
        `<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt=""><img src="/img/a.png" alt=""><img src="img/b.png" alt=""><a href="https://example.com">go</a>`,
      ),
    ).toEqual([]);
  });

  it("does not warn on a URL under the configured https asset base", async () => {
    expect(await warningsFor(`<img src="https://assets.example/t/abc123.png" alt="">`)).toEqual([]);
    expect(
      await warningsFor(`<img src="https://assets.example/other/abc123.png" alt="">`),
    ).toHaveLength(1);
  });
});
