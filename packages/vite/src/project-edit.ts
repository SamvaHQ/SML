import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ASSET_CONTENT_TYPES, isAssetPath } from "@samva/markup/brand";
import { introducedErrors } from "@samva/markup/compiler";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";
import type { SourceReplacement } from "@samva/markup/edit";

import {
  compileProject,
  finding,
  type CompiledEntry,
  type CompiledProject,
  type CompileProjectInput,
  type TemplateChannel,
} from "./compile";
import {
  digestOf,
  journalContent,
  noteEdit,
  readJournal,
  type JournalEntry,
} from "./internal/edit-journal";
import { EDIT_LOCK_BUSY, withProjectWriter, type ProjectWriter } from "./internal/project-writer";
import type { ProjectFiles } from "./layout";
import { projectRoot, readProject, type ProjectOptions } from "./load";
import { compileBase, restoreBase } from "./local-assets";
import { compareContent, exampleContent, type MessageChange } from "./message-diff";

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

/** An edit of one file of an HTML project, bound to what its author was looking at. */
export type ProjectEdit = SourceEdit | FileEdit;

/** What one example of a message says differently. */
export interface EditedExample {
  readonly name: string;
  readonly changes: readonly MessageChange[];
}

/** A template that reads an edited file, before and after the edit. */
export interface EditedTemplate {
  readonly id: string;
  readonly entryPath: string;
  readonly family?: string | undefined;
  readonly channel: TemplateChannel;
  readonly locale?: string | undefined;
  /** Its revisions. A side on which it does not compile has none. */
  readonly before?: string | undefined;
  readonly after?: string | undefined;
  /** The examples that come out differently; the others render the same bytes. */
  readonly examples: readonly EditedExample[];
}

export type ProjectEditResult =
  | {
      readonly ok: true;
      /** False for a dry run, which describes the edit and leaves the files alone. */
      readonly written: boolean;
      readonly file: string;
      /** Every template whose revision the edit moves. */
      readonly templates: readonly EditedTemplate[];
      /** The ids of the templates it does not reach. */
      readonly unaffected: readonly string[];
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
}

type Refusal = Extract<ProjectEditResult, { readonly ok: false }>;

const refusal = (file: string, kind: "stale" | "refused", message: string): Refusal => ({
  ok: false,
  kind,
  diagnostics: [
    finding(kind === "stale" ? "stale-edit" : "edit-refused", "error", message, {
      origins: [{ fileName: file, lineNumber: 1, columnNumber: 1 }],
    }),
  ],
});

const errorsIn = (project: CompiledProject): readonly EmailDiagnostic[] => [
  ...project.failures.flatMap((entry) => entry.diagnostics),
  ...project.templates.flatMap((entry) => [
    ...entry.diagnostics,
    ...Object.values(entry.fixtureDiagnostics ?? {}).flat(),
  ]),
];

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

/** The first bytes of each kind of file, so a photo cannot be saved as a PNG by its name. */
const SIGNATURES: Readonly<Record<string, readonly (readonly [number, string])[]>> = {
  "image/png": [[0, "\u0089PNG\r\n\u001A\n"]],
  "image/jpeg": [[0, "\u00FF\u00D8\u00FF"]],
  "image/gif": [[0, "GIF8"]],
  "image/webp": [
    [0, "RIFF"],
    [8, "WEBP"],
  ],
  "font/woff2": [[0, "wOF2"]],
};

const contentTypeOf = (file: string): string | undefined =>
  ASSET_CONTENT_TYPES[file.slice(file.lastIndexOf(".")).toLowerCase()];

const wrongKind = (file: string, content: Uint8Array): boolean => {
  const signature = SIGNATURES[contentTypeOf(file) ?? ""];
  return (
    signature !== undefined &&
    !signature.every(
      ([at, bytes]) =>
        Buffer.from(content.subarray(at, at + bytes.length)).toString("latin1") === bytes,
    )
  );
};

