import { resolve } from "node:path";

import type { BrandPlugin } from "@samva/markup/brand";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";

import { brandDiagnostics, resolveBrand, type BrandResolution, type BrandResolver } from "./brand";
import { compileProject, type CompiledProject, type CompileProjectInput } from "./compile";
import { identifyEntries, readProjectProfile, strayPins } from "./html-profile";
import {
  discoverEntries,
  discoverHtmlEntries,
  discoverIssues,
  projectPath,
  readProjectFiles,
  templateDirectories,
  type ProjectFiles,
} from "./layout";
import { projectThemePath, readProjectThemeCss, resolveThemePath } from "./theme";

// Reading a project from disk and compiling it, once per call. Nothing here is remembered.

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
export interface ReadProject extends Omit<LoadedProject, "catalog"> {
  readonly input: CompileProjectInput;
}

export const readProject = async (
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

/** A loaded project with what it was compiled from, to compile a part of it again. */
export interface CompiledFrom {
  readonly project: LoadedProject;
  readonly input: CompileProjectInput;
}

export const readAndCompile = async (
  options: ProjectOptions = {},
  only?: readonly string[] | undefined,
): Promise<CompiledFrom> => {
  const { input, ...project } = await readProject(options, only);
  const catalog = await compileProject(input);
  return {
    input,
    project: {
      ...project,
      catalog,
      diagnostics: [...project.diagnostics, ...catalog.diagnostics],
    },
  };
};

/**
 * Read, resolve the brand of, and compile every template in a project. `only`
 * limits compilation to the named project-relative entries.
 */
export const loadProject = async (
  options: ProjectOptions = {},
  only?: readonly string[] | undefined,
): Promise<LoadedProject> => (await readAndCompile(options, only)).project;
