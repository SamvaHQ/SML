import { versioned } from "../capabilities";
import type {
  CompiledNode,
  CompiledSource,
  CompiledTemplate,
  CompiledValue,
} from "../compiled-template";
import { buildLineMap, lineColumn } from "../diagnostic-model";
import type { TemplateDiagnostic } from "../email/diagnostics";
import type { ImageSize } from "../email/image-size";
import { samvaBrandPlugin } from "../email/samva-brand-plugin";
import { projectDirectory } from "../email/theme-imports";
import type { transformProject, TransformOptions } from "../email/transform";
import { isObject } from "../internal/guards";
import type { SemanticProp } from "../ir/nodes";
import { mapSources } from "../ir/sources";
import { lowerEmailNodes } from "../lower/email";
import { lowerPreparation, type LoweredPreparation, type Preparation } from "../prepare/lower";
import type { Shape } from "../prepare/shape";
import { preparedView, RenderError } from "../render-template";
import type { CheckFinding } from "../sml/check";
import { assembleEmail, reportChecks } from "../sml/email-assembly";
import { TEMPLATE_ID_PATTERN } from "../template";
import type { WhatsAppRegistration } from "../whatsapp/registration";
import { REVIEW_FILE } from "../whatsapp/review";
import { lowerSms, lowerWhatsApp, type LoweredWhatsApp } from "./channels";
import { DeclaredInputs, INPUTS_FILE } from "./declared-inputs";
import { componentStyles, readEmailDocument, type EmailMetadata, type ReportAt } from "./document";
import { planEmailLayout } from "./email-layout";
import { examplePaths, preparationPath, readHtmlEntry } from "./entry";
import { FamilySchema, SCHEMA_FILE } from "./family-schema";
import { HtmlFindings } from "./findings";
import { isIssueTag, SAMPLE_ISSUE, type IssueInput } from "./issue";
import { jsonSource, markLength, parseJson, textOf } from "./json";
import { readEntryLocale, sameLanguage, type EntryLocale } from "./locale";
import { entryScope, HtmlLowerer } from "./lower";
import { elementsOf, literalOf, parseHtml, type HtmlAttribute, type HtmlDocument } from "./parse";
import { projectSchema } from "./project-schema";
import {
  constraintProblems,
  describeProblem,
  exampleKind,
  inferSchema,
  inputPath,
  inputProblems,
  inputUses,
  neededPaths,
  needsOf,
  problemSite,
  type InputProblem,
} from "./schema";
import { documentStylesheet } from "./shell-css";
import { readInlineStyle } from "./style";
import { joinPieces, oneLine } from "./text";
import type {
  Adaptation,
  TemplateTrace,
  TraceDeclaration,
  TraceDeclared,
  TraceLoop,
  TraceNode,
  TracePreparation,
  TraceSource,
} from "./trace";
import { collapseWhitespace } from "./whitespace";

// Lowers one channel file of a message family (`email.html`, `whatsapp.html` or `sms.txt`) or the
// layout of a Markdown issue, with the components it uses and the examples beside it. It needs no Tailwind and no asset digests, so it
// is also the structural check an editor runs on every edit.

export { textOf };

export type ProjectFiles = Readonly<Record<string, string | Uint8Array>>;

export interface HtmlCompileOptions extends TransformOptions {
  readonly files: ProjectFiles;
  readonly entry: string;
  /** Overrides the id the entry's path implies. */
  readonly id?: string | undefined;
  /** The issue the entry is the layout of. */
  readonly issue?: IssueInput | undefined;
}