/** The file with the edit in it, or why it cannot be made. */
const edited = (
  edit: ProjectEdit,
  source: string | Uint8Array,
): { readonly next: string | Uint8Array } | Refusal => {
  if ("content" in edit) {
    if (typeof source === "string" || !isAssetPath(edit.file))
      return refusal(edit.file, "refused", `${edit.file} is text. Edit it with replacements.`);
    if (wrongKind(edit.file, edit.content))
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

const withFile = (
  input: CompileProjectInput,
  file: string,
  content: string | Uint8Array,
): CompileProjectInput => ({
  ...input,
  files: { ...input.files, [file]: content },
  ...(input.theme?.path === file && typeof content === "string"
    ? { theme: { ...input.theme, css: content } }
    : {}),
});

/** What every template says before and after one file changes. */
const describe = (
  before: CompiledProject,
  after: CompiledProject,
  assetBase: string | undefined,
): Pick<Extract<ProjectEditResult, { readonly ok: true }>, "templates" | "unaffected"> => {
  const paths = [
    ...new Set([...before.templates, ...after.templates].map((entry) => entry.entryPath)),
  ].toSorted();
  const templates: EditedTemplate[] = [];
  const unaffected: string[] = [];
  // Images are named by the file they came from; the address holds a digest nobody reads.
  const named = (change: MessageChange, assets: CompiledEntry["assets"]): MessageChange => {
    const read = (text: string | undefined): string | undefined =>
      text === undefined
        ? undefined
        : assets.reduce(
            (line, asset) => line.replaceAll(`${assetBase ?? ""}/${asset.fileName}`, asset.path),
            restoreBase(text, assetBase),
          );
    return change.part === "image"
      ? { part: change.part, before: read(change.before), after: read(change.after) }
      : change;
  };
  for (const path of paths) {
    const old = before.templates.find((entry) => entry.entryPath === path);
    const now = after.templates.find((entry) => entry.entryPath === path);
    const entry = now ?? old;
    if (entry === undefined) continue;
    if (old?.trace?.revision === now?.trace?.revision) {
      unaffected.push(entry.id);
      continue;
    }
    const channel = entry.channels[0] ?? "email";
    const names = new Set([
      ...Object.keys(old?.fixtures ?? {}),
      ...Object.keys(now?.fixtures ?? {}),
    ]);
    const empty = { text: "", links: [], images: [], digest: "" };
    templates.push({
      id: entry.id,
      entryPath: path,
      ...(entry.family === undefined ? {} : { family: entry.family }),
      channel,
      ...(entry.locale === undefined ? {} : { locale: entry.locale }),
      ...(old?.trace === undefined ? {} : { before: old.trace.revision }),
      ...(now?.trace === undefined ? {} : { after: now.trace.revision }),
      examples: [...names].flatMap((name) => {
        const left = old === undefined ? undefined : exampleContent(old, channel, name);
        const right = now === undefined ? undefined : exampleContent(now, channel, name);
        const changes = compareContent(left ?? empty, right ?? empty).map((change) =>
          named(change, [...(old?.assets ?? []), ...(now?.assets ?? [])]),
        );
        return changes.length === 0 ? [] : [{ name, changes }];
      }),
    });
  }
  return { templates, unaffected };
};

/** Where images are served from is no part of a revision, so an edit needs no base to be checked. */
const checked = (options: ProjectOptions): ProjectOptions => ({
  ...options,
  assetBase: compileBase(options.assetBase ?? "/assets"),
});

const applyEdit = async (
  options: ProjectOptions,
  edit: ProjectEdit,
  writer: ProjectWriter | undefined,
): Promise<ProjectEditResult> => {
  const refuse = (kind: "stale" | "refused", message: string): Refusal =>
    refusal(edit.file, kind, message);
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
  const source = input.files[edit.file];
  if (source === undefined || !target.trace.files.includes(edit.file))
    return refuse("refused", `${edit.template} reads no file ${edit.file}.`);
  const change = edited(edit, source);
  if (!("next" in change)) return change;
  const after = await compileProject(withFile(input, edit.file, change.next));
  const introduced = introducedErrors(errorsIn(before), errorsIn(after));
  if (introduced.length > 0) return { ok: false, kind: "refused", diagnostics: introduced };
  const moved = await changedFile(root, input.files, target.trace.files);
  if (moved !== undefined)
    return refuse("stale", `${moved} changed while the edit was checked. Read it again.`);
  if (writer !== undefined) {
    if (!(await writer.replace(join(root, edit.file), source, change.next)))
      return refuse("stale", `${edit.file} changed while the edit was checked. Read it again.`);
    await noteEdit(root, { file: edit.file, before: source, after: change.next });
  }
  return {
    ok: true,
    written: writer !== undefined,
    file: edit.file,
    ...describe(before, after, options.assetBase ?? "/assets"),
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
  { dryRun = false }: EditOptions = {},
): Promise<ProjectEditResult> => {
  if (dryRun) return applyEdit(options, edit, undefined);
  const done = await withProjectWriter(projectRoot(options), (writer) =>
    applyEdit(options, edit, writer),
  );
  return done?.value ?? refusal(edit.file, "refused", EDIT_LOCK_BUSY);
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
  writer: ProjectWriter | undefined,
): Promise<ProjectEditResult> => {
  const root = projectRoot(options);
  const entry = (await editHistory(options))[direction];
  if (entry === undefined)
    return refusal("", "refused", `There is no edit to ${direction} in this project.`);
  const [from, to] =
    direction === "undo" ? [entry.after, entry.before] : [entry.before, entry.after];
  const [disk, content] = await Promise.all([
    readFile(join(root, entry.file)).catch(() => undefined),
    journalContent(root, to),
  ]);
  if (content === undefined)
    return refusal(entry.file, "refused", `The other side of that edit is no longer kept.`);
  if (disk === undefined || digestOf(disk) !== from)
    return refusal(
      entry.file,
      "stale",
      `${entry.file} changed after that edit, so ${direction === "undo" ? "undoing" : "redoing"} it would lose the newer change. Edit the file instead.`,
    );
  const { input } = await readProject(checked(options), undefined);
  const known = input.files[entry.file];
  if (known === undefined || !Buffer.from(known).equals(disk))
    return refusal(entry.file, "stale", `${entry.file} is changing now. Try again.`);
  const next = typeof known === "string" ? Buffer.from(content).toString("utf8") : content;
  const [before, after] = await Promise.all([
    compileProject(input),
    compileProject(withFile(input, entry.file, next)),
  ]);
  if (writer !== undefined) {
    if (!(await writer.replace(join(root, entry.file), disk, content)))
      return refusal(entry.file, "stale", `${entry.file} is changing now. Try again.`);
    await noteEdit(root, { file: entry.file, before: disk, after: content });
  }
  return {
    ok: true,
    written: writer !== undefined,
    file: entry.file,
    ...describe(before, after, options.assetBase ?? "/assets"),
  };
};

const stepped = async (
  options: ProjectOptions,
  direction: "undo" | "redo",
  dryRun: boolean,
): Promise<ProjectEditResult> => {
  if (dryRun) return step(options, direction, undefined);
  const done = await withProjectWriter(projectRoot(options), (writer) =>
    step(options, direction, writer),
  );
  return done?.value ?? refusal("", "refused", EDIT_LOCK_BUSY);
};

/**
 * Take back the last edit this project's tools made, from any process and after any restart. It
 * happens only while the file still holds what that edit wrote, and is `stale` otherwise. A step
 * back to source that did not compile is allowed: that is what the author had.
 */
export const undoProjectEdit = (
  options: ProjectOptions,
  { dryRun = false }: EditOptions = {},
): Promise<ProjectEditResult> => stepped(options, "undo", dryRun);

/** Make the edit again that was undone last, under the same rule. */
export const redoProjectEdit = (
  options: ProjectOptions,
  { dryRun = false }: EditOptions = {},
): Promise<ProjectEditResult> => stepped(options, "redo", dryRun);
