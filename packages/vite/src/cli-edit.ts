import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { text as readAll } from "node:stream/consumers";

import { COMPILER } from "./build";
import {
  legacyNamed,
  matches,
  misconfigured,
  misused,
  printed,
  problem,
  reported,
  reportedWarning,
  unknownTemplate,
  type CommandInput,
  type ReportedFinding,
} from "./cli-findings";
import { readSourceEdit } from "./internal/source-edit";
import { UNSERVED } from "./local-assets";
import type { MessageChange } from "./message-diff";
import {
  editProject,
  loadProject,
  redoProjectEdit,
  undoProjectEdit,
  type ProjectEdit,
  type ProjectEditResult,
} from "./project";
import type { SenderImpact } from "./sender-impact";

// `sml edit` and `sml undo`: the edits the local editor makes, for a person at a terminal and for
// an agent. Both answer with every message the edit reaches and what each example says differently.

const side = (value: string | undefined): string =>
  value === undefined ? "nothing" : JSON.stringify(value);

export const changeText = ({ part, before, after }: MessageChange): string =>
  part === "appearance"
    ? "      appearance  the words, links and images are the same"
    : `      ${part}  ${side(before)} → ${side(after)}`;

/** What a message asks of its sender now, one line for each difference. */
const senderText = (sender: SenderImpact): readonly string[] => {
  if (sender.status === "unchanged") return [];
  if (sender.status === "unknown") return ["    sender input", `      ${sender.reason}`];
  return [
    "    sender input",
    ...sender.changes.map(
      ({ breaking, message }) => `      ${breaking ? "breaking" : "compatible"}  ${message}`,
    ),
  ];
};

const resultText = (result: Extract<ProjectEditResult, { readonly ok: true }>): string =>
  [
    `${result.written ? "Wrote" : "Would write"} ${result.file}`,
    ...(result.content === undefined ? [] : [result.content.trimEnd()]),
    ...result.templates.flatMap(({ id, after, examples, sender }) => [
      `  ${id}  ${after === undefined ? "does not compile" : `revision ${after.slice(0, 12)}`}`,
      ...(examples.length === 0 ? ["    every example renders the same"] : []),
      ...examples.flatMap(({ name, changes }) => [`    ${name}`, ...changes.map(changeText)]),
      ...senderText(sender),
    ]),
    ...(result.unaffected.length === 0 ? [] : [`  Not reached: ${result.unaffected.join(", ")}`]),
    ...(result.uncompared.length === 0
      ? []
      : [
          `  Not compared, because it does not compile: ${result.uncompared.map(({ id, entryPath }) => id ?? entryPath).join(", ")}`,
        ]),
    ...result.warnings.map((item) => printed(reportedWarning(item))),
  ].join("\n");

const answer = (
  { io, values }: Pick<CommandInput, "io" | "values">,
  result: ProjectEditResult,
): number => {
  const findings = result.ok
    ? result.warnings.map(reportedWarning)
    : result.diagnostics.map((item) => reported(item));
  if (values.json === true) {
    const { ok, ...body } = result.ok
      ? { ...result, warnings: undefined }
      : { ok: false, written: false, kind: result.kind, templates: [] };
    io.out(JSON.stringify({ ok, compiler: COMPILER, findings, ...body }, null, 2));
  } else if (result.ok) io.out(resultText(result));
  else io.err(findings.map(printed).join("\n"));
  return result.ok ? 0 : 1;
};

const PATCH_SHAPE = `A patch is { "template", "revision", "file", "replacements": [{ "start", "end", "before", "after" }] }, as sml inspect --json names them. "adds": [{ "file", "content" or "contentBase64" }] makes files with it.`;

const patchOf = (source: string): ProjectEdit | undefined => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- JSON.parse is the platform's JSON reader; its refusal becomes a finding.
  try {
    return readSourceEdit(JSON.parse(source));
  } catch {
    return undefined;
  }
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

/** What a command line that names no patch leaves out, or says twice. */
const unclear = (values: CommandInput["values"]): string | undefined => {
  const swaps = [values.replace, values.with, values["with-file"], values.file];
  if (values.keep !== undefined || values.as !== undefined)
    return !values.keep || !values.as || swaps.some((value) => value !== undefined)
      ? "Name the case to --keep and what to keep it --as, and nothing else."
      : undefined;
  if (values["with-file"] !== undefined) {
    if (values.replace !== undefined || values.with !== undefined)
      return "Give the text to --replace and what goes --with it, or a whole new --with-file.";
    return values.file === undefined
      ? "Name the image or font that --with-file replaces with --file."
      : undefined;
  }
  if (!values.replace)
    return "Give the text to --replace and what goes --with it, or a whole new --with-file.";
  return values.with === undefined
    ? 'Say what goes in its place: --with <text>, or --with "" to delete it.'
    : undefined;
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
    const stray = [
      values.replace,
      values.with,
      values["with-file"],
      values.file,
      values.revision,
      values.keep,
      values.as,
    ];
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
  const wrong = unclear(values);
  if (wrong !== undefined) return usage(wrong);

  const { catalog, files, diagnostics } = await loadProject({ root, assetBase: UNSERVED });
  if (misconfigured(diagnostics))
    return reported(diagnostics.find((item) => misconfigured([item]))!);
  const found = catalog.templates.filter((entry) => matches(name, entry));
  const [entry] = found;
  if (entry === undefined) {
    const broken = catalog.failures.find((item) => matches(name, { ...item, channels: [] }));
    const legacy = legacyNamed(name, catalog.templates, diagnostics);
    if (broken === undefined && legacy !== undefined) return reported(legacy);
    return broken === undefined
      ? unknownTemplate(name, catalog.templates)
      : problem(
          "edit-refused",
          `${name} does not compile, so an edit of it cannot be checked.`,
          `Edit ${broken.entryPath} yourself and run sml check ${name}.`,
        );
  }
  // The channels and languages of one message share its examples, so any of them can keep one.
  const shared =
    values.keep !== undefined &&
    found.every(({ entryPath }) => dirname(entryPath) === dirname(entry.entryPath));
  if (found.length > 1 && !shared)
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
  if (values.keep !== undefined && values.as !== undefined)
    return { template: entry.id, revision: guard, case: values.keep, name: values.as };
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
  if ("code" in wanted) {
    const code = misused(
      { command: "edit", json: input.values.json, io: input.io },
      wanted,
      printed(wanted),
    );
    // The command is fine when it is the project that has to be fixed first.
    return ["invalid-project-config", "legacy-tsx-template", "edit-refused"].includes(wanted.code)
      ? 1
      : code;
  }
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