const COMPONENT_PATH = /^components\/([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\.html$/;

const COMPONENTS_DIRECTORY = "components/";

/** Every component file of the project, by the tag that uses it. */
const componentPaths = (files: ProjectFiles): ReadonlyMap<string, string> =>
  new Map(
    Object.keys(files).flatMap((path): (readonly [string, string])[] => {
      const tag = COMPONENT_PATH.exec(path)?.[1];
      return tag === undefined ? [] : [[tag, path]];
    }),
  );

/** The component files a document reaches, parsed, by tag. */
export const reachableComponents = (
  document: HtmlDocument,
  files: ProjectFiles,
): ReadonlyMap<string, HtmlDocument> => {
  const paths = componentPaths(files);
  const found = new Map<string, HtmlDocument>();
  const queue = [document];
  for (const next of queue)
    for (const { tag } of elementsOf(next.children)) {
      const path = paths.get(tag);
      if (path === undefined || found.has(tag)) continue;
      const component = parseHtml(path, textOf(files[path]!));
      found.set(tag, component);
      queue.push(component);
    }
  return found;
};

interface Examples {
  readonly paths: ReadonlyMap<string, string>;
  /** Every example that is a JSON object. */
  readonly inputs: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
}

const readExamples = (files: ProjectFiles, entry: string, findings: HtmlFindings): Examples => {
  const { examples: paths, misnamed } = examplePaths(entry, Object.keys(files));
  const whole = (file: string, start = 0): TraceSource => {
    const source = textOf(files[file]!);
    return { file, start, end: source.length, ...lineColumn(buildLineMap(source), start) };
  };
  for (const path of misnamed)
    findings.add(
      whole(path),
      "invalid-fixture-name",
      `${path} cannot name an example.`,
      "Use letters, digits, '.', '_' and '-', starting with a letter or digit.",
      { severity: "warning" },
    );
  const inputs = new Map<string, Readonly<Record<string, unknown>>>();
  for (const [name, path] of paths) {
    const source = textOf(files[path]!);
    const parsed = parseJson(source);
    const value = "value" in parsed ? parsed.value : undefined;
    const start = "problem" in parsed ? parsed.start : 0;
    const problem =
      "problem" in parsed
        ? `is not JSON: ${parsed.problem}`
        : "holds something other than one JSON object";
    if (isObject(value)) inputs.set(name, value);
    else
      findings.add(
        whole(path, start),
        "invalid-example",
        `Example "${name}" ${problem}.`,
        "Write one JSON object holding the input a send would carry.",
        { fixtures: [name] },
      );
  }
  return { paths, inputs };
};

const beside = (entry: string, name: string): string => {
  const directory = projectDirectory(entry);
  return directory === "" ? name : `${directory}/${name}`;
};

/** What stands beside an entry about its input: a whole `schema.json`, some facts, or neither. */
interface InputContract {
  readonly family?: FamilySchema | undefined;
  readonly declared?: DeclaredInputs | undefined;
}

const readInputContract = (
  files: ProjectFiles,
  entry: string,
  findings: HtmlFindings,
  full: boolean,
): InputContract => {
  const [whole, facts] = [beside(entry, SCHEMA_FILE), beside(entry, INPUTS_FILE)];
  const declared = Object.hasOwn(files, facts)
    ? new DeclaredInputs(facts, textOf(files[facts]!), findings)
    : undefined;
  if (!Object.hasOwn(files, whole)) return { declared };
  if (declared !== undefined)
    findings.add(
      declared.at([]),
      "invalid-inputs",
      `${facts} and ${whole} both say what a sender supplies, and neither overrules the other.`,
      `Move the facts of ${facts} into ${whole} and delete ${facts}, or delete ${whole} to infer what ${facts} leaves out.`,
    );
  return {
    family: new FamilySchema(
      whole,
      (file) => (Object.hasOwn(files, file) ? textOf(files[file]!) : undefined),
      findings,
      full,
    ),
  };
};

interface LoweredEntry {
  readonly template: CompiledTemplate | undefined;
  readonly lowerer: HtmlLowerer;
  readonly nodes: readonly TraceNode[];
  readonly examples: Examples;
  readonly preparation: TracePreparation | undefined;
  readonly registration: WhatsAppRegistration | undefined;
  readonly adaptations: readonly Adaptation[];
  /** The review file and the samples a registration was read from. */
  readonly reviewed: readonly string[];
  /** What the family's files say of its input. */
  readonly declared: TraceDeclared | undefined;
  /** The files that say it. */
  readonly contract: readonly string[];
  readonly locale: EntryLocale | undefined;
}

/** What the project's stylesheets and assets came to; a structural check has neither. */
interface EntryInputs {
  readonly assetUrl: (path: string) => string | undefined;
  readonly imageSize?: ((url: string) => ImageSize | undefined) | undefined;
  readonly transformed: Awaited<ReturnType<typeof transformProject>> | undefined;
  readonly lenient: boolean;
}

interface ParsedEntry {
  readonly locale: EntryLocale | undefined;
  readonly document: HtmlDocument;
  readonly components: ReadonlyMap<string, HtmlDocument>;
  readonly metadata: EmailMetadata | undefined;
}

/** `mark.hi.png` beside `mark.png`, when the project has one for the language. */
const localAsset = (files: ProjectFiles, path: string, locale: string | undefined): string => {
  const own = path.replace(/(\.[^./]+)$/, `.${locale}$1`);
  return locale !== undefined && Object.hasOwn(files, own) ? own : path;
};

/**
 * How a template formats dates, numbers and plurals. Without a locale file, the language the
 * message says it is in decides. Only a preparation formats, so without one no reader is asked for a
 * time zone.
 */
const languageOf = (
  locale: EntryLocale | undefined,
  metadata: EmailMetadata | undefined,
  whatsapp: string | undefined,
  prepares: boolean,
): Pick<CompiledTemplate, "locale" | "timeZone"> => {
  if (locale !== undefined && locale.locale !== "")
    return {
      locale: locale.locale,
      ...(locale.timeZone === undefined || !prepares ? {} : { timeZone: locale.timeZone }),
    };
  const written =
    whatsapp?.replaceAll("_", "-") ??
    (metadata?.lang === undefined ? undefined : literalOf(metadata.lang)?.trim());
  return prepares && written !== undefined && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(written)
    ? { locale: written }
    : {};
};

/** What the author set on the document itself, as the props of the element that stands for it. */
const documentProps = (
  { lang, dir, body }: EmailMetadata,
  document: HtmlDocument,
  findings: HtmlFindings,
  locale: EntryLocale | undefined,
  lowerer: HtmlLowerer,
): Readonly<Record<string, SemanticProp>> => {
  const literal = (attribute: HtmlAttribute | undefined): string | undefined => {
    const value = attribute === undefined ? undefined : literalOf(attribute)?.trim();
    return value === "" ? undefined : value;
  };
  const set = (name: string) => body?.attributes.find((attribute) => attribute.name === name);
  const styled = set("style");
  const style =
    styled === undefined
      ? undefined
      : readInlineStyle(literalOf(styled) ?? "", (message) =>
          findings.add(
            document.at(styled),
            "invalid-style",
            message,
            "Write property: value pairs.",
          ),
        );
  const written = literal(lang);
  const own = locale?.locale === "" ? undefined : locale;
  if (own !== undefined && written !== undefined && !sameLanguage(written, own.locale))
    findings.add(
      document.at(lang!),
      "invalid-locale",
      `This document says it is in \`${written}\`, and ${document.file} is the message in \`${own.locale}\`.`,
      `Write lang="${own.locale}", or leave it out.`,
    );
  const bound =
    lang === undefined ? undefined : lowerer.documentLanguage(entryScope(document), lang);
  if (own !== undefined && bound !== undefined)
    findings.add(
      document.at(lang!),
      "invalid-locale",
      `This entry already has the locale ${own.locale}, so its document language cannot vary by input.`,
      "Remove the lang binding or use an entry without a fixed locale.",
    );
  const props = {
    lang: bound ?? written ?? own?.locale,
    dir: literal(dir)?.toLowerCase() ?? (own?.direction === "rtl" ? "rtl" : undefined),
    className: literal(set("class"))?.replace(/\s+/g, " "),
    backgroundColor: literal(set("bgcolor")),
  };
  return {
    ...Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined)),
    ...(Array.isArray(style) ? { style: { object: Object.fromEntries(style) } } : {}),
  };
};

