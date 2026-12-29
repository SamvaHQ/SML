import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";

import { isAssetPath } from "@samva/markup/brand";
import { introducedErrors, TEMPLATE_NAME_PATTERN } from "@samva/markup/compiler";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";
import type { SourceReplacement } from "@samva/markup/edit";

import {
  compileProject,
  emailCompatibility,
  finding,
  renderChannelFixture,
  renderEmailFixtures,
  type CompiledEntry,
  type CompiledProject,
  type CompileProjectInput,
  type TemplateChannel,
} from "./compile";
import { caseFromId } from "./input-cases";
import {
  digestOf,
  journalContent,
  noteEdit,
  noteStep,
  readJournal,
  type JournalEntry,
} from "./internal/edit-journal";
import { contentTypeOf, isOtherKind } from "./internal/file-kind";
import { EDIT_LOCK_BUSY, withProjectWriter, type ProjectWriter } from "./internal/project-writer";
import type { ProjectFiles } from "./layout";
import { projectRoot, readProject, type ProjectOptions } from "./load";
import { compileBase } from "./local-assets";
import {
  addressedImages,
  compareContent,
  exampleContent,
  nameImages,
  type MessageChange,
} from "./message-diff";
import { familyOf, repeatedKey, rowKeysOf } from "./row-keys";
import {
  senderImpact,
  senderWarnings,
  type SenderImpact,
  type SenderWarning,
} from "./sender-impact";
import { withReplacements } from "./sender-repair";

// Edits of an HTML project that a tool makes for someone: bound to the revision they were read
// from, checked by compiling the whole project with them, described by what each message says
// afterwards, and undone from the bytes they replaced.

interface EditTarget {
  /** The template the edit was read from, and the `trace.revision` it had then. */
  readonly template: string;
  readonly revision: string;
  /** A file that template reads, project-relative. */
  readonly file: string;
}

/** Exact replacements in one text file: markup, a theme, an example or a language's strings. */
export interface SourceEdit extends EditTarget {
  /** Offsets into the file as it was at that revision, each with the text it replaces. */
  readonly replacements: readonly SourceReplacement[];
}

/** New bytes for one image or font the template reads. */
export interface FileEdit extends EditTarget {
  readonly content: Uint8Array;
}

/** A new example of a message, holding the input of a generated case. It never replaces a file. */
export interface ExampleEdit extends Omit<EditTarget, "file"> {
  /** The case's id, as `sml check --examples` lists it. */
  readonly case: string;
  /** What the example is called: its file name, without `.json`. */
  readonly name: string;
}

/** An edit of one file of an HTML project, bound to what its author was looking at. */
export type ProjectEdit = SourceEdit | FileEdit | ExampleEdit;

/** What one example of a message says differently. */
export interface EditedExample {
  readonly name: string;
  readonly changes: readonly MessageChange[];
}

/** A template or newsletter issue that reads an edited file, before and after the edit. */
export interface EditedTemplate {
  readonly id: string;
  readonly entryPath: string;
  readonly family?: string | undefined;
  readonly channel: TemplateChannel;
  readonly locale?: string | undefined;
  /** Its revisions; for a TSX template, a digest of what it compiles to. None where it does not compile. */
  readonly before?: string | undefined;
  readonly after?: string | undefined;
  /** The examples that come out differently; the others render the same bytes. */
  readonly examples: readonly EditedExample[];
  /**
   * What it asks of the code that sends it that it did not before. Examples that come out the same
   * do not answer this: each of them can hold a field that only now has to be sent.
   */
  readonly sender: SenderImpact;
}

/** A warning about one message, with the edit that repairs it when one was found and checked. */
export interface EditWarning extends SenderWarning {
  /**
   * What `repair` changes in the files as this call leaves them. After a dry run it makes the edit
   * and the repair together. Absent when that is no change, or is one of another file.
   */
  readonly patch?: SourceEdit | undefined;
}

/** An entry that compiles neither before nor after an edit. */
export interface UncomparedEntry {
  readonly id?: string | undefined;
  readonly entryPath: string;
}

