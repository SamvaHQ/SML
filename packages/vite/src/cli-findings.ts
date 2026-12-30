import { readHtmlEntry, type TemplateTrace } from "@samva/markup/compiler";
import { DIAGNOSTIC_CODES, type TemplateDiagnostic } from "@samva/markup/diagnostics";

import { COMPILER } from "./build";
import type { EditWarning, SourceEdit } from "./edit-analysis";
import type { InputCase } from "./input-cases";
import type { SenderRepair } from "./sender-repair";

// What every `sml` command shares: a finding as it is reported, the names a template answers to,
// and the findings about the command line itself.

export interface CliOutput {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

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
  /** What else is known: why it is so, or what shows it. */
  readonly notes?: string | undefined;
  /** The message it is about, where one file is part of several. */
  readonly template?: string | undefined;
  /** The input path it is about. */
  readonly path?: string | undefined;
  /** The input that shows it. `sml check <template> --replay <id>` tries it again. */
  readonly case?: Pick<InputCase, "id" | "label" | "example"> | undefined;
  /** An edit that repairs it. It was compiled and compared, and nothing has written it. */
  readonly repair?:
    | (Omit<SenderRepair, "replacements"> & { readonly patch?: SourceEdit | undefined })
    | undefined;
}

export const reported = (item: TemplateDiagnostic, trace?: TemplateTrace): ReportedFinding => {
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
    ...(item.path === undefined ? {} : { path: item.path }),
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
    ...(item.notes === undefined ? {} : { notes: item.notes }),
  };
};

/** The case that shows a finding, without the input it makes. */
export const shownBy = ({
  id,
  label,
  example,
}: Pick<InputCase, "id" | "label" | "example">): ReportedFinding["case"] => ({
  id,
  label,
  example,
});

export const reportedWarning = (item: EditWarning): ReportedFinding => {
  const { template, path, regression, repair, patch } = item;
  return {
    ...reported(item),
    template,
    path,
    ...(regression === undefined ? {} : { case: shownBy(regression) }),
    ...(repair === undefined
      ? {}
      : {
          repair: {
            kind: repair.kind,
            message: repair.message,
            source: repair.source,
            file: repair.file,
            remaining: repair.remaining,
            ...(patch === undefined ? {} : { patch }),
          },
        }),
  };
};

/** How to move a project off a form an older release took, once for each code that has a recipe. */
export const upgradesFor = (
  findings: readonly ReportedFinding[],
): Readonly<Record<string, string>> => {
  const known: Readonly<
    Record<string, { readonly fix: string; readonly upgrade?: string } | undefined>
  > = DIAGNOSTIC_CODES;
  return Object.fromEntries(
    findings.flatMap(({ code }) => {
      const upgrade = known[code]?.upgrade;
      return upgrade === undefined ? [] : [[code, upgrade]];
    }),
  );
};

export const printed = (item: ReportedFinding): string =>
  [
    `  ${[`${item.severity} ${item.code}`, item.template, item.file === undefined ? undefined : `${item.file}:${item.line}:${item.column}`].filter((part) => part !== undefined).join("  ")}`,
    `    ${item.message}`,
    ...(item.notes === undefined ? [] : [`    ${item.notes}`]),
    ...(item.fix === undefined ? [] : [`    Fix: ${item.fix}`]),
    ...item.callers.map((caller) => `    used at ${caller.file}:${caller.line}:${caller.column}`),
  ].join("\n");

// ── Naming a template ───────────────────────────────────────────────────────

export interface Named {
  readonly id?: string | undefined;
  readonly family?: string | undefined;
  readonly locale?: string | undefined;
  readonly entryPath: string;
  readonly channels: readonly string[];
}

const normalized = (name: string): string => name.replace(/^\.\//, "").replace(/\/$/, "");

/** What an HTML entry's file name says its channel is, for an entry with no compiled template. */
export const channelOf = (entryPath: string): string => readHtmlEntry(entryPath)?.channel ?? "";

/** The names of one channel of a message: `shipped/email`, and `shipped/email.hi` for a language. */
const channelNames = ({ family, locale, channels }: Named): readonly string[] =>
  family === undefined
    ? []
    : channels.flatMap((channel) => [
        `${family}/${channel}`,
        ...(locale === undefined ? [] : [`${family}/${channel}.${locale}`]),
      ]);

export const matches = (name: string, entry: Named): boolean =>
  [entry.entryPath, entry.id, entry.family, ...channelNames(entry)].includes(normalized(name));

// ── Findings about the command ──────────────────────────────────────────────

/** A finding about what the command was asked for, or about the project it was asked of. */
export const problem = (code: string, message: string, fix: string): ReportedFinding => ({
  severity: "error",
  code,
  message,
  fix,
  callers: [],
});

/** The JSON document of a command that has no templates to report. */
export const emptyReport = (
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
export const misused = (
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

export const suggested = (wanted: string, candidates: readonly string[]): string => {
  const meant = nearest(wanted, candidates);
  return meant === undefined ? "" : `Did you mean ${meant}? `;
};

export const unknownTemplate = (name: string, entries: readonly Named[]): ReportedFinding => {
  const families = entries.flatMap(({ family }) => (family === undefined ? [] : [family]));
  const variants = entries.flatMap(channelNames);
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

export const noTemplates = (): ReportedFinding =>
  problem(
    "no-template",
    "No templates here.",
    "Add templates/<message>/email.html, whatsapp.html or sms.txt.",
  );

/**
 * The finding about a TSX template that says why a name leads nowhere: the name is its file, or the
 * project holds no other message.
 */
export const legacyNamed = (
  name: string,
  entries: readonly unknown[],
  diagnostics: readonly TemplateDiagnostic[],
): TemplateDiagnostic | undefined =>
  diagnostics.find(
    ({ code, origins }) =>
      code === "legacy-tsx-template" &&
      (entries.length === 0 || origins[0]?.fileName === normalized(name)),
  );

/** Without its configuration a project has no readable list of templates to hold a name against. */
export const misconfigured = (diagnostics: readonly TemplateDiagnostic[]): boolean =>
  diagnostics.some(({ code }) => code === "invalid-project-config");

// ── A command ───────────────────────────────────────────────────────────────

export interface CommandInput {
  readonly root: string;
  readonly names: readonly string[];
  readonly values: {
    readonly json?: boolean | undefined;
    readonly examples?: boolean | undefined;
    readonly stress?: boolean | undefined;
    readonly seed?: string | undefined;
    readonly replay?: string | undefined;
    readonly inputs?: boolean | undefined;
    readonly target?: string | undefined;
    readonly against?: string | undefined;
    readonly out?: string | undefined;
    readonly "asset-base"?: string | undefined;
    readonly port?: string | undefined;
    readonly host?: string | undefined;
    readonly open?: boolean | undefined;
    readonly replace?: string | undefined;
    readonly with?: string | undefined;
    readonly "with-file"?: string | undefined;
    readonly file?: string | undefined;
    readonly revision?: string | undefined;
    readonly patch?: string | undefined;
    readonly keep?: string | undefined;
    readonly as?: string | undefined;
    readonly "dry-run"?: boolean | undefined;
    readonly redo?: boolean | undefined;
    readonly image?: string | undefined;
    readonly client?: string | undefined;
    readonly platform?: string | undefined;
    readonly viewport?: string | undefined;
    readonly theme?: string | undefined;
    readonly images?: string | undefined;
    readonly kind?: string | undefined;
  };
  readonly io: CliOutput;
}
