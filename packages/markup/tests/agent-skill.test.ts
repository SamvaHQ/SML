import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";

import { render } from "../src/render-template";
import { compileTemplate } from "../src/sml/compile";

const skill = readFileSync(join(import.meta.dirname, "..", "skills", "sml", "SKILL.md"), "utf8");

describe("sml skill", () => {
  it("opens with the skill frontmatter", () => {
    expect(skill).toMatch(/^---\nname: sml\ndescription: .+\n---\n/);
  });

  it("ships a message and an example that compile and render together", async () => {
    const entry = "templates/shipped/email.html";
    const block = (language: string): string =>
      new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``).exec(skill)?.[1] ?? "";
    const files = {
      [entry]: block("html"),
      "templates/shipped/examples/standard.json": block("json"),
    };
    expect(files[entry]).not.toBe("");
    const compiled = await compileTemplate({ files, entry, assetBase: "https://assets.example" });
    expect(compiled.diagnostics).toEqual([]);
    expect(Object.keys(compiled.fixtures)).toEqual(["standard"]);
    const rendered = render(compiled.template!, compiled.fixtures["standard"], { target: "email" });
    expect(rendered.subject).toBe("Order FW-2841 has shipped");
    expect(rendered.html).toContain("On the way");
    expect(rendered.html).toContain('href="https://example.com/orders/FW-2841"');
  });
});
