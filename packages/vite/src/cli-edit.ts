import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { text as readAll } from "node:stream/consumers";

import type { SourceReplacement } from "@samva/markup/edit";

import { COMPILER } from "./build";
import {
  matches,
  misused,
  printed,
  problem,
  reported,
  unknownTemplate,
  UNSERVED,
  type CommandInput,
  type ReportedFinding,
} from "./cli-findings";
import { isObject } from "./internal/guards";
import type { MessageChange } from "./message-diff";
import {
  editProject,
  loadProject,
  redoProjectEdit,
  undoProjectEdit,
  type ProjectEdit,
  type ProjectEditResult,
} from "./project";

// `sml edit` and `sml undo`: the edits the local editor makes, for a person at a terminal and for
// an agent. Both answer with every message the edit reaches and what each example says differently.

const side = (value: string | undefined): string =>
  value === undefined ? "nothing" : JSON.stringify(value);

export const changeText = ({ part, before, after }: MessageChange): string =>
  part === "appearance"
    ? "      appearance  the words, links and images are the same"
    : `      ${part}  ${side(before)} → ${side(after)}`;

const resultText = (result: Extract<ProjectEditResult, { readonly ok: true }>): string =>
  [
    `${result.written ? "Wrote" : "Would write"} ${result.file}`,
    ...result.templates.flatMap(({ id, after, examples }) => [
      `  ${id}  ${after === undefined ? "does not compile" : `revision ${after.slice(0, 12)}`}`,
      ...(examples.length === 0 ? ["    every example renders the same"] : []),
      ...examples.flatMap(({ name, changes }) => [`    ${name}`, ...changes.map(changeText)]),
    ]),
    ...(result.unaffected.length === 0 ? [] : [`  Not reached: ${result.unaffected.join(", ")}`]),
  ].join("\n");

const answer = (
  { io, values }: Pick<CommandInput, "io" | "values">,
  result: ProjectEditResult,
): number => {
  const findings = result.ok ? [] : result.diagnostics.map((item) => reported(item));
  if (values.json === true) {
    const { ok, ...body } = result.ok
      ? result
      : { ok: false, written: false, kind: result.kind, templates: [] };
    io.out(JSON.stringify({ ok, compiler: COMPILER, findings, ...body }, null, 2));
  } else if (result.ok) io.out(resultText(result));
  else io.err(findings.map(printed).join("\n"));
  return result.ok ? 0 : 1;
};

const PATCH_SHAPE = `A patch is { "template", "revision", "file", "replacements": [{ "start", "end", "before", "after" }] }, as sml inspect --json names them.`;

const isReplacement = (value: unknown): value is SourceReplacement =>
  isObject(value) &&
  Number.isInteger(value["start"]) &&
  Number.isInteger(value["end"]) &&
  typeof value["before"] === "string" &&
  typeof value["after"] === "string";

const patchOf = (source: string): ProjectEdit | undefined => {
  let patch: unknown;
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- JSON.parse is the platform's JSON reader; its refusal becomes a finding.
  try {
    patch = JSON.parse(source);
  } catch {
    return undefined;
  }
  if (!isObject(patch)) return undefined;
  const { template, revision, file, replacements } = patch;
  return typeof template === "string" &&
    typeof revision === "string" &&
    typeof file === "string" &&
    Array.isArray(replacements) &&
    replacements.length > 0 &&
    replacements.every(isReplacement)
    ? { template, revision, file, replacements }
    : undefined;
};

/** The one place `before` stands in a file, or why there is not exactly one. */
const locate = (source: string, before: string, file: string): number | ReportedFinding => {
  const start = source.indexOf(before);
  if (before === "" || start === -1)
    return problem(
      "text-not-found",
      `${file} does not hold ${JSON.stringify(before)}.`,
      "Give the text exactly as it is written, or name another file with --file. sml inspect shows where each part is written.",
    );
  if (source.includes(before, start + 1))
    return problem(
      "text-ambiguous",
      `${file} holds ${JSON.stringify(before)} more than once.`,
      "Give more of the text around it, or send exact offsets with --patch.",
    );
  return start;
};

