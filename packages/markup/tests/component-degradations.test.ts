import { describe, expect, it } from "@effect/vitest";

import { COMPONENT_DEGRADATIONS, templateEmailDegradations } from "../src/compatibility";
import {
  checkCompatibility,
  degradationFindings,
  type ComponentEmailDegradation,
} from "../src/sml/compatibility";
import manifest from "./fixtures/rendered-email-baseline/manifest.json";
import { baselineTemplate, compiledTemplate } from "./support/compiled-template";

describe("component email degradation declarations", () => {
  it("declares content fidelity for every supported component without inventing losses", () => {
    const components = new Set<string>();
    for (const project of manifest.projects) {
      const declarations = templateEmailDegradations(baselineTemplate(project.name).template);
      for (const declaration of declarations) {
        components.add(declaration.component);
        expect(declaration.kind).toBe("same");
        expect(declaration.note.length).toBeGreaterThan(0);
        expect(declaration.origins[0]?.fileName).toBeDefined();
      }
      expect(degradationFindings(declarations)).toEqual([]);
    }
    expect([...components].sort()).toEqual(Object.keys(COMPONENT_DEGRADATIONS).sort());
  });

  it("keeps imported source locations and declarations from conditional content", () => {
    const { template, inputs } = compiledTemplate("conditional-components");
    const declarations = templateEmailDegradations(template);
    expect(declarations.map(({ component }) => component)).toEqual(["Email", "Section", "Button"]);
    expect(declarations[1]?.origins).toEqual([
      { fileName: "part.tsx", lineNumber: 2, columnNumber: 27 },
    ]);
    expect(
      checkCompatibility(template, inputs).filter(
        (finding) => finding.code === "email-component-degradation",
      ),
    ).toEqual([]);
  });

  it("reports static and omitted content beside client findings with the authored origin", () => {
    const origins = [{ fileName: "issue.md", lineNumber: 4, columnNumber: 3 }];
    const declarations: ComponentEmailDegradation[] = [
      { component: "Email", kind: "same", note: "Content preserved.", origins },
      { component: "Button", kind: "static", note: "Readers receive a static link.", origins },
      { component: "Image", kind: "omitted", note: "Readers do not receive this image.", origins },
    ];
    const findings = degradationFindings(declarations);
    expect(findings).toHaveLength(2);
    expect(findings.map(({ message }) => message)).toEqual([
      "<Button>: Readers receive a static link.",
      "<Image>: Readers do not receive this image.",
    ]);
    for (const finding of findings) {
      expect(finding.code).toBe("email-component-degradation");
      expect(finding.severity).toBe("warning");
      expect(finding.origins).toEqual(origins);
      expect(finding.compatibility?.assessment).toBe("degradation");
    }
  });

  it("has no email declarations for an SMS template", () => {
    expect(
      templateEmailDegradations({ sml: 2, template: "sms", schema: {}, sms: { body: ["Hello"] } }),
    ).toEqual([]);
  });
});
