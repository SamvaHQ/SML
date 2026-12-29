import { buildLineMap, lineColumn } from "../diagnostic-model";
import { showsBrand } from "../markdown/shown-brand";
import { parseBrandCss, printBrandCss } from "../theme-css";
import { assetEntry, assetUrl, checkAssetBase, isAssetPath, type AssetEntry } from "./assets";
import type { EmailBrand } from "./brand";
import { parseBrandSpecifier, type BrandPlugin } from "./brand-plugin";
import { parseStylesheet, type Stylesheet } from "./css";
import { EmailCompileError, type EmailDiagnostic } from "./diagnostics";
import { samvaBrandPlugin } from "./samva-brand-plugin";
import { BASE_STYLESHEET_CSS, compileTailwind, type TailwindOptions } from "./tailwind";
import { projectDirectory, resolveFromDirectory, resolveThemeImports } from "./theme-imports";

// The project transform: the stylesheets and assets of a template project. The compiler passes them
// through it before it lowers an entry, so the theme, the brand, the addressed assets and the
// Tailwind sheet are the same wherever a template is compiled.

/** Where this build serves assets from, and how Tailwind is configured. */
export interface TransformOptions {
  readonly assetBase: string;
  /** `false` compiles no Tailwind at all. */
  readonly tailwind?: TailwindOptions | false | undefined;
  /**
   * The brand the project's brand import and `<brand-logo>` and `<brand-footer>` resolve to,
   * supplied by the host. A message that needs a brand fails to compile without one.
   */
  readonly brand?: EmailBrand | undefined;
  /** Names the brand import and marks the footer `<brand-footer>` renders; `samvaBrandPlugin` when omitted. */
  readonly brandPlugin?: BrandPlugin | undefined;
}

/** What reading one project file contributes. */
interface FileReading {
  readonly asset?: AssetEntry | undefined;
  /** The parsed rules, for a stylesheet. */
  readonly sheet?: Stylesheet | undefined;
  readonly diagnostics: readonly EmailDiagnostic[];
}

/**
 * The project path a stylesheet URL names, resolved from the stylesheet's own
 * directory (a leading `/` means the project root), or `undefined` when it
 * climbs out of the project.
 */