export type ProjectEditResult =
  | {
      readonly ok: true;
      /** False for a dry run, which describes the edit and leaves the files alone. */
      readonly written: boolean;
      readonly file: string;
      /** Every template or issue whose revision the edit moves. */
      readonly templates: readonly EditedTemplate[];
      /** The ids of the templates and issues it does not reach. */
      readonly unaffected: readonly string[];
      /** The entries nothing can be said about, because they compile neither before nor after. */
      readonly uncompared: readonly UncomparedEntry[];
      /** What a sender has to change before it can send what the edit makes of a message. */
      readonly warnings: readonly EditWarning[];
      /** The text of an example the edit adds. */
      readonly content?: string | undefined;
    }
  | {
      readonly ok: false;
      /**
       * `stale`: the files are not the ones the edit was read from, so read them again.
       * `refused`: the edit would break a template, or names something it cannot change.
       */
      readonly kind: "stale" | "refused";
      readonly diagnostics: readonly EmailDiagnostic[];
    };

export interface EditOptions {
  /** Check and describe the edit without writing it. */
  readonly dryRun?: boolean | undefined;
  /** Who is typing. Quick edits of one file under one name are one step to undo. */
  readonly burst?: string | undefined;
}

export interface StepOptions extends EditOptions {
  /** The `id` of the step to take, from `editHistory`; without it, whichever is next. */
  readonly step?: string | undefined;
}

type Refusal = Extract<ProjectEditResult, { readonly ok: false }>;

const refusal = (
  file: string | undefined,
  kind: "stale" | "refused",
  message: string,
): Refusal => ({
  ok: false,
  kind,
  diagnostics: [
    finding(kind === "stale" ? "stale-edit" : "edit-refused", "error", message, {
      origins: file === undefined ? [] : [{ fileName: file, lineNumber: 1, columnNumber: 1 }],
    }),
  ],
});

const revisionOf = (entry: CompiledEntry): string =>
  entry.trace?.revision ?? digestOf(JSON.stringify([entry.compiled, entry.fixtures]));

/** Only an HTML template can start an edit, but shared files also reach newsletter issues. */
const messagesOf = (project: CompiledProject): readonly CompiledEntry[] => [
  ...project.templates,
  ...project.issues,
];

/** An issue slug can also be a template id. */
const byPath = (project: CompiledProject) =>
  new Map(messagesOf(project).map((entry) => [entry.entryPath, entry]));

const errorsIn = (project: CompiledProject): readonly EmailDiagnostic[] => [
  ...project.failures.flatMap((entry) => entry.diagnostics),
  ...messagesOf(project).flatMap((entry) => [
    ...entry.diagnostics,
    ...Object.values(entry.fixtureDiagnostics ?? {}).flat(),
  ]),
];

/** What goes wrong only once an entry's examples render, and in the clients they are sent to. */
const errorsShown = (entry: CompiledEntry): readonly EmailDiagnostic[] => {
  const known = new Set(Object.values(entry.fixtureDiagnostics ?? {}).flat());
  const rendered = entry.channels.flatMap((channel) => {
    if (channel === "email") {
      const examples = renderEmailFixtures(entry);
      return [
        ...examples.flatMap((example) => example.diagnostics),
        ...emailCompatibility(entry, examples),
      ];
    }
    return Object.keys(entry.fixtures).flatMap((name) => {
      const result = renderChannelFixture(entry, channel, name);
      return result.ok ? [] : result.diagnostics;
    });
  });
  return rendered.filter((item) => item.severity === "error" && !known.has(item));
};

/**
 * The errors an edit brings to the examples of the templates it reaches. A finding of the same
 * kind that was there before, such as a contrast that is now better but still too low, is no new one.
 */
const introducedInExamples = (
  before: CompiledProject,
  after: CompiledProject,
): readonly EmailDiagnostic[] => {
  const previous = byPath(before);
  return messagesOf(after).flatMap((now) => {
    const old = previous.get(now.entryPath);
    if (old !== undefined && revisionOf(old) === revisionOf(now)) return [];
    const errors = errorsShown(now);
    if (errors.length === 0) return [];
    const known = old === undefined ? [] : errorsShown(old);
    const count = (items: readonly EmailDiagnostic[], code: string): number =>
      items.filter((item) => item.code === code).length;
    return introducedErrors(known, errors).filter(
      ({ code }) => count(errors, code) > count(known, code),
    );
  });
};

