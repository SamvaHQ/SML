import { versioned } from "../capabilities";
import type {
  CompiledNode,
  CompiledSource,
  CompiledTemplate,
  CompiledValue,
} from "../compiled-template";
import type { DiagnosticCode } from "../diagnostic-codes";
import { buildLineMap, lineColumn } from "../diagnostic-model";
import type { TemplateDiagnostic } from "../email/diagnostics";
import { samvaBrandPlugin } from "../email/samva-brand-plugin";
import { projectDirectory, resolveFromDirectory } from "../email/theme-imports";
import type { transformProject, TransformOptions } from "../email/transform";
import { isObject } from "../internal/guards";
import { mapSources } from "../ir/sources";
import { lowerEmailNodes } from "../lower/email";
import { lowerPreparation, type LoweredPreparation } from "../prepare/lower";
import type { Shape } from "../prepare/shape";
import type { CheckFinding } from "../sml/check";
import { assembleEmail, reportChecks } from "../sml/email-assembly";
import { TEMPLATE_ID_PATTERN } from "../template";
import type { WhatsAppRegistration } from "../whatsapp/registration";
import { lowerSms, lowerWhatsApp, type LoweredWhatsApp } from "./channels";
import { examplePaths, preparationPath, readHtmlEntry } from "./entry";
import { HtmlFindings } from "./findings";
import { entryScope, HtmlLowerer, METADATA_TAGS } from "./lower";
import {
  elementsOf,
  literalOf,
  parseHtml,
  type HtmlAttribute,
  type HtmlDocument,
  type HtmlElement,
  type HtmlNode,
} from "./parse";
import { describeProblem, exampleKind, inferSchema, inputProblems, problemSite } from "./schema";
import { joinPieces, oneLine } from "./text";
import type { TemplateTrace, TraceLoop, TraceNode, TracePreparation, TraceSource } from "./trace";
import { collapseWhitespace } from "./whitespace";

// Lowers one channel file of a message family: `email.html`, `whatsapp.html` or `sms.txt`, with the
// components it uses and the examples beside it. It needs no Tailwind and no asset digests, so it
// is also the structural check an editor runs on every edit.

export type ProjectFiles = Readonly<Record<string, string | Uint8Array>>;

export interface HtmlCompileOptions extends TransformOptions {
  readonly files: ProjectFiles;
  readonly entry: string;
  /** Overrides the id the entry's path implies. */
  readonly id?: string | undefined;
}

