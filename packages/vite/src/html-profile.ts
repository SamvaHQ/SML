import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { readHtmlEntry, type HtmlEntry } from "@samva/markup/compiler";
import type { TemplateDiagnostic } from "@samva/markup/diagnostics";

import { finding } from "./compile";
import { isObject } from "./internal/guards";
import { PROJECT_CONFIG, type ProjectFiles } from "./layout";

// A project opts into HTML authoring with `sml.json` at its root. Without that file the project is
// read as TSX, whatever its folders hold, so an existing project never changes profile by accident.

export interface HtmlProfile {
  /** Template ids pinned to an entry's path; every other entry takes the id its path implies. */
  readonly ids: Readonly<Record<string, string>>;
}

export type ProjectProfile =
  | { readonly kind: "tsx" }
  | { readonly kind: "html"; readonly profile: HtmlProfile }
  | { readonly kind: "invalid"; readonly diagnostics: readonly TemplateDiagnostic[] };

const invalid = (message: string, fix: string): ProjectProfile => ({
  kind: "invalid",
  diagnostics: [
    {
      ...finding("invalid-project-config", "error", `${PROJECT_CONFIG} ${message}`, {
        origins: [{ fileName: PROJECT_CONFIG, lineNumber: 1, columnNumber: 1 }],
      }),
      fix,
    },
  ],
});

const EXAMPLE = `Write { "profile": "html" }, with an optional "ids" object from entry paths to template ids.`;

export const readProjectProfile = async (root: string): Promise<ProjectProfile> => {
  const source = await readFile(join(root, PROJECT_CONFIG), "utf8").catch(() => undefined);
  if (source === undefined) return { kind: "tsx" };
  let config: unknown;
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- JSON.parse is the platform's JSON reader; its refusal becomes a finding.
  try {
    config = JSON.parse(source);
  } catch (error) {
    return invalid(`is not JSON: ${String(error).replace(/^SyntaxError: /, "")}.`, EXAMPLE);
  }
  if (!isObject(config)) return invalid("does not hold an object.", EXAMPLE);
  if (config["profile"] !== "html")
    return invalid(`names no profile this version of @samva/vite reads.`, EXAMPLE);
  const unknown = Object.keys(config).filter((key) => key !== "profile" && key !== "ids");
  if (unknown.length > 0)
    return invalid(
      `has settings nothing reads: ${unknown.join(", ")}.`,
      `Remove them. The settings are "profile" and "ids".`,
    );
  const ids = config["ids"] ?? {};
  if (!isObject(ids)) return invalid(`has an "ids" setting that is not an object.`, EXAMPLE);
  const pinned: Record<string, string> = {};
  for (const [path, id] of Object.entries(ids)) {
    if (typeof id !== "string")
      return invalid(`pins ${path} to something other than a string.`, EXAMPLE);
    pinned[path] = id;
  }
  return { kind: "html", profile: { ids: pinned } };
};

/** The message family and channel of an entry, and the id it is published under. */
export interface IdentifiedEntry extends HtmlEntry {
  /** Whether `sml.json` names the id instead of the path. */
  readonly pinned: boolean;
}

/** Name each entry by its pin, or else by its path from the templates directory that holds it. */
export const identifyEntries = (
  paths: readonly string[],
  directories: readonly string[],
  { ids }: HtmlProfile,
): readonly IdentifiedEntry[] =>
  paths.flatMap((path) => {
    const directory = directories.find((candidate) => path.startsWith(`${candidate}/`));
    const entry = readHtmlEntry(path, directory);
    if (entry === undefined) return [];
    const pin = Object.hasOwn(ids, path) ? ids[path] : undefined;
    return [{ ...entry, id: pin ?? entry.id, pinned: pin !== undefined }];
  });

/** A pin whose file is gone. Dropping it silently would publish the moved file as a new template. */
export const strayPins = (
  entries: readonly IdentifiedEntry[],
  { ids }: HtmlProfile,
  files: ProjectFiles,
): readonly TemplateDiagnostic[] => {
  const source = files[PROJECT_CONFIG];
  const known = new Set(entries.map((entry) => entry.path));
  return Object.entries(ids).flatMap(([path, id]) => {
    if (known.has(path)) return [];
    const start =
      typeof source === "string" ? Math.max(0, source.indexOf(JSON.stringify(path))) : 0;
    const before = typeof source === "string" ? source.slice(0, start).split("\n") : [""];
    return [
      {
        ...finding(
          "unmatched-template-id",
          "error",
          `${PROJECT_CONFIG} gives the id ${JSON.stringify(id)} to ${path}, and the project has no such message.`,
          {
            origins: [
              {
                fileName: PROJECT_CONFIG,
                lineNumber: before.length,
                columnNumber: (before.at(-1)?.length ?? 0) + 1,
              },
            ],
          },
        ),
        fix: "If the file moved, put its new path here so the published template keeps its id. If it was deleted, remove the line.",
      },
    ];
  });
};
