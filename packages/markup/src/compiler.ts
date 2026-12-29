// The compiler entry: a template project's files in, a compiled template and its diagnostics out,
// plus the brand compiles a host stores or previews. It imports no Vite, esbuild, Node builtins or
// caniemail, so the same functions run in a Vite plugin, a Worker, the CLI and the browser.
//
// `@samva/vite` and Samva's hosted editor are adapters over this surface: they own module
// resolution, watching and transport, never compilation semantics.

export { compileTemplate, type CompileTemplateOptions } from "./sml/compile";
export type { CompileResult } from "./sml/compile-result";
export { checkTemplate, introducedErrors } from "./sml/check-template";
export { legacyTemplates } from "./legacy-template";
export { checkInput } from "./html/lower-entry";
export { INPUTS_FILE, unreadDeclarations } from "./html/declared-inputs";
export { explainInputs, type InputFact, type InputTypeEvidence } from "./html/explain-inputs";
export { inputUses } from "./html/schema";
export {
  DEFAULT_FAMILIES_DIRECTORY,
  isHtmlEntryPath,
  readHtmlEntry,
  type HtmlEntry,
} from "./html/entry";
export {
  compareContracts,
  entryContract,
  readContracts,
  type ContractChange,
  type EntryContract,
} from "./html/contract";
export { inputTypes } from "./html/input-types";
export { literalLimits, type LiteralLimits } from "./prepare/limits";
export { selectHtmlEntry, type EntryRequest, type EntrySelection } from "./html/locale";
export type {
  Adaptation,
  InputUse,
  TemplateTrace,
  TraceComputed,
  TraceCondition,
  TraceDeclaration,
  TraceDeclared,
  TraceField,
  TraceLoop,
  TraceNode,
  TracePreparation,
  TraceSource,
  TraceValue,
} from "./html/trace";
export { compileFooter, type CompiledFooter, type FooterCompile } from "./email/footer";
export { previewBrand, type BrandPreview } from "./email/brand-preview";
export { parseBrandSpecifier } from "./email/brand-plugin";
export { projectBrandSpecifier } from "./email/transform";
export { WHATSAPP_DEFERRALS, type WhatsAppDeferral } from "./whatsapp/deferrals";
export { WHATSAPP_SUPPORT, type WhatsAppFamily, type WhatsAppSupport } from "./whatsapp/support";
export type { TailwindOptions } from "./email/tailwind";
export { TEMPLATE_ID_PATTERN, TEMPLATE_NAME_PATTERN } from "./template";