/** The first of these files that no longer holds the bytes the project was read with. */
const changedFile = async (
  root: string,
  files: ProjectFiles,
  paths: readonly string[],
): Promise<string | undefined> => {
  const changed = await Promise.all(
    paths.map(async (path) => {
      const known = files[path];
      const disk = await readFile(join(root, path)).catch(() => undefined);
      return known === undefined || disk === undefined || !Buffer.from(known).equals(disk);
    }),
  );
  return paths.find((_, index) => changed[index]);
};

/** The file with the edit in it, or why it cannot be made. */
const edited = (
  edit: SourceEdit | FileEdit,
  source: string | Uint8Array,
): { readonly next: string | Uint8Array } | Refusal => {
  if ("content" in edit) {
    if (typeof source === "string" || !isAssetPath(edit.file))
      return refusal(edit.file, "refused", `${edit.file} is text. Edit it with replacements.`);
    if (isOtherKind(edit.file, edit.content))
      return refusal(
        edit.file,
        "refused",
        `The new file is not ${contentTypeOf(edit.file)}, which its name says it is. Convert it, or add it under another name and change the source that names it.`,
      );
    return { next: edit.content };
  }
  if (typeof source !== "string")
    return refusal(edit.file, "refused", `${edit.file} is not text. Replace the whole file.`);
  let next = "";
  let cursor = 0;
  for (const item of edit.replacements.toSorted((left, right) => left.start - right.start)) {
    if (item.start < cursor || item.end < item.start || item.end > source.length)
      return refusal(edit.file, "refused", "The replacements overlap or leave the file.");
    if (source.slice(item.start, item.end) !== item.before)
      return refusal(
        edit.file,
        "stale",
        `${edit.file} holds other text at ${item.start}–${item.end} than this edit replaces. Read the source again.`,
      );
    next += source.slice(cursor, item.start) + item.after;
    cursor = item.end;
  }
  return { next: next + source.slice(cursor) };
};

/** The project with one file changed, or without it when there is no content. */
const withFile = (
  input: CompileProjectInput,
  file: string,
  content: string | Uint8Array | undefined,
): CompileProjectInput => {
  const { [file]: _, ...others } = input.files;
  return {
    ...input,
    files: content === undefined ? others : { ...input.files, [file]: content },
    ...(input.theme?.path === file && typeof content === "string"
      ? { theme: { ...input.theme, css: content } }
      : {}),
  };
};

/** One file an edit writes. `source` is absent for a file it makes. */
interface FileChange {
  readonly file: string;
  readonly source?: string | Uint8Array | undefined;
  readonly next: string | Uint8Array;
}

/** The example a case would make, in the message's own folder. */
const newExample = (
  edit: ExampleEdit,
  entry: CompiledEntry,
  { templates }: CompiledProject,
  files: ProjectFiles,
): FileChange | Refusal => {
  if (!TEMPLATE_NAME_PATTERN.test(edit.name))
    return refusal(
      undefined,
      "refused",
      "An example’s name has letters, digits, dots, dashes and underscores, and starts with a letter, a digit or an underscore.",
    );
  const file = posix.join(posix.dirname(entry.entryPath), "examples", `${edit.name}.json`);
  // Two names that differ in case alone are one file on many disks.
  const taken = Object.keys(files).find((path) => path.toLowerCase() === file.toLowerCase());
  if (taken !== undefined)
    return refusal(taken, "refused", `${taken} is there already. Give the example another name.`);
  const family = familyOf(entry, templates);
  const made = caseFromId(entry, edit.case, undefined, family);
  if (!made.ok) return refusal(undefined, made.kind === "stale" ? "stale" : "refused", made.reason);
  const key = repeatedKey(rowKeysOf(family), entry.fixtures[made.case.example], made.input);
  return key === undefined
    ? { file, next: `${JSON.stringify(made.input, null, 2)}\n` }
    : refusal(
        undefined,
        "stale",
        `Two rows of that case have the same ${key}, which tells rows apart now. Run sml check to make its cases again.`,
      );
};