/**
 * What a preparation computes from the review file, or nothing when the file lacks what it reads. It
 * is formatted for the language and time zone a send formats for, so Meta reviews what is sent.
 */
const reviewView = (
  preparation: LoweredPreparation,
  language: Pick<CompiledTemplate, "locale" | "timeZone">,
  input: unknown,
): unknown => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- The evaluator refuses an input with a typed error; each value it leaves unreviewed is reported where it is read.
  try {
    return preparedView(
      versioned({
        template: "review",
        ...language,
        prepare: { ...preparation.compiled, needs: [] },
        schema: {},
      }),
      input,
      {},
      new WeakMap(),
    );
  } catch (error) {
    if (error instanceof RenderError) return undefined;
    // oxlint-disable-next-line samva/no-try-catch-or-throw -- Anything else is a defect of the evaluator.
    throw error;
  }
};

export const lowerHtmlEntry = (
  options: Omit<HtmlCompileOptions, "assetBase"> & { readonly assetBase?: string | undefined },
  parsed: ParsedEntry,
  findings: HtmlFindings,
  inputs: EntryInputs,
): LoweredEntry => {
  const { document, components, metadata, locale } = parsed;
  const entry = readHtmlEntry(options.entry);
  const channel = entry?.channel ?? "email";
  const brandPlugin = options.brandPlugin ?? samvaBrandPlugin;
  const examples = readExamples(options.files, options.entry, findings);
  const sources: string[] = [options.entry];
  const preparationFile = preparationPath(options.entry);
  const written = options.files[preparationFile];
  const mode = metadata?.inputSchema;
  const full = mode !== undefined && literalOf(mode) === "full";
  const { family, declared } = readInputContract(options.files, options.entry, findings, full);
  if (mode !== undefined && (!full || family === undefined))
    findings.add(
      document.at(mode),
      "invalid-input-schema",
      full
        ? "A full input contract needs schema.json beside this entry."
        : 'The only data-input-schema setting is "full".',
      'Write <html data-input-schema="full"> with schema.json beside this entry, or remove the attribute.',
    );
  let whole: Preparation | undefined;
  /** Compile the family's preparation once, when the message first reads it. */
  const view = (): Shape => {
    if (whole !== undefined) return whole.view;
    whole = lowerPreparation({
      nullableRows: full,
      file: preparationFile,
      source: textOf(written!),
      index: sources.push(preparationFile) - 1,
      ...(locale === undefined
        ? {}
        : {
            locale: locale.locale,
            dateStyle: locale.dateStyle,
            ...(locale.hasStrings ? { strings: locale.strings } : {}),
          }),
      kindOf:
        family?.kindOf ?? ((path) => declared?.kindOf(path) ?? exampleKind(examples.inputs, path)),
    });
    return whole.view;
  };
  let reviewed: { readonly of: LoweredPreparation; readonly view: unknown } | undefined;
  /** What the review file gives the values the message reads so far, computed once for them. */
  const reviewing = (input: unknown, language: string | undefined): unknown => {
    if (whole === undefined) return undefined;
    const of = whole.projected();
    if (reviewed?.of !== of)
      reviewed = { of, view: reviewView(of, languageOf(locale, undefined, language, true), input) };
    return reviewed.view;
  };
  const lowerer = new HtmlLowerer({
    ...(written === undefined
      ? {}
      : { view, viewed: (shape: Shape, field?: string) => whole?.use(shape, field) }),
    components,
    componentTags: [...componentPaths(options.files).keys()],
    choices: (path) => family?.choices(path) ?? declared?.find(path)?.values,
    findings,
    brandPlugin,
    brand: options.brand,
    issue: options.issue,
    assetUrl: inputs.assetUrl,
    localAsset: (path) => localAsset(options.files, path, locale?.locale),
    lenient: inputs.lenient,
  });
  const scope = entryScope(document);
  const id = options.id ?? options.issue?.frontmatter.slug ?? entry?.id ?? "";
  if (!TEMPLATE_ID_PATTERN.test(id))
    findings.add(
      document.at({ start: 0, end: 0 }),
      "invalid-template-id",
      `${options.entry} would be published as \`${id}\`, which is not lowercase kebab-case.`,
      "Rename the directory with lowercase letters, digits and single hyphens, or set an id for this path in the project's configuration.",
    );

  const nodes: TraceNode[] = [];
  /** Give each node its authored line and column, and list the trace in document order. */
  const place = (body: CompiledNode): CompiledNode =>
    mapSources<readonly TraceLoop[]>(
      body,
      ([stamp], _node, loops) => {
        const traced = lowerer.traced(stamp)!;
        const { loops: own = [], ...node } = traced;
        nodes.push({ ...node, ...(loops.length === 0 ? {} : { loops }) });
        const { file, line, column } = node.source;
        let index = sources.indexOf(file);
        if (index < 0) index = sources.push(file) - 1;
        const src: CompiledSource = index === 0 ? [line, column] : [line, column, index];
        return { src, inner: [...loops, ...own] };
      },
      [],
    );

  let subject: CompiledValue | undefined;
  let preheader: CompiledValue | undefined;
  let body: CompiledNode | undefined;
  let sms: CompiledTemplate["sms"];
  let whatsapp: LoweredWhatsApp | undefined;
  if (metadata !== undefined) {
    const { issue } = options;
    if (issue !== undefined) {
      // An issue names itself, so what its layout writes there is the layout's alone.
      const { title, preheader: preview } = issue.frontmatter;
      const envelope = (field: "subject" | "preheader", text: string): string => {
        const source = lowerer.fieldSource(field === "subject" ? "title" : field, issue);
        if (source !== undefined) lowerer.values.push({ field, source, callers: [], text });
        return text;
      };
      subject = envelope("subject", title);
      if (preview !== undefined && preview !== "") preheader = envelope("preheader", preview);
    } else if (metadata.title !== undefined) {
      const parts = metadata.title.children.flatMap((node) =>
        node.kind === "text" ? node.parts : [],
      );
      subject = joinPieces(oneLine(lowerer.parts(scope, parts, { field: "subject" })));
      if (subject === "")
        findings.add(
          document.at(metadata.title),
          "missing-subject",
          "The subject is empty.",
          "Write the subject inside <title>.",
        );
    }
    if (issue === undefined && metadata.preheader !== undefined) {
      const value = joinPieces(
        oneLine(lowerer.parts(scope, metadata.preheader.parts, { field: "preheader" })),
      );
      if (value !== "") preheader = value;
    }
    const src = lowerer.stamp(
      "document",
      document.at(metadata.body ?? { start: 0, end: document.source.length }),
      scope,
    );
    const content = collapseWhitespace(lowerer.content(metadata.content, scope));
    if (issue !== undefined && lowerer.issueSites.length !== 1)
      findings.add(
        lowerer.issueSites[1] ?? document.at({ start: 0, end: 0 }),
        "issue-slot",
        lowerer.issueSites.length === 0
          ? `${options.entry} never places the issue.`
          : `${options.entry} places the issue ${lowerer.issueSites.length} times.`,
        "Write <issue-content></issue-content> once, where the issue goes.",
      );
    if (content.length === 0 && !findings.blocking)
      findings.add(
        document.at({ start: 0, end: document.source.length }),
        "missing-body",
        "The email shows nothing.",
        metadata.body === undefined
          ? "Add the content under the metadata."
          : "Add the content to <body>.",
      );
    body = place({
      type: "component",
      name: "Email",
      props: {
        ...(subject === undefined ? {} : { title: subject }),
        ...documentProps(metadata, document, findings, locale, lowerer),
      },
      children: content,
      src,
    });
  } else if (channel === "sms") sms = lowerSms({ lowerer, findings, scope, locale }, document);
  else {
    const reviewPath = beside(options.entry, REVIEW_FILE);
    const review = options.files[reviewPath];
    whatsapp = lowerWhatsApp(
      { lowerer, findings, scope, locale: locale?.locale === "" ? undefined : locale?.locale },
      document,
      inputs.lenient
        ? undefined
        : {
            review: {
              path: reviewPath,
              text: review === undefined ? undefined : textOf(review),
              view: reviewing,
            },
            has: (path) => Object.hasOwn(options.files, path),
          },
    );
  }

  // The message is read, so what it takes of the preparation is known.
  const preparation = whole?.projected();
  if (preparation !== undefined) {
    locale?.borrowed(preparation.strings);
    for (const { where, code, message, fix } of preparation.findings)
      findings.add(where, code, message, fix);
  }
  const prepared: TracePreparation | undefined =
    preparation === undefined
      ? undefined
      : {
          file: preparationFile,
          reads: preparation.reads.map((read) => {
            const needs = neededPaths(read);
            return {
              input: read.input.join("."),
              source: read.where,
              ...(needs.length === 0 ? {} : { needs }),
            };
          }),
        };
  const contract = {
    channel,
    reads: [...lowerer.reads, ...(preparation?.reads ?? [])],
    strings: whatsapp?.strings ?? [],
    findings,
  };
  const schema =
    family === undefined
      ? inferSchema({ ...contract, examples: examples.inputs, declared })
      : family.input === undefined
        ? {}
        : projectSchema(family, contract);
  // What the family's file says covers what another channel reads, and an example is an input for all.
  const refused = new Set<string>();
  const stated =
    family === undefined
      ? declared && { path: declared.path, problems: declared.problems }
      : family.input && {
          path: family.path,
          problems: (input: unknown) => constraintProblems(family.input!.schema, input),
        };
  if (stated !== undefined)
    for (const [name, input] of examples.inputs)
      for (const problem of stated.problems(input)) {
        const path = examples.paths.get(name)!;
        refused.add(name);
        findings.add(
          jsonSource({ file: path, source: textOf(options.files[path]!) }, problem.path),
          "fixture-invalid",
          `In example "${name}", ${describeProblem(problem, stated.path)}.`,
          `Change it, or change ${stated.path}.`,
          { fixtures: [name] },
        );
      }
  const tracedInputs: TraceDeclared | undefined =
    family !== undefined
      ? {
          file: family.path,
          kind: "schema",
          fields: [],
          ...(full ? { full: document.at(mode) } : {}),
        }
      : declared && {
          file: declared.path,
          kind: "inputs",
          fields: declared.declarations(contract.reads.map((read) => read.input.join("."))),
        };
  if (examples.paths.size === 0 && lowerer.reads.length > 0)
    findings.add(
      document.at({ start: 0, end: 0 }),
      "missing-fixtures",
      "This message reads the input and has no example of it, so nothing has been rendered.",
      `Add ${beside(options.entry, "examples/standard.json")} with the input a send would carry.`,
      { severity: "warning" },
    );
  if (!full && !findings.blocking)
    for (const [name, input] of examples.inputs)
      for (const problem of refused.has(name) ? [] : inputProblems(schema, input, channel)) {
        const promise = declaredPromise(problem, tracedInputs);
        const site =
          promise === undefined
            ? problemSite(problem, lowerer.values, prepared)
            : { where: promise.source, callers: [], conditions: [] };
        findings.add(
          site?.where ?? document.at({ start: 0, end: 0 }),
          "fixture-invalid",
          `In example "${name}", ${describeProblem(problem, promise && tracedInputs?.file, site?.conditions)}.`,
          problem.kind === "missing"
            ? `Add it to ${examples.paths.get(name)!}, or ${promise === undefined ? "guard this content with data-if" : "take optional out here"}.`
            : `Change it in ${examples.paths.get(name)!}.`,
          { callers: site?.callers, fixtures: [name] },
        );
      }

  let email: CompiledTemplate["email"];
  let adaptations: readonly Adaptation[] = [];
  /** The authored range behind a node of the body, or the start of the entry. */
  const sourceAt = (src: CompiledSource | undefined): TraceSource =>
    nodes.find(
      ({ kind, source }) =>
        (kind === "element" || kind === "document") &&
        source.line === src?.[0] &&
        source.column === src[1] &&
        source.file === sources[src[2] ?? 0],
    )?.source ?? document.at({ start: 0, end: 0 });
  if (subject !== undefined && body !== undefined && inputs.transformed !== undefined) {
    const { stylesheets, tailwindSheet } = inputs.transformed;
    const checks: CheckFinding[] = [];
    email = assembleEmail({
      subject,
      preheader,
      body,
      expanded: lowerEmailNodes([body], brandPlugin)[0]!,
      sheets: (metadata?.stylesheets ?? []).flatMap((path) => {
        const sheet = stylesheets.get(path);
        return sheet === undefined ? [] : [documentStylesheet(sheet)];
      }),
      arrange: (resolved) => {
        const planned = planEmailLayout({
          ...resolved,
          imageSize: inputs.imageSize ?? (() => undefined),
          refuse: (src, code, message, fix, severity) =>
            findings.add(sourceAt(src), code, message, fix, { severity }),
        });
        adaptations = planned.adaptations.map(({ src, ...adaptation }) => ({
          ...adaptation,
          source: sourceAt(src),
        }));
        return planned;
      },
      tailwindSheet,
      sources,
      assetBase: options.assetBase,
      brandPlugin,
      findings: findings.shared,
      checks,
    });
    reportChecks(findings.shared, checks, sources);
  }
  const template: CompiledTemplate | undefined =
    findings.blocking || (email === undefined && sms === undefined && whatsapp === undefined)
      ? undefined
      : versioned({
          template: id,
          ...languageOf(locale, metadata, whatsapp?.channel.language, preparation !== undefined),
          sources,
          ...(preparation === undefined
            ? {}
            : {
                prepare: {
                  ...preparation.compiled,
                  needs: needsOf([
                    ...lowerer.reads.filter((read) => read.prepared === true),
                    ...preparation.reads,
                  ]),
                },
              }),
          ...(email === undefined ? {} : { email }),
          ...(sms === undefined ? {} : { sms }),
          ...(whatsapp === undefined ? {} : { whatsapp: whatsapp.channel }),
          schema,
        });
  return {
    template,
    lowerer,
    nodes,
    examples,
    preparation: prepared,
    registration: whatsapp?.registration,
    adaptations,
    reviewed: whatsapp?.files ?? [],
    declared: tracedInputs,
    contract: family?.files ?? (declared === undefined ? [] : [declared.path]),
    locale,
  };
};

