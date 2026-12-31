import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { isAssetPath } from "@samva/markup/brand";
import { introducedErrors } from "@samva/markup/compiler";

import {
  compileProject,
  type CompiledEntry,
  type CompiledProject,
  type CompileProjectInput,
} from "./compile";
import {
  describeEdit,
  errorsIn,
  introducedInExamples,
  newExample,
  refusal,
  type AddedFile,
  type FileEdit,
  type ProjectEdit,
  type ProjectEditResult,
  type Refusal,
  type SourceEdit,
} from "./edit-analysis";
import {
  placeOf,
  plannedAdds,
  projectContent,
  unreadAdds,
  writeWithAdded,
} from "./internal/added-files";
import { digestOf } from "./internal/digest";
import {
  journalContent,
  noteEdit,
  noteStep,
  readJournal,
  type JournalEntry,
} from "./internal/edit-journal";
import { contentTypeOf, isOtherKind } from "./internal/file-kind";
import { EDIT_LOCK_BUSY, withProjectWriter, type ProjectWriter } from "./internal/project-writer";
import { projectRoot, readProject, type ProjectOptions } from "./load";
import { compileBase } from "./local-assets";
import type { ProjectFiles } from "./project-files";

// Edits of a project that a tool makes for someone: bound to the revision they were read
// from, checked by compiling the whole project with them, described by what each message says
// afterwards, and undone from the bytes they replaced.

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

/**
 * The added files a step has to act on: going back, those still there; going forward, those to make
 * again. One that changed since stops the step.
 */
const addedToStep = async (
  root: string,
  { added = [] }: JournalEntry,
  back: boolean,
): Promise<readonly AddedFile[] | Refusal> => {
  const changed = (file: string): Refusal =>
    refusal(
      file,
      "stale",
      `${file} changed after that edit, so ${back ? "undoing" : "redoing"} it would lose the newer change. Edit the file instead.`,
    );
  const found = await Promise.all(
    added.map(async ({ file, digest }): Promise<AddedFile | Refusal | undefined> => {
      if (back) {
        const disk = await readFile(join(root, file)).catch(() => undefined);
        if (disk === undefined) return undefined;
        return digestOf(disk) === digest ? { file, content: disk } : changed(file);
      }
      const content = await journalContent(root, digest);
      if (content === undefined)
        return refusal(file, "refused", `The other side of that edit is no longer kept.`);
      const place = await placeOf(root, file, content);
      if (typeof place !== "string") return changed(place.taken);
      return place === "free" ? { file, content } : undefined;
    }),
  );
  return (
    found.find((item) => item !== undefined && "ok" in item) ??
    found.filter((item) => item !== undefined && "content" in item)
  );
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
    return refuse("refused", `${JSON.stringify(edit.template)} is not a compiled template here.`);
  if (target.trace.revision !== edit.revision)
    return refuse(
      "stale",
      `${edit.template} is at revision ${target.trace.revision}, and this edit was read from ${edit.revision}. Read the source again.`,
    );
  const change = changeOf(edit, target, before, input.files);
  if ("ok" in change) return change;
  const { file, source, next: content } = change;
  const adds = "replacements" in edit ? (edit.adds ?? []) : [];
  const planned = await plannedAdds(root, file, target.entryPath, adds);
  if ("ok" in planned) return planned;
  const { made, there } = planned;
  const next = made.reduce(
    (project, add) => withFile(project, add.file, add.content),
    withFile(input, file, content),
  );
  const after = await compileProject(next);
  const introduced = [
    ...introducedErrors(errorsIn(before), errorsIn(after)),
    ...introducedInExamples(before, after),
  ];
  if (introduced.length > 0) return { ok: false, kind: "refused", diagnostics: introduced };
  const moved = await changedFile(root, input.files, [...target.trace.files, ...there]);
  if (moved !== undefined)
    return refuse("stale", `${moved} changed while the edit was checked. Read it again.`);
  if (writer !== undefined) {
    const path = join(root, file);
    const write = (): Promise<boolean> =>
      source === undefined ? writer.create(path, content) : writer.replace(path, source, content);
    const done =
      made.length === 0 ? await write() : await writeWithAdded(writer, root, made, write);
    if (!done)
      return refuse(
        "stale",
        made.length === 0
          ? `${file} changed while the edit was checked. Read it again.`
          : "A file of this edit could not be written, so the edit was not made. Read the source again.",
      );
    await noteEdit(root, {
      file,
      before: source,
      after: content,
      burst: adds.length === 0 ? burst : undefined,
      added: made,
    });
  }
  return {
    ok: true,
    written: writer !== undefined,
    file,
    ...(source === undefined && typeof content === "string" ? { content } : {}),
    ...(await describeEdit(
      { input, project: before },
      { input: next, project: after },
      writer !== undefined,
      options.assetBase ?? LOCAL_ASSETS,
    )),
  };
};

/**
 * Write one edit to disk, with the files it adds, after proving it is still about the file its author saw and leaves every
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
  const added = await addedToStep(root, entry, back);
  if ("ok" in added) return added;
  const { input } = await readProject(checked(options), undefined);
  const known = input.files[file];
  const moving = (): Refusal => refusal(file, "stale", `${file} is changing now. Try again.`);
  if (known === undefined || disk === undefined ? known !== disk : !Buffer.from(known).equals(disk))
    return moving();
  const content =
    kept !== undefined && (typeof known === "string" || entry.created === true)
      ? Buffer.from(kept).toString("utf8")
      : kept;
  const restored = withFile(input, file, content);
  // Going back takes away only what nothing else has come to read.
  const removed =
    back && added.length > 0
      ? unreadAdds(added, restored.files, await compileProject(restored))
      : [];
  const made = back ? [] : added;
  const next = made.reduce(
    (project, add) =>
      withFile(project, add.file, projectContent(add.file, Buffer.from(add.content))),
    removed.reduce((project, add) => withFile(project, add.file, undefined), restored),
  );
  const [before, after] = await Promise.all([compileProject(input), compileProject(next)]);
  if (writer !== undefined) {
    const write = (): Promise<boolean> =>
      kept === undefined
        ? writer.remove(path, disk ?? "")
        : disk === undefined
          ? writer.create(path, kept)
          : writer.replace(path, disk, kept);
    const done =
      made.length === 0 ? await write() : await writeWithAdded(writer, root, made, write);
    if (!done) return moving();
    // The source no longer names these, and one that cannot be taken away now is left in place.
    await Promise.all(
      removed.map((add) =>
        writer.remove(join(root, add.file), Buffer.from(add.content)).catch(() => false),
      ),
    );
    await noteStep(root, direction);
  }
  return {
    ok: true,
    written: writer !== undefined,
    file: entry.file,
    ...(await describeEdit(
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
 * happens only while the files still hold what that edit wrote, and is `stale` otherwise. A file the
 * edit added that another message or component has come to read is left in place. A step back to
 * source that did not compile is allowed: that is what the author had.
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
