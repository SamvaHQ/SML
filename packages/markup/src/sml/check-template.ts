import type { BrandPlugin } from "../email/brand-plugin";
import type { TemplateDiagnostic } from "../email/diagnostics";
import { samvaBrandPlugin } from "../email/samva-brand-plugin";
import { checkHtmlSource } from "../html/lower-entry";
import { isLegacyPath, legacyTemplateFinding } from "../legacy-template";
import { noTemplate } from "./compile-result";

/**
 * Check the structure of one HTML or text file of a project: an entry, an issue layout or a
 * component. Pass every file at hand; a component that is absent is trusted to exist, and the
 * brand, Tailwind and the stylesheets are not resolved, so the result holds only findings the
 * source itself owns and an editor can ask for them on every keystroke.
 */
export const checkTemplate = (
  files: Readonly<Record<string, string | Uint8Array>>,
  options: { readonly entry: string; readonly brandPlugin?: BrandPlugin | undefined },
): readonly TemplateDiagnostic[] => {
  const { entry, brandPlugin = samvaBrandPlugin } = options;
  if (!isLegacyPath(entry)) return checkHtmlSource(files, entry, { brandPlugin });
  const legacy = legacyTemplateFinding(entry, files[entry]);
  return legacy === undefined ? noTemplate(entry) : [legacy];
};

const key = (item: TemplateDiagnostic): string => `${item.code}\0${item.message}`;

/**
 * The errors in `after` that `before` did not already have, compared by code and message so a
 * finding that only moved does not count as new.
 */
export const introducedErrors = (
  before: readonly TemplateDiagnostic[],
  after: readonly TemplateDiagnostic[],
): readonly TemplateDiagnostic[] => {
  const known = new Map<string, number>();
  for (const item of before)
    if (item.severity === "error") known.set(key(item), (known.get(key(item)) ?? 0) + 1);
  const added: TemplateDiagnostic[] = [];
  for (const item of after) {
    if (item.severity !== "error") continue;
    const remaining = known.get(key(item)) ?? 0;
    if (remaining > 0) known.set(key(item), remaining - 1);
    else added.push(item);
  }
  return added;
};
