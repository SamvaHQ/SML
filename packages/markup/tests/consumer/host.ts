import type { BrandPlugin } from "@samva/markup/brand";
import { checkCompatibility } from "@samva/markup/compatibility";
import {
  checkTemplate,
  compileTemplate,
  legacyTemplates,
  type CompileResult,
} from "@samva/markup/compiler";
import { formatEmailDiagnostic } from "@samva/markup/diagnostics";
import { elementValues, previewEmail, type SourceLocation } from "@samva/markup/edit";
import { fmt } from "@samva/markup/fmt";
import { inputSchema } from "@samva/markup/input-schema";
import { compileIssue, parseIssue } from "@samva/markup/markdown";
import { render, type RenderedEmail, type RenderedSms } from "@samva/markup/render";

// What a host writes against the built declarations. It is type-checked and never run.

const files = { "templates/hello/email.html": "<!doctype html>" };

export const compiled = async (brandPlugin: BrandPlugin): Promise<CompileResult> =>
  compileTemplate({ files, entry: "templates/hello/email.html", assetBase: "", brandPlugin });

export const read = async (): Promise<readonly string[]> => {
  const { template, fixtures, trace, diagnostics } = await compiled({} as BrandPlugin);
  if (template === undefined || trace === undefined) return diagnostics.map(formatEmailDiagnostic);
  const email: RenderedEmail = render(template, fixtures["standard"], { target: "email" });
  const sms: RenderedSms = render(template, {}, { target: "sms" });
  // @ts-expect-error An SMS has no subject.
  const wrong: string = sms.subject;
  // @ts-expect-error A render names one of the targets.
  render(template, {}, { target: "fax" });
  const { selections } = previewEmail(template, {}, { trace });
  const origin: SourceLocation | undefined = selections[0]?.origins[0];
  const values = selections.flatMap((selection) => elementValues(trace, selection, files));
  return [
    email.subject,
    wrong,
    origin?.fileName ?? "",
    ...values.map((value) => value.field),
    ...checkCompatibility(template, fixtures).map((item) => item.code),
  ];
};

export const checked = [
  ...checkTemplate(files, { entry: "templates/hello/email.html" }),
  ...legacyTemplates(files),
  ...parseIssue("", "issues/october.md").diagnostics,
];
// @ts-expect-error The files of a project are a record, with the entry named.
checkTemplate("<!doctype html>");
// @ts-expect-error An issue needs its assets' base, as every compile does.
void compileIssue({ files, entry: "issues/october.md" });
export const accepts = inputSchema;

/** What a project's `prepare.js` writes, so an editor can type it. */
export const prepare = ({ total, at }: { total: number; at: string }) => ({
  total: fmt.money(total, "USD"),
  day: fmt.date(at, "long"),
});
