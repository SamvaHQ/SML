import { stat } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { Adaptation, TraceSource, TraceValue } from "@samva/markup/compiler";

import {
  buildProject,
  COMPILER,
  type BuildFile,
  type BuildTemplatesResult,
  type TemplateBuild,
} from "./build";
import {
  caseFindings,
  caseReport,
  caseText,
  coverEntries,
  replayCase,
  replayText,
  type CaseReport,
} from "./cli-cases";
import { capture, compare } from "./cli-compare";
import { contract, types } from "./cli-contract";
import { edit, undo } from "./cli-edit";
import {
  channelOf,
  emptyReport,
  legacyNamed,
  matches,
  misconfigured,
  misused,
  noTemplates,
  printed,
  problem,
  reported,
  suggested,
  unknownTemplate,
  upgradesFor,
  type CliOutput,
  type CommandInput,
  type ReportedFinding,
} from "./cli-findings";
import { aboutInput, inputText } from "./cli-inputs";
import { hasErrors, type CompiledEntry } from "./compile";
import { startDevServer } from "./dev";
import { factsOf } from "./input-cases";
import { UNSERVED } from "./local-assets";
import { exportProject, loadProject, type LoadedProject, type ProjectFiles } from "./project";

export type { CliOutput, ReportedFinding } from "./cli-findings";

// The `sml` command: the project surface for a person at a terminal and for an agent that reads
// JSON. Every command compiles from the files on disk, so its answer is about the revision it
// names and nothing cached.

export const USAGE = `sml <command>

A message is a folder such as templates/shipped/, holding email.html, whatsapp.html or sms.txt and
the inputs to preview in examples/*.json.

  dev [--port <n>] [--host <host>] [--open]      Edit and preview the project in a browser.
  check [template…] [--examples] [--json]        Compile every template, render every example and
                                                 try inputs no example has.
  check [template…] --stress [--seed <n>]        Try many more, several changes at once.
  check [template…] --replay <case>              Try one of those inputs again.
  inspect <template> [--target <what>] [--json]  Show where each part of a message is written.
  inspect <template> --inputs [--json]           Show what a message asks of its sender, and why.
  build [--out <dir>]                            Write every example as files; dist by default.
  types [template…]                              Print the TypeScript of each template's input.
  contract [template…] [--against <file>] [--json]
                                                 Print what each template promises its senders, or
                                                 what changed since a contract saved with --json.
  edit <template> --replace <text> --with <text> [--file <path>] [--revision <r>] [--dry-run] [--json]
  edit <template> --file <image> --with-file <path> [--dry-run] [--json]
  edit --patch <file|-> [--dry-run] [--json]     Make one checked edit, and say what it changes in
                                                 every message that reads the file.
  edit <template> --keep <case> --as <name> [--dry-run] [--json]
                                                 Write a case sml check tried as a new example.
  undo [--redo] [--dry-run] [--json]             Take back the last edit, or make it again.
  compare <export> [<export>] [--out <page>] [--json]
                                                 Show what changed since an export, or between two.
  capture <file> --kind <what> --image <picture> --client <name> --platform <name> --viewport <w>x<h>
                                                 Keep a picture of an exported message beside it.

A template is a message (shipped), one channel of it (shipped/email), one language of that
(shipped/email.hi), an id or a file.
--replace is text that stands exactly once in the template's own file, or in --file.
--revision refuses the edit unless the template is still the one that was read.
--examples also prints what each example says and every input that was tried.
--target is action, subject, preheader, text, or an input path such as order.items.
--asset-base <url> names the https address that serves the project's images.
--root <dir> names another project; the current directory by default.
`;

