import { assetUrl, isAssetPath, type AssetEntry } from "../email/assets";
import { BRAND_COMPONENT_CLASSES } from "../email/brand";
import { EmailCompileError } from "../email/diagnostics";
import { imageSize, type ImageSize } from "../email/image-size";
import { samvaBrandPlugin } from "../email/samva-brand-plugin";
import { resolveThemeImports } from "../email/theme-imports";
import { transformProject } from "../email/transform";
import { refusedCompile, type CompileResult } from "../sml/compile-result";
import { FIRST_EXAMPLE, readHtmlEntry } from "./entry";
import { HtmlFindings, locationOf } from "./findings";
import { issueClasses, showsBrand } from "./issue";
import { BRAND_TAGS } from "./lower";
import { lowerHtmlEntry, parseHtmlEntry, textOf, type HtmlCompileOptions } from "./lower-entry";
import { elementsOf, literalOf, type HtmlDocument } from "./parse";
import type { TemplateTrace } from "./trace";

// Compiles one HTML or text entry of a project. Nothing is executed; the result is the compiled
// template a send renders, plus a trace of where each part came from.

const encoder = new TextEncoder();
const bytesOf = (file: string | Uint8Array): Uint8Array =>
  typeof file === "string" ? encoder.encode(file) : file;

const hex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

const sha256 = async (bytes: Uint8Array): Promise<string> => {
  const view = new Uint8Array(bytes.byteLength);
  view.set(bytes);
  return hex(await crypto.subtle.digest("SHA-256", view));
};

/** One hash over the content of every named file, and over the brand the theme imports. */
const revisionOf = async (
  { files, brand }: HtmlCompileOptions,
  paths: readonly string[],
): Promise<string> => {
  const digests = await Promise.all(
    paths.map(async (path) => [path, await sha256(bytesOf(files[path]!))] as const),
  );
  return sha256(
    encoder.encode(JSON.stringify(brand === undefined ? digests : [...digests, ["", brand]])),
  );
};

const classesOf = (documents: Iterable<HtmlDocument>): readonly string[] => [
  ...new Set(
    [...documents].flatMap((document) =>
      elementsOf(document.children).flatMap((element) =>
        element.attributes
          .filter((attribute) => attribute.name === "class")
          .flatMap((attribute) => (literalOf(attribute) ?? "").split(/\s+/))
          .filter((name) => name !== ""),
      ),
    ),
  ),
];