const COMPONENT_PATH = /^components\/([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\.html$/;

/** Every component file of the project, by the tag that uses it. */
const componentPaths = (files: ProjectFiles): ReadonlyMap<string, string> =>
  new Map(
    Object.keys(files).flatMap((path): (readonly [string, string])[] => {
      const tag = COMPONENT_PATH.exec(path)?.[1];
      return tag === undefined ? [] : [[tag, path]];
    }),
  );

const decoder = new TextDecoder();
export const textOf = (file: string | Uint8Array): string =>
  typeof file === "string" ? file : decoder.decode(file);
/** The component files a document reaches, parsed, by tag. */
const reachableComponents = (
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

interface Metadata {
  readonly title: HtmlElement | undefined;
  readonly preheader: HtmlAttribute | undefined;
  readonly stylesheets: readonly string[];
  readonly content: readonly HtmlNode[];
}

/** Separate what describes an email from what it shows. */
const readMetadata = (
  document: HtmlDocument,
  files: ProjectFiles,
  findings: HtmlFindings,
  lenient: boolean,
): Metadata => {
  let title: HtmlElement | undefined;
  let preheader: HtmlAttribute | undefined;
  const stylesheets: string[] = [];
  const report = (
    range: { readonly start: number; readonly end: number },
    code: DiagnosticCode,
    message: string,
    fix: string,
  ): void => findings.add(document.at(range), code, message, fix);
  const take = (element: HtmlElement): void => {
    const attribute = (name: string) => element.attributes.find((item) => item.name === name);
    const literal = (name: string): string | undefined => {
      const found = attribute(name);
      return found === undefined ? undefined : literalOf(found);
    };
    const allowed = { title: [], meta: ["name", "content"], link: ["rel", "href"] }[element.tag];
    for (const item of element.attributes)
      if (allowed !== undefined && !(allowed as readonly string[]).includes(item.name))
        report(
          item,
          "unsupported-attribute",
          `<${element.tag}> does not take \`${item.name}\` here.`,
          "Remove it.",
        );
    if (element.tag === "title") {
      if (title === undefined) title = element;
      else
        report(element, "misplaced-metadata", "The email has two subjects.", "Keep one <title>.");
      return;
    }
    if (element.tag === "meta") {
      if (literal("name") !== "preheader")
        report(
          element,
          "misplaced-metadata",
          'The compiler writes the document\'s metadata; an entry sets only <meta name="preheader">.',
          "Remove it.",
        );
      else if (preheader !== undefined)
        report(
          element,
          "misplaced-metadata",
          "The email has two preheaders.",
          'Keep one <meta name="preheader">.',
        );
      else {
        preheader = attribute("content");
        if (preheader === undefined)
          report(
            element,
            "missing-attribute",
            "The preheader has no text.",
            'Write <meta name="preheader" content="…">.',
          );
      }
      return;
    }
    const href = attribute("href");
    const reference = literal("href");
    if (literal("rel") !== "stylesheet" || href === undefined || reference === undefined) {
      report(
        element,
        "misplaced-metadata",
        "A <link> names one of the project's stylesheets.",
        'Write <link rel="stylesheet" href="./styles.css">.',
      );
      return;
    }
    const path = resolveFromDirectory(projectDirectory(document.file), reference);
    if (path?.endsWith(".css") === true && Object.hasOwn(files, path)) stylesheets.push(path);
    else if (!lenient)
      report(
        href,
        "unresolved-asset",
        `\`${reference}\` is not a stylesheet in the project.`,
        "Name a .css file by its path from this file.",
      );
  };
  const content = document.children.filter((node) => {
    if (node.kind !== "element" || !METADATA_TAGS.has(node.tag)) return true;
    take(node);
    return false;
  });
  if (title === undefined)
    report(
      { start: 0, end: 0 },
      "missing-subject",
      "The email has no subject.",
      "Add <title>Order {{ order.number }} has shipped</title> at the top.",
    );
  return { title, preheader, stylesheets, content };
};

interface Examples {
  readonly paths: ReadonlyMap<string, string>;
  /** Every example that is a JSON object. */
  readonly inputs: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
}

const jsonErrorAt = (source: string, message: string): number => {
  const position = /position (\d+)/.exec(message)?.[1];
  return position === undefined ? 0 : Math.min(Number(position), source.length);
};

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
    let value: unknown;
    let start = 0;
    let problem = "holds something other than one JSON object";
    // oxlint-disable-next-line samva/no-try-catch-or-throw -- JSON.parse is the platform's only synchronous JSON reader; its refusal becomes a located finding.
    try {
      value = JSON.parse(source);
    } catch (error) {
      const message = String(error).replace(/^SyntaxError: /, "");
      start = jsonErrorAt(source, message);
      problem = `is not JSON: ${message}`;
    }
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

interface LoweredEntry {
  readonly template: CompiledTemplate | undefined;
  readonly lowerer: HtmlLowerer;
  readonly nodes: readonly TraceNode[];
  readonly examples: Examples;
  readonly preparation: TracePreparation | undefined;
  readonly registration: WhatsAppRegistration | undefined;
}

/** What the project's stylesheets and assets came to; a structural check has neither. */
interface EntryInputs {
  readonly assetUrl: (path: string) => string | undefined;
  readonly transformed: Awaited<ReturnType<typeof transformProject>> | undefined;
  readonly lenient: boolean;
}

interface ParsedEntry {
  readonly document: HtmlDocument;
  readonly components: ReadonlyMap<string, HtmlDocument>;
  readonly metadata: Metadata | undefined;
}

export const lowerHtmlEntry = (
  options: Omit<HtmlCompileOptions, "assetBase"> & { readonly assetBase?: string | undefined },
  parsed: ParsedEntry,
  findings: HtmlFindings,
  inputs: EntryInputs,
): LoweredEntry => {
  const { document, components, metadata } = parsed;
  const entry = readHtmlEntry(options.entry);
  const channel = entry?.channel ?? "email";
  const brandPlugin = options.brandPlugin ?? samvaBrandPlugin;
  const examples = readExamples(options.files, options.entry, findings);
  const sources: string[] = [options.entry];
  const preparationFile = preparationPath(options.entry);
  const written = options.files[preparationFile];
  let preparation: LoweredPreparation | undefined;
  /** Compile the family's preparation once, when the message first reads it. */
  const view = (): Shape => {
    if (preparation !== undefined) return preparation.view;
    preparation = lowerPreparation({
      file: preparationFile,
      source: textOf(written!),
      index: sources.push(preparationFile) - 1,
      kindOf: (path) => exampleKind(examples.inputs, path),
    });
    for (const { where, code, message, fix } of preparation.findings)
      findings.add(where, code, message, fix);
    return preparation.view;
  };
  const lowerer = new HtmlLowerer({
    ...(written === undefined ? {} : { view }),
    components,
    componentTags: [...componentPaths(options.files).keys()],
    findings,
    brandPlugin,
    assetUrl: inputs.assetUrl,
    lenient: inputs.lenient,
  });
  const scope = entryScope(document);
  const id = options.id ?? entry?.id ?? "";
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
    if (metadata.title !== undefined) {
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
    if (metadata.preheader !== undefined) {
      const value = joinPieces(
        oneLine(lowerer.parts(scope, metadata.preheader.parts, { field: "preheader" })),
      );
      if (value !== "") preheader = value;
    }
    const src = lowerer.stamp(
      "document",
      document.at({ start: 0, end: document.source.length }),
      scope,
    );
    const content = collapseWhitespace(lowerer.content(metadata.content, scope));
    if (content.length === 0 && !findings.blocking)
      findings.add(
        document.at({ start: 0, end: document.source.length }),
        "missing-body",
        "The email shows nothing.",
        "Add the content under the metadata.",
      );
    body = place({
      type: "component",
      name: "Email",
      props: { ...(subject === undefined ? {} : { title: subject }) },
      children: content,
      src,
    });
  } else if (channel === "sms") sms = lowerSms({ lowerer, findings, scope }, document);
  else whatsapp = lowerWhatsApp({ lowerer, findings, scope }, document);

  const prepared: TracePreparation | undefined =
    preparation === undefined
      ? undefined
      : {
          file: preparationFile,
          reads: preparation.reads.map((read) => ({
            input: read.input.join("."),
            source: read.where,
          })),
        };
  const schema = inferSchema({
    channel,
    reads: [...lowerer.reads, ...(preparation?.reads ?? [])],
    examples: examples.inputs,
    findings,
  });
  if (examples.paths.size === 0 && lowerer.reads.length > 0)
    findings.add(
      document.at({ start: 0, end: 0 }),
      "missing-fixtures",
      "This message reads the input and has no example of it, so nothing has been rendered.",
      `Add ${projectDirectory(options.entry)}/examples/standard.json with the input a send would carry.`,
      { severity: "warning" },
    );
  if (!findings.blocking)
    for (const [name, input] of examples.inputs)
      for (const problem of inputProblems(schema, input)) {
        const site = problemSite(problem, lowerer.values, prepared);
        findings.add(
          site?.where ?? document.at({ start: 0, end: 0 }),
          "fixture-invalid",
          `In example "${name}", ${describeProblem(problem)}.`,
          problem.kind === "missing"
            ? `Add it to ${examples.paths.get(name)!}, or guard this content with data-if.`
            : `Change it in ${examples.paths.get(name)!}.`,
          { callers: site?.callers, fixtures: [name] },
        );
      }

  let email: CompiledTemplate["email"];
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
        return sheet === undefined ? [] : [sheet];
      }),
      tailwindSheet,
      sources,
      schema: undefined,
      assetBase: options.assetBase,
      brandPlugin,
      findings: findings.shared,
      checks,
      preheaderWithoutShell: () => {},
      externalImageFix:
        "Add the image to the project and name it by its path from this file, such as ./assets/logo.png.",
    });
    reportChecks(findings.shared, checks, sources);
  }
  const template: CompiledTemplate | undefined =
    findings.blocking || (email === undefined && sms === undefined && whatsapp === undefined)
      ? undefined
      : versioned({
          template: id,
          sources,
          ...(preparation === undefined ? {} : { prepare: preparation.compiled }),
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
  };
};

