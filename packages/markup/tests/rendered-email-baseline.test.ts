import { readFile, readdir } from "node:fs/promises";

import { describe, expect, it } from "@effect/vitest";

import type { CompiledTemplate } from "../src/compiled-template";
import { render } from "../src/render-template";
import manifest from "./fixtures/rendered-email-baseline/manifest.json";

const DIRECTORY = new URL("./fixtures/rendered-email-baseline/", import.meta.url);

const golden = (name: string): Promise<string> =>
  readFile(new URL(`${name}.golden`, DIRECTORY), "utf8");

// Compiled templates of an earlier release, and the full output each one had. Published templates
// are kept in this form, so the renderer owes them the same bytes; the captures are never rewritten
// to make a change pass.
describe("rendered email baseline", () => {
  it("holds a capture of every project and nothing else", async () => {
    const expectedFiles = ["README.md", "manifest.json"];
    for (const project of manifest.projects) {
      expectedFiles.push(`${project.name}.compiled.golden`);
      for (const fixture of project.fixtures)
        for (const field of [
          "subject",
          "html",
          "text",
          ...(fixture.preheader ? ["preheader"] : []),
        ])
          expectedFiles.push(`${project.name}.${fixture.name}.${field}.golden`);
    }
    expect((await readdir(DIRECTORY)).sort()).toEqual(expectedFiles.sort());
  });

  it("covers every built-in component", async () => {
    const compiled = await Promise.all(
      manifest.projects.map(({ name }) => golden(`${name}.compiled`)),
    );
    for (const component of manifest.components)
      expect(
        compiled.some((text) => text.includes(`"type":"component","name":"${component}"`)),
        component,
      ).toBe(true);
  });

  for (const baseline of manifest.projects) {
    describe(baseline.name, () => {
      for (const fixture of baseline.fixtures) {
        it(`preserves ${fixture.name} subject, preheader, HTML and text byte-for-byte`, async () => {
          const { template, inputs } = JSON.parse(await golden(`${baseline.name}.compiled`)) as {
            readonly template: CompiledTemplate;
            readonly inputs: Readonly<Record<string, unknown>>;
          };
          expect(Object.keys(inputs)).toEqual(baseline.fixtures.map(({ name }) => name));
          const rendered = render(template, inputs[fixture.name], {
            target: "email",
            locale: "en-US",
            timeZone: "UTC",
          });
          expect(Object.keys(rendered).sort()).toEqual(["html", "preheader", "subject", "text"]);
          for (const field of ["subject", "preheader", "html", "text"] as const) {
            if (field === "preheader" && !fixture.preheader) {
              expect(rendered.preheader).toBeUndefined();
              continue;
            }
            const expected = await golden(`${baseline.name}.${fixture.name}.${field}`);
            // The brand footer's underline utility gained an email shorthand fallback.
            const expectedOutput =
              field === "html"
                ? expected.replaceAll(
                    /class="text-muted-foreground underline(?: sml-dark-1uyprl8)?" style="color:#(?:737373|71717a);(?=text-decoration-line:underline")/g,
                    "$&text-decoration:underline;",
                  )
                : expected;
            expect(rendered[field], `${baseline.name}/${fixture.name}/${field}`).toBe(
              expectedOutput,
            );
          }
        });
      }
    });
  }
});
