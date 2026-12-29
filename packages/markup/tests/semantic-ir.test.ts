/* oxlint-disable samva/no-hand-rolled-object-guard, samva/no-unsafe-type-assertion -- Tests inspect internal discriminated IR and deliberately submit malformed artifacts. */
import { createHash } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";

import type { CompiledNode, CompiledTemplate } from "../src/compiled-template";
import { COMPONENT_DEGRADATIONS } from "../src/ir/degradations";
import { isValueNode, type SemanticComponent } from "../src/ir/nodes";
import { previewEmail } from "../src/preview";
import { render, RenderError } from "../src/render";
import manifest from "./fixtures/rendered-email-baseline/manifest.json";
import { baselineTemplate, compiledTemplate } from "./support/compiled-template";

// The parity receipt's output, as every host pins it.
const PARITY_DIGESTS = {
  subject: "57d08cb8284aa1a977674a5cbd235e563cfa08817ef31e71adf0b76301792a4d",
  html: "f7244a3e89d123dd5842d327793e91852995da460b36e59b0b823239f17b9aa8",
  text: "8a0304bd19b9a76cf28124a215ce36643fa3e964135adfe988a7e01e0d47a051",
};
const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

const descendants = (node: CompiledNode): CompiledNode[] => {
  if (isValueNode(node)) return [node];
  if ("if" in node)
    return [node, ...node.then.flatMap(descendants), ...(node.else?.flatMap(descendants) ?? [])];
  return [node, ...("children" in node ? (node.children?.flatMap(descendants) ?? []) : [])];
};

const component = (node: CompiledNode): node is SemanticComponent =>
  typeof node === "object" && node !== null && "type" in node && node.type === "component";

describe("semantic compiled document", () => {
  it("keeps every built-in identity and authored props without email scaffolding", () => {
    const names = new Set<string>();
    for (const project of manifest.projects) {
      const { template } = baselineTemplate(project.name);
      expect(template.sml).toBe(2);
      const nodes = descendants(template.email!.body);
      for (const node of nodes) {
        if (component(node)) names.add(node.name);
        if (typeof node === "object" && node !== null) {
          expect("el" in node || "raw" in node || "preheader" in node).toBe(false);
          if ("type" in node) expect(node.src).toBeDefined();
        }
      }
      const plan = template.email!.presentation!;
      for (const override of Object.values(plan.nodes))
        expect(Object.keys(override).every((key) => ["attrs", "style", "raw"].includes(key))).toBe(
          true,
        );
    }
    expect([...names].sort()).toEqual(Object.keys(COMPONENT_DEGRADATIONS).sort());
  });

  it("preserves block/inline kinds, imported spans, conditionals and iteration instances", () => {
    const { template, inputs } = compiledTemplate("semantic-document");
    const nodes = descendants(template.email!.body);
    expect(nodes).toContainEqual(expect.objectContaining({ type: "block", tag: "p" }));
    expect(nodes).toContainEqual(expect.objectContaining({ type: "inline", tag: "span" }));
    expect(nodes).toContainEqual(
      expect.objectContaining({ each: { bind: "items" }, as: "item", src: expect.any(Array) }),
    );
    expect(nodes).toContainEqual(
      expect.objectContaining({ if: { present: "show" }, src: expect.any(Array) }),
    );
    const sections = nodes.filter(component).filter((node) => node.name === "Section");
    expect(sections[0]!.props).toEqual({ style: { object: { padding: 12 } } });
    expect(sections[1]!.src?.[2]).toBe(template.sources!.indexOf("item.tsx"));
    const preview = previewEmail(template, inputs.basic);
    const spans = preview.selections.filter(
      (selection) => selection.tag === "span" && selection.origins[0]?.fileName === "item.tsx",
    );
    expect(spans).toHaveLength(2);
    expect(spans[0]!.origins).toEqual(spans[1]!.origins);
    expect(spans.map((selection) => selection.occurrences)).toEqual([2, 2]);
    expect(spans[0]!.instancePath).not.toBe(spans[1]!.instancePath);
    expect(preview.html).toContain("One</span>");
    expect(preview.html).toContain("Two</span>");
  });

  it("keeps the immutable rendered output digests with a semantic artifact", () => {
    const { template, inputs } = baselineTemplate("parity");
    const before = JSON.stringify(template);
    const input = Object.freeze({ ...(inputs.basic as object) });
    const first = render(template, input, { target: "email" });
    expect({
      subject: sha256(first.subject),
      html: sha256(first.html),
      text: sha256(first.text),
    }).toEqual(PARITY_DIGESTS);
    expect(render(template, input, { target: "email" })).toEqual(first);
    expect(JSON.stringify(template)).toBe(before);
    expect(render(JSON.parse(before), input, { target: "email" })).toEqual(first);
  });
});

