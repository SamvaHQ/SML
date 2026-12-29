import type { CompiledTemplate } from "../compiled-template";
import type { AssetEntry } from "../email/assets";
import type { TemplateDiagnostic } from "../email/diagnostics";
import type { Adaptation, TemplateTrace } from "../html/trace";
import type { WhatsAppRegistration } from "../whatsapp/registration";
import { Findings } from "./diagnostics";

/** What compiling one entry of a project came to. */
export interface CompileResult {
  /** The compiled template, or `undefined` when a finding blocks it. */
  readonly template: CompiledTemplate | undefined;
  /** The entry's examples, by name. */
  readonly fixtures: Readonly<Record<string, unknown>>;
  readonly assets: readonly AssetEntry[];
  /** Errors block the template; warnings ride along. */
  readonly diagnostics: readonly TemplateDiagnostic[];
  /**
   * Where each part of the entry was written and what it reads, for an editor or an agent. It is
   * never part of the compiled template. Absent when the entry could not be read at all.
   */
  readonly trace?: TemplateTrace | undefined;
  /** What Meta reviews before a WhatsApp entry can be sent. No send reads it. */
  readonly registration?: WhatsAppRegistration | undefined;
  /** What email draws another way, or without. */
  readonly adaptations?: readonly Adaptation[] | undefined;
}

/** The result of a compile that stopped before it had a template. */
export const refusedCompile = (diagnostics: readonly TemplateDiagnostic[]): CompileResult => ({
  template: undefined,
  fixtures: {},
  assets: [],
  diagnostics,
});

/** The finding for a path asked for as a message that cannot be one. */
export const noTemplate = (entry: string): readonly TemplateDiagnostic[] => {
  const findings = new Findings();
  findings.report({
    code: "no-template",
    severity: "error",
    message: `${entry} is not a message.`,
    fix: "An entry is email.html, whatsapp.html or sms.txt in its own directory, such as templates/shipped/email.html.",
    origins: [{ fileName: entry, lineNumber: 1, columnNumber: 1 }],
  });
  return findings.items;
};
