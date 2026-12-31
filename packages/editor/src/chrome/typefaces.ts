import type { ThemeFontToken } from "../host/types";
import { fixedStack } from "./selected-content";
import { fontFamilyName, fontRoleLabel } from "./theme-tokens";

// The typefaces a part can take: a role of the theme, which changes with it, or one face written
// on the part itself. A face written on a part always carries what to show without it.

/** One typeface on offer. */
export interface Typeface {
  readonly key: string;
  /** What it is, over its sample: "Brand heading · Lora". */
  readonly label: string;
  readonly family: string;
  readonly stack: string;
  /** The class that sets it; null takes the class away, so the theme or the text around decides. */
  readonly token: string | null;
}

/** Faces most computers and phones have, each with others that look like it. */
const COMMON = [
  "Georgia, 'Times New Roman', serif",
  "'Times New Roman', Times, serif",
  "Arial, Helvetica, sans-serif",
  "Verdana, Geneva, sans-serif",
  "'Trebuchet MS', Arial, sans-serif",
  "'Courier New', Courier, monospace",
] as const;

const GENERIC = /^(?:ui-)?(?:sans-serif|serif|monospace|rounded)$|^system-ui$/;

/**
 * `"Barlow Condensed", Arial` → `font-['Barlow_Condensed',Arial]`. Null for a stack a class cannot
 * hold exactly, or one that names no face to fall back to.
 */
export const fixedToken = (stack: string): string | null => {
  const families = stack
    .split(",")
    .map((family) => family.trim().replace(/^(["'])(.*)\1$/, "$2"))
    .filter((family) => family !== "");
  if (families.length < 2 || !families.every((family) => /^[A-Za-z][\w -]*$/.test(family)))
    return null;
  if (families.some((family) => family.includes("_"))) return null;
  const written = families.map((family) =>
    family.includes(" ") ? `'${family.replaceAll(" ", "_")}'` : family,
  );
  return `font-[${written.join(",")}]`;
};

const pinned = (stack: string): Typeface | undefined => {
  const token = fixedToken(stack);
  const family = fontFamilyName(stack);
  return token === null || GENERIC.test(family)
    ? undefined
    : { key: token, label: family, family, stack, token };
};

const roleLabel = ({ name, source }: ThemeFontToken): string => {
  const role = fontRoleLabel(name).replace(/ font$/, "");
  return source.kind === "brand" ? `Brand ${role.toLowerCase()}` : role;
};

/** The theme's typefaces for a part. */
export const themeTypefaces = (fonts: ReadonlyArray<ThemeFontToken>): ReadonlyArray<Typeface> =>
  fonts.map((font) => {
    const family = fontFamilyName(font.family);
    return {
      key: `font-${font.name}`,
      label: `${roleLabel(font)} · ${family}`,
      family,
      stack: font.family,
      token: `font-${font.name}`,
    };
  });

/** The faces that can be written on a part: the theme's own first, then common ones. */
export const fixedTypefaces = (
  fonts: ReadonlyArray<ThemeFontToken>,
  current: string | undefined,
): ReadonlyArray<Typeface> => {
  const own = current === undefined ? undefined : fixedStack(current);
  const written: ReadonlyArray<Typeface> =
    own === undefined || current === undefined
      ? []
      : [
          {
            key: current,
            label: fontFamilyName(own),
            family: fontFamilyName(own),
            stack: own,
            token: current,
          },
        ];
  const seen = new Set<string>();
  return [
    ...written,
    ...[...fonts.map(({ family }) => family), ...COMMON].flatMap((stack) => pinned(stack) ?? []),
  ].filter(({ family }) => {
    const name = family.toLowerCase();
    return seen.has(name) ? false : seen.add(name) !== undefined;
  });
};

/** What a reader sees where their mail app lacks a face: the next one in its stack that is named. */
export const standIn = (stack: string): string | undefined => {
  const [, ...rest] = stack.split(",").map((family) => fontFamilyName(family.trim()));
  const next = rest.find((family) => family !== "" && !GENERIC.test(family));
  if (next !== undefined) return next;
  const generic = rest.find((family) => GENERIC.test(family));
  if (generic === undefined) return undefined;
  return generic.includes("mono")
    ? "the app’s own monospace typeface"
    : /(?:^|-)serif$/.test(generic) && !generic.includes("sans")
      ? "the app’s own serif typeface"
      : "the app’s own sans-serif typeface";
};

/** The web fonts an email loads, under names of their own so they never restyle the page around. */
export const specimenFonts = (
  html: string,
): { readonly css: string; readonly families: ReadonlySet<string> } => {
  const families = new Set<string>();
  const rules = [...html.matchAll(/@font-face\s*\{([^{}<]*)\}/g)].flatMap(([, body = ""]) => {
    const family = /font-family:\s*([^;]+)/i.exec(body)?.[1];
    if (family === undefined) return [];
    const name = fontFamilyName(family.trim());
    families.add(name.toLowerCase());
    return [
      `@font-face{${body.replace(/font-family:\s*[^;]+/i, `font-family:"${specimenName(name)}"`)}}`,
    ];
  });
  return { css: [...new Set(rules)].join("\n"), families };
};

const specimenName = (family: string): string => `Email ${family.replaceAll(/["\\]/g, "")}`;

/** The stack a sample is set in: the face the email loads, when it loads one. */
export const specimenStack = (stack: string, loaded: ReadonlySet<string>): string => {
  const family = fontFamilyName(stack);
  return loaded.has(family.toLowerCase()) ? `"${specimenName(family)}", ${stack}` : stack;
};

const PROBE = "mmmmmmmmmmlliWQ@0Oo";

/**
 * Whether this device has a face, measured against two others that differ in width. Undefined where
 * the browser cannot measure text.
 */
export const hasFace = (family: string): boolean | undefined => {
  const context = document.createElement("canvas").getContext?.("2d") ?? null;
  if (context === null) return undefined;
  const width = (stack: string): number => {
    context.font = `72px ${stack}`;
    return context.measureText(PROBE).width;
  };
  return ["monospace", "serif", "sans-serif"].some(
    (fallback) => width(`"${family}", ${fallback}`) !== width(fallback),
  );
};