export const parseHtmlEntry = (
  { files, entry: path, issue }: Pick<HtmlCompileOptions, "files" | "entry" | "issue">,
  findings: HtmlFindings,
  lenient: boolean,
): ParsedEntry | undefined => {
  const raw = files[path];
  if (raw === undefined) return undefined;
  const entry = readHtmlEntry(path);
  const channel = entry?.channel;
  const source = textOf(raw);
  const locale =
    entry === undefined
      ? undefined
      : readEntryLocale(entry, (file) => textOf(files[file]!), Object.keys(files), findings);
  const localize = locale?.localize ?? ((document: HtmlDocument) => document);
  if (channel === "sms") {
    const lines = buildLineMap(source);
    // An SMS is its file character for character, and a byte order mark is none of its characters.
    const mark = markLength(raw);
    return {
      document: {
        file: path,
        source: source.slice(mark),
        children: [],
        findings: [],
        damage: [],
        at: (range) => {
          const start = range.start + mark;
          return { file: path, start, end: range.end + mark, ...lineColumn(lines, start) };
        },
      },
      components: new Map(),
      metadata: undefined,
      locale,
    };
  }
  const parsed = parseHtml(path, source);
  findings.document(parsed, { whole: channel !== "whatsapp" });
  const document = localize(parsed);
  if (channel === "whatsapp")
    return { document, components: new Map(), metadata: undefined, locale };
  const written = reachableComponents(document, files);
  for (const component of written.values()) findings.document(component);
  const components = new Map([...written].map(([tag, component]) => [tag, localize(component)]));
  const report: ReportAt = (where, range, code, message, fix, severity) =>
    findings.add(where.at(range), code, message, fix, { severity });
  const shared = [...components.values()].flatMap((component) =>
    componentStyles(component, report),
  );
  const metadata = readEmailDocument(
    document,
    lenient ? undefined : (name) => Object.hasOwn(files, name),
    report,
    { named: issue !== undefined },
  );
  return {
    document,
    components,
    locale,
    metadata: {
      ...metadata,
      blocks: [...shared, ...metadata.blocks],
      stylesheets: [...shared.map((block) => block.path), ...metadata.stylesheets],
    },
  };
};