/** The edit a command line describes. */
const requested = async ({
  root,
  names,
  values,
}: CommandInput): Promise<ProjectEdit | ReportedFinding> => {
  const usage = (message: string): ReportedFinding =>
    problem(
      "invalid-arguments",
      message,
      "Run sml edit <template> --replace <text> --with <text>, or sml edit --patch <file>.",
    );
  if (values.patch !== undefined) {
    const stray = [values.replace, values.with, values["with-file"], values.file, values.revision];
    if (names.length > 0 || stray.some((value) => value !== undefined))
      return usage("A patch names its own template, revision, file and text.");
    const source =
      values.patch === "-"
        ? await readAll(process.stdin)
        : await readFile(resolve(root, values.patch), "utf8").catch(() => undefined);
    if (source === undefined) return usage(`There is no file at ${values.patch}.`);
    return patchOf(source) ?? problem("invalid-patch", "That is not a patch.", PATCH_SHAPE);
  }
  const [name] = names;
  if (name === undefined || names.length > 1) return usage("Name one template.");
  const swapsFile = values["with-file"] !== undefined;
  if (swapsFile ? values.replace !== undefined || values.with !== undefined : !values.replace)
    return usage("Give the text to --replace and what goes --with it, or a whole new --with-file.");
  if (!swapsFile && values.with === undefined)
    return usage('Say what goes in its place: --with <text>, or --with "" to delete it.');
  if (swapsFile && values.file === undefined)
    return usage("Name the image or font that --with-file replaces with --file.");

  const { catalog, files } = await loadProject({ root, assetBase: UNSERVED });
  const found = catalog.templates.filter((entry) => matches(name, entry));
  const [entry] = found;
  if (entry === undefined) {
    const broken = catalog.failures.find((item) => matches(name, { ...item, channels: [] }));
    return broken === undefined
      ? unknownTemplate(name, catalog.templates)
      : problem(
          "edit-refused",
          `${name} does not compile, so an edit of it cannot be checked.`,
          `Edit ${broken.entryPath} yourself and run sml check ${name}.`,
        );
  }
  if (found.length > 1)
    return problem(
      "ambiguous-template",
      `${name} names ${found.length} templates.`,
      `Name one: ${found.map(({ id }) => id).join(", ")}.`,
    );
  const revision = entry.trace?.revision ?? "";
  // A shortened revision is enough to say which one was read; editProject compares the whole.
  const asked = values.revision;
  const guard =
    asked !== undefined && (asked.length < 8 || !revision.startsWith(asked)) ? asked : revision;
  const file = values.file ?? entry.entryPath;
  const target = { template: entry.id, revision: guard, file };
  if (values["with-file"] !== undefined) {
    const content = await readFile(resolve(root, values["with-file"])).catch(() => undefined);
    return content === undefined
      ? usage(`There is no file at ${values["with-file"]}.`)
      : { ...target, content };
  }
  const source = files[file];
  const before = values.replace ?? "";
  // A stale revision or a file the template does not read is editProject's to refuse.
  if (typeof source !== "string" || entry.trace?.files.includes(file) !== true)
    return { ...target, replacements: [] };
  if (guard !== revision) return { ...target, replacements: [] };
  const start = locate(source, before, file);
  return typeof start === "number"
    ? {
        ...target,
        replacements: [{ start, end: start + before.length, before, after: values.with ?? "" }],
      }
    : start;
};

export const edit = async (input: CommandInput): Promise<number> => {
  const wanted = await requested(input);
  if ("code" in wanted)
    return misused(
      { command: "edit", json: input.values.json, io: input.io },
      wanted,
      printed(wanted),
    );
  return answer(
    input,
    await editProject({ root: input.root }, wanted, { dryRun: input.values["dry-run"] === true }),
  );
};

export const undo = async (input: CommandInput): Promise<number> => {
  const { names, root, values, io } = input;
  if (names.length > 0)
    return misused(
      { command: "undo", json: values.json, io },
      problem(
        "invalid-arguments",
        "sml undo takes back the last edit, whichever message it was made in.",
        "Run sml undo --dry-run to see what that is.",
      ),
    );
  const go = values.redo === true ? redoProjectEdit : undoProjectEdit;
  return answer(input, await go({ root }, { dryRun: values["dry-run"] === true }));
};