const changeOf = (
  edit: ProjectEdit,
  entry: CompiledEntry,
  project: CompiledProject,
  files: ProjectFiles,
): FileChange | Refusal => {
  if ("case" in edit) return newExample(edit, entry, project, files);
  const { file } = edit;
  const source = files[file];
  if (source === undefined || entry.trace?.files.includes(file) !== true)
    return refusal(file, "refused", `${edit.template} reads no file ${file}.`);
  const change = edited(edit, source);
  return "next" in change ? { file, source, next: change.next } : change;
};

const sourceIn = ({ files }: CompileProjectInput, path: string): string => {
  const file = files[path];
  return typeof file === "string" ? file : "";
};

type Description = Pick<
  Extract<ProjectEditResult, { readonly ok: true }>,
  "templates" | "unaffected" | "uncompared" | "warnings"
>;

/** A project as it was read, or as one file of it would make it, and what it compiles to. */
interface Side {
  readonly input: CompileProjectInput;
  readonly project: CompiledProject;
}

/** The one replacement that makes a text another, or none when they are the same. */
const difference = (before: string, after: string): readonly SourceReplacement[] => {
  if (before === after) return [];
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start += 1;
  let tail = 0;
  while (tail < shorter - start && before.at(-1 - tail) === after.at(-1 - tail)) tail += 1;
  const end = before.length - tail;
  return [
    {
      start,
      end,
      before: before.slice(start, end),
      after: after.slice(start, after.length - tail),
    },
  ];
};

/** The repair of a warning as an edit of what is on disk: the old text, or the new once written. */
const patched = ({ repair, ...warning }: SenderWarning, disk: Side, after: Side): EditWarning => {
  if (repair === undefined) return warning;
  const [there, wanted] = [disk.input.files[repair.file], after.input.files[repair.file]];
  const target = byPath(disk.project).get(warning.entryPath)?.trace;
  const others = Object.keys(after.input.files).some(
    (path) => path !== repair.file && after.input.files[path] !== disk.input.files[path],
  );
  const replacements =
    typeof there !== "string" || typeof wanted !== "string" || others
      ? []
      : there === wanted
        ? repair.replacements
        : difference(there, withReplacements(wanted, repair.replacements));
  return {
    ...warning,
    repair,
    ...(replacements.length === 0 || target === undefined
      ? {}
      : {
          patch: {
            template: warning.template,
            revision: target.revision,
            file: repair.file,
            replacements,
          },
        }),
  };
};

/** What every message says, and asks of its sender, before and after one file changes. */
const describe = async (
  from: Side,
  to: Side,
  written: boolean,
  assetBase: string,
): Promise<Description> => {
  const { project: before } = from;
  const { project: after } = to;
  const previous = byPath(before);
  const current = byPath(after);
  const paths = [...new Set([...previous.keys(), ...current.keys()])].toSorted();
  const templates: EditedTemplate[] = [];
  const unaffected: string[] = [];
  const warnings: EditWarning[] = [];
  const failed = (project: CompiledProject, path: string) =>
    project.failures.find(({ entryPath }) => entryPath === path);
  // oxlint-disable no-await-in-loop -- Contracts are digested in memory; one at a time keeps the report in path order.
  for (const path of paths) {
    const old = previous.get(path);
    const now = current.get(path);
    const entry = now ?? old;
    if (entry === undefined) continue;
    const [was, is] = [old && revisionOf(old), now && revisionOf(now)];
    if (was === is) {
      unaffected.push(entry.id);
      continue;
    }
    const channel = entry.channels[0] ?? "email";
    const names = new Set([
      ...Object.keys(old?.fixtures ?? {}),
      ...Object.keys(now?.fixtures ?? {}),
    ]);
    const images = addressedImages(
      [...(old?.assets ?? []), ...(now?.assets ?? [])],
      compileBase(assetBase),
    );
    const sender = await senderImpact(old ?? failed(before, path), now ?? failed(after, path));
    if (old !== undefined && now !== undefined) {
      const found = await senderWarnings(
        { entry: old, source: sourceIn(from.input, path) },
        { entry: now, input: to.input },
        sender,
      );
      warnings.push(...found.map((item) => patched(item, written ? to : from, to)));
    }
    const empty = { text: "", links: [], images: [], digest: "" };
    templates.push({
      id: entry.id,
      entryPath: path,
      ...(entry.family === undefined ? {} : { family: entry.family }),
      channel,
      ...(entry.locale === undefined ? {} : { locale: entry.locale }),
      ...(was === undefined ? {} : { before: was }),
      ...(is === undefined ? {} : { after: is }),
      examples: [...names].flatMap((name) => {
        const left = old === undefined ? undefined : exampleContent(old, channel, name);
        const right = now === undefined ? undefined : exampleContent(now, channel, name);
        const changes = nameImages(compareContent(left ?? empty, right ?? empty), images);
        return changes.length === 0 ? [] : [{ name, changes }];
      }),
      sender,
    });
  }
  // oxlint-enable no-await-in-loop
  const uncompared = after.failures.flatMap(({ id, entryPath }) =>
    failed(before, entryPath) === undefined
      ? []
      : [{ ...(id === undefined ? {} : { id }), entryPath }],
  );
  return { templates, unaffected, uncompared, warnings };
};