/** What asks for a missing field that no part of the message needs: a promise in `inputs.json`. */
const declaredPromise = (
  { kind, path }: InputProblem,
  declared: TraceDeclared | undefined,
): TraceDeclaration | undefined => {
  if (kind !== "missing") return undefined;
  const name = inputPath(path);
  return declared?.fields.find((field) => field.path === name && field.optional === false);
};

/** The structural findings of an entry, an issue layout or a component, without its stylesheets or assets. */
export const checkHtmlSource = (
  files: ProjectFiles,
  path: string,
  options: { readonly brandPlugin?: HtmlCompileOptions["brandPlugin"] } = {},
): readonly TemplateDiagnostic[] => {
  const findings = new HtmlFindings();
  let issue: IssueInput | undefined;
  if (readHtmlEntry(path) === undefined) {
    const raw = files[path];
    if (raw === undefined) return [];
    const document = parseHtml(path, textOf(raw));
    const isLayout =
      !path.startsWith(COMPONENTS_DIRECTORY) &&
      elementsOf(document.children).some(({ tag }) => isIssueTag(tag));
    if (!isLayout) {
      findings.document(document);
      return findings.items;
    }
    issue = SAMPLE_ISSUE;
  }
  const context = { files, entry: path, issue, ...options };
  const parsed = parseHtmlEntry(context, findings, true);
  if (parsed !== undefined)
    lowerHtmlEntry(context, parsed, findings, {
      assetUrl: (asset) => `https://assets.invalid/${asset}`,
      transformed: undefined,
      lenient: true,
    });
  return findings.items;
};

