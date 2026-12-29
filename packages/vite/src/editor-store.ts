import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

import { isHtmlEntryPath, readHtmlEntry } from "@samva/markup/compiler";
import type { EmailDiagnostic, TemplateDiagnostic } from "@samva/markup/diagnostics";

import { CASE_LIMITS, CaseRunner, type CaseOutcome, type CaseResult } from "./case-run";
import {
  emailCompatibility,
  renderChannelFixture,
  renderEmailFixtures,
  type CompiledEntry,
  type CompileProjectInput,
  type TemplateChannel,
} from "./compile";
import {
  channelRender,
  compareBuilds,
  messageSource,
  pageRender,
  previewRender,
  readersOf,
  type EarlierBuild,
  type EditorChannelRender,
  type EditorComparison,
  type EditorEmailRender,
  type EditorMessageSource,
  type EditorPageRender,
} from "./editor-message";
import { caseFromId, factsOf } from "./input-cases";
import { noteEdit } from "./internal/edit-journal";
import { isObject } from "./internal/guards";
import { EDIT_LOCK_BUSY, withProjectWriter, type ProjectWriter } from "./internal/project-writer";
import { isWithin, projectPath, templateDirectories } from "./layout";
import { readAndCompile, type LoadedProject, type ProjectOptions } from "./load";
import { compileBase, sentBytes } from "./local-assets";
import {
  editHistory,
  editProject,
  redoProjectEdit,
  undoProjectEdit,
  type EditHistory,
  type ProjectEdit,
  type ProjectEditResult,
} from "./project-edit";
import { familyOf, rowKeysOf } from "./row-keys";
import { senderImpact, senderWarnings, type SenderWarning } from "./sender-impact";

// Node-side repository backing the Vite editor surface. A template is one TSX
// or HTML file compiled to IR without running it; the store exposes canonical authored
// code beside what each channel of the template shows. Email is one render of a
// declared fixture, stamped with instance paths so a click in the canvas
// resolves to the element of the source that produced it. A template that
// declares several channels is several documents over the same file. A save
// checks both the revision and the current disk source, writes the file, then
// recompiles and publishes what moved.

/** Maximum UTF-8 bytes in one local authored entry. */
export const EDITOR_MAX_SOURCE_BYTES = 1024 * 1024;

/** The refusal both the store and the dev-server route return for an oversized entry. */
export const EDITOR_SOURCE_TOO_LARGE_MESSAGE = `Authored source exceeds the ${
  EDITOR_MAX_SOURCE_BYTES / (1024 * 1024)
} MiB limit.`;

export interface EditorTemplate {
  /**
   * The document identity: the project-relative path of the TSX entry, with `#sms` or `#whatsapp`
   * appended for those channels of a template that declares them. An HTML entry is one channel, so
   * its path alone names it.
   */
  readonly id: string;
  readonly name: string;
  readonly channel: TemplateChannel;
  readonly sourceKind: "tsx" | "html";
  /** The message an HTML entry is one channel of, and the language its file names. */
  readonly family?: string | undefined;
  readonly locale?: string | undefined;
}

export interface EditorCatalogDiagnostic {
  readonly file: string;
  readonly severity: EmailDiagnostic["severity"];
  readonly code: string;
  readonly message: string;
  /** The registry's agent instructions when the code marks an incompatible template format. */
  readonly upgrade?: string | undefined;
}

export interface EditorCatalog {
  readonly templates: ReadonlyArray<EditorTemplate>;
  readonly diagnostics: ReadonlyArray<EditorCatalogDiagnostic>;
}

/** A template input, with the sample its schema declares for the preview. */
interface EditorVariable {
  readonly name: string;
  readonly sample?: string | undefined;
  readonly required: boolean;
}

/** `stale` shows the last build that rendered, and says why the open source is not on screen. */
type EditorPreview =
  | { readonly status: "current" }
  | { readonly status: "stale"; readonly reason: string };

/** A generated input of an HTML message, by what it changes in an example. */
export interface EditorCase {
  /** What `viewFixture` takes, and `sml check --replay`. */
  readonly id: string;
  readonly label: string;
  /** The example it was made from. */
  readonly example: string;
  /** `refused`: the message says it does not take it. `failed`: it takes it and cannot be shown. */
  readonly outcome: CaseOutcome;
  /** Why a person should look at it. */
  readonly look?: string | undefined;
}

interface EditorShown {
  /** The generated case on show, which `fixture` then names. `fixtures` never holds it. */
  readonly generated?:
    | (EditorCase & { readonly findings: readonly TemplateDiagnostic[] })
    | undefined;
}

/** What the email lane shows: one build of the entry, seen through one fixture. */
interface EditorEmailContent extends EditorShown {
  readonly channel: "email";
  readonly preview: EditorPreview;
  /** The fixture names the template declares. Empty when the entry did not build. */
  readonly fixtures: ReadonlyArray<string>;
  /** The declared fixture being viewed. Null when the template declares none. */
  readonly fixture: string | null;
  /** Null when the entry did not build or the fixture did not render; `diagnostics` says which. */
  readonly render: EditorEmailRender | null;
  readonly diagnostics: ReadonlyArray<EmailDiagnostic>;
  /** Target-client findings across the declared fixtures. */
  readonly incompatibilities: ReadonlyArray<EmailDiagnostic>;
  /** The source behind the render, for an HTML entry. */
  readonly message?: EditorMessageSource | undefined;
}