const LOCAL_ASSETS = "/assets";

/** Where images are served from is no part of a revision, so an edit needs no base to be checked. */
const checked = (options: ProjectOptions): ProjectOptions => ({
  ...options,
  assetBase: compileBase(options.assetBase ?? LOCAL_ASSETS),
});

const applyEdit = async (
  options: ProjectOptions,
  edit: ProjectEdit,
  writer: ProjectWriter | undefined,
  burst?: string,
): Promise<ProjectEditResult> => {
  const refuse = (kind: "stale" | "refused", message: string): Refusal =>
    refusal("file" in edit ? edit.file : undefined, kind, message);
  const { input, root } = await readProject(checked(options), undefined);
  const before = await compileProject(input);
  const target = before.templates.find((entry) => entry.id === edit.template);
  if (target?.trace === undefined)
    return refuse(
      "refused",
      `${JSON.stringify(edit.template)} is not a compiled template of an HTML project here.`,
    );
  if (target.trace.revision !== edit.revision)
    return refuse(
      "stale",
      `${edit.template} is at revision ${target.trace.revision}, and this edit was read from ${edit.revision}. Read the source again.`,
    );
  const change = changeOf(edit, target, before, input.files);
  if ("ok" in change) return change;
  const { file, source, next: content } = change;
  const next = withFile(input, file, content);
  const after = await compileProject(next);
  const introduced = [
    ...introducedErrors(errorsIn(before), errorsIn(after)),
    ...introducedInExamples(before, after),
  ];
  if (introduced.length > 0) return { ok: false, kind: "refused", diagnostics: introduced };
  const moved = await changedFile(root, input.files, target.trace.files);
  if (moved !== undefined)
    return refuse("stale", `${moved} changed while the edit was checked. Read it again.`);
  if (writer !== undefined) {
    const path = join(root, file);
    const done =
      source === undefined
        ? await writer.create(path, content)
        : await writer.replace(path, source, content);
    if (!done) return refuse("stale", `${file} changed while the edit was checked. Read it again.`);
    await noteEdit(root, { file, before: source, after: content, burst });
  }
  return {
    ok: true,
    written: writer !== undefined,
    file,
    ...(source === undefined && typeof content === "string" ? { content } : {}),
    ...(await describe(
      { input, project: before },
      { input: next, project: after },
      writer !== undefined,
      options.assetBase ?? LOCAL_ASSETS,
    )),
  };
};

/**
 * Write one edit to disk, after proving it is still about the file its author saw and leaves every
 * template of the project compiling as well as it did. Nothing is written otherwise, nor for a
 * dry run, whose result says what the edit would do.
 *
 * Edits of one project root, and the local editor's saves, run one after another even from
 * different processes, so of two edits read from the same revision the second is `stale`. Another
 * program writing the same file takes no part in that: a change it makes before the final
 * comparison is `stale` too, and one it makes in the instant after is overwritten.
 */
export const editProject = async (
  options: ProjectOptions,
  edit: ProjectEdit,
  { dryRun = false, burst }: EditOptions = {},
): Promise<ProjectEditResult> => {
  if (dryRun) return applyEdit(options, edit, undefined);
  const done = await withProjectWriter(projectRoot(options), (writer) =>
    applyEdit(options, edit, writer, burst),
  );
  return done?.value ?? refusal("file" in edit ? edit.file : undefined, "refused", EDIT_LOCK_BUSY);
};

