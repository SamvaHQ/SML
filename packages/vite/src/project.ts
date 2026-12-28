import { watch } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import { assetUrl } from "@samva/markup/brand";
import type { BrandPlugin, AssetEntry } from "@samva/markup/brand";
import { introducedErrors, TEMPLATE_NAME_PATTERN } from "@samva/markup/compiler";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";
import type { SourceReplacement } from "@samva/markup/edit";

import { brandDiagnostics, resolveBrand, type BrandResolution, type BrandResolver } from "./brand";
import {
  compileProject,
  finding,
  renderChannelFixture,
  renderEmailFixtures,
  type CompiledProject,
  type CompileProjectInput,
} from "./compile";
import { identifyEntries, readProjectProfile, strayPins } from "./html-profile";
import { EDIT_LOCK_BUSY, withProjectWriter, type ProjectWriter } from "./internal/project-writer";
import {
  discoverEntries,
  discoverHtmlEntries,
  discoverIssues,
  projectPath,
  readProjectFiles,
  SAMVA_DIR,
  templateDirectories,
  toPosix,
  type ProjectFiles,
} from "./layout";
import { compileBase, restoreBase } from "./local-assets";
import { projectThemePath, readProjectThemeCss, resolveThemePath } from "./theme";

// A project is a folder of templates, in one of two profiles. In a TSX project
// every `.tsx` under the templates directory is a candidate entry, and the
// compiler decides which are templates: an entry it reports `no-template` for is
// an ordinary module that other templates import. Identity is what the
// definition declares, never its path. In an HTML project (`sml.json` says so)
// each directory is a message and each `email.html`, `whatsapp.html` or
// `sms.txt` in it is one channel, identified by its path or by a pin in
// `sml.json`. In both, nothing is evaluated and one id naming two templates is a
// reported error.

export * from "./compile";
export type { BrandResolution, BrandResolver, BrandWarning, ResolvedBrand } from "./brand";
export type { IdentifiedEntry } from "./html-profile";
export {
  DEFAULT_TEMPLATE_DIRS,
  discoverEntries,
  discoverHtmlEntries,
  discoverIssues,
  PROJECT_CONFIG,
  readProjectFiles,
  SAMVA_DIR,
  templateDirectories,
  type ProjectFiles,
} from "./layout";

export interface ProjectOptions {
  /** The project root: `theme.css`, shared imports and `.samva/` live here. Default: the working directory. */
  readonly root?: string | undefined;
  /**
   * The templates directory, relative to `root` (or absolute, inside it). When set, only it is
   * scanned; otherwise `templates/` and `emails/` are, whichever exist.
   */
  readonly dir?: string | undefined;
  /** TSX layout for issues/*.md; default layout.tsx at the project root. */
  readonly issueLayout?: string | undefined;
  /** Host-owned brand resolution. Brand imports fail when no resolver is supplied. */
  readonly brandResolver?: BrandResolver | undefined;
  /** Brand import specifier and footer markers passed to the compiler. */
  readonly brandPlugin?: BrandPlugin | undefined;
  /** Theme stylesheet relative to `root`; `false` compiles with no project theme. Default `theme.css`. */
  readonly theme?: string | false | undefined;
  /**
   * Where imported assets are served from. A template that imports none needs none; an import
   * with no base is a finding.
   */
  readonly assetBase?: string | undefined;
}

/** A project compiled: its catalog, and the findings about the project as a whole. */
export interface LoadedProject {
  readonly root: string;
  /** How the project's templates are written. */
  readonly profile: "tsx" | "html";
  readonly files: ProjectFiles;
  readonly catalog: CompiledProject;
  /** The theme path, project-relative; `undefined` when theming is off or the file is absent. */
  readonly themePath: string | undefined;
  readonly brand: BrandResolution;
  /** Brand findings and project-level findings (a duplicate id). */
  readonly diagnostics: readonly EmailDiagnostic[];
}