const artifact = (body: unknown): CompiledTemplate =>
  ({ sml: 2, template: "test", schema: {}, email: { subject: "S", body } }) as CompiledTemplate;

describe("semantic email render boundary", () => {
  it.each([
    { type: "component", name: "Unknown" },
    { type: "component", name: "Email", children: {} },
    { type: "component", name: "BrandLogo" },
    { type: "component", name: "Email", props: { gutter: "invalid" } },
    {
      type: "component",
      name: "Button",
      props: { href: "https://example.test", height: 44 },
      children: [{ bind: "label" }],
    },
    { type: "block", tag: "script" },
    { type: "inline", tag: "span", children: ["0"] },
    {
      type: "component",
      name: "Button",
      props: { href: "javascript:alert(1)" },
      children: ["Click"],
    },
    { type: "block", tag: "p", style: [["color", { bind: "color" }]] },
  ])("rejects malformed or unsafe semantic IR with RenderError: %j", (body) => {
    expect(() =>
      render(artifact(body), { color: "red;display:none" }, { target: "email" }),
    ).toThrow(RenderError);
  });

  it("bounds cyclic artifacts and preserves the dynamic loop limit", () => {
    const cyclic: { type: "component"; name: "Email"; children: unknown[] } = {
      type: "component",
      name: "Email",
      children: [],
    };
    cyclic.children.push(cyclic);
    expect(() => render(artifact(cyclic), {}, { target: "email" })).toThrow(RenderError);
    expect(() =>
      render(
        artifact({
          type: "block",
          tag: "p",
          children: [{ each: { bind: "items" }, as: "item", children: [{ bind: "$item" }] }],
        }),
        { items: Array(10_001).fill("x") },
        { target: "email" },
      ),
    ).toThrow(RenderError);
  });

  it("escapes text, attribute and VML-bound values after lowering", () => {
    const rendered = render(
      artifact({
        type: "component",
        name: "Button",
        props: { href: { bind: "url" }, width: 200, height: 44 },
        children: [{ bind: "label" }],
      }),
      { url: 'https://example.test/?a="&b=2', label: "<&>" },
      { target: "email" },
    );
    expect(rendered.html).toContain("&lt;&amp;&gt;");
    expect(rendered.html).toContain('href="https://example.test/?a=&quot;&amp;b=2"');
    expect(rendered.html).toContain("<v:roundrect");
  });

  it("does not permit semantic markup in plain channels", () => {
    const body: CompiledNode = { type: "block", tag: "p", children: ["HTML"] };
    expect(() =>
      render(
        { sml: 2, template: "plain", schema: {}, sms: { body: [body] } },
        {},
        { target: "sms" },
      ),
    ).toThrow(RenderError);
    expect(() =>
      render(
        {
          sml: 2,
          template: "plain",
          schema: {},
          whatsapp: { category: "UTILITY", language: "en", body: [body] },
        },
        {},
        { target: "whatsapp" },
      ),
    ).toThrow(RenderError);
  });
});