const OPTIONS = {
  root: { type: "string" },
  json: { type: "boolean" },
  examples: { type: "boolean" },
  stress: { type: "boolean" },
  seed: { type: "string" },
  replay: { type: "string" },
  inputs: { type: "boolean" },
  target: { type: "string" },
  against: { type: "string" },
  out: { type: "string" },
  "asset-base": { type: "string" },
  port: { type: "string" },
  host: { type: "string" },
  open: { type: "boolean" },
  replace: { type: "string" },
  with: { type: "string" },
  "with-file": { type: "string" },
  file: { type: "string" },
  revision: { type: "string" },
  patch: { type: "string" },
  keep: { type: "string" },
  as: { type: "string" },
  "dry-run": { type: "boolean" },
  redo: { type: "boolean" },
  image: { type: "string" },
  client: { type: "string" },
  platform: { type: "string" },
  viewport: { type: "string" },
  theme: { type: "string" },
  images: { type: "string" },
  kind: { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

const ACCEPTED: Readonly<Record<string, readonly (keyof typeof OPTIONS)[]>> = {
  dev: ["port", "host", "open"],
  check: ["examples", "stress", "seed", "replay", "json", "asset-base"],
  inspect: ["target", "inputs", "json"],
  build: ["out", "asset-base"],
  types: [],
  contract: ["against", "json"],
  edit: [
    "replace",
    "with",
    "with-file",
    "file",
    "revision",
    "patch",
    "keep",
    "as",
    "dry-run",
    "json",
  ],
  undo: ["redo", "dry-run", "json"],
  compare: ["out", "json"],
  capture: ["image", "client", "platform", "viewport", "theme", "images", "kind", "json"],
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

const identified = ({ id, templateId, family, locale, template }: BuildFile) => ({
  entry: id,
  ...(templateId === undefined ? {} : { id: templateId }),
  ...(family === undefined ? {} : { family }),
  ...(locale === undefined ? {} : { locale }),
  ...(template === undefined ? {} : { channels: template.channels }),
  ...(template?.trace === undefined ? {} : { revision: template.trace.revision }),
});

interface Generated {
  readonly cases: CaseReport;
  readonly findings: readonly ReportedFinding[];
}

const checkReport = (file: BuildFile, withContent: boolean, generated: Generated | undefined) => {
  const { template } = file;
  return {
    ...identified(file),
    ok: file.ok,
    findings: [
      ...[...file.diagnostics, ...(template?.compatibility ?? [])].map((item) =>
        reported(item, template?.trace),
      ),
      ...(generated?.findings ?? []),
    ],
    ...(template?.adaptations === undefined ? {} : { adaptations: template.adaptations }),
    ...(template?.registration === undefined
      ? {}
      : {
          registration: {
            complete: template.registration.complete,
            missing: template.registration.missing,
          },
        }),
    examples: template === undefined ? [] : exampleReport(template, withContent),
    ...(generated === undefined ? {} : { cases: generated.cases }),
  };
};

type CheckReport = ReturnType<typeof checkReport>;

const adapted = ({ kind, feature, message, source }: Adaptation): string =>
  `  ${kind} ${feature}  ${source.file}:${source.line}:${source.column}\n    ${message}`;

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
    // A fallback looks like what was written, so only sml inspect lists those.
    ...(report.adaptations ?? []).filter(({ kind }) => kind !== "fallback").map(adapted),
    ...examples,
    ...(report.cases === undefined ? [] : caseText(report.cases)),
  ].join("\n");
};

const SEEDS = 2 ** 32;

/** The seed `--stress` asks for, or why the flags about generated cases make no sense together. */
const seedOf = ({
  stress = false,
  seed,
  replay,
}: CommandInput["values"]): { readonly seed: number | undefined } | ReportedFinding => {
  const wrong = (message: string): ReportedFinding =>
    problem(
      "invalid-arguments",
      message,
      "Run sml check <template> --stress --seed 42, or sml check <template> --replay <case>.",
    );
  if (replay !== undefined && (stress || seed !== undefined))
    return wrong("--replay tries one case, so it takes neither --stress nor --seed.");
  if (seed !== undefined && !stress) return wrong("--seed chooses what --stress tries.");
  const chosen = Number(seed ?? 1);
  return seed !== undefined && !(/^\d+$/.test(seed) && chosen < SEEDS)
    ? wrong(`--seed takes a whole number under ${SEEDS}, not ${seed}.`)
    : { seed: stress ? chosen : undefined };
};

/** What one case does now. A selected message that is broken fails it, whatever the others do. */
const replay = (
  { values, io }: Pick<CommandInput, "values" | "io">,
  id: string,
  wanted: readonly BuildFile[],
  { catalog }: LoadedProject,
  diagnostics: BuildTemplatesResult["diagnostics"],
): number => {
  const entries = catalog.templates.filter((entry) =>
    wanted.some((file) => file.id === entry.entryPath),
  );
  const answer = replayCase(entries, catalog.templates, id, values.examples === true);
  const refused = answer.ok
    ? undefined
    : problem(
        answer.kind === "invalid" ? "invalid-case" : "stale-case",
        answer.reason,
        "Run sml check <template> --examples to list the cases there are now.",
      );
  if (refused?.code === "invalid-case")
    return misused({ command: "check", json: values.json, io }, refused, printed(refused));
  const replayed = answer.ok ? answer.replayed : [];
  const skipped = answer.ok ? answer.skipped : [];
  const templates = wanted.flatMap((file) => {
    const again = replayed.find(({ entry }) => entry.entryPath === file.id);
    if (file.ok && again === undefined) return [];
    const { findings, ...report } = checkReport(file, false, undefined);
    const ok = file.ok && again?.findings.length === 0;
    return [
      {
        text: [
          ...(file.ok ? [] : [checkText({ ...report, findings }, false)]),
          ...(again === undefined ? [] : [replayText(again)]),
        ],
        report: file.ok
          ? { ...identified(file), ok, findings: again?.findings ?? [], replay: again?.result }
          : {
              ...report,
              ok,
              findings: [...findings, ...(again?.findings ?? [])],
              ...(again === undefined ? {} : { replay: again.result }),
            },
      },
    ];
  });
  const findings = [
    ...diagnostics.map((item) => reported(item)),
    ...(refused === undefined ? [] : [refused]),
  ];
  const ok =
    refused === undefined && !hasErrors(diagnostics) && templates.every(({ report }) => report.ok);
  if (values.json === true)
    io.out(
      JSON.stringify(
        {
          ok,
          compiler: COMPILER,
          findings,
          templates: templates.map(({ report }) => report),
          ...(skipped.length === 0
            ? {}
            : {
                skipped: skipped.map(({ entry, reason }) => ({
                  entry: entry.entryPath,
                  id: entry.id,
                  reason,
                })),
              }),
        },
        null,
        2,
      ),
    );
  else {
    const text = [
      ...templates.flatMap((item) => item.text),
      ...skipped.map(({ entry, reason }) => `- ${entry.id}  not given the case: ${reason}`),
    ];
    if (text.length > 0) io.out(text.join("\n"));
    if (findings.length > 0) io.err(findings.map(printed).join("\n"));
  }
  return ok ? 0 : 1;
};

const check = async ({ root, names, values, io }: CommandInput): Promise<number> => {
  const asked = seedOf(values);
  if ("code" in asked)
    return misused({ command: "check", json: values.json, io }, asked, printed(asked));
  const assetBase = values["asset-base"];
  const { project, result } = await buildProject({ root, assetBase: assetBase ?? UNSERVED });
  const entries = result.files.map((file) => ({
    file,
    id: file.templateId,
    family: file.family,
    locale: file.locale,
    entryPath: file.id,
    channels: file.template?.channels ?? [channelOf(file.id)],
  }));
  const wanted = entries
    .filter((entry) => names.length === 0 || names.some((name) => matches(name, entry)))
    .map(({ file }) => file);
  const missing = [
    ...(entries.length === 0 && !hasErrors(result.diagnostics) ? [noTemplates()] : []),
    ...(misconfigured(result.diagnostics)
      ? []
      : names
          .filter(
            (name) =>
              !entries.some((entry) => matches(name, entry)) &&
              legacyNamed(name, entries, result.diagnostics) === undefined,
          )
          .map((name) => unknownTemplate(name, entries))),
  ];
  const compiled = project.catalog.templates.filter((entry) =>
    wanted.some((file) => file.id === entry.entryPath),
  );
  if (values.replay !== undefined && missing.length === 0 && compiled.length > 0)
    return replay({ values, io }, values.replay, wanted, project, result.diagnostics);
  const examples = values.examples === true;
  const covered = coverEntries(compiled, project.catalog.templates, asked.seed);
  const generated = new Map(
    compiled.flatMap((entry): [string, Generated][] => {
      const coverage = covered.get(entry.entryPath);
      return coverage === undefined
        ? []
        : [
            [
              entry.entryPath,
              {
                cases: caseReport(entry, coverage, examples),
                findings: caseFindings(entry, coverage),
              },
            ],
          ];
    }),
  );
  const templates = wanted.map((file) => checkReport(file, examples, generated.get(file.id)));
  const findings = result.diagnostics.map((item) => reported(item));
  const upgrades = upgradesFor([
    ...findings,
    ...templates.flatMap((template) => [
      ...template.findings,
      ...template.examples.flatMap((example) => example.findings),
    ]),
  ]);
  const upgradable = Object.keys(upgrades);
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
          findings: [...findings, ...missing],
          ...(upgradable.length === 0 ? {} : { upgrades }),
          templates,
        },
        null,
        2,
      ),
    );
  else {
    const text = [
      ...findings.map(printed),
      ...templates.map((t) => checkText(t, examples)),
      ...(upgradable.length === 0
        ? []
        : [`sml check --json has steps for moving a project past ${upgradable.join(", ")}.`]),
    ];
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
  ...(value.translation === undefined ? {} : { translation: value.translation }),
  ...(value.translationFile === undefined ? {} : { translationFile: value.translationFile }),
  ...(value.input === undefined ? {} : { input: value.input }),
  ...(value.view === undefined ? {} : { view: value.view }),
  ...(value.computed === undefined
    ? {}
    : {
        computed: {
          from: value.computed.from,
          source: place(value.computed.source, files),
        },
      }),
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
  return [value.input, value.view, value.translation, ...(value.computed?.from ?? [])].some(
    (path) => path === target || path?.startsWith(`${target}.`) === true,
  );
};

