import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { describe, expect, it } from "@effect/vitest";

import type { CompiledTemplate } from "../src/compiled-template";
import { render } from "../src/render";

// Compiled templates whose depth or partially drawn cells once rendered wrongly, and the digest of
// the full subject/preheader/html/text each one had. The digests have no regeneration path.
const BASE_DIGESTS: Readonly<Record<string, string>> = {
  "deep-body": "b9684a4aa228f4f226c4cfb64e66ec6e8f03644e861c43b44bfb9f7a453ac5e2",
  "partial-static": "38316de492a196023d9fc23f5ea44d4f4499e1a24b8f5e972f8769c128c59b99",
  "partial-each": "333489307937c6fc0d4a71d94ee0be62128092e68339ed068b4e02dc3ec51770",
  "partial-per": "1c7990a653872e2686f159761047ec8fe7fca421c2bff743d68882c7d958386d",
  "mixed-static": "5632feae38843053d47c345a6946d3da6de6523ee1b1b428510507fad227d508",
  "direct-per": "4b3831b16958cd64c57fc2a95e1257b8dcf92369da5e6e193489250312d0144c",
};

describe("email depth and compile-resolved partial cell layout", () => {
  it.each(Object.entries(BASE_DIGESTS))("preserves the output of %s", async (name, digest) => {
    const { template, inputs } = JSON.parse(
      await readFile(
        new URL(`./fixtures/compiled-email-regressions/${name}.golden`, import.meta.url),
        "utf8",
      ),
    ) as { readonly template: CompiledTemplate; readonly inputs: { readonly basic: unknown } };
    const output = render(template, inputs.basic, { target: "email" });
    expect(createHash("sha256").update(JSON.stringify(output)).digest("hex")).toBe(digest);
    if (name.startsWith("partial-")) {
      expect(output.html).not.toMatch(/<td[^>]*class="[^"]*\bsml-stack\b/);
      expect(output.html).not.toMatch(/<td[^>]*width=/);
    }
    if (name === "mixed-static")
      expect(output.html).toContain('<td class="sml-stack">Direct</td><td>Partial</td>');
    if (name === "direct-per") expect(output.html).toContain('width="50%"');
  });
});