export const resolveProjectPath = (from: string, reference: string): string | undefined =>
  resolveFromDirectory(projectDirectory(from), reference.replace(/[?#].*$/, ""));

const readStylesheet = (
  id: string,
  source: string,
  options: TransformOptions,
  assets: ReadonlyMap<string, AssetEntry> = new Map(),
  themeImports = false,
): FileReading => {
  const sheet = parseStylesheet(source, {
    origin: id,
    themeImports,
    resolveFontFile: (reference) => {
      const path = resolveProjectPath(id, reference);
      const entry = path === undefined ? undefined : assets.get(path);
      return entry === undefined ? undefined : assetUrl(entry, options.assetBase);
    },
  });
  const registered: Stylesheet = {
    rules: sheet.rules,
    headAtRules: sheet.headAtRules,
    fontFaces: sheet.fontFaces,
    variables: sheet.variables,
    darkVariables: sheet.darkVariables,
    diagnostics: [],
  };
  return { sheet: registered, diagnostics: sheet.diagnostics };
};

/**
 * Read one project file. A stylesheet is parsed, with its `@font-face` sources resolved against
 * `assets`, the project's addressed files by path. A binary is content-addressed.
 */
const readFile = async (
  id: string,
  source: string | Uint8Array,
  options: TransformOptions,
  assets?: ReadonlyMap<string, AssetEntry>,
): Promise<FileReading> => {
  if (isAssetPath(id)) {
    const bytes = typeof source === "string" ? new TextEncoder().encode(source) : source;
    return { asset: await assetEntry(id, bytes), diagnostics: checkAssetBase(options.assetBase) };
  }
  const text = typeof source === "string" ? source : new TextDecoder().decode(source);
  return id.endsWith(".css") ? readStylesheet(id, text, options, assets) : { diagnostics: [] };
};

export interface ProjectTransform {
  readonly assets: readonly AssetEntry[];
  /**
   * The compiled Tailwind sheet: the default theme, the primitives' rules, the project theme and
   * the utilities the project uses. Without Tailwind, the default theme and the primitives' rules.
   */
  readonly tailwindSheet: Stylesheet | undefined;
  /** Every project stylesheet, parsed, by path. */
  readonly stylesheets: ReadonlyMap<string, Stylesheet>;
  readonly diagnostics: readonly EmailDiagnostic[];
}

/** The Tailwind sheet's stylesheet origin. */
const TAILWIND_ORIGIN = ".samva-tailwind.css";

interface ResolvedTheme {
  readonly stylesheets: ReadonlyMap<string, string>;
  readonly brandCss: string | undefined;
  readonly brandPlugin: BrandPlugin;
}

const BRAND_ELEMENT = /<(brand-logo|brand-footer)(?=[\s/>])/g;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;

/**
 * The brand specifier a project asks for, so a host can fetch that brand before it compiles: the
 * one its theme imports, or the plugin's own when a file only shows the brand with
 * `<brand-logo>` or `<brand-footer>`, or an issue with `<BrandLogo>` or `<BrandFooter>`.
 * `undefined` when the project uses no brand, which includes one that has its own component of that
 * name or only mentions the tag in a comment or in an issue's code. A project that names two brands
 * gets the first here and a refusal from the compile.
 */
export const projectBrandSpecifier = (
  files: Readonly<Record<string, string | Uint8Array>>,
  options: {
    readonly themePath?: string | undefined;
    readonly brandPlugin?: BrandPlugin | undefined;
    /**
     * Whether an issue shows the brand. A host that has `@samva/markup/markdown` can answer from
     * `parseIssue`; a scan that skips fences and code spans answers when this is omitted.
     */
    readonly issueShowsBrand?: ((source: string, path: string) => boolean) | undefined;
  } = {},
): string | undefined => {
  const themePath = options.themePath ?? "theme.css";
  const brandPlugin = options.brandPlugin ?? samvaBrandPlugin;
  const issueShowsBrand = options.issueShowsBrand ?? showsBrand;
  const theme = files[themePath];
  const [imported] =
    typeof theme === "string"
      ? resolveThemeImports(themePath, theme, files, brandPlugin).brandSpecifiers
      : [];
  if (imported !== undefined) return imported;
  const shown = Object.entries(files).some(([path, source]) => {
    if (typeof source !== "string") return false;
    if (path.endsWith(".md")) return issueShowsBrand(source, path);
    return (
      path.endsWith(".html") &&
      [...source.replaceAll(HTML_COMMENT, "").matchAll(BRAND_ELEMENT)].some(
        ([, tag]) => files[`components/${tag}.html`] === undefined,
      )
    );
  });
  return shown ? brandPlugin.specifier : undefined;
};

/**
 * The theme stylesheet's `@import` graph and the brand the project reaches,
 * resolved before anything compiles. An import the compiler cannot resolve, a
 * brand the build was not given, two different brands, or a brand theme
 * outside its grammar refuses the whole compile: a theme that silently lost a
 * layer would ship the wrong look.
 */
const resolveTheme = (
  files: Readonly<Record<string, string | Uint8Array>>,
  tailwind: TailwindOptions | undefined,
  brand: EmailBrand | undefined,
  brandPlugin: BrandPlugin,
): ResolvedTheme => {
  const refusals: EmailDiagnostic[] = [];
  const css = tailwind?.css;
  const themePath = tailwind?.cssPath ?? "theme.css";
  const imports =
    css === undefined ? undefined : resolveThemeImports(themePath, css, files, brandPlugin);
  refusals.push(...(imports?.diagnostics ?? []));
  const origins = [{ fileName: themePath, lineNumber: 1, columnNumber: 1 }];
  const specifiers = imports?.brandSpecifiers ?? [];
  if (specifiers.length > 1)
    refusals.push({
      code: "brand-import-conflict",
      severity: "error",
      message: `The project imports ${specifiers.join(" and ")}; a project compiles against one brand.`,
      origins,
    });
  else if (specifiers.length === 1) {
    const specifier = specifiers[0]!;
    const named = parseBrandSpecifier(specifier, { brandPlugin })?.slug;
    if (brand === undefined)
      refusals.push({
        code: "brand-unavailable",
        severity: "error",
        message: `${themePath} imports ${specifier}, but this build has no brand to resolve it.`,
        origins,
      });
    else if (named !== undefined && named !== brand.slug)
      refusals.push({
        code: "brand-unavailable",
        severity: "error",
        message: `${themePath} imports ${specifier}, but this build resolved brand ${brand.slug}.`,
        origins,
      });
  }
  let brandCss: string | undefined;
  if (refusals.length === 0 && brand !== undefined && specifiers.length > 0) {
    const parsed = parseBrandCss(brand.css);
    if (parsed.isOk()) brandCss = printBrandCss(parsed.value);
    else {
      const lines = buildLineMap(brand.css);
      const specifier = specifiers[0]!;
      for (const finding of parsed.error) {
        const at = lineColumn(lines, finding.span.start);
        refusals.push({
          code: finding.code,
          severity: "error",
          message: `${specifier}: ${finding.message}`,
          origins: [{ fileName: specifier, lineNumber: at.line, columnNumber: at.column }],
        });
      }
    }
  }
  if (refusals.length > 0)
    // oxlint-disable-next-line samva/no-try-catch-or-throw -- A compile refusal is thrown as EmailCompileError, as every other compile refusal is.
    throw new EmailCompileError({ diagnostics: refusals });
  return {
    stylesheets: imports?.stylesheets ?? new Map(),
    brandCss,
    brandPlugin,
  };
};

/** Read a project's stylesheets and assets, then compile the utilities `safelist` names. */
export const transformProject = async (
  files: Readonly<Record<string, string | Uint8Array>>,
  options: TransformOptions,
): Promise<ProjectTransform> => {
  const assets: AssetEntry[] = [];
  const diagnostics: EmailDiagnostic[] = [];
  const stylesheets = new Map<string, Stylesheet>();
  const wanted = options.tailwind === false ? undefined : (options.tailwind ?? {});
  const theme = resolveTheme(files, wanted, options.brand, options.brandPlugin ?? samvaBrandPlugin);
  // Sorted paths make the walk deterministic. Binaries are addressed first, because a
  // stylesheet's `@font-face` resolves to their URLs; within each phase the reads are independent,
  // so they run together.
  const paths = Object.keys(files).sort();
  const binaries = new Map(
    await Promise.all(
      paths
        .filter(isAssetPath)
        .map(async (path) => [path, await readFile(path, files[path]!, options)] as const),
    ),
  );
  const addressed = new Map(
    [...binaries].flatMap(([path, reading]) =>
      reading.asset === undefined ? [] : [[path, reading.asset] as const],
    ),
  );
  const readings = await Promise.all(
    paths.map(
      (path) =>
        binaries.get(path) ??
        (theme.stylesheets.has(path)
          ? readStylesheet(path, theme.stylesheets.get(path)!, options, addressed, true)
          : readFile(path, files[path]!, options, addressed)),
    ),
  );
  for (const [index, path] of paths.entries()) {
    const reading = readings[index]!;
    if (reading.asset !== undefined) assets.push(reading.asset);
    if (reading.sheet !== undefined) stylesheets.set(path, reading.sheet);
    diagnostics.push(...reading.diagnostics);
  }
  // Every project compiles over the default theme and the primitives' rules, whether or not it
  // uses a utility; a build without Tailwind still gets those.
  if (wanted === undefined)
    return {
      assets,
      tailwindSheet: readStylesheet(TAILWIND_ORIGIN, BASE_STYLESHEET_CSS, options).sheet,
      stylesheets,
      diagnostics,
    };
  const compiled = await compileTailwind([], wanted, theme);
  const generated = readStylesheet(TAILWIND_ORIGIN, compiled.css, options, addressed);
  // The project CSS Tailwind compiled is usually also a project file, already reported under its
  // own name; a font finding only it carries still surfaces.
  const findingKey = (diagnostic: EmailDiagnostic) =>
    `${diagnostic.code}\0${diagnostic.message.slice(diagnostic.message.indexOf(": ") + 2)}`;
  const reported = new Set(diagnostics.map(findingKey));
  for (const diagnostic of generated.diagnostics)
    if (diagnostic.code.startsWith("email-font-") && !reported.has(findingKey(diagnostic)))
      diagnostics.push(diagnostic);
  return { assets, tailwindSheet: generated.sheet, stylesheets, diagnostics };
};