const inspectText = (value: ReturnType<typeof inspected>): string => {
  const { source } = value;
  const read = value.translation ?? value.view ?? value.input;
  const shown = [
    ...(read === undefined ? [] : [`{{ ${read} }}`]),
    ...(value.translationFile === undefined ? [] : [`from ${value.translationFile}`]),
    ...(value.view !== undefined && value.input !== undefined ? [`from ${value.input}`] : []),
    ...(value.computed === undefined ? [] : [`from ${value.computed.from.join(", ")}`]),
    ...(value.text === undefined ? [] : [JSON.stringify(value.text.trim())]),
  ].join("  ");
  return [
    `  ${value.field}${value.attribute === undefined ? "" : ` ${value.attribute}`}  ${shown}`,
    `    ${source.file}:${source.line}:${source.column}  ${source.start}–${source.end}`,
    ...(value.computed === undefined
      ? []
      : [
          `    computed at ${value.computed.source.file}:${value.computed.source.line}:${value.computed.source.column}`,
        ]),
    ...(value.through ?? []).map(
      (at) => `    passed at ${at.file}:${at.line}:${at.column}  ${at.start}–${at.end}`,
    ),
    ...value.callers.map((at) => `    used at ${at.file}:${at.line}:${at.column}`),
  ].join("\n");
};