/**
 * Every file of the project a message names in an address, by the path the compiler gives it: also
 * one that reaches the address through the props of a component, or in parts.
 */
export const namedFiles = (files: ProjectFiles, entry: string): ReadonlySet<string> => {
  const named = new Set<string>();
  const context = { files, entry };
  const findings = new HtmlFindings();
  const parsed = parseHtmlEntry(context, findings, true);
  if (parsed !== undefined)
    lowerHtmlEntry(context, parsed, findings, {
      assetUrl: (path) => {
        named.add(path);
        return `https://assets.invalid/${path}`;
      },
      transformed: undefined,
      lenient: true,
    });
  return named;
};

/**
 * Why a delivery cannot use an input: every field the message always shows and the input leaves
 * out, or sends in another type, at the place in the source that shows it. Empty when it can.
 */
export const checkInput = (
  template: CompiledTemplate,
  trace: TemplateTrace,
  input: unknown,
): readonly TemplateDiagnostic[] => {
  const findings = new HtmlFindings();
  const full = trace.declared?.full;
  const problems = full
    ? constraintProblems(template.schema, input)
    : inputProblems(template.schema, input, trace.channel);
  for (const problem of problems) {
    const promise =
      inputUses(trace, inputPath(problem.path)).length > 0
        ? undefined
        : declaredPromise(problem, trace.declared);
    const site =
      promise === undefined
        ? problemSite(problem, trace.values, trace.preparation)
        : { where: promise.source, callers: [], conditions: [] };
    findings.add(
      site?.where ?? full ?? { file: trace.entry, start: 0, end: 0, line: 1, column: 1 },
      problem.kind === "missing" ? "missing-input" : "invalid-input",
      `${describeProblem(problem, (promise ?? full) && trace.declared?.file, site?.conditions)}.`.replace(
        /^the /,
        "The ",
      ),
      problem.kind === "missing"
        ? full
          ? "Send the field required by schema.json."
          : promise === undefined
            ? "Send it, or guard this content with data-if."
            : "Send it, or take optional out here."
        : problem.kind === "blank"
          ? "Send the text to show."
          : problem.kind === "constraint"
            ? "Send a value the schema allows."
            : "Send the type the message reads.",
      { callers: site?.callers },
    );
  }
  return findings.items;
};
