import { readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { TemplateTrace, TraceSource, TraceValue } from "@samva/markup/compiler";
import { DIAGNOSTIC_CODES, type TemplateDiagnostic } from "@samva/markup/diagnostics";

import { buildTemplates, COMPILER, type BuildFile, type TemplateBuild } from "./build";
import { hasErrors, type CompiledEntry } from "./compile";
import { startDevServer } from "./dev";
import { exportProject, loadProject, PROJECT_CONFIG, type ProjectFiles } from "./project";

// The `sml` command: the project surface for a person at a terminal and for an agent that reads
// JSON. Every command compiles from the files on disk, so its answer is about the revision it
// names and nothing cached.

export const USAGE = `sml <command>

  dev [--port <n>] [--host <host>] [--open]      Edit and preview the project in a browser.
  check [template…] [--examples] [--json]        Compile every template and render every example.
  inspect <template> [--target <what>] [--json]  Show where each part of a message is written.
  build [--out <dir>]                            Write every example as files; dist by default.

A template is a message (shipped), one channel of it (shipped/email), an id or a file.
--target is action, subject, preheader, text, or an input path such as order.items.
--asset-base <url> names the https address that serves the project's images.
--root <dir> names another project; the current directory by default.
`;

export interface CliOutput {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

/** Stands in for an image address while nothing is sent. */
const UNSERVED = "https://assets.invalid";

const OPTIONS = {
  root: { type: "string" },
  json: { type: "boolean" },
  examples: { type: "boolean" },
  target: { type: "string" },
  out: { type: "string" },
  "asset-base": { type: "string" },
  port: { type: "string" },
  host: { type: "string" },
  open: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

const ACCEPTED: Readonly<Record<string, readonly (keyof typeof OPTIONS)[]>> = {
  dev: ["port", "host", "open"],
  check: ["examples", "json", "asset-base"],
  inspect: ["target", "json"],
  build: ["out", "asset-base"],
};

// ── Findings ────────────────────────────────────────────────────────────────

export interface ReportedFinding {
  readonly severity: TemplateDiagnostic["severity"];
  readonly code: string;
  readonly message: string;
  readonly fix?: string | undefined;
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  /** JavaScript string offsets into `file`. */
  readonly start?: number | undefined;
  readonly end?: number | undefined;
  /** The component invocations around the place, innermost first. */
  readonly callers: readonly {
    readonly file: string;
    readonly line: number;
    readonly column: number;
  }[];
  readonly examples?: readonly string[] | undefined;
  readonly clients?: readonly string[] | undefined;
}

const reported = (item: TemplateDiagnostic, trace?: TemplateTrace): ReportedFinding => {
  const [origin, ...callers] = item.origins;
  // A rendered finding knows the authored line it came from; the trace knows how far it reaches.
  const span =
    item.span ??
    trace?.nodes.find(
      ({ source }) =>
        source.file === origin?.fileName &&
        source.line === origin.lineNumber &&
        source.column === origin.columnNumber,
    )?.source;
  const known: Readonly<Record<string, { readonly fix: string } | undefined>> = DIAGNOSTIC_CODES;
  const fix = item.fix ?? known[item.code]?.fix;
  return {
    severity: item.severity,
    code: item.code,
    message: item.message,
    ...(fix === undefined ? {} : { fix }),
    ...(origin === undefined
      ? {}
      : { file: origin.fileName, line: origin.lineNumber, column: origin.columnNumber }),
    ...(span === undefined ? {} : { start: span.start, end: span.end }),
    callers: callers.map((caller) => ({
      file: caller.fileName,
      line: caller.lineNumber,
      column: caller.columnNumber,
    })),
    ...(item.fixtures === undefined ? {} : { examples: item.fixtures }),
    ...(item.clients === undefined ? {} : { clients: item.clients }),
  };
};

const printed = (item: ReportedFinding): string =>
  [
    `  ${item.severity} ${item.code}  ${item.file === undefined ? "" : `${item.file}:${item.line}:${item.column}`}`.trimEnd(),
    `    ${item.message}`,
    ...(item.fix === undefined ? [] : [`    Fix: ${item.fix}`]),
    ...item.callers.map((caller) => `    used at ${caller.file}:${caller.line}:${caller.column}`),
  ].join("\n");

// ── Naming a template ───────────────────────────────────────────────────────

interface Named {
  readonly id?: string | undefined;
  readonly family?: string | undefined;
  readonly entryPath: string;
  readonly channels: readonly string[];
}

const normalized = (name: string): string => name.replace(/^\.\//, "").replace(/\/$/, "");

/** The channel an HTML entry's file name says it is, for an entry with no compiled template. */
const channelOf = (entryPath: string): string => /(\w+)\.\w+$/.exec(entryPath)?.[1] ?? "";

const matches = (name: string, entry: Named): boolean => {
  const wanted = normalized(name);
  return (
    wanted === entry.entryPath ||
    wanted === entry.id ||
    (entry.family !== undefined &&
      (wanted === entry.family ||
        entry.channels.some((channel) => wanted === `${entry.family}/${channel}`)))
  );
};

// ── Findings about the command ──────────────────────────────────────────────

/** A finding about what the command was asked for, or about the project it was asked of. */
const problem = (code: string, message: string, fix: string): ReportedFinding => ({
  severity: "error",
  code,
  message,
  fix,
  callers: [],
});

/** The JSON document of a command that has no templates to report. */
const emptyReport = (
  command: string | undefined,
  findings: readonly ReportedFinding[],
  assetBase?: string | undefined,
): string =>
  JSON.stringify(
    {
      ok: false,
      compiler: COMPILER,
      ...(command === "check" ? { assetBase: assetBase ?? null } : {}),
      findings,
      templates: [],
    },
    null,
    2,
  );

/** Answer a command line that asks for nothing, in the form it asked for. */
const misused = (
  {
    command,
    json,
    io,
  }: {
    readonly command: string | undefined;
    readonly json: boolean | undefined;
    readonly io: CliOutput;
  },
  finding: ReportedFinding,
  text: string = finding.message,
): number => {
  if (json === true) io.out(emptyReport(command, [finding]));
  else io.err(text);
  return 2;
};

const distance = (left: string, right: string): number => {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (const [at, char] of [...left].entries()) {
    const next = [at + 1];
    for (let column = 0; column < right.length; column++)
      next.push(
        Math.min(
          next[column]! + 1,
          row[column + 1]! + 1,
          row[column]! + (char === right[column] ? 0 : 1),
        ),
      );
    row = next;
  }
  return row[right.length]!;
};

/** The candidate a mistyped name most plausibly meant. */
const nearest = (wanted: string, candidates: readonly string[]): string | undefined => {
  const limit = Math.min(3, Math.ceil(wanted.length / 4), wanted.length - 1);
  return candidates
    .map((candidate) => ({ candidate, edits: distance(wanted, candidate) }))
    .filter(({ edits }) => edits <= limit)
    .toSorted((left, right) => left.edits - right.edits)[0]?.candidate;
};

const suggested = (wanted: string, candidates: readonly string[]): string => {
  const meant = nearest(wanted, candidates);
  return meant === undefined ? "" : `Did you mean ${meant}? `;
};

const unknownTemplate = (name: string, entries: readonly Named[]): ReportedFinding => {
  const families = entries.flatMap(({ family }) => (family === undefined ? [] : [family]));
  const variants = entries.flatMap(({ family, channels }) =>
    family === undefined ? [] : channels.map((channel) => `${family}/${channel}`),
  );
  const ids = entries.flatMap(({ id }) => (id === undefined ? [] : [id]));
  const paths = entries.map(({ entryPath }) => entryPath);
  // An entry that did not compile may declare the id asked for, and only its path names it.
  const unnamed = entries.flatMap(({ id, entryPath }) => (id === undefined ? [entryPath] : []));
  const known = entries.map(({ id, entryPath }) => id ?? entryPath);
  return problem(
    "unknown-template",
    `No template matches ${name}.`,
    known.length === 0
      ? "The project has no templates yet, so add one before naming it."
      : `${suggested(normalized(name), [...new Set([...families, ...variants, ...ids, ...paths])])}The project has ${known.join(", ")}.${unnamed.length === 0 ? "" : ` ${unnamed.join(", ")} did not compile, so name it by file.`}`,
  );
};

const noTemplates = async (root: string): Promise<ReportedFinding> =>
  problem(
    "no-template",
    "No templates here.",
    (await readFile(join(root, PROJECT_CONFIG)).catch(() => undefined)) === undefined
      ? `An HTML project has ${PROJECT_CONFIG} at its root, holding { "profile": "html" }.`
      : "Add templates/<message>/email.html, whatsapp.html or sms.txt.",
  );

/** Without its configuration a project has no readable list of templates to hold a name against. */
const misconfigured = (diagnostics: readonly TemplateDiagnostic[]): boolean =>
  diagnostics.some(({ code }) => code === "invalid-project-config");

// ── check ───────────────────────────────────────────────────────────────────

const exampleReport = (template: TemplateBuild, withContent: boolean) =>
  template.fixtures.map((fixture) => ({
    name: fixture.name,
    ok: fixture.ok,
    ...(withContent && fixture.email !== undefined
      ? {
          email: {
            subject: fixture.email.subject,
            preheader: fixture.email.preheader,
            text: fixture.email.text,
          },
        }
      : {}),
    ...(withContent && fixture.sms !== undefined ? { sms: fixture.sms } : {}),
    ...(withContent && fixture.whatsapp !== undefined ? { whatsapp: fixture.whatsapp } : {}),
    findings: fixture.diagnostics.map((item) => reported(item, template.trace)),
  }));

const checkReport = (file: BuildFile, withContent: boolean) => {
  const { template } = file;
  return {
    entry: file.id,
    ...(file.templateId === undefined ? {} : { id: file.templateId }),
    ...(file.family === undefined ? {} : { family: file.family }),
    ...(template === undefined ? {} : { channels: template.channels }),
    ...(template?.trace === undefined ? {} : { revision: template.trace.revision }),
    ok: file.ok,
    findings: [...file.diagnostics, ...(template?.compatibility ?? [])].map((item) =>
      reported(item, template?.trace),
    ),
    examples: template === undefined ? [] : exampleReport(template, withContent),
  };
};

type CheckReport = ReturnType<typeof checkReport>;

const checkText = (report: CheckReport, withContent: boolean): string => {
  const findings = report.findings.filter((item) => item.severity !== "info").map(printed);
  const examples = report.examples.flatMap((example) => [
    ...(withContent || !example.ok ? [`  ${example.ok ? "✓" : "✗"} ${example.name}`] : []),
    ...example.findings.map(printed),
    ...(withContent
      ? [example.email?.text, example.sms, example.whatsapp?.body]
          .filter((text) => text !== undefined)
          .map((text) => text.replaceAll(/^(?=.)/gm, "      "))
      : []),
  ]);
  const count = report.examples.length;
  return [
    `${report.ok ? "✓" : "✗"} ${report.id ?? report.entry}  ${report.entry}  ${count} example${count === 1 ? "" : "s"}`,
    ...findings,
    ...examples,
  ].join("\n");
};

interface CommandInput {
  readonly root: string;
  readonly names: readonly string[];
  readonly values: {
    readonly json?: boolean | undefined;
    readonly examples?: boolean | undefined;
    readonly target?: string | undefined;
    readonly out?: string | undefined;
    readonly "asset-base"?: string | undefined;
    readonly port?: string | undefined;
    readonly host?: string | undefined;
    readonly open?: boolean | undefined;
  };
  readonly io: CliOutput;
}

const check = async ({ root, names, values, io }: CommandInput): Promise<number> => {
  const assetBase = values["asset-base"];
  const result = await buildTemplates({ root, assetBase: assetBase ?? UNSERVED });
  const entries = result.files.map((file) => ({
    file,
    id: file.templateId,
    family: file.family,
    entryPath: file.id,
    channels: file.template?.channels ?? [channelOf(file.id)],
  }));
  const wanted = entries
    .filter((entry) => names.length === 0 || names.some((name) => matches(name, entry)))
    .map(({ file }) => file);
  const missing = [
    ...(entries.length === 0 && !hasErrors(result.diagnostics) ? [await noTemplates(root)] : []),
    ...(misconfigured(result.diagnostics)
      ? []
      : names
          .filter((name) => !entries.some((entry) => matches(name, entry)))
          .map((name) => unknownTemplate(name, entries))),
  ];
  const examples = values.examples === true;
  const templates = wanted.map((file) => checkReport(file, examples));
  const project = result.diagnostics.map((item) => reported(item));
  const ok =
    missing.length === 0 && !hasErrors(result.diagnostics) && wanted.every((file) => file.ok);
  if (values.json === true)
    io.out(
      JSON.stringify(
        {
          ok,
          compiler: result.compilerVersion,
          // Without an address for its images a message can be checked, and not yet sent.
          assetBase: assetBase ?? null,
          findings: [...project, ...missing],
          templates,
        },
        null,
        2,
      ),
    );
  else {
    const text = [...project.map(printed), ...templates.map((t) => checkText(t, examples))];
    if (text.length > 0) io.out(text.join("\n"));
    if (missing.length > 0) io.err(missing.map(printed).join("\n"));
  }
  return missing.length > 0 ? 2 : ok ? 0 : 1;
};

// ── inspect ─────────────────────────────────────────────────────────────────

const place = (source: TraceSource, files: ProjectFiles) => {
  const text = files[source.file];
  return {
    ...source,
    // The exact characters there now: what an edit replaces, and how it notices it is stale.
    written: typeof text === "string" ? text.slice(source.start, source.end) : "",
  };
};

const inspected = (value: TraceValue, files: ProjectFiles) => ({
  field: value.field,
  ...(value.attribute === undefined ? {} : { attribute: value.attribute }),
  ...(value.text === undefined ? {} : { text: value.text }),
  ...(value.input === undefined ? {} : { input: value.input }),
  source: place(value.source, files),
  callers: value.callers,
  ...(value.slots === undefined ? {} : { slots: value.slots }),
  ...(value.through === undefined
    ? {}
    : { through: value.through.map((source) => place(source, files)) }),
  ...(value.action === undefined ? {} : { action: value.action }),
});

const targeted = (target: string | undefined, value: TraceValue): boolean => {
  if (target === undefined) return true;
  if (target === "action") return value.action !== undefined;
  if (target === "text") return value.attribute === undefined;
  if (target === "subject" || target === "preheader") return value.field === target;
  return value.input === target || value.input?.startsWith(`${target}.`) === true;
};

const inspectText = (value: ReturnType<typeof inspected>): string => {
  const { source } = value;
  const shown =
    value.input === undefined ? JSON.stringify(value.text?.trim() ?? "") : `{{ ${value.input} }}`;
  return [
    `  ${value.field}${value.attribute === undefined ? "" : ` ${value.attribute}`}  ${shown}`,
    `    ${source.file}:${source.line}:${source.column}  ${source.start}–${source.end}`,
    ...(value.through ?? []).map(
      (at) => `    passed at ${at.file}:${at.line}:${at.column}  ${at.start}–${at.end}`,
    ),
    ...value.callers.map((at) => `    used at ${at.file}:${at.line}:${at.column}`),
  ].join("\n");
};

const untraced = (name: string, entryPath: string): ReportedFinding =>
  problem(
    "untraced-template",
    `${name} is written in ${entryPath.endsWith(".md") ? "Markdown" : "TSX"}, which this command does not trace.`,
    "Read its source file. sml inspect traces the templates of an HTML project.",
  );

const unknownTarget = (
  target: string,
  name: string,
  values: readonly TraceValue[],
): ReportedFinding => {
  const targets = [
    ...new Set([
      "action",
      "subject",
      "preheader",
      "text",
      ...values.flatMap(({ input }) => (input === undefined ? [] : [input])),
    ]),
  ];
  return problem(
    "unknown-target",
    `--target ${target} matches nothing in ${name}.`,
    `${suggested(target, targets)}A target is action, subject, preheader, text, or an input path: ${targets.slice(4).join(", ") || "this template reads none"}.`,
  );
};

const inspect = async ({ root, names, values, io }: CommandInput): Promise<number> => {
  const [name] = names;
  if (name === undefined || names.length > 1)
    return misused(
      { command: "inspect", json: values.json, io },
      problem(
        "invalid-arguments",
        name === undefined
          ? "Name one template, such as sml inspect shipped/email."
          : `Name one template, not ${names.join(", ")}.`,
        "Run sml inspect <template> with a message, channel, id or file. sml check lists them.",
      ),
    );
  const { catalog, files, diagnostics } = await loadProject({ root, assetBase: UNSERVED });
  const compiled = [...catalog.templates, ...catalog.issues];
  const failures = catalog.failures.map((entry) => ({
    ...entry,
    channels: [channelOf(entry.entryPath)],
  }));
  const found = compiled.filter((entry) => matches(name, entry));
  const failed = failures.filter((entry) => matches(name, entry));
  const traced = found.flatMap((entry: CompiledEntry) =>
    entry.trace === undefined ? [] : [{ entry, trace: entry.trace }],
  );
  const templates = traced.map(({ entry, trace }) => ({
    id: entry.id,
    family: entry.family,
    channel: trace.channel,
    entry: entry.entryPath,
    revision: trace.revision,
    files: trace.files,
    values: trace.values
      .filter((value) => targeted(values.target, value))
      .map((value) => inspected(value, files)),
  }));
  const unmatched = async (): Promise<readonly ReportedFinding[]> => {
    if (failed.length > 0) return [];
    const [first] = found;
    if (first === undefined) {
      if (misconfigured(diagnostics)) return [];
      const entries = [...compiled, ...failures];
      return [
        ...(entries.length === 0 && !hasErrors(diagnostics) ? [await noTemplates(root)] : []),
        unknownTemplate(name, entries),
      ];
    }
    if (templates.length === 0) return [untraced(name, first.entryPath)];
    return values.target !== undefined && templates.every((item) => item.values.length === 0)
      ? [
          unknownTarget(
            values.target,
            name,
            traced.flatMap(({ trace }) => trace.values),
          ),
        ]
      : [];
  };
  const missing = await unmatched();
  const broken = failed.flatMap((entry) => entry.diagnostics);
  // The project's own findings explain a name that leads nowhere; a clean answer leaves them to check.
  const findings = [
    ...(missing.length > 0 || broken.length > 0 || misconfigured(diagnostics)
      ? [...diagnostics, ...broken].map((item) => reported(item))
      : []),
    ...missing,
  ];
  const ok = findings.every((item) => item.severity !== "error");
  if (values.json === true)
    io.out(JSON.stringify({ ok, compiler: COMPILER, findings, templates }, null, 2));
  else {
    if (templates.length > 0)
      io.out(
        templates
          .map((template) =>
            [
              `${template.id}  revision ${template.revision.slice(0, 12)}`,
              ...template.values.map(inspectText),
            ].join("\n"),
          )
          .join("\n"),
      );
    if (findings.length > 0) io.err(findings.map(printed).join("\n"));
  }
  return missing.length > 0 ? 2 : ok ? 0 : 1;
};

// ── build and dev ───────────────────────────────────────────────────────────

const build = async ({ root, values, io }: CommandInput): Promise<number> => {
  const out = resolve(root, values.out ?? "dist");
  const receipt = await exportProject({ root, out, assetBase: values["asset-base"] });
  const findings = receipt.diagnostics.map((item) => reported(item)).map(printed);
  if (findings.length > 0) io.err(findings.join("\n"));
  io.out(
    `${receipt.templates.length} template${receipt.templates.length === 1 ? "" : "s"} written to ${relative(process.cwd(), out) || out}`,
  );
  return hasErrors(receipt.diagnostics) ? 1 : 0;
};

const dev = async ({ root, values, io }: CommandInput): Promise<number> => {
  const port = values.port === undefined ? undefined : Number(values.port);
  if (port !== undefined && !Number.isInteger(port)) {
    io.err(`--port takes a number, not ${values.port}.`);
    return 2;
  }
  const server = await startDevServer({ root, port, host: values.host, open: values.open });
  io.out(`Editing ${root} at ${server.url}`);
  return 0;
};

const COMMANDS: Readonly<Record<string, (input: CommandInput) => Promise<number>>> = {
  dev,
  check,
  inspect,
  build,
};

/** The commands that answer with a report, so a project they cannot read is part of the answer. */
const REPORTING: readonly string[] = ["check", "inspect"];

const unreadable = (cause: unknown): ReportedFinding =>
  problem(
    "project-unreadable",
    `The project could not be read: ${cause instanceof Error ? cause.message : String(cause)}`,
    "Fix what the message names and run the command again.",
  );

/** Run one command. Resolves to the exit code: 0 clean, 1 findings to fix, 2 misuse. */
export const runCli = async (
  argv: readonly string[],
  cwd: string,
  io: CliOutput,
): Promise<number> => {
  // Read from the arguments themselves, so a command line that does not parse still answers in JSON.
  const end = argv.indexOf("--");
  const json = argv
    .slice(0, end === -1 ? argv.length : end)
    .some((argument) => argument === "--json" || argument.startsWith("--json="));
  const [asked] = parseArgs({
    args: [...argv],
    options: OPTIONS,
    allowPositionals: true,
    strict: false,
  }).positionals;
  const refuse = (code: string, message: string, text = `${message}\n\n${USAGE}`): number =>
    misused(
      { command: asked, json, io },
      problem(code, message, "Run sml --help for the commands and their flags."),
      text,
    );
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- parseArgs reports an unknown flag by throwing.
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true });
  } catch (error) {
    return refuse("invalid-arguments", error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  const [name, ...names] = positionals;
  if (values.help === true) {
    io.out(USAGE);
    return 0;
  }
  const command = name !== undefined && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (name === undefined || command === undefined)
    return name === undefined
      ? refuse("unknown-command", "Name a command.", USAGE)
      : refuse("unknown-command", `sml has no command ${name}.`);
  const accepted: readonly string[] = [...ACCEPTED[name]!, "root", "help"];
  const stray = Object.keys(values).find((key) => !accepted.includes(key));
  if (stray !== undefined)
    return refuse("invalid-arguments", `sml ${name} does not take --${stray}.`);
  const root = resolve(cwd, values.root ?? ".");
  const input = { root, names: [...new Set(names)], values, io };
  if (!REPORTING.includes(name)) return command(input);
  if ((await stat(root).catch(() => undefined))?.isDirectory() !== true) {
    const absent = problem(
      "project-unreadable",
      `There is no directory at ${root}.`,
      "Name the project's folder with --root <dir>.",
    );
    return misused(
      { command: name, json: values.json, io },
      absent,
      `${absent.message} ${absent.fix}`,
    );
  }
  return command(input).catch((cause: unknown) => {
    const finding = unreadable(cause);
    if (values.json === true) io.out(emptyReport(name, [finding], values["asset-base"]));
    else io.err(printed(finding));
    return 1;
  });
};