const untraced = (name: string, entryPath: string): ReportedFinding =>
  problem(
    "untraced-template",
    `${name} is written in Markdown, which this command does not trace.`,
    `Read ${entryPath}. sml inspect traces the messages under templates/.`,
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
      ...values.flatMap(({ input, view, translation, computed }) =>
        [input, view, translation, ...(computed?.from ?? [])].filter((path) => path !== undefined),
      ),
    ]),
  ];
  return problem(
    "unknown-target",
    `--target ${target} matches nothing in ${name}.`,
    `${suggested(target, targets)}A target is action, subject, preheader, text, or a path the template reads: ${targets.slice(4).join(", ") || "this template reads none"}.`,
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
    ...(entry.locale === undefined ? {} : { locale: entry.locale }),
    entry: entry.entryPath,
    revision: trace.revision,
    files: trace.files,
    ...(trace.preparation === undefined ? {} : { preparation: trace.preparation }),
    ...(entry.adaptations === undefined ? {} : { adaptations: entry.adaptations }),
    ...(entry.registration === undefined ? {} : { registration: entry.registration }),
    inputs:
      values.inputs === true
        ? factsOf(entry).filter((fact) => aboutInput(values.target, fact))
        : undefined,
    values:
      values.inputs === true
        ? []
        : trace.values
            .filter((value) => targeted(values.target, value))
            .map((value) => inspected(value, files)),
  }));
  const nothingFound = (item: (typeof templates)[number]): boolean =>
    item.values.length === 0 && (item.inputs ?? []).length === 0;
  const unmatched = (): readonly ReportedFinding[] => {
    if (failed.length > 0) return [];
    const [first] = found;
    if (first === undefined) {
      const entries = [...compiled, ...failures];
      if (misconfigured(diagnostics) || legacyNamed(name, entries, diagnostics) !== undefined)
        return [];
      return [
        ...(entries.length === 0 && !hasErrors(diagnostics) ? [noTemplates()] : []),
        unknownTemplate(name, entries),
      ];
    }
    if (templates.length === 0) return [untraced(name, first.entryPath)];
    return values.target !== undefined && templates.every(nothingFound)
      ? [
          unknownTarget(
            values.target,
            name,
            traced.flatMap(({ trace }) => trace.values),
          ),
        ]
      : [];
  };
  const missing = unmatched();
  const broken = failed.flatMap((entry) => entry.diagnostics);
  // The project's own findings explain a name that leads nowhere; a clean answer leaves them to check.
  const unfound = found.length === 0 && failed.length === 0;
  const findings = [
    ...(unfound || missing.length > 0 || broken.length > 0 || misconfigured(diagnostics)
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
              ...(values.target === undefined && values.inputs !== true
                ? (template.adaptations ?? []).map(adapted)
                : []),
              ...(template.inputs ?? []).map(inputText),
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
  types,
  contract,
  edit,
  undo,
  compare,
  capture,
};

/** The commands that answer with a report, so a project they cannot read is part of the answer. */
const REPORTING: readonly string[] = [
  "check",
  "inspect",
  "types",
  "contract",
  "edit",
  "undo",
  "compare",
  "capture",
];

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
