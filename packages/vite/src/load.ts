import { resolve } from "node:path";

import type { BrandPlugin } from "@samva/markup/brand";
import { legacyTemplates } from "@samva/markup/compiler";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";
import { DEFAULT_ISSUE_LAYOUT } from "@samva/markup/markdown";

import { brandDiagnostics, resolveBrand, type BrandResolution, type BrandResolver } from "./brand";
import { compileProject, type CompiledProject, type CompileProjectInput } from "./compile";
import {
  discoverHtmlEntries,
  discoverIssues,
  projectPath,
  readProjectFiles,
  templateDirectories,
} from "./layout";
import { identifyEntries, readProjectConfig, strayPins } from "./project-config";
import type { ProjectFiles } from "./project-files";
import {
  PROJECT_THEME_FILE,
  projectThemePath,
  readProjectThemeCss,
  resolveThemePath,
} from "./theme";

// Reading a project from disk and compiling it, once per call. Nothing here is remembered.

export interface ProjectOptions {
  /** The project root: `theme.css`, shared imports and `.samva/` live here. Default: the working directory. */
  readonly root?: string | undefined;
  /**
   * The templates directory, relative to `root` (or absolute, inside it). When set, only it is
   * scanned; otherwise `templates/` and `emails/` are, whichever exist.
   */
  readonly dir?: string | undefined;
  /** The HTML email that lays out issues/*.md; default `layout.html` at the project root. */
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
  readonly files: ProjectFiles;
  readonly catalog: CompiledProject;
  /** The theme path, project-relative; `undefined` when theming is off or the file is absent. */
  readonly themePath: string | undefined;
  readonly brand: BrandResolution;
  /** Brand findings and project-level findings (a duplicate id, a TSX template). */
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
  const [dirs, config, files, issuePaths] = await Promise.all([
    templateDirectories(root, options.dir),
    readProjectConfig(root),
    readProjectFiles(root),
    discoverIssues(root),
  ]);
  // Without its settings a project has no ids to publish under, so nothing is compiled.
  const discovered = config.ok ? await discoverHtmlEntries(root, dirs) : [];
  const directories = dirs.map((path) => projectPath(root, path));
  const identified = config.ok ? identifyEntries(discovered, directories, config.ids) : [];
  const issueLayout = projectPath(root, resolve(root, options.issueLayout ?? DEFAULT_ISSUE_LAYOUT));
  const entries = discovered.filter(
    (path) => path !== issueLayout && (only === undefined || only.includes(path)),
  );
  // A TSX template is read only to be reported: one in a templates directory, or an issue layout.
  const layouts = ["layout.tsx", issueLayout, issueLayout.replace(/\.html$/, ".tsx")];
  const legacy = legacyTemplates(
    Object.fromEntries(
      Object.entries(files).filter(
        ([path]) =>
          layouts.includes(path) ||
          directories.some((directory) => directory === "" || path.startsWith(`${directory}/`)),
      ),
    ),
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
    legacy,
    issues: only === undefined ? issuePaths : issuePaths.filter((path) => only.includes(path)),
    issueLayout,
    assetBase: options.assetBase ?? "",
    brandPlugin: options.brandPlugin,
    // The compiler reads theme.css among the files unless it is given the theme, so none is empty.
    ...(options.theme === false
      ? { theme: { css: "", path: PROJECT_THEME_FILE } }
      : themeCss === undefined || themePath === undefined
        ? {}
        : { theme: { css: themeCss, path: themePath } }),
    ...(brand.ok && brand.brand !== undefined ? { brand: brand.brand } : {}),
  };
  return {
    root,
    files,
    input,
    themePath,
    brand,
    diagnostics: [
      ...(config.ok ? strayPins(identified, config.ids, files) : config.diagnostics),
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
