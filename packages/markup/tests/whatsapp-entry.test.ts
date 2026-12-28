import { describe, expect, it } from "@effect/vitest";

import { checkInput, compileTemplate } from "../src/compiler";
import { whatsappBindings } from "../src/whatsapp/provider";

// `whatsapp.html` compiled as a project: the review file, the samples and the types its codes need.

const ENTRY = "templates/late/whatsapp.html";
const REVIEW = "templates/late/whatsapp.review.json";
const EXAMPLE = "templates/late/examples/standard.json";
const SOURCE = `<wa-template language="en_US" category="marketing">
  <wa-header type="image" src="{{ photo }}" sample="./sample.png"></wa-header>
  <wa-body>Hi {{ name }}, thanks.</wa-body>
  <wa-copy-code>{{ offer.code }}</wa-copy-code>
</wa-template>
`;
const INPUT = { name: "Real", photo: "https://example.com/r.png", offer: { code: "0048291" } };
const files = (more: Readonly<Record<string, string>> = {}) => ({
  [ENTRY]: SOURCE,
  [EXAMPLE]: JSON.stringify(INPUT),
  [REVIEW]: JSON.stringify({ name: "Ada", offer: { code: "SAVE" } }),
  "templates/late/sample.png": "png",
  ...more,
});
const compile = (project: Readonly<Record<string, string>>) =>
  compileTemplate({ files: project, entry: ENTRY, assetBase: "https://assets.example" });

describe("a whatsapp.html project", () => {
  it("registers the review file's examples, and its revision covers them and the sample", async () => {
    const { diagnostics, registration, trace } = await compile(files());
    expect(diagnostics).toEqual([]);
    expect(registration).toMatchObject({ complete: true });
    expect(JSON.stringify(registration)).toContain('"body_text":[["Ada"]]');
    expect(JSON.stringify(registration)).not.toContain("Real");
    expect(trace!.files).toEqual(
      expect.arrayContaining([REVIEW, "templates/late/sample.png", EXAMPLE]),
    );
    const edited = await compile(files({ [REVIEW]: '{"name":"Bo","offer":{"code":"SAVE"}}' }));
    expect(edited.trace!.revision).not.toBe(trace!.revision);
    expect(edited.template).toEqual(JSON.parse(JSON.stringify((await compile(files())).template)));
  });

  it("warns where a reviewed value has no example, and still compiles", async () => {
    const { [REVIEW]: _, ...without } = files();
    const { diagnostics, registration, template } = await compile(without);
    expect(
      diagnostics.map(({ code, severity, span }) => [
        severity,
        code,
        SOURCE.slice(span!.start, span!.end),
      ]),
    ).toEqual([
      ["warning", "whatsapp-review-example", "{{ name }}"],
      ["warning", "whatsapp-review-example", "{{ offer.code }}"],
    ]);
    expect(registration).toMatchObject({ complete: false });
    expect(template).toBeDefined();
  });

  it("refuses a code that is a number, in an example and in an input", async () => {
    const wrong = await compile(
      files({ [EXAMPLE]: JSON.stringify({ ...INPUT, offer: { code: 48291 } }) }),
    );
    const errors = wrong.diagnostics.filter((item) => item.severity === "error");
    expect(errors.map(({ code, span }) => [code, SOURCE.slice(span!.start, span!.end)])).toEqual([
      ["invalid-binding-type", "{{ offer.code }}"],
    ]);
    const { template, trace } = await compile(files());
    const [problem, ...others] = checkInput(template!, trace!, {
      ...INPUT,
      offer: { code: 48291 },
    });
    expect(others).toEqual([]);
    expect(JSON.stringify(problem)).toContain("offer.code");
  });

  it("reviews a prepared value from the preparation of the review file", async () => {
    const { diagnostics, registration, template } = await compile(
      files({
        [ENTRY]: SOURCE.replace("{{ name }}", "{{ view.greeting }}"),
        "templates/late/prepare.js":
          "export function prepare(input) {\n  return { greeting: input.name.toUpperCase() };\n}\n",
      }),
    );
    expect(diagnostics).toEqual([]);
    expect(JSON.stringify(registration)).toContain('"body_text":[["ADA"]]');
    expect(whatsappBindings(template!.whatsapp!)[1]).toEqual({
      component: "body",
      parameter: "1",
      inputs: ["$view.greeting"],
    });
  });
});
