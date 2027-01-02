import type { DesignDensity, DesignRequest } from "@samva/editor/host";
import {
  readStructure,
  type DesignOperation,
  type DesignSection,
  type SectionRole,
} from "@samva/markup/edit";

/**
 * Three layouts a host could offer for any message. Each reads what the message is made of and
 * answers with the changes that lay it out, so a message it does not suit gets none.
 */
export interface DesignRecipe {
  readonly id: string;
  readonly version: string;
  readonly name: string;
  readonly summary: string;
  readonly changes: ReadonlyArray<string>;
  readonly operations: ReadonlyArray<DesignOperation>;
}

const SPACE: Readonly<Record<DesignDensity, number>> = { airy: 32, compact: 12, bold: 24 };

const style = (
  { target }: DesignSection,
  set: Extract<DesignOperation, { op: "style" }>["set"],
  scope: "base" | "phone" = "base",
): DesignOperation => ({ op: "style", target, scope, set });

export const designRecipes = (
  files: Readonly<Record<string, string>>,
  file: string,
  { keep, density }: Pick<DesignRequest, "keep" | "density">,
): ReadonlyArray<DesignRecipe> => {
  const sections = readStructure(files[file] ?? "", file, files)?.body ?? [];
  const first = (role: SectionRole) => sections.find((section) => section.role === role);
  const headline = first("headline");
  const artwork = first("artwork");
  const text = first("text");
  if (headline === undefined) return [];

  const roomy = (align: "left" | "center"): ReadonlyArray<DesignOperation> =>
    sections
      .filter(({ opaque, role }) => opaque === undefined && role !== "artwork")
      .map((section) =>
        style(section, {
          align,
          ...(density === undefined ? {} : { below: SPACE[density] }),
        }),
      );
  const loud = density === "bold" && !keep.style ? [style(headline, { fontSize: 56 })] : [];

  const letter: DesignRecipe = {
    id: "letter",
    version: "1",
    name: "Letter",
    summary: "Words first, set to the left",
    changes: [
      "Words set to the left",
      ...(artwork === undefined ? [] : ["Artwork after the text"]),
    ],
    operations: [
      ...roomy("left"),
      ...loud,
      ...(artwork === undefined || text === undefined
        ? []
        : [
            {
              op: "move" as const,
              target: artwork.target,
              beside: text.target,
              side: "after" as const,
            },
          ]),
    ],
  };
  const postcard: ReadonlyArray<DesignRecipe> =
    artwork === undefined || text === undefined
      ? []
      : [
          {
            id: "postcard",
            version: "1",
            name: "Postcard",
            summary: "Artwork beside the words",
            changes: ["Artwork beside the text", "One column on a phone"],
            operations: [
              ...roomy("left"),
              ...loud,
              style(text, { above: 0 }),
              { op: "columns", targets: [artwork.target, text.target], ratio: 50 },
            ],
          },
        ];
  const poster: DesignRecipe = {
    id: "poster",
    version: "1",
    name: "Poster",
    summary: "One large headline to open on",
    changes: ["Headline in a solid band", "Words centred"],
    operations: [
      ...roomy("center"),
      style(headline, {
        surface: "solid",
        padding: 32,
        inset: 24,
        ...(keep.style ? {} : { fontSize: 56, radius: 0 }),
      }),
      style(headline, { padding: 24, ...(keep.style ? {} : { fontSize: 36 }) }, "phone"),
    ],
  };
  return [letter, ...postcard, poster];
};