/** Resolve the root a set of options names. */
export const projectRoot = (options: Pick<ProjectOptions, "root">): string =>
  resolve(options.root ?? process.cwd());

/** Everything a compile needs, read from disk once. */
interface ReadProject extends Omit<LoadedProject, "catalog"> {
  readonly input: CompileProjectInput;
}

const readProject = async (
  options: ProjectOptions,
  only: readonly string[] | undefined,
): Promise<ReadProject> => {
  const root = projectRoot(options);
  const [dirs, profile] = await Promise.all([
    templateDirectories(root, options.dir),
    readProjectProfile(root),
  ]);
  const html = profile.kind !== "tsx";
  const [discovered, issuePaths, files] = await Promise.all([
    profile.kind === "invalid"
      ? []
      : html
        ? discoverHtmlEntries(root, dirs)
        : discoverEntries(root, dirs),
    discoverIssues(root),
    readProjectFiles(root, { html }),
  ]);
  const identified =
    profile.kind === "html"
      ? identifyEntries(
          discovered,
          dirs.map((path) => projectPath(root, path)),
          profile.profile,
        )
      : [];
  const issueLayout = projectPath(root, resolve(root, options.issueLayout ?? "layout.tsx"));
  const hasIssueLayout = options.issueLayout !== undefined || issuePaths.length > 0;
  const entries = discovered.filter(
    (path) =>
      (!hasIssueLayout || path !== issueLayout) && (only === undefined || only.includes(path)),
  );
  const themeFile = resolveThemePath(root, options.theme);
  const themeCss = await readProjectThemeCss(themeFile);
  const themePath =
    themeFile === undefined || themeCss === undefined
      ? undefined
      : projectThemePath(root, themeFile);
  const brand = await resolveBrand(files, themePath, options.brandResolver, options.brandPlugin);
  const input: CompileProjectInput = {
    files,
    entries,
    identities: new Map(identified.map((entry) => [entry.path, entry])),
    issues: only === undefined ? issuePaths : issuePaths.filter((path) => only.includes(path)),
    issueLayout,
    assetBase: options.assetBase ?? "",
    brandPlugin: options.brandPlugin,
    ...(themeCss === undefined || themePath === undefined
      ? {}
      : { theme: { css: themeCss, path: themePath } }),
    ...(brand.ok && brand.brand !== undefined ? { brand: brand.brand } : {}),
  };
  return {
    root,
    profile: html ? "html" : "tsx",
    files,
    input,
    themePath,
    brand,
    diagnostics: [
      ...(profile.kind === "invalid" ? profile.diagnostics : []),
      ...(profile.kind === "html" ? strayPins(identified, profile.profile, files) : []),
      ...brandDiagnostics(brand),
    ],
  };
};

/**
 * Read, resolve the brand of, and compile every template in a project. `only`
 * limits compilation to the named project-relative entries.
 */
export const loadProject = async (
  options: ProjectOptions = {},
  only?: readonly string[] | undefined,
): Promise<LoadedProject> => {
  const { input, ...project } = await readProject(options, only);
  const catalog = await compileProject(input);
  return {
    ...project,
    catalog,
    diagnostics: [...project.diagnostics, ...catalog.diagnostics],
  };
};

/** Exact replacements in one file of an HTML project, bound to what their author was looking at. */
export interface ProjectEdit {
  /** The template the edit was read from, and the `trace.revision` it had then. */
  readonly template: string;
  readonly revision: string;
  /** A file that template reads, project-relative. */
  readonly file: string;
  /** Offsets into the file as it was at that revision, each with the text it replaces. */
  readonly replacements: readonly SourceReplacement[];
}

/** A template that reads an edited file, before and after the edit. */
export interface EditedTemplate {
  readonly id: string;
  readonly entryPath: string;
  readonly before: string;
  readonly after: string;
}