/** The next step back and forward, for a host that offers them. */
export interface EditHistory {
  readonly undo?: JournalEntry | undefined;
  readonly redo?: JournalEntry | undefined;
}

/** What `undoProjectEdit` and `redoProjectEdit` would act on now. */
export const editHistory = async (options: Pick<ProjectOptions, "root">): Promise<EditHistory> => {
  const { entries, applied } = await readJournal(projectRoot(options));
  return { undo: entries[applied - 1], redo: entries[applied] };
};

const step = async (
  options: ProjectOptions,
  direction: "undo" | "redo",
  wanted: string | undefined,
  writer: ProjectWriter | undefined,
): Promise<ProjectEditResult> => {
  const root = projectRoot(options);
  const entry = (await editHistory(options))[direction];
  if (entry === undefined)
    return refusal(undefined, "refused", `There is no edit to ${direction} in this project.`);
  if (wanted !== undefined && entry.id !== wanted)
    return refusal(
      entry.file,
      "stale",
      `Another edit was made since. The next one to ${direction} is now in ${entry.file}.`,
    );
  const { file } = entry;
  const path = join(root, file);
  const back = direction === "undo";
  // A step over a new example is between the file and no file at all.
  const [from, to] = back
    ? [entry.after, entry.created === true ? undefined : entry.before]
    : [entry.created === true ? undefined : entry.before, entry.after];
  const [disk, kept] = await Promise.all([
    readFile(path).catch(() => undefined),
    to === undefined ? undefined : journalContent(root, to),
  ]);
  if (to !== undefined && kept === undefined)
    return refusal(file, "refused", `The other side of that edit is no longer kept.`);
  if ((disk === undefined ? undefined : digestOf(disk)) !== from)
    return refusal(
      file,
      "stale",
      `${file} changed after that edit, so ${back ? "undoing" : "redoing"} it would lose the newer change. Edit the file instead.`,
    );
  const { input } = await readProject(checked(options), undefined);
  const known = input.files[file];
  const moving = (): Refusal => refusal(file, "stale", `${file} is changing now. Try again.`);
  if (known === undefined || disk === undefined ? known !== disk : !Buffer.from(known).equals(disk))
    return moving();
  const content =
    kept !== undefined && (typeof known === "string" || entry.created === true)
      ? Buffer.from(kept).toString("utf8")
      : kept;
  const next = withFile(input, file, content);
  const [before, after] = await Promise.all([compileProject(input), compileProject(next)]);
  if (writer !== undefined) {
    const done =
      kept === undefined
        ? await writer.remove(path, disk ?? "")
        : disk === undefined
          ? await writer.create(path, kept)
          : await writer.replace(path, disk, kept);
    if (!done) return moving();
    await noteStep(root, direction);
  }
  return {
    ok: true,
    written: writer !== undefined,
    file: entry.file,
    ...(await describe(
      { input, project: before },
      { input: next, project: after },
      writer !== undefined,
      options.assetBase ?? LOCAL_ASSETS,
    )),
  };
};

const stepped = async (
  options: ProjectOptions,
  direction: "undo" | "redo",
  { dryRun = false, step: wanted }: StepOptions,
): Promise<ProjectEditResult> => {
  if (dryRun) return step(options, direction, wanted, undefined);
  const done = await withProjectWriter(projectRoot(options), (writer) =>
    step(options, direction, wanted, writer),
  );
  return done?.value ?? refusal(undefined, "refused", EDIT_LOCK_BUSY);
};

/**
 * Take back the last edit this project's tools made, from any process and after any restart. It
 * happens only while the file still holds what that edit wrote, and is `stale` otherwise. A step
 * back to source that did not compile is allowed: that is what the author had.
 */
export const undoProjectEdit = (
  options: ProjectOptions,
  how: StepOptions = {},
): Promise<ProjectEditResult> => stepped(options, "undo", how);

/** Make the edit again that was undone last, under the same rule. */
export const redoProjectEdit = (
  options: ProjectOptions,
  how: StepOptions = {},
): Promise<ProjectEditResult> => stepped(options, "redo", how);
