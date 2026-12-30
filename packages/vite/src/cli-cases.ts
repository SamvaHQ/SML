import type { InputFact } from "@samva/markup/compiler";
import type { TemplateDiagnostic } from "@samva/markup/diagnostics";

import {
  CASE_LIMITS,
  CaseRunner,
  shares,
  STRESS_LIMITS,
  type CaseCoverage,
  type CaseResult,
} from "./case-run";
import { printed, reported, shownBy, type ReportedFinding } from "./cli-findings";
import { finding, type CompiledEntry } from "./compile";
import { caseFromId, contractFile, factsOf, type MadeCase } from "./input-cases";
import { familyOf, rowKeysOf } from "./row-keys";

// What `sml check` says of inputs no example holds. An input is named by its case and never
// printed, so a log holds none of the values an example was given.

/** Run the generated cases of each entry of `project`, sharing one limit between all of them. */
export const coverEntries = (
  entries: readonly CompiledEntry[],
  project: readonly CompiledEntry[],
  seed: number | undefined,
): ReadonlyMap<string, CaseCoverage> => {
  const traced = entries.filter(({ trace }) => trace !== undefined);
  const limits = shares(traced.length, seed === undefined ? CASE_LIMITS : STRESS_LIMITS);
  return new Map(
    traced.map((entry, index) => [
      entry.entryPath,
      new CaseRunner(entry, factsOf(entry), rowKeysOf(familyOf(entry, project))).cover({
        limit: limits[index]!,
        seed,
      }),
    ]),
  );
};

/** Why a case that a message takes cannot be shown, at the place that stops it. */
const failure = (
  entry: CompiledEntry,
  result: CaseResult,
  facts: readonly InputFact[],
  severity: TemplateDiagnostic["severity"],
): ReportedFinding => {
  const [cause] = result.diagnostics;
  // A finding about a rendered value does not know where it is written; the field does.
  const read = facts.find(({ path }) => path === result.path)?.reads[0];
  const written =
    read === undefined
      ? {}
      : {
          origins: [{ fileName: read.file, lineNumber: read.line, columnNumber: read.column }],
          span: { start: read.start, end: read.end },
        };
  const guard = "show the place only with data-if";
  return {
    ...reported(
      {
        ...finding(
          "case-failed",
          severity,
          `“${result.label}” is an input the message accepts and cannot show: ${cause?.message ?? "it does not render."}`,
        ),
        fix:
          cause?.code === "invalid-style-value" && cause.fix !== undefined
            ? cause.fix
            : result.textual === true
              ? `Say in ${contractFile(entry)} what \`${result.path}\` holds, such as "minLength": 1 for text that is never blank, or ${guard}.`
              : (cause?.fix ??
                `Say in ${contractFile(entry)} what a sender may send, or ${guard}.`),
        ...(cause !== undefined && cause.origins.length > 0
          ? { origins: cause.origins, span: cause.span }
          : written),
      },
      entry.trace,
    ),
    path: result.path,
    case: shownBy(result),
  };
};

const listed = (entry: CompiledEntry, result: CaseResult, withContent: boolean) => ({
  ...shownBy(result),
  path: result.path,
  outcome: result.outcome,
  ...(result.same === undefined ? {} : { same: result.same }),
  ...(result.look === undefined ? {} : { look: result.look }),
  ...(withContent && result.text !== undefined ? { text: result.text } : {}),
  findings: result.diagnostics.map((item) => reported(item, entry.trace)),
});

/** What the cases covered, with each of them when `all` are asked for. */
export const caseReport = (entry: CompiledEntry, coverage: CaseCoverage, all: boolean) => {
  const { results, seed, gaps, omitted } = coverage;
  const styles = new Map<string, string>();
  for (const { path, diagnostics, textual } of results) {
    const [cause] = diagnostics;
    if (textual && cause?.code === "invalid-style-value" && cause.fix) styles.set(path, cause.fix);
  }
  const count = (outcome: CaseResult["outcome"]): number =>
    results.filter((result) => result.outcome === outcome).length;
  return {
    version: coverage.version,
    ...(seed === undefined ? {} : { seed }),
    tried: results.length,
    rendered: count("rendered"),
    refused: count("refused"),
    failed: count("failed"),
    notTried: omitted,
    inspect: results
      .filter(({ look }) => look !== undefined)
      .map((item) => listed(entry, item, false)),
    /** Fields that hold text of some form, which nothing in the project says. */
    formed: [
      ...new Set(
        results.filter(({ textual, path }) => textual && !styles.has(path)).map(({ path }) => path),
      ),
    ].toSorted(),
    ...(styles.size === 0 ? {} : { styles: Object.fromEntries(styles) }),
    contract: contractFile(entry),
    gaps,
    ...(all ? { results: results.map((item) => listed(entry, item, false)) } : {}),
  };
};

export type CaseReport = ReturnType<typeof caseReport>;

export const caseFindings = (
  entry: CompiledEntry,
  { results, facts }: CaseCoverage,
): readonly ReportedFinding[] =>
  results
    .filter(({ outcome }) => outcome === "failed")
    // Text of the wrong form is the sender's mistake as often as the message's, so it is told quietly.
    .map((result) => failure(entry, result, facts, result.textual === true ? "info" : "warning"));