export type ProjectEditResult =
  | {
      readonly ok: true;
      /** Every template whose revision the edit moved. */
      readonly templates: readonly EditedTemplate[];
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

const errorsIn = (project: CompiledProject): readonly EmailDiagnostic[] => [
  ...project.failures.flatMap((entry) => entry.diagnostics),
  ...project.templates.flatMap((entry) => [
    ...entry.diagnostics,
    ...Object.values(entry.fixtureDiagnostics ?? {}).flat(),
  ]),
];

const refuseEdit = (
  edit: ProjectEdit,
  kind: "stale" | "refused",
  message: string,
): ProjectEditResult => ({
  ok: false,
  kind,
  diagnostics: [
    finding(kind === "stale" ? "stale-edit" : "edit-refused", "error", message, {
      origins: [{ fileName: edit.file, lineNumber: 1, columnNumber: 1 }],
    }),
  ],
});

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

/**
 * Write one source edit to disk, after proving it is still about the text its author saw and
 * leaves every template of the project compiling as well as it did. Nothing is written otherwise.
 *
 * Edits of one project root, and the local editor's saves, run one after another even from
 * different processes, so of two edits read from the same revision the second is `stale`. Another
 * program writing the same file takes no part in that: a change it makes before the final
 * comparison is `stale` too, and one it makes in the instant after is overwritten.
 */
export const editProject = async (
  options: ProjectOptions,
  edit: ProjectEdit,
): Promise<ProjectEditResult> => {
  const done = await withProjectWriter(projectRoot(options), (writer) =>
    applyEdit(options, edit, writer),
  );
  return done?.value ?? refuseEdit(edit, "refused", EDIT_LOCK_BUSY);
};

const applyEdit = async (
  options: ProjectOptions,
  edit: ProjectEdit,
  writer: ProjectWriter,
): Promise<ProjectEditResult> => {
  const refuse = (kind: "stale" | "refused", message: string): ProjectEditResult =>
    refuseEdit(edit, kind, message);
  // The address images are served from is no part of a revision, so an edit needs none to be checked.
  const { input, root } = await readProject({ assetBase: "/", ...options }, undefined);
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
  if (typeof source !== "string" || !target.trace.files.includes(edit.file))
    return refuse("refused", `${edit.template} reads no text file ${edit.file}.`);
  let next = "";
  let cursor = 0;
  for (const item of edit.replacements.toSorted((left, right) => left.start - right.start)) {
    if (item.start < cursor || item.end < item.start || item.end > source.length)
      return refuse("refused", "The replacements overlap or leave the file.");
    if (source.slice(item.start, item.end) !== item.before)
      return refuse(
        "stale",
        `${edit.file} holds other text at ${item.start}–${item.end} than this edit replaces. Read the source again.`,
      );
    next += source.slice(cursor, item.start) + item.after;
    cursor = item.end;
  }
  next += source.slice(cursor);
  const after = await compileProject({
    ...input,
    files: { ...input.files, [edit.file]: next },
    ...(input.theme?.path === edit.file ? { theme: { ...input.theme, css: next } } : {}),
  });
  const introduced = introducedErrors(errorsIn(before), errorsIn(after));
  if (introduced.length > 0) return { ok: false, kind: "refused", diagnostics: introduced };
  const moved = await changedFile(root, input.files, target.trace.files);
  if (moved !== undefined)
    return refuse("stale", `${moved} changed while the edit was checked. Read it again.`);
  if (!(await writer.replace(join(root, edit.file), source, next)))
    return refuse("stale", `${edit.file} changed while the edit was checked. Read it again.`);
  return {
    ok: true,
    templates: after.templates.flatMap((entry) => {
      const old = before.templates.find((item) => item.entryPath === entry.entryPath);
      if (entry.trace === undefined || old?.trace === undefined) return [];
      if (entry.trace.revision === old.trace.revision) return [];
      return [
        {
          id: entry.id,
          entryPath: entry.entryPath,
          before: old.trace.revision,
          after: entry.trace.revision,
        },
      ];
    }),
  };
};

/** Paths under these are the tool's own output, not project source. */
const IGNORED_WATCH = [SAMVA_DIR, ".git", "node_modules"];

/** A live project over a directory, reloaded when its source changes. */
export interface ProjectSession {
  readonly load: () => Promise<LoadedProject>;
  readonly current: () => LoadedProject | undefined;
  /** Called with the project-relative path of each changed file; `.samva/` and `node_modules` are ignored. */
  readonly subscribe: (listener: (path: string) => void) => () => void;
  readonly close: () => Promise<void>;
}

/**
 * The authoring loop: one watcher, one brand resolver, a catalog reloaded on
 * demand. Each `load` re-reads the project and recompiles every template, so a
 * partial that changed reaches every template that imports it.
 */
export const createProjectSession = (options: ProjectOptions = {}): ProjectSession => {
  const root = projectRoot(options);
  let latest: LoadedProject | undefined;
  const listeners = new Set<(path: string) => void>();
  const observer = watch(root, { recursive: true }, (_event, name) => {
    const changed = name === null ? "" : toPosix(name.toString());
    if (IGNORED_WATCH.some((ignored) => changed === ignored || changed.startsWith(`${ignored}/`)))
      return;
    if (changed.split("/").includes("node_modules")) return;
    for (const listener of listeners) listener(changed);
  });
  return {
    load: async () => {
      latest = await loadProject(options);
      return latest;
    },
    current: () => latest,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close: async () => {
      observer.close();
      listeners.clear();
    },
  };
};

export interface ExportedFixture {
  readonly fixture: string;
  readonly html?: string | undefined;
  readonly text?: string | undefined;
  readonly sms?: string | undefined;
  readonly whatsapp?: string | undefined;
}

export interface ProjectExportReceipt {
  readonly templates: readonly {
    readonly id: string;
    readonly entryPath: string;
    readonly fixtures: readonly ExportedFixture[];
  }[];
  readonly assets: { readonly base: string; readonly assets: readonly AssetEntry[] };
  readonly diagnostics: readonly EmailDiagnostic[];
}

/**
 * Where an export serves its assets from when the caller names no origin.
 *
 * An export writes one page at `templates/<id>/<fixture>.html` and every asset
 * once at `assets/<content address>`, so the base a page resolves against is
 * the path from its own directory back to that one. A template id is one path
 * segment, so every page sits at the same depth and one base serves them all.
 */
export const DEFAULT_EXPORT_ASSET_BASE = "../../assets";

/**
 * The path an export writes, or `undefined` when a name would leave the root.
 * The compiler already refuses an id or a fixture key that is not one path
 * segment, so this is the guard rather than the contract: the same pattern,
 * plus a containment check, so a name that reaches `join` can never address a
 * file the export does not own.
 */
const exportPath = (out: string, ...segments: readonly string[]): string | undefined => {
  if (!segments.every((segment) => TEMPLATE_NAME_PATTERN.test(segment))) return undefined;
  const path = join(out, ...segments);
  const inside = relative(out, path);
  return inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)
    ? undefined
    : path;
};

