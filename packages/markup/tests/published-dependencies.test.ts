import { describe, expect, it } from "@effect/vitest";

import manifest from "../package.json" with { type: "json" };

// A template project depends on @samva/markup alone, and `samva templates check` and `dev` run the
// project's installed copy of the compiler, so the compiler's libraries ship as dependencies. A
// host that only renders imports `./render`, whose import closure excludes them
// (`entry-closure.test.ts`).

const COMPILER_LIBRARIES = ["@babel/parser", "caniemail", "css-tree", "parse5", "tailwindcss"];

// The public surface: what a host (Vite, the CLI, the editor, the API) imports, and the generated
// references an author or an agent reads. A project imports one of them, `./fmt` in `prepare.js`.
const PUBLIC_ENTRIES = [
  "./brand",
  "./compatibility",
  "./compiler",
  "./contract.json",
  "./diagnostics",
  "./edit",
  "./fmt",
  "./input-schema",
  "./markdown",
  "./package.json",
  "./reference.md",
  "./render",
];

describe("published package surface", () => {
  it("ships the compiler's libraries as dependencies, with no optional peers", () => {
    for (const name of COMPILER_LIBRARIES) expect(manifest.dependencies).toHaveProperty(name);
    expect(manifest).not.toHaveProperty("peerDependencies");
  });

  it("installs nothing in a template project beyond rendering and checking", () => {
    expect(Object.keys(manifest.dependencies).sort()).toEqual([
      "@babel/parser",
      "@cfworker/json-schema",
      "@standard-schema/spec",
      "better-result",
      "caniemail",
      "css-tree",
      "mdast-util-from-markdown",
      "mdast-util-mdx-expression",
      "mdast-util-mdx-jsx",
      "micromark-extension-mdx-expression",
      "micromark-extension-mdx-jsx",
      "parse5",
      "tailwindcss",
      "yaml",
    ]);
  });

  it("exports exactly the public entries", () => {
    expect(Object.keys(manifest.exports).sort()).toEqual(PUBLIC_ENTRIES);
  });
});
