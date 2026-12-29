import { compileHtmlEntry } from "../html/compile";
import { isHtmlEntryPath } from "../html/entry";
import type { HtmlCompileOptions } from "../html/lower-entry";
import { legacyTemplateFinding } from "../legacy-template";
import { noTemplate, refusedCompile, type CompileResult } from "./compile-result";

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
  const legacy = legacyTemplateFinding(options.entry, options.files[options.entry]);
  return refusedCompile(legacy === undefined ? noTemplate(options.entry) : [legacy]);
};