export const parseHtmlEntry = (
  files: ProjectFiles,
  path: string,
  findings: HtmlFindings,
  lenient: boolean,
): ParsedEntry | undefined => {
  const raw = files[path];
  if (raw === undefined) return undefined;
  const channel = readHtmlEntry(path)?.channel;
  const source = textOf(raw);
  if (channel === "sms") {
    const lines = buildLineMap(source);
    return {
      document: {
        file: path,
        source,
        children: [],
        findings: [],
        damage: [],
        at: ({ start, end }) => ({ file: path, start, end, ...lineColumn(lines, start) }),
      },
      components: new Map(),
      metadata: undefined,
    };
  }
  const document = parseHtml(path, source);
  findings.document(document);
  if (channel === "whatsapp") return { document, components: new Map(), metadata: undefined };
  const components = reachableComponents(document, files);
  for (const component of components.values()) findings.document(component);
  return { document, components, metadata: readMetadata(document, files, findings, lenient) };
};

/** The structural findings of an entry or a component, without its stylesheets or assets. */
export const checkHtmlSource = (
  files: ProjectFiles,
  path: string,
  options: { readonly brandPlugin?: HtmlCompileOptions["brandPlugin"] } = {},
): readonly TemplateDiagnostic[] => {
  const findings = new HtmlFindings();
  if (readHtmlEntry(path) === undefined) {
    const raw = files[path];
    if (raw !== undefined) findings.document(parseHtml(path, textOf(raw)));
    return findings.items;
  }
  const parsed = parseHtmlEntry(files, path, findings, true);
  if (parsed !== undefined)
    lowerHtmlEntry({ files, entry: path, ...options }, parsed, findings, {
      assetUrl: (asset) => `https://assets.invalid/${asset}`,
      transformed: undefined,
      lenient: true,
    });
  return findings.items;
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
  for (const problem of inputProblems(template.schema, input)) {
    const site = problemSite(problem, trace.values, trace.preparation);
    findings.add(
      site?.where ?? { file: trace.entry, start: 0, end: 0, line: 1, column: 1 },
      problem.kind === "missing" ? "missing-input" : "invalid-input",
      `${describeProblem(problem)}.`,
      problem.kind === "missing"
        ? "Send it, or guard this content with data-if."
        : problem.kind === "blank"
          ? "Send the text to show."
          : "Send the type the examples use.",
      { callers: site?.callers },
    );
  }
  return findings.items;
};
