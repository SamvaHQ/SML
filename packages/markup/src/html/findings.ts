import type { DiagnosticCode } from "../diagnostic-codes";
import type { TemplateDiagnostic } from "../email/diagnostics";
import { Findings } from "../sml/diagnostics";
import type { JsxSourceLocation } from "../source-locations";
import type { HtmlDamage, HtmlDocument } from "./parse";
import type { TraceSource } from "./trace";

export const locationOf = (source: TraceSource): JsxSourceLocation => ({
  fileName: source.file,
  lineNumber: source.line,
  columnNumber: source.column,
});

export interface HtmlFindingOptions {
  readonly severity?: TemplateDiagnostic["severity"] | undefined;
  /** The component invocations between the finding and the entry, innermost first. */
  readonly callers?: readonly TraceSource[] | undefined;
  /** The examples the finding is about. It stops those examples, not the template. */
  readonly fixtures?: readonly string[] | undefined;
}

/** Findings about an HTML or text entry: each carries the exact range it is about. */
export class HtmlFindings {
  readonly shared = new Findings();
  /** Findings that stop an example and leave the template usable. */
  readonly examples = new Findings();
  private readonly seen = new Set<string>();
  private readonly damaged = new Map<string, readonly HtmlDamage[]>();

  add(
    where: TraceSource,
    code: DiagnosticCode,
    message: string,
    fix: string,
    options: HtmlFindingOptions = {},
  ): void {
    // What a damaged tag seems to lack or hold is the damage, already reported.
    if (
      this.damaged
        .get(where.file)
        ?.some(({ start, end }) => where.start >= start && where.start < end)
    )
      return;
    // A component expanded twice is one authored mistake.
    const key = JSON.stringify([where.file, where.start, where.end, code, message]);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const target = options.fixtures === undefined ? this.shared : this.examples;
    target.report({
      code,
      severity: options.severity ?? "error",
      message,
      fix,
      origins: [locationOf(where), ...(options.callers ?? []).map(locationOf)],
      span: { start: where.start, end: where.end },
      ...(options.fixtures === undefined ? {} : { fixtures: options.fixtures }),
    });
  }

  /** The structural findings of a parsed file. Only an email entry can be a `whole` document. */
  document(document: HtmlDocument, options: { readonly whole?: boolean } = {}): void {
    for (const finding of document.findings)
      this.add(document.at(finding), finding.code, finding.message, finding.fix, {
        severity: finding.severity,
      });
    if (document.doctype !== undefined && options.whole !== true)
      this.add(
        document.at(document.doctype),
        "html-structure",
        "Only email.html can be a whole document; this file is a part of a message.",
        "Remove the doctype.",
      );
    this.damaged.set(document.file, document.damage);
  }

  get blocking(): boolean {
    return this.shared.blocking;
  }

  get items(): readonly TemplateDiagnostic[] {
    return [...this.shared.items, ...this.examples.items];
  }
}
