import { compileHtmlEntry } from "../html/compile";
import { isHtmlEntryPath } from "../html/entry";
import type { HtmlCompileOptions } from "../html/lower-entry";
import { isLegacyPath, legacyTemplateFinding } from "../legacy-template";
import { refusedCompile, type CompileResult } from "./compile-result";
import { Findings } from "./diagnostics";

// `compileTemplate` is the static compiler: a project's files in, the compiled template out, with
// nothing evaluated on the way. It is what the CLI, the editor, the agents and the publish step
// run, so a template means the same thing everywhere it is read.

/**
 * A project's files by path and one entry of it: a channel of a message family, `email.html`,
 * `whatsapp.html` or `sms.txt`, with `examples/*.json` beside it.
 */
export type CompileTemplateOptions = Omit<HtmlCompileOptions, "issue">;

/** Compile one entry of a project without evaluating any of it. */
export const compileTemplate = async (options: CompileTemplateOptions): Promise<CompileResult> => {
  if (isHtmlEntryPath(options.entry)) return compileHtmlEntry(options);
  const source = options.files[options.entry];
  if (isLegacyPath(options.entry) && typeof source === "string")
    return refusedCompile([legacyTemplateFinding(options.entry, source)]);
  const findings = new Findings();
  findings.report({
    code: "no-template",
    severity: "error",
    message: `${options.entry} is not a message.`,
    fix: "An entry is email.html, whatsapp.html or sms.txt in its own directory, such as templates/shipped/email.html.",
    origins: [{ fileName: options.entry, lineNumber: 1, columnNumber: 1 }],
  });
  return refusedCompile(findings.items);
};
