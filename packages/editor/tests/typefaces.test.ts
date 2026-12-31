import { describe, expect, it } from "@effect/vitest";

import { fixedStack } from "../src/chrome/selected-content";
import {
  fixedToken,
  fixedTypefaces,
  specimenFonts,
  specimenStack,
  standIn,
  themeTypefaces,
} from "../src/chrome/typefaces";
import type { ThemeFontToken } from "../src/host/types";

const FONTS: ReadonlyArray<ThemeFontToken> = [
  {
    name: "sans",
    family: "Inter, Arial, sans-serif",
    source: { kind: "brand", name: "Fieldwork" },
  },
  { name: "heading", family: '"Barlow Condensed", Arial, sans-serif', source: { kind: "project" } },
  { name: "mono", family: "ui-monospace, monospace", source: { kind: "project" } },
];

describe("typefaces a part can take", () => {
  it("writes a stack as a class and reads it back", () => {
    const token = fixedToken('"Barlow Condensed", Arial, sans-serif');
    expect(token).toBe("font-['Barlow_Condensed',Arial,sans-serif]");
    expect(fixedStack(token!)).toBe("'Barlow Condensed', Arial, sans-serif");
  });

  it("writes no face without something to fall back to, and none a class cannot hold", () => {
    expect(fixedToken("Georgia")).toBeNull();
    expect(fixedToken("var(--font-body), serif")).toBeNull();
    expect(fixedToken('"Odd]Name", serif')).toBeNull();
    expect(fixedToken("under_score, serif")).toBeNull();
  });

  it("tells a role that follows the theme from the same face written down", () => {
    expect(themeTypefaces(FONTS).map(({ label, token }) => [label, token])).toEqual([
      ["Brand body · Inter", "font-sans"],
      ["Heading · Barlow Condensed", "font-heading"],
      ["Mono · ui-monospace", "font-mono"],
    ]);
    const fixed = fixedTypefaces(FONTS, undefined);
    expect(fixed.slice(0, 3).map(({ family }) => family)).toEqual([
      "Inter",
      "Barlow Condensed",
      "Georgia",
    ]);
    expect(fixed.every(({ token }) => token?.startsWith("font-["))).toBe(true);
  });

  it("offers the face a part has once, as it is written", () => {
    const written = "font-[Georgia,serif]";
    const faces = fixedTypefaces(FONTS, written);
    expect(faces[0]).toMatchObject({ family: "Georgia", token: written });
    expect(faces.filter(({ family }) => family === "Georgia")).toHaveLength(1);
  });

  it("names what a mail app shows without the face", () => {
    expect(standIn("Inter, Arial, sans-serif")).toBe("Arial");
    expect(standIn("Georgia, serif")).toBe("the app’s own serif typeface");
    expect(standIn("Menlo, monospace")).toBe("the app’s own monospace typeface");
    expect(standIn("Georgia")).toBeUndefined();
  });

  it("loads the email's own web fonts for samples under names the page does not use", () => {
    const html = `<style>@font-face{font-family:"Inter";src:url(https://a.example/i.woff2)}</style></style>@font-face{font-family:x<b>}`;
    const { css, families } = specimenFonts(html);
    expect(css).toBe(`@font-face{font-family:"Email Inter";src:url(https://a.example/i.woff2)}`);
    expect(specimenStack("Inter, Arial", families)).toBe('"Email Inter", Inter, Arial');
    expect(specimenStack("Arial, sans-serif", families)).toBe("Arial, sans-serif");
  });
});