/** What an SMS or WhatsApp lane shows. */
interface EditorChannelContent extends EditorShown {
  readonly channel: "sms" | "whatsapp";
  readonly preview: EditorPreview;
  readonly fixtures: ReadonlyArray<string>;
  readonly fixture: string | null;
  readonly render: EditorChannelRender | null;
  readonly diagnostics: ReadonlyArray<EmailDiagnostic>;
  readonly message?: EditorMessageSource | undefined;
}

type EditorContent = EditorEmailContent | EditorChannelContent;

interface DocumentFields {
  readonly id: null;
  readonly name: string;
  readonly rev: string;
  readonly variables: ReadonlyArray<EditorVariable>;
  readonly metadata: Record<string, never>;
}

export type EditorSnapshot = DocumentFields &
  EditorContent & {
    readonly origin: {
      readonly kind: "tsx" | "html";
      readonly file: string;
      readonly authoredSource: string;
    };
    readonly access: { readonly kind: "editable" };
  };

export type StoreChange = EditorContent & {
  readonly id: string;
  readonly rev: string;
  /** Present so the read-only source panel advances too. */
  readonly authoredSource?: string | undefined;
  readonly sourceClient?: string | undefined;
  readonly variables: ReadonlyArray<EditorVariable>;
};

/** Why a fixture could not be shown. `missing` is a document that is not here. */
export type FixtureOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly kind: "missing" | "refused"; readonly error: string };

/** `conflict` is a source that moved on; `refused` is a save that was never tried. */
type SaveOutcome =
  | { readonly ok: true; readonly rev: string }
  | {
      readonly ok: false;
      readonly kind: "missing" | "refused" | "conflict";
      readonly error: string;
      readonly actualRev?: string;
    };

interface CachedDocument {
  readonly template: EditorTemplate;
  /** Project-relative path of the entry the document is a view of. */
  readonly file: string;
  readonly content: EditorContent;
  readonly authoredSource: string;
  readonly rev: string;
  readonly variables: ReadonlyArray<EditorVariable>;
  /** The compile this document renders from. While `broken`, it is the last one that worked. */
  readonly compiled: CompiledEntry;
  /** The source `compiled` was read from. */
  readonly message?: EditorMessageSource | undefined;
  /** What a sender has to change since the message was opened here. */
  readonly warnings: readonly EmailDiagnostic[];
  /** Why the open source has no build of its own. */
  readonly broken?: readonly EmailDiagnostic[] | undefined;
}

export interface EditorFileStoreOptions extends ProjectOptions {
  /** Called after every project load, so a host can report what the brand resolved to. */
  readonly onProject?: ((project: LoadedProject) => void) | undefined;
}

const isEntryPath = (path: string): boolean => path.endsWith(".tsx") || isHtmlEntryPath(path);

const hashSource = (source: string): string =>
  createHash("sha256").update(source, "utf8").digest("hex").slice(0, 16);

const sourceKindOf = (path: string): EditorTemplate["sourceKind"] =>
  isHtmlEntryPath(path) ? "html" : "tsx";

