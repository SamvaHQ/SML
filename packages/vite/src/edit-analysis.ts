import { posix } from "node:path";

import { introducedErrors, TEMPLATE_NAME_PATTERN } from "@samva/markup/compiler";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";
import type { SourceReplacement } from "@samva/markup/edit";

import {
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
import { digestOf } from "./internal/digest";
import { compileBase } from "./local-assets";
import {
  addressedImages,
  compareContent,
  exampleContent,
  nameImages,
  type MessageChange,
} from "./message-diff";
import type { ProjectFiles } from "./project-files";
import { familyOf, repeatedKey, rowKeysOf } from "./row-keys";
import {
  senderImpact,
  senderWarnings,
  type CompileChanged,
  type SenderImpact,
  type SenderWarning,
} from "./sender-impact";
import { withReplacements } from "./sender-repair";

interface EditTarget {
  /** The template the edit was read from, and the `trace.revision` it had then. */
  readonly template: string;
  readonly revision: string;
  /** A file that template reads, project-relative. */
  readonly file: string;
}

/** A file an edit makes: the text of a component or `prepare.js`, or an image's or font's bytes. */
export interface AddedFile {
  /** Project-relative. */
  readonly file: string;
  readonly content: string | Uint8Array;
}

/** Exact replacements in one text file: markup, a theme, an example or a language's strings. */
export interface SourceEdit extends EditTarget {
  /** Offsets into the file as it was at that revision, each with the text it replaces. */
  readonly replacements: readonly SourceReplacement[];
  /**
   * Files made with the replacements, as one edit and one step to undo. One that is there with the
   * same bytes is left as it is; nothing is overwritten.
   */
  readonly adds?: ReadonlyArray<AddedFile> | undefined;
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

/** An edit of a project, bound to what its author was looking at. */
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
  /** Its revisions; for a newsletter issue, a digest of what it compiles to. None where it does not compile. */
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
      /** Every template or issue whose revision or sender identity changes. */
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

export type Refusal = Extract<ProjectEditResult, { readonly ok: false }>;

export const refusal = (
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

// The trace covers the files read, but a host can change the sender contract's identity separately.
const sameIdentity = (before: CompiledEntry, after: CompiledEntry): boolean =>
  before.id === after.id &&
  before.compiled.template === after.compiled.template &&
  before.locale === after.locale &&
  before.channels.length === after.channels.length &&
  before.channels.every((channel, index) => channel === after.channels[index]);

/** Only a template can start an edit, but shared files also reach newsletter issues. */
const messagesOf = (project: CompiledProject): readonly CompiledEntry[] => [
  ...project.templates,
  ...project.issues,
];

/** An issue slug can also be a template id. */
const byPath = (project: CompiledProject) =>
  new Map(messagesOf(project).map((entry) => [entry.entryPath, entry]));

/** Entry and fixture diagnostics, including entries that failed to compile. */
export const errorsIn = (project: CompiledProject): readonly EmailDiagnostic[] => [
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
export const introducedInExamples = (
  before: CompiledProject,
  after: CompiledProject,
): readonly EmailDiagnostic[] => {
  const previous = byPath(before);
  return messagesOf(after).flatMap((now) => {
    const old = previous.get(now.entryPath);
    if (old !== undefined && revisionOf(old) === revisionOf(now) && sameIdentity(old, now))
      return [];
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

/** The example a case would make, in the message's own folder. */
export const newExample = (
  edit: Pick<ExampleEdit, "case" | "name">,
  entry: CompiledEntry,
  { templates }: CompiledProject,
  files: ProjectFiles,
): { readonly file: string; readonly next: string } | Refusal => {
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

const sourceIn = ({ files }: CompileProjectInput, path: string): string => {
  const file = files[path];
  return typeof file === "string" ? file : "";
};

type Description = Pick<
  Extract<ProjectEditResult, { readonly ok: true }>,
  "templates" | "unaffected" | "uncompared" | "warnings"
>;

/** A project as it was read, or as one file of it would make it, and what it compiles to. */
export interface EditSide {
  readonly input: CompileProjectInput;
  readonly project: CompiledProject;
  /** Used only on the destination, to check proposed repairs. */
  readonly compile?: CompileChanged | undefined;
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

/** A single-file patch can reproduce the repair only if the rest of the project is unchanged. */
const sameOtherFiles = (before: ProjectFiles, after: ProjectFiles, file: string): boolean => {
  if (before === after) return true;
  const paths = Object.keys(before);
  if (paths.length !== Object.keys(after).length) return false;
  return paths.every((path) => {
    if (path === file) return true;
    const left = before[path];
    const right = after[path];
    if (left === right) return true;
    return (
      left instanceof Uint8Array &&
      right instanceof Uint8Array &&
      left.length === right.length &&
      left.every((byte, index) => byte === right[index])
    );
  });
};

/** The repair of a warning as an edit of the version the host has kept. */
const patched = (
  { repair, ...warning }: SenderWarning,
  kept: ProjectFiles,
  after: ProjectFiles,
  revision: string | undefined,
): EditWarning => {
  if (repair === undefined) return warning;
  const { file } = repair;
  const there = kept[file];
  const wanted = after[file];
  if (
    revision === undefined ||
    typeof there !== "string" ||
    typeof wanted !== "string" ||
    !sameOtherFiles(kept, after, file)
  )
    return { ...warning, repair };
  const replacements =
    there === wanted
      ? repair.replacements
      : difference(there, withReplacements(wanted, repair.replacements));
  return {
    ...warning,
    repair,
    ...(replacements.length === 0
      ? {}
      : { patch: { template: warning.template, revision, file, replacements } }),
  };
};

/**
 * What every message says, and asks of its sender, before and after one file changes.
 * `written` chooses the revision a warning's patch applies to (after when true, before when false).
 * Neither snapshot is modified.
 */
export const describeEdit = async (
  from: EditSide,
  to: EditSide,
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
    if (was === is && old !== undefined && now !== undefined && sameIdentity(old, now)) {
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
        { entry: now, input: to.input, compile: to.compile },
        sender,
      );
      const kept = written ? to.input.files : from.input.files;
      const revision = (written ? now : old).trace?.revision;
      warnings.push(...found.map((item) => patched(item, kept, to.input.files, revision)));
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