const OUTCOMES: Readonly<Record<CaseResult["outcome"], string>> = {
  rendered: "renders",
  refused: "refused, as the message asks for it",
  failed: "cannot be made",
};

/** The generated cases of one message as a person reads them. */
export const caseText = (report: CaseReport): readonly string[] => {
  const {
    tried,
    rendered,
    refused,
    failed,
    notTried,
    inspect,
    formed,
    contract,
    gaps,
    results,
    seed,
  } = report;
  if (tried === 0 && notTried === 0 && gaps.length === 0) return [];
  const counts = [
    ...(rendered === 0 ? [] : [`${rendered} rendered`]),
    ...(refused === 0 ? [] : [`${refused} refused`]),
    ...(failed === 0 ? [] : [`${failed} failed`]),
    ...(notTried === 0 ? [] : [`${notTried} not tried`]),
  ];
  const more = [
    ...(inspect.length === 0 ? [] : [`${inspect.length} to look at`]),
    ...(gaps.length === 0 ? [] : [`${gaps.length} field${gaps.length === 1 ? "" : "s"} unproven`]),
  ];
  return [
    `  ${tried} generated case${tried === 1 ? "" : "s"}${seed === undefined ? "" : ` with seed ${seed}`}${counts.length === 0 ? "" : `: ${counts.join(", ")}`}${more.length === 0 ? "" : `; ${more.join(", ")}`}`,
    ...Object.entries(report.styles ?? {}).map(([path, fix]) => `    ${path}  ${fix}`),
    ...(formed.length === 0
      ? []
      : [
          `    Not every text works in ${formed.join(", ")}. ${contract} can say so, with "minLength": 1 or an "enum".`,
        ]),
    ...(results ?? []).flatMap((item) => [
      `    ${item.label}, from ${item.example}  ${OUTCOMES[item.outcome]}${item.same === true ? ", the same as the example" : ""}`,
      ...(item.look === undefined ? [] : [`      ${item.look}`]),
      `      ${item.id}`,
    ]),
    ...(results === undefined ? [] : gaps.map(({ path, reason }) => `    ${path}  ${reason}`)),
  ];
};

// ── Replay ──────────────────────────────────────────────────────────────────

export interface Replayed {
  readonly entry: CompiledEntry;
  readonly result: ReturnType<typeof listed>;
  readonly findings: readonly ReportedFinding[];
}

/** A message the case was not given to, and why. */
export interface Skipped {
  readonly entry: CompiledEntry;
  readonly reason: string;
}

export type Replay =
  | {
      readonly ok: true;
      readonly replayed: readonly Replayed[];
      readonly skipped: readonly Skipped[];
    }
  | Extract<MadeCase, { readonly ok: false }>;

const refusal = (entry: CompiledEntry, result: CaseResult): readonly ReportedFinding[] =>
  result.diagnostics.map((item) => ({
    ...reported(item, entry.trace),
    path: result.path,
    case: shownBy(result),
  }));

/** Give each entry that has the case's example the same input again. */
export const replayCase = (
  entries: readonly CompiledEntry[],
  project: readonly CompiledEntry[],
  id: string,
  withContent: boolean,
): Replay => {
  const made = entries
    .filter(({ trace }) => trace !== undefined)
    .map((entry) => {
      const runner = new CaseRunner(entry);
      return { entry, runner, made: caseFromId(entry, id, runner.facts, familyOf(entry, project)) };
    });
  const replayed = made.flatMap(({ entry, runner, made: again }): Replayed[] => {
    if (!again.ok) return [];
    const result = runner.run(again.case, again.input);
    return [
      {
        entry,
        result: listed(entry, result, withContent),
        findings:
          result.outcome === "failed"
            ? [failure(entry, result, runner.facts, "error")]
            : refusal(entry, result),
      },
    ];
  });
  if (replayed.length > 0)
    return {
      ok: true,
      replayed,
      skipped: entries.flatMap((entry): Skipped[] => {
        if (entry.trace === undefined)
          return [{ entry, reason: "Cases are made only from the examples of an HTML message." }];
        const again = made.find((item) => item.entry === entry)?.made;
        return again === undefined || again.ok ? [] : [{ entry, reason: again.reason }];
      }),
    };
  const refused = made.flatMap(({ made: again }) => (again.ok ? [] : [again]));
  return (
    refused.find(({ kind }) => kind === "invalid") ??
    // The template whose example changed says more than one that never had it.
    refused.toSorted((left, right) => Number(right.changed) - Number(left.changed))[0] ?? {
      ok: false,
      kind: "stale",
      changed: false,
      reason: "No template here was read with examples.",
    }
  );
};

export const replayText = ({ entry, result, findings }: Replayed): string =>
  [
    `${result.outcome === "rendered" ? "✓" : "✗"} ${entry.id}  ${result.label}, from ${result.example}  ${result.outcome === "rendered" ? "renders" : result.outcome}`,
    ...(result.look === undefined ? [] : [`  ${result.look}`]),
    ...findings.map(printed),
    ...(result.text === undefined ? [] : [result.text.replaceAll(/^(?=.)/gm, "      ")]),
  ].join("\n");
