import { describe, expect, it } from "@effect/vitest";
import { compileTemplate } from "@samva/markup/compiler";
import { previewEmail } from "@samva/markup/edit";

import {
  NIMBUS_ENTRY_FILE,
  NIMBUS_EXAMPLES,
  NIMBUS_TEMPLATE_HTML,
  NIMBUS_THEME_CSS,
  NIMBUS_THEME_FILE,
} from "../dev/nimbus-template";
import { emailOutline } from "../src/chrome/email-outline";
import {
  authoredAncestry,
  authoredTree,
  friendlyName,
  nearestAuthored,
  propLabel,
  usedColorTokens,
  type AuthoredNode,
} from "../src/chrome/friendly";

const nimbus = async () => {
  const compiled = await compileTemplate({
    files: {
      ...NIMBUS_EXAMPLES,
      [NIMBUS_ENTRY_FILE]: NIMBUS_TEMPLATE_HTML,
      [NIMBUS_THEME_FILE]: NIMBUS_THEME_CSS,
    },
    entry: NIMBUS_ENTRY_FILE,
    assetBase: "https://assets.nimbus.example",
    tailwind: { css: NIMBUS_THEME_CSS, cssPath: NIMBUS_THEME_FILE },
  });
  if (compiled.template === undefined) throw new Error("the Nimbus template did not compile");
  const fixture = compiled.fixtures.welcome;
  return emailOutline(
    previewEmail(compiled.template, fixture, { trace: compiled.trace }).selections,
  );
};

const names = (nodes: ReadonlyArray<AuthoredNode>): unknown =>
  nodes.map((node) => {
    const name = friendlyName(node.selection, NIMBUS_TEMPLATE_HTML);
    const label = node.copies > 1 ? `${name} ×${node.copies}` : name;
    return node.children.length === 0 ? label : { [label]: names(node.children) };
  });

describe("authored layers", () => {
  it("shows what the author wrote, by name, without the compiler's tables", async () => {
    const outline = await nimbus();
    expect(names(authoredTree(outline))).toEqual([
      {
        Email: [
          { Box: ["Image"] },
          {
            Box: [
              "Text",
              "Heading",
              "Text",
              "Link",
              "Divider",
              { Box: [{ "Box ×3": ["Text"] }] },
              { Box: ["Text", "Text"] },
            ],
          },
          { Box: [{ Text: ["Link"] }, "Text"] },
        ],
      },
    ]);
  });

  it("lands a click on scaffolding on the authored block, and walks authored ancestors only", async () => {
    const outline = await nimbus();
    const cell = [...outline.index.values()].find(
      (selection) => !selection.authored && selection.tag === "td",
    );
    expect(cell).toBeDefined();
    const block = nearestAuthored(outline, cell!.instancePath);
    expect(block?.authored).toBe(true);
    const heading = [...outline.index.values()].find((selection) => selection.tag === "h1")!;
    expect(
      authoredAncestry(outline, heading.instancePath).map((entry) =>
        friendlyName(entry, NIMBUS_TEMPLATE_HTML),
      ),
    ).toEqual(["Box"]);
  });
});

describe("theme colors", () => {
  it("falls back to the color tokens a template uses, leaving sizes and alignment out", () => {
    expect(usedColorTokens(NIMBUS_TEMPLATE_HTML)).toEqual(
      expect.arrayContaining(["primary", "card-foreground", "accent", "muted-foreground"]),
    );
    expect(usedColorTokens('<p className="text-center text-[14px] text-lg bg-card">')).toEqual([
      "card",
    ]);
  });

  it("names props the way a form would", () => {
    expect(propLabel("paddingX")).toBe("Padding X");
    expect(propLabel("borderRadius")).toBe("Border radius");
  });
});