const unsafeExportName = (kind: string, value: string): EmailDiagnostic =>
  finding(
    "unsafe-export-name",
    "error",
    `${kind} ${JSON.stringify(value)} is not one path segment, so an export cannot write a file for it. Use letters, digits, ".", "_" and "-", starting with a letter, digit or "_".`,
  );

/**
 * Render every template's fixtures to files beside the bytes of every asset they
 * reference, with the manifest that maps each address to its file. Email
 * fixtures write `<fixture>.html` and `<fixture>.txt`; a template's SMS and
 * WhatsApp channels write `<fixture>.sms.txt` and `<fixture>.whatsapp.json`.
 *
 * A relative `assetBase` is accepted, and the written page resolves its images
 * from the directory it sits in. Delivery keeps refusing relative references,
 * because an inbox has no directory to resolve one against, so an export
 * destined for sending names the https origin it will be served from instead.
 */
export const exportProject = async (
  input: ProjectOptions & { readonly out: string },
): Promise<ProjectExportReceipt> => {
  const out = resolve(input.out);
  const base = input.assetBase ?? DEFAULT_EXPORT_ASSET_BASE;
  const project = await loadProject({ ...input, assetBase: compileBase(base) });
  const { catalog } = project;
  const diagnostics: EmailDiagnostic[] = [
    ...project.diagnostics,
    ...catalog.failures.flatMap((failure) => failure.diagnostics),
    ...[...catalog.templates, ...catalog.issues].flatMap((entry) => entry.diagnostics),
  ];
  const templates: ProjectExportReceipt["templates"][number][] = [];
  // oxlint-disable no-await-in-loop -- A few small writes per template; sequential keeps the receipt in catalog order.
  for (const entry of [...catalog.templates, ...catalog.issues]) {
    const directory = exportPath(
      out,
      entry.entryPath.endsWith(".md") ? "issues" : "templates",
      entry.id,
    );
    if (directory === undefined) {
      diagnostics.push(unsafeExportName("Template id", entry.id));
      continue;
    }
    await mkdir(directory, { recursive: true });
    const rendered = entry.channels.includes("email") ? renderEmailFixtures(entry) : [];
    const exported: ExportedFixture[] = [];
    for (const fixture of Object.keys(entry.fixtures)) {
      const write = async (name: string, content: string): Promise<string | undefined> => {
        const path = exportPath(
          out,
          entry.entryPath.endsWith(".md") ? "issues" : "templates",
          entry.id,
          name,
        );
        if (path === undefined) {
          diagnostics.push(unsafeExportName("Fixture name", fixture));
          return undefined;
        }
        await writeFile(path, content, "utf8");
        return toPosix(relative(out, path));
      };
      const email = rendered.find((result) => result.fixture === fixture);
      diagnostics.push(...(email?.diagnostics ?? []));
      const sms = entry.channels.includes("sms")
        ? renderChannelFixture(entry, "sms", fixture)
        : undefined;
      const whatsapp = entry.channels.includes("whatsapp")
        ? renderChannelFixture(entry, "whatsapp", fixture)
        : undefined;
      for (const result of [sms, whatsapp])
        if (result?.ok === false) diagnostics.push(...result.diagnostics);
      exported.push({
        fixture,
        ...(email?.rendered === undefined
          ? {}
          : {
              html: await write(`${fixture}.html`, restoreBase(email.rendered.html, base)),
              text: await write(`${fixture}.txt`, email.rendered.text),
            }),
        ...(sms?.ok === true && sms.channel === "sms"
          ? { sms: await write(`${fixture}.sms.txt`, sms.text) }
          : {}),
        ...(whatsapp?.ok === true && whatsapp.channel === "whatsapp"
          ? {
              whatsapp: await write(
                `${fixture}.whatsapp.json`,
                restoreBase(JSON.stringify(whatsapp.message, null, 2), base),
              ),
            }
          : {}),
      });
    }
    templates.push({ id: entry.id, entryPath: entry.entryPath, fixtures: exported });
  }
  // oxlint-enable no-await-in-loop

  // The address is the file name, so the manifest is the whole mapping an
  // exported page needs: `<base>/<fileName>` is the URL the compiler wrote.
  const assetDirectory = join(out, "assets");
  if (catalog.assets.length > 0) await mkdir(assetDirectory, { recursive: true });
  await Promise.all(
    catalog.assets.map((asset) => {
      const bytes = project.files[asset.path];
      return bytes === undefined || typeof bytes === "string"
        ? Promise.resolve()
        : writeFile(join(assetDirectory, asset.fileName), bytes);
    }),
  );
  const receipt: ProjectExportReceipt = {
    templates,
    assets: { base, assets: catalog.assets },
    diagnostics,
  };
  await mkdir(out, { recursive: true });
  await writeFile(
    join(out, "catalog.json"),
    `${JSON.stringify(
      {
        ...receipt,
        assets: {
          base,
          assets: catalog.assets.map((asset) => ({ ...asset, url: assetUrl(asset, base) })),
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  return receipt;
};