/** A message's folder in words, `order-confirmed` as `Order confirmed`; a `.tsx` entry's own file name. */
const nameOf = ({ family, entryPath }: CompiledEntry): string => {
  if (!family) return entryPath.slice(entryPath.lastIndexOf("/") + 1).replace(/\.\w+$/, "");
  const words = family.replaceAll(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The document id for one channel of an entry. Email is the entry's own path. */
export const documentId = (entryPath: string, channel: TemplateChannel): string =>
  channel === "email" || isHtmlEntryPath(entryPath) ? entryPath : `${entryPath}#${channel}`;

/** The entry path and channel a document id names. */
export const parseDocumentId = (
  id: string,
): { readonly file: string; readonly channel: TemplateChannel } => {
  const cut = id.lastIndexOf("#");
  const channel = cut === -1 ? undefined : id.slice(cut + 1);
  return channel === "sms" || channel === "whatsapp"
    ? { file: id.slice(0, cut), channel }
    : { file: id, channel: readHtmlEntry(id)?.channel ?? "email" };
};

const catalogFinding = (file: string, item: TemplateDiagnostic): EditorCatalogDiagnostic => ({
  file,
  severity: item.severity,
  code: item.code,
  message: item.message,
  ...(item.upgrade === undefined ? {} : { upgrade: item.upgrade }),
});

/** A template's input contract is a JSON Schema, so its variables are that schema's top-level properties. */
const variablesOf = (schema: Readonly<Record<string, unknown>>): ReadonlyArray<EditorVariable> => {
  const properties = schema["properties"];
  if (!isObject(properties)) return [];
  const required = schema["required"];
  const names = Array.isArray(required) ? required : [];
  return Object.entries(properties).map(([name, property]) => {
    const examples = isObject(property) ? property["examples"] : undefined;
    const example = Array.isArray(examples) ? examples[0] : undefined;
    return {
      name,
      required: names.includes(name),
      ...(typeof example === "string" ? { sample: example } : {}),
    };
  });
};

const chooseFixture = (
  fixtures: ReadonlyArray<string>,
  wanted: string | undefined,
): string | null =>
  wanted !== undefined && fixtures.includes(wanted) ? wanted : (fixtures[0] ?? null);

interface Chosen {
  /** The entry with what is on show among its examples. */
  readonly entry: CompiledEntry;
  readonly fixture: string | null;
  readonly generated?: EditorShown["generated"];
}

/**
 * What a document shows: a declared example, or a generated case made from one. A case whose example
 * has changed since is no case any more, and the example it was made from stands in for it.
 */
const choose = (
  entry: CompiledEntry,
  family: readonly CompiledEntry[],
  wanted: string | undefined,
): Chosen => {
  const fixtures = Object.keys(entry.fixtures);
  if (wanted === undefined || fixtures.includes(wanted) || entry.trace === undefined)
    return { entry, fixture: chooseFixture(fixtures, wanted) };
  const runner = new CaseRunner(entry);
  const made = caseFromId(entry, wanted, runner.facts, family);
  if (!made.ok) return { entry, fixture: chooseFixture(fixtures, made.example) };
  const { diagnostics, ...result } = runner.run(made.case, made.input);
  return {
    entry: { ...entry, fixtures: { ...entry.fixtures, [wanted]: made.input } },
    fixture: wanted,
    generated: { ...listedCase(result), findings: diagnostics },
  };
};

const listedCase = ({
  id,
  label,
  example,
  outcome,
  look,
}: Omit<CaseResult, "diagnostics">): EditorCase => ({
  id,
  label,
  example,
  outcome,
  ...(look === undefined ? {} : { look }),
});

/** A message shows an input only when it takes it; the renderer alone would show one it refuses. */
const shows = ({ generated }: Chosen): boolean =>
  generated === undefined || generated.outcome === "rendered";

interface Built {
  readonly content: (revision: string, fixture: string | undefined) => EditorContent;
  /** What this build is; the revision is its digest with the source. */
  readonly identity: string;
}

/** Everything one channel of one entry shows, computed once per compile. */
const buildChannel = (
  entry: CompiledEntry,
  family: readonly CompiledEntry[],
  channel: TemplateChannel,
  assetBase: string | undefined,
  message: EditorMessageSource | undefined,
): Built => {
  const source = message === undefined ? {} : { message };
  const fixtures = Object.keys(entry.fixtures);
  if (channel === "email") {
    // Every declared fixture renders as it will be delivered: that render is what the findings
    // and the client checks describe. The viewed fixture renders once more with instance paths.
    const delivered = renderEmailFixtures(entry);
    const diagnostics = [
      ...entry.diagnostics,
      ...delivered.flatMap((result) => result.diagnostics),
    ];
    const incompatibilities = emailCompatibility(entry, delivered);
    return {
      identity: JSON.stringify({
        diagnostics,
        incompatibilities,
        fixtures: delivered.map((result) => ({
          fixture: result.fixture,
          subject: result.rendered?.subject ?? null,
          preheader: result.rendered?.preheader ?? null,
          html: result.rendered?.html ?? null,
          text: result.rendered?.text ?? null,
        })),
      }),
      content: (revision, wanted) => {
        const chosen = choose(entry, family, wanted);
        const { fixture, generated } = chosen;
        const render =
          fixture === null || !shows(chosen)
            ? null
            : previewRender(chosen.entry, fixture, revision, assetBase);
        const sent = (
          generated === undefined || fixture === null
            ? delivered.find((result) => result.fixture === fixture)
            : renderEmailFixtures({
                ...entry,
                fixtures: { [fixture]: chosen.entry.fixtures[fixture] },
              })[0]
        )?.rendered?.html;
        return {
          channel: "email",
          preview: { status: "current" },
          fixtures,
          fixture,
          render:
            render === null || sent === undefined
              ? render
              : { ...render, sentBytes: sentBytes(sent, assetBase) },
          diagnostics,
          incompatibilities,
          ...source,
          ...(generated === undefined ? {} : { generated }),
        };
      },
    };
  }
  const rendered = fixtures.map((fixture) => ({
    fixture,
    result: renderChannelFixture(entry, channel, fixture),
  }));
  const diagnostics = [
    ...entry.diagnostics,
    ...rendered.flatMap(({ result }) => (result.ok ? [] : result.diagnostics)),
  ];
  return {
    identity: JSON.stringify({ diagnostics, rendered }),
    content: (revision, wanted) => {
      const chosen = choose(entry, family, wanted);
      const { fixture, generated } = chosen;
      const result =
        generated === undefined || fixture === null
          ? rendered.find((item) => item.fixture === fixture)?.result
          : shows(chosen)
            ? renderChannelFixture(chosen.entry, channel, fixture)
            : undefined;
      return {
        channel,
        preview: { status: "current" },
        fixtures,
        fixture,
        render: result === undefined ? null : channelRender(result, revision, assetBase),
        diagnostics,
        ...source,
        ...(generated === undefined ? {} : { generated }),
      };
    },
  };
};

const reasonOf = (diagnostics: readonly EmailDiagnostic[]): string =>
  diagnostics.find((item) => item.severity === "error")?.message ??
  "The message could not be shown.";

/** The last build that rendered, marked as not being the open source. */
const behind = (shown: EditorContent, diagnostics: readonly EmailDiagnostic[]): EditorContent => ({
  ...shown,
  preview: { status: "stale", reason: reasonOf(diagnostics) },
  diagnostics,
});

/**
 * The last render of a message whose source compiles and whose example does not show. Its values are
 * read and edited in the files as they are now. An element of the render is a place in them only
 * while the source it was rendered from has the same parts in the same places.
 */
const outlived = (
  shown: EditorContent,
  now: EditorContent,
  diagnostics: readonly EmailDiagnostic[],
): EditorContent => {
  const content = { ...behind(shown, diagnostics), message: now.message };
  return content.channel !== "email" ||
    content.render === null ||
    JSON.stringify(shown.message?.trace.nodes) === JSON.stringify(now.message?.trace.nodes)
    ? content
    : { ...content, render: { ...content.render, selections: [] } };
};

/** Two builds of one document differ when what the editor shows differs. */
const moved = (before: CachedDocument | undefined, entry: CachedDocument): boolean => {
  if (before === undefined) return true;
  if (before.rev !== entry.rev || before.authoredSource !== entry.authoredSource) return true;
  return before.content.fixture !== entry.content.fixture;
};

interface ServedAsset {
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

/** How many builds of one document are kept: the one it was opened with, and the latest others. */
const KEPT_BUILDS = 12;

export class EditorFileStore {
  private readonly projectOptions: ProjectOptions;
  private readonly options: EditorFileStoreOptions;
  private readonly root: string;
  private loaded = false;
  private mutationQueue: Promise<unknown> = Promise.resolve();

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const running = this.mutationQueue.then(operation, operation);
    this.mutationQueue = running.catch(() => undefined);
    return running;
  }
  private initialLoad: Promise<EditorCatalog> | undefined;
  private project: LoadedProject | undefined;
  /** What `project` was compiled from. */
  private input: CompileProjectInput | undefined;
  private readonly entries = new Map<string, CachedDocument>();
  private readonly catalogDiagnostics: EditorCatalogDiagnostic[] = [];
  private readonly fixtures = new Map<string, string>();
  private readonly listeners = new Set<(change: StoreChange) => void>();
  private readonly catalogListeners = new Set<() => void>();
  /** The builds of a document this server showed, each once, in the order they were last current. */
  private readonly builds = new Map<string, readonly EarlierBuild[]>();
  /** What the current build asks of its sender that an earlier one did not, for each compared. */
  private readonly asked = new WeakMap<
    EarlierBuild,
    { readonly revision: string; readonly warnings: readonly SenderWarning[] }
  >();
  /** The generated cases of a build, tried once somebody asks for them. */
  private readonly tried = new WeakMap<CompiledEntry, readonly EditorCase[]>();
  /** The bytes behind those builds' images, by content address. */
  private readonly served = new Map<string, ServedAsset>();

  constructor(options: EditorFileStoreOptions = {}) {
    this.options = options;
    // The renderer accepts only https asset URLs; see local-assets.ts.
    this.projectOptions = { ...options, assetBase: compileBase(options.assetBase) };
    this.root = resolve(options.root ?? process.cwd());
  }

  /** The bytes of an image or font a build that can still be shown imports. */
  asset(fileName: string): ServedAsset | undefined {
    return this.served.get(fileName);
  }

  /** The directories the store scans, for a host that watches them. */
  directories(): Promise<readonly string[]> {
    return templateDirectories(this.root, this.projectOptions.dir);
  }

  private async resolvePath(entryPath: string): Promise<string | undefined> {
    if (!isEntryPath(entryPath) || entryPath.includes("\0")) return undefined;
    const full = resolve(this.root, entryPath);
    const dirs = await this.directories();
    if (!dirs.some((dir) => isWithin(full, dir))) return undefined;
    const real = await realpath(full).catch(() => undefined);
    if (real === undefined) return undefined;
    const realDirs = await Promise.all(dirs.map((dir) => realpath(dir).catch(() => undefined)));
    return realDirs.some((dir) => dir !== undefined && isWithin(real, dir)) ? real : undefined;
  }

  /** The entry path of an absolute file path, when a template entry could live there. */
  entryPathFor(path: string): string | undefined {
    const full = isAbsolute(path) ? path : join(this.root, path);
    const relative = projectPath(this.root, full);
    if (!isEntryPath(relative) || relative.startsWith("..")) return undefined;
    return this.project?.catalog.templates.some((entry) => entry.entryPath === relative) === true ||
      this.project?.catalog.failures.some((entry) => entry.entryPath === relative) === true
      ? relative
      : undefined;
  }

  private build(
    entry: CompiledEntry,
    channel: TemplateChannel,
    authoredSource: string,
    id: string,
    fixture: string | undefined,
    message: EditorMessageSource | undefined,
    warnings: readonly EmailDiagnostic[],
  ): CachedDocument {
    const built = buildChannel(entry, this.family(entry), channel, this.options.assetBase, message);
    // An HTML compile already names the exact files behind it, and a check or a build of the same
    // files names them the same way.
    const rev = entry.trace?.revision ?? hashSource(authoredSource + built.identity);
    const shown = built.content(rev, fixture);
    const content = { ...shown, diagnostics: [...shown.diagnostics, ...warnings] };
    return {
      template: {
        id,
        name: nameOf(entry),
        channel,
        sourceKind: sourceKindOf(entry.entryPath),
        ...(entry.family === undefined ? {} : { family: entry.family }),
        ...(entry.locale === undefined ? {} : { locale: entry.locale }),
      },
      file: entry.entryPath,
      content,
      authoredSource,
      rev,
      variables: variablesOf(entry.compiled.schema),
      compiled: entry,
      message,
      warnings,
    };
  }

  private catalogSnapshot(): EditorCatalog {
    return {
      templates: [...this.entries.values()]
        .map((entry) => entry.template)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      diagnostics: [...this.catalogDiagnostics],
    };
  }

  private ensureLoaded(): Promise<EditorCatalog> {
    if (this.loaded) return Promise.resolve(this.catalogSnapshot());
    if (this.initialLoad !== undefined) return this.initialLoad;
    const loading = this.rebuild(false);
    this.initialLoad = loading;
    void loading.then(
      () => {
        if (this.initialLoad === loading) this.initialLoad = undefined;
      },
      () => {
        if (this.initialLoad === loading) this.initialLoad = undefined;
      },
    );
    return loading;
  }

  private async rebuild(emitDocuments: boolean): Promise<EditorCatalog> {
    const previous = new Map(this.entries);
    const { project, input } = await readAndCompile(this.projectOptions);
    // Worked out before the documents are replaced, which nothing may wait in the middle of.
    const warnings = new Map(
      await Promise.all(
        project.catalog.templates.map(
          async (entry) => [entry.entryPath, await this.warningsSinceOpened(entry, input)] as const,
        ),
      ),
    );
    this.project = project;
    this.input = input;
    this.options.onProject?.(project);
    this.entries.clear();
    this.catalogDiagnostics.length = 0;
    this.catalogDiagnostics.push(...project.diagnostics.map((item) => catalogFinding("", item)));

    const readers = readersOf(project.catalog);
    for (const compiled of project.catalog.templates) {
      const message = messageSource(compiled, project.files, readers);
      const source = project.files[compiled.entryPath];
      const authoredSource = typeof source === "string" ? source : "";
      for (const channel of compiled.channels) {
        const id = documentId(compiled.entryPath, channel);
        const next = this.build(
          compiled,
          channel,
          authoredSource,
          id,
          this.fixtures.get(id),
          message,
          warnings.get(compiled.entryPath) ?? [],
        );
        const shown = previous.get(id)?.content;
        // An example the message can no longer show leaves the last render of it on screen.
        const { fixtures, fixture, render, diagnostics } = next.content;
        const refused =
          // A generated case the message refuses is an answer, and the last render is no part of it.
          next.content.generated === undefined &&
          render === null &&
          shown?.render != null &&
          (fixture === null || fixture === shown.fixture) &&
          diagnostics.some((item) => item.severity === "error");
        this.entries.set(
          id,
          refused
            ? {
                ...next,
                content: {
                  ...outlived(shown, next.content, diagnostics),
                  ...(fixture === null ? {} : { fixtures }),
                },
              }
            : next,
        );
        this.keepBuild(id, next);
      }
    }
    // An entry that stops building keeps its documents on the last build that worked, marked stale
    // with the findings that say why. One that never built has no document yet, only findings.
    for (const failed of project.catalog.failures) {
      const source = project.files[failed.entryPath];
      const authoredSource = typeof source === "string" ? source : "";
      this.catalogDiagnostics.push(
        ...failed.diagnostics.map((item) => catalogFinding(failed.entryPath, item)),
      );
      for (const [id, before] of previous) {
        if (before.file !== failed.entryPath) continue;
        this.entries.set(id, {
          ...before,
          content: behind(before.content, failed.diagnostics),
          authoredSource,
          rev: hashSource(authoredSource + JSON.stringify(failed.diagnostics)),
          broken: failed.diagnostics,
        });
      }
    }
    this.serveAssets(project);
    this.loaded = true;

    if (emitDocuments) {
      for (const [id, entry] of this.entries) {
        if (moved(previous.get(id), entry)) this.publishEntry(id, entry);
      }
    }
    for (const listener of this.catalogListeners) listener();
    return this.catalogSnapshot();
  }

  /**
   * What an HTML message asks of its sender that it did not when this server first showed it. A
   * change made anywhere counts, whether in the editor, by a command or in another program.
   */
  private async warningsSinceOpened(
    now: CompiledEntry,
    input: CompileProjectInput,
  ): Promise<readonly SenderWarning[]> {
    const opened = this.builds.get(now.entryPath)?.find((build) => build.opened);
    return opened === undefined ? [] : this.askedSince(opened, now, input);
  }

  private async askedSince(
    earlier: EarlierBuild,
    now: CompiledEntry,
    input: CompileProjectInput,
  ): Promise<readonly SenderWarning[]> {
    const revision = now.trace?.revision;
    if (revision === undefined || earlier.revision === revision) return [];
    // A message no edit since has touched is neither compared nor given its example cases again.
    const known = this.asked.get(earlier);
    if (known?.revision === revision) return known.warnings;
    const warnings = await senderWarnings(
      earlier,
      { entry: now, input },
      await senderImpact(earlier.entry, now),
    );
    this.asked.set(earlier, { revision, warnings });
    return warnings;
  }

  private keepBuild(id: string, { rev, compiled, authoredSource }: CachedDocument): void {
    const kept = this.builds.get(id) ?? [];
    if (kept.at(-1)?.revision === rev) return;
    // Undoing comes back to an earlier build, which is then the latest again and still the same one.
    const opened =
      kept.length === 0 || kept.some((build) => build.opened && build.revision === rev);
    const next: readonly EarlierBuild[] = [
      ...kept.filter((build) => build.revision !== rev),
      {
        revision: rev,
        at: new Date().toISOString(),
        opened,
        entry: compiled,
        source: authoredSource,
      },
    ];
    const extra = next.length > KEPT_BUILDS ? next.find((build) => !build.opened) : undefined;
    this.builds.set(
      id,
      next.filter((build) => build !== extra),
    );
  }

  private serveAssets(project: LoadedProject): void {
    for (const asset of project.catalog.assets) {
      const bytes = project.files[asset.path];
      if (bytes !== undefined && typeof bytes !== "string")
        this.served.set(asset.fileName, { contentType: asset.contentType, bytes });
    }
    const reachable = new Set(
      [
        project.catalog.assets,
        ...[...this.entries.values()].map((entry) => entry.compiled.assets),
        ...[...this.builds.values()].flat().map((build) => build.entry.assets),
      ].flatMap((assets) => assets.map((asset) => asset.fileName)),
    );
    for (const name of this.served.keys()) if (!reachable.has(name)) this.served.delete(name);
  }

  async catalog(): Promise<EditorCatalog> {
    return this.ensureLoaded();
  }

  /** The brand the latest project load resolved. */
  async brand(): Promise<LoadedProject["brand"] | undefined> {
    await this.ensureLoaded();
    return this.project?.brand;
  }

  /**
   * Recompile the project after a template, partial, theme or asset changed.
   * `changed` names the file whose change asked for this refresh.
   *
   * This store writes template files itself, so an editor save comes back as a
   * change event indistinguishable from an author's own edit in another program.
   * Recompiling for it would republish the document with no client attached,
   * which is exactly how a foreign edit reaches the editor. A changed file that
   * still holds the bytes the current compile read is already built, so there is
   * nothing to publish and nothing to rebuild. Every other path is a real change.
   */
  async refreshAll(
    options: {
      readonly documents?: boolean | undefined;
      readonly changed?: string | undefined;
    } = {},
  ): Promise<EditorCatalog> {
    const loading = this.initialLoad;
    if (loading !== undefined) await loading;
    else if (!this.loaded) return this.ensureLoaded();
    return this.serialize(async () =>
      (await this.alreadyBuilt(options.changed))
        ? this.catalogSnapshot()
        : this.rebuild(options.documents ?? true),
    );
  }

  /** True when `path` still holds the exact bytes the latest compile read from it. */
  private async alreadyBuilt(path: string | undefined): Promise<boolean> {
    if (path === undefined || this.project === undefined) return false;
    const full = isAbsolute(path) ? path : join(this.root, path);
    const found = this.project.files[projectPath(this.root, full)];
    if (found === undefined) return false;
    const known = typeof found === "string" ? Buffer.from(found, "utf8") : found;
    const disk = await readFile(full).catch(() => undefined);
    if (disk === undefined) return false;
    return Buffer.from(known).equals(disk);
  }

  async list(): Promise<ReadonlyArray<EditorTemplate>> {
    return (await this.catalog()).templates;
  }

  async open(id: string): Promise<EditorSnapshot | undefined> {
    if (!this.loaded) await this.ensureLoaded();
    const entry = this.entries.get(id);
    if (entry === undefined) return undefined;
    return {
      id: null,
      name: entry.template.name,
      rev: entry.rev,
      variables: entry.variables,
      metadata: {},
      ...entry.content,
      origin: {
        kind: entry.template.sourceKind,
        file: entry.file,
        authoredSource: entry.authoredSource,
      },
      access: { kind: "editable" },
    };
  }

  /**
   * Atomically replace the complete entry after a fresh disk check, one save at a time with every
   * other editor and `editProject` call on this project root, in any process. Arbitrary external
   * writers do not participate: the final check and rename are not a filesystem compare-and-swap,
   * so authors must resolve overlapping saves externally.
   */
  async saveSource(
    id: string,
    baseRev: string,
    authoredSource: string,
    client?: string,
  ): Promise<SaveOutcome> {
    if (Buffer.byteLength(authoredSource, "utf8") > EDITOR_MAX_SOURCE_BYTES)
      return { ok: false, kind: "refused", error: EDITOR_SOURCE_TOO_LARGE_MESSAGE };
    await this.ensureLoaded();
    return this.serialize(async () => {
      const done = await withProjectWriter(this.root, (writer) =>
        this.replaceSource(writer, id, baseRev, authoredSource, client),
      );
      return done?.value ?? { ok: false, kind: "refused", error: EDIT_LOCK_BUSY };
    });
  }

  private async replaceSource(
    writer: ProjectWriter,
    id: string,
    baseRev: string,
    authoredSource: string,
    client: string | undefined,
  ): Promise<SaveOutcome> {
    // An HTML document's revision covers every file it reads, and one of the others can have
    // changed a moment before the watcher says so.
    if (this.entries.get(id)?.template.sourceKind === "html") await this.rebuild(true);
    const entry = this.entries.get(id);
    const path = entry === undefined ? undefined : await this.resolvePath(entry.file);
    if (entry === undefined || path === undefined)
      return { ok: false, kind: "missing", error: "Template not found." };
    const disk = await readFile(path, "utf8");
    if (entry.rev !== baseRev || disk !== entry.authoredSource) {
      await this.rebuild(true);
      return {
        ok: false,
        kind: "conflict",
        error: "Source changed on disk. Reload before saving.",
        actualRev: this.entries.get(id)?.rev ?? entry.rev,
      };
    }
    if (!(await writer.replace(path, disk, authoredSource))) {
      await this.rebuild(true);
      return {
        ok: false,
        kind: "conflict",
        error: "Source changed on disk. Reload before saving.",
        actualRev: this.entries.get(id)?.rev ?? entry.rev,
      };
    }
    await noteEdit(this.root, {
      file: entry.file,
      before: disk,
      after: authoredSource,
      burst: client,
    });
    await this.rebuildFor(id, client);
    const saved = this.entries.get(id);
    return saved === undefined
      ? { ok: false, kind: "missing", error: "The saved entry is no longer discoverable." }
      : { ok: true, rev: saved.rev };
  }

  /** Rebuild after a write `client` asked for, whose own document alone hears of it as its own. */
  private async rebuildFor(id: string, client: string | undefined): Promise<void> {
    const previous = new Map(this.entries);
    await this.rebuild(false);
    for (const [changedId, changed] of this.entries) {
      if (moved(previous.get(changedId), changed))
        this.publishEntry(changedId, changed, changedId === id ? client : undefined);
    }
  }

  /**
   * Plan, make, undo or redo one edit of an HTML project for the client editing document `id`.
   * The result carries the revision that document has afterwards.
   */
  async editProject(
    id: string,
    request:
      | {
          readonly action: "plan" | "apply";
          readonly edit: ProjectEdit;
          /** One of a run of quick saves of text somebody is typing. */
          readonly typing?: boolean | undefined;
        }
      | { readonly action: "undo" | "redo"; readonly step?: string | undefined },
    client?: string,
  ): Promise<(ProjectEditResult & { readonly rev: string }) | undefined> {
    await this.ensureLoaded();
    return this.serialize(async () => {
      if (!this.entries.has(id)) return undefined;
      const result = await ("edit" in request
        ? editProject(this.projectOptions, request.edit, {
            dryRun: request.action === "plan",
            burst: request.typing === true ? client : undefined,
          })
        : request.action === "undo"
          ? undoProjectEdit(this.projectOptions, { step: request.step })
          : redoProjectEdit(this.projectOptions, { step: request.step }));
      if (result.ok && result.written) await this.rebuildFor(id, client);
      // The files moved on before the watcher said so. That change is somebody else's, and a client
      // told otherwise would keep saving over the revision from before it.
      if (!result.ok && result.kind === "stale") await this.rebuild(true);
      const entry = this.entries.get(id);
      return entry === undefined ? undefined : { ...result, rev: entry.rev };
    });
  }

  /** What `undo` and `redo` would take back or make again now. */
  history(): Promise<EditHistory> {
    return editHistory(this.projectOptions);
  }

  /** The channels and languages of the message an entry is of, as the project has them now. */
  private family(entry: CompiledEntry): readonly CompiledEntry[] {
    return familyOf(entry, this.project?.catalog.templates ?? []);
  }

  /** The web page of a document's current build, or null while there is none. */
  async page(id: string, fixture: string): Promise<EditorPageRender | null> {
    await this.ensureLoaded();
    const entry = this.entries.get(id);
    if (entry?.content.channel !== "email" || entry.content.preview.status === "stale") return null;
    const chosen = choose(entry.compiled, this.family(entry.compiled), fixture);
    return chosen.fixture === fixture && shows(chosen)
      ? pageRender(chosen.entry, fixture, entry.rev, this.options.assetBase)
      : null;
  }

  /** The earlier builds of a document, newest first. */
  async earlier(id: string): Promise<ReadonlyArray<Omit<EarlierBuild, "entry" | "source">>> {
    await this.ensureLoaded();
    const shown = this.entries.get(id)?.content.render?.revision;
    return (this.builds.get(id) ?? [])
      .filter((build) => build.revision !== shown)
      .map(({ revision, at, opened }) => ({ revision, at, opened }))
      .toReversed();
  }

  /** An earlier build beside the one on screen, both given the example the current one declares. */
  async compare(
    id: string,
    revision: string,
    fixture: string,
  ): Promise<EditorComparison | undefined> {
    await this.ensureLoaded();
    const entry = this.entries.get(id);
    const earlier = this.builds.get(id)?.find((build) => build.revision === revision);
    if (entry === undefined || earlier === undefined) return undefined;
    const chosen = choose(entry.compiled, this.family(entry.compiled), fixture);
    if (chosen.fixture !== fixture) return undefined;
    const { input } = this;
    const comparison = compareBuilds(
      earlier,
      chosen.entry,
      entry.template.channel,
      fixture,
      this.options.assetBase,
      this.projectOptions.assetBase,
    );
    // While the source does not compile, `compiled` is the last build that did, not what is open.
    if (entry.broken !== undefined)
      return {
        ...comparison,
        changes: null,
        ...(entry.compiled.trace === undefined
          ? {}
          : { sender: { status: "unknown", reason: reasonOf(entry.broken) } }),
      };
    return entry.compiled.trace === undefined || input === undefined
      ? comparison
      : {
          ...comparison,
          sender: {
            status: "compared",
            warnings: await this.askedSince(earlier, entry.compiled, input),
          },
        };
  }

  /**
   * The inputs no example holds that a document was tried with, at the revision they are of. They
   * are worked out when a page asks and not while somebody types.
   */
  async cases(
    id: string,
  ): Promise<{ readonly rev: string; readonly cases: readonly EditorCase[] } | undefined> {
    await this.ensureLoaded();
    const entry = this.entries.get(id);
    if (entry === undefined) return undefined;
    const { compiled, rev } = entry;
    const known = this.tried.get(compiled);
    if (known !== undefined || compiled.trace === undefined) return { rev, cases: known ?? [] };
    const rowKeys = rowKeysOf([compiled, ...this.family(compiled)]);
    const { results } = new CaseRunner(compiled, factsOf(compiled), rowKeys).cover({
      limit: CASE_LIMITS.entry,
    });
    const cases = results.map(listedCase);
    this.tried.set(compiled, cases);
    return { rev, cases };
  }

  /**
   * Show another declared fixture of a document, or one of its generated cases. It re-renders the same
   * compile, so the revision does not move; the resulting document reaches every
   * watcher on the change stream, attributed to the client that asked.
   *
   * It runs in the mutation queue for the same reason a save does: the viewed
   * fixture is part of the entry, and a rebuild that straddled the switch would
   * take its own snapshot from before it and its render from after it, then
   * publish the difference with no client.
   */
  async viewFixture(id: string, fixture: string, client?: string): Promise<FixtureOutcome> {
    if (!this.loaded) await this.ensureLoaded();
    return this.serialize(async () => {
      const entry = this.entries.get(id);
      if (entry === undefined) return { ok: false, kind: "missing", error: "template not found" };
      if (
        !entry.content.fixtures.includes(fixture) &&
        choose(entry.compiled, this.family(entry.compiled), fixture).fixture !== fixture
      )
        return {
          ok: false,
          kind: "refused",
          error: `Template declares no fixture named ${JSON.stringify(fixture)}.`,
        };
      const built = this.build(
        entry.compiled,
        entry.template.channel,
        entry.authoredSource,
        id,
        fixture,
        entry.message,
        entry.warnings,
      );
      const next =
        entry.broken === undefined
          ? built
          : { ...entry, content: behind(built.content, entry.broken) };
      this.fixtures.set(id, fixture);
      this.entries.set(id, next);
      this.publishEntry(id, next, client);
      return { ok: true };
    });
  }

  private publishEntry(id: string, entry: CachedDocument, client?: string): void {
    const change: StoreChange = {
      id,
      rev: entry.rev,
      authoredSource: entry.authoredSource,
      variables: entry.variables,
      ...(client === undefined ? {} : { sourceClient: client }),
      ...entry.content,
    };
    for (const listener of this.listeners) listener(change);
  }

  subscribe(listener: (change: StoreChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeCatalog(listener: () => void): () => void {
    this.catalogListeners.add(listener);
    return () => this.catalogListeners.delete(listener);
  }
}