/** Compile one HTML or text entry of a project. */
export const compileHtmlEntry = async (options: HtmlCompileOptions): Promise<CompileResult> => {
  const findings = new HtmlFindings();
  const failed = (): CompileResult => refusedCompile(findings.items);
  const parsed = parseHtmlEntry(options.files, options.entry, findings, false);
  if (parsed === undefined) {
    findings.add(
      { file: options.entry, start: 0, end: 0, line: 1, column: 1 },
      "no-template",
      `The project has no file ${options.entry}.`,
      "Check the path.",
    );
    return failed();
  }
  const { files, issue } = options;
  const documents = [parsed.document, ...parsed.components.values()];
  const branded =
    (issue !== undefined && showsBrand(issue.nodes)) ||
    elementsOf(documents.flatMap(({ children }) => children)).some(
      ({ tag }) => Object.hasOwn(BRAND_TAGS, tag) && !parsed.components.has(tag),
    );
  const isEmail = parsed.metadata !== undefined;
  const tailwind = options.tailwind === false ? undefined : (options.tailwind ?? {});
  const themePath = tailwind?.cssPath ?? "theme.css";
  const theme =
    tailwind?.css ?? (files[themePath] === undefined ? undefined : textOf(files[themePath]));
  let transformed: Awaited<ReturnType<typeof transformProject>> | undefined;
  if (isEmail) {
    // oxlint-disable-next-line samva/no-try-catch-or-throw -- The project transform refuses a theme or brand it cannot resolve with a typed error; its findings become this compile's.
    try {
      transformed = await transformProject(
        {
          ...Object.fromEntries(
            Object.entries(files).filter(
              ([path]) => path.endsWith(".css") || (isAssetPath(path) && !path.endsWith(".txt")),
            ),
          ),
          ...Object.fromEntries(
            (parsed.metadata?.blocks ?? []).map(({ path, css }) => [path, css]),
          ),
        },
        {
          ...options,
          tailwind:
            tailwind === undefined
              ? false
              : {
                  ...tailwind,
                  ...(theme === undefined ? {} : { css: theme, cssPath: themePath }),
                  safelist: [
                    ...(tailwind.safelist ?? []),
                    ...classesOf(documents),
                    ...issueClasses(issue?.nodes ?? []),
                    ...(branded ? BRAND_COMPONENT_CLASSES : []),
                  ],
                },
        },
      );
    } catch (error) {
      if (!(error instanceof EmailCompileError)) throw error; // oxlint-disable-line samva/no-try-catch-or-throw -- Not a statement about the project.
      findings.shared.items.push(...error.diagnostics);
      return failed();
    }
    for (const diagnostic of transformed.diagnostics) {
      const block = parsed.metadata?.blocks.find(({ path }) => diagnostic.message.includes(path));
      if (block === undefined) findings.shared.items.push(diagnostic);
      // Reading the block reported these where they are written.
      else if (!["css-import-unresolved", "css-parse-error"].includes(diagnostic.code)) {
        const { document, element } = block;
        findings.shared.items.push({
          ...diagnostic,
          message: diagnostic.message.replaceAll(block.path, `The <style> in ${document.file}`),
          origins: [locationOf(document.at(element))],
          span: { start: element.start, end: element.openEnd },
        });
      }
    }
  }
  const addressed = new Map(
    (transformed?.assets ?? []).map((asset): readonly [string, AssetEntry] => [asset.path, asset]),
  );
  const sizes = new Map(
    [...addressed.values()].flatMap((asset): (readonly [string, ImageSize])[] => {
      const size = imageSize(bytesOf(files[asset.path]!));
      return size === undefined ? [] : [[assetUrl(asset, options.assetBase), size]];
    }),
  );
  const lowered = lowerHtmlEntry(options, parsed, findings, {
    assetUrl: (path) => {
      const asset = addressed.get(path);
      return asset === undefined ? undefined : assetUrl(asset, options.assetBase);
    },
    imageSize: (url) => sizes.get(url),
    transformed,
    lenient: false,
  });
  const {
    template,
    lowerer,
    nodes,
    examples,
    preparation,
    registration,
    adaptations,
    reviewed,
    contract,
    declared,
    locale,
  } = lowered;
  const serialized = template === undefined ? "" : JSON.stringify(template);
  const named = [...addressed.values()].filter((asset) => lowerer.assets.has(asset.path));
  // A stylesheet names its assets itself, so those are found by the address it was given.
  const assets = [
    ...named,
    ...[...addressed.values()].filter(
      (asset) =>
        serialized.includes(asset.fileName) &&
        !named.some((other) => other.fileName === asset.fileName),
    ),
  ];
  const themeFiles =
    isEmail && theme !== undefined && Object.hasOwn(files, themePath)
      ? [
          ...resolveThemeImports(
            themePath,
            theme,
            files,
            options.brandPlugin ?? samvaBrandPlugin,
          ).stylesheets.keys(),
        ]
      : [];
  const covered = [
    ...new Set([
      options.entry,
      ...(issue === undefined ? [] : [issue.file]),
      ...[...parsed.components.values()].map((component) => component.file),
      ...(parsed.metadata?.stylesheets ?? []),
      ...themeFiles,
      ...assets.map((asset) => asset.path),
      ...examples.paths.values(),
      ...reviewed,
      ...contract,
      ...(locale?.files ?? []),
      ...(preparation === undefined ? [] : [preparation.file]),
    ]),
  ]
    .filter((path) => Object.hasOwn(files, path))
    .toSorted();
  const trace: TemplateTrace = {
    revision: await revisionOf(options, covered),
    template: options.id ?? issue?.frontmatter.slug ?? readHtmlEntry(options.entry)?.id ?? "",
    channel: readHtmlEntry(options.entry)?.channel ?? "email",
    entry: options.entry,
    ...(locale === undefined || locale.locale === "" ? {} : { locale: locale.locale }),
    files: covered,
    nodes,
    values: lowerer.values,
    ...(preparation === undefined ? {} : { preparation }),
    ...(declared === undefined ? {} : { declared }),
  };
  // A message that asks for nothing is shown as it is, with no example file to say so.
  const fixtures =
    examples.paths.size === 0 && lowerer.reads.length === 0 && contract.length === 0
      ? { [FIRST_EXAMPLE]: {} }
      : Object.fromEntries(examples.inputs);
  return {
    template,
    fixtures,
    assets,
    diagnostics: findings.items,
    trace,
    ...(adaptations.length === 0 ? {} : { adaptations }),
    ...(template === undefined || registration === undefined ? {} : { registration }),
  };
};
