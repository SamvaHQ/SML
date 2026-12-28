import { readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { TemplateTrace, TraceSource, TraceValue } from "@samva/markup/compiler";
import { DIAGNOSTIC_CODES, type TemplateDiagnostic } from "@samva/markup/diagnostics";

import { buildTemplates, type BuildFile, type TemplateBuild } from "./build";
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

const matches = (name: string, entry: Named): boolean => {
  const wanted = name.replace(/^\.\//, "").replace(/\/$/, "");
  return (
    wanted === entry.entryPath ||
    wanted === entry.id ||
    (entry.family !== undefined &&
      (wanted === entry.family ||
        entry.channels.some((channel) => wanted === `${entry.family}/${channel}`)))
  );
};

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

const nothingFound = async (root: string): Promise<string> =>
  (await readFile(join(root, PROJECT_CONFIG)).catch(() => undefined)) === undefined
    ? `No templates here. An HTML project has ${PROJECT_CONFIG} at its root, holding { "profile": "html" }.`
    : "No templates here. Add templates/<message>/email.html, whatsapp.html or sms.txt.";

const check = async ({ root, names, values, io }: CommandInput): Promise<number> => {
  const assetBase = values["asset-base"];
  const result = await buildTemplates({ root, assetBase: assetBase ?? UNSERVED });
  const wanted = result.files.filter(
    (file) =>
      names.length === 0 ||
      names.some((name) =>
        matches(name, {
          id: file.templateId,
          family: file.family,
          entryPath: file.id,
          channels: file.template?.channels ?? [/(\w+)\.\w+$/.exec(file.id)?.[1] ?? ""],
        }),
      ),
  );
  if (wanted.length === 0 && !hasErrors(result.diagnostics)) {
    io.err(
      result.files.length === 0
        ? await nothingFound(root)
        : `No template matches ${names.join(", ")}. The project has ${result.files.map((file) => file.templateId ?? file.id).join(", ")}.`,
    );
    return 2;
  }
  const examples = values.examples === true;
  const templates = wanted.map((file) => checkReport(file, examples));
  const project = result.diagnostics.map((item) => reported(item));
  const ok = !hasErrors(result.diagnostics) && wanted.every((file) => file.ok);
  if (values.json === true)
    io.out(
      JSON.stringify(
        {
          ok,
          compiler: result.compilerVersion,
          // Without an address for its images a message can be checked, and not yet sent.
          assetBase: assetBase ?? null,
          findings: project,
          templates,
        },
        null,
        2,
      ),
    );
  else
    io.out([...project.map(printed), ...templates.map((t) => checkText(t, examples))].join("\n"));
  return ok ? 0 : 1;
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

const inspect = async ({ root, names, values, io }: CommandInput): Promise<number> => {
  const [name] = names;
  if (name === undefined || names.length > 1) {
    io.err("Name one template, such as sml inspect shipped/email.");
    return 2;
  }
  const { catalog, files, diagnostics } = await loadProject({ root, assetBase: UNSERVED });
  const found = catalog.templates.filter((entry) => matches(name, entry));
  const failed = catalog.failures.filter((entry) =>
    matches(name, {
      ...entry,
      channels: [/(\w+)\.\w+$/.exec(entry.entryPath)?.[1] ?? ""],
    }),
  );
  if (found.length === 0) {
    const findings = [...diagnostics, ...failed.flatMap((entry) => entry.diagnostics)];
    if (failed.length === 0) {
      io.err(
        `No template matches ${name}. The project has ${catalog.templates.map((entry) => entry.id).join(", ") || "none"}.`,
      );
      return 2;
    }
    io.err(findings.map((item) => printed(reported(item))).join("\n"));
    return 1;
  }
  const templates = found.flatMap((entry: CompiledEntry) =>
    entry.trace === undefined
      ? []
      : [
          {
            id: entry.id,
            family: entry.family,
            channel: entry.trace.channel,
            entry: entry.entryPath,
            revision: entry.trace.revision,
            files: entry.trace.files,
            values: entry.trace.values
              .filter((value) => targeted(values.target, value))
              .map((value) => inspected(value, files)),
          },
        ],
  );
  if (templates.length === 0) {
    io.err(`${name} is written in TSX, which this command does not trace.`);
    return 2;
  }
  io.out(
    values.json === true
      ? JSON.stringify({ templates }, null, 2)
      : templates
          .map((template) =>
            [
              `${template.id}  revision ${template.revision.slice(0, 12)}`,
              ...template.values.map(inspectText),
            ].join("\n"),
          )
          .join("\n"),
  );
  return 0;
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

/** Run one command. Resolves to the exit code: 0 clean, 1 findings to fix, 2 misuse. */
export const runCli = async (
  argv: readonly string[],
  cwd: string,
  io: CliOutput,
): Promise<number> => {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- parseArgs reports an unknown flag by throwing.
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true });
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [name, ...names] = positionals;
  if (values.help === true) {
    io.out(USAGE);
    return 0;
  }
  const command = name !== undefined && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (name === undefined || command === undefined) {
    io.err(name === undefined ? USAGE : `sml has no command ${name}.\n\n${USAGE}`);
    return 2;
  }
  const accepted: readonly string[] = [...ACCEPTED[name]!, "root", "help"];
  const stray = Object.keys(values).find((key) => !accepted.includes(key));
  if (stray !== undefined) {
    io.err(`sml ${name} does not take --${stray}.\n\n${USAGE}`);
    return 2;
  }
  return command({ root: resolve(cwd, values.root ?? "."), names, values, io });
};
