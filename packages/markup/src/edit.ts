// The edit entry: source spans and the precise source edits the visual editor and agents apply,
// and the preview an editor shows, with the identity of every rendered element.
export * from "./source-edit";
export * from "./channel-edit";
export type { SourceLocation } from "./source-locations";
export {
  elementValues,
  fieldValues,
  jsonReplacement,
  jsonScalar,
  valueReplacement,
  type ElementValue,
  type JsonScalar,
} from "./html/element-values";
export {
  attributeEdit,
  authoredFields,
  conditionEdit,
  textEdit,
  type AuthoredField,
} from "./html/authored-text";
export {
  extractSection,
  planSection,
  type PortableSection,
  type SectionExtraction,
  type SectionInput,
  type SectionPlan,
  type SectionProject,
  type SectionValue,
} from "./html/portable-section";
export {
  blockMarkup,
  boxHolding,
  imageMarkup,
  insertBeside,
  moveBeside,
  sectionAround,
  type BlockKind,
} from "./html/section";
export {
  fallbacksOf,
  fallbackWordEdit,
  withFallback,
  type Fallback,
  type FallbackResult,
} from "./prepare/fallback";
export type {
  TemplateTrace,
  TraceComputed,
  TraceField,
  TraceNode,
  TraceSource,
  TraceValue,
} from "./html/trace";
export {
  emailAuthoringTarget,
  emailDefinitionInstances,
  emailSelectionAncestry,
  emailSelectionIndex,
  emailSelections,
  emailSelectionSiblings,
  INSTANCE_PATH_ATTRIBUTE,
  previewEmail,
  previewPage,
  type EmailElementSelection,
  type EmailPreview,
  type EmittedPosition,
  type PagePreview,
  type PreviewOptions,
  type RowIdentity,
} from "./preview";
export {
  planDesign,
  type DesignEdit,
  type DesignOperation,
  type DesignPlan,
  type DesignRefusal,
  type DesignRequest,
  type DesignTouched,
} from "./html/design";
export { designDigest } from "./html/design-digest";
export {
  contentChanges,
  locateTarget,
  readContent,
  readPartStyle,
  readStructure,
  targetAt,
  type ContentChange,
  type ContentPart,
  type DesignSection,
  type DesignTarget,
  type MessageStructure,
  type SectionRole,
} from "./html/structure";
export {
  COLUMN_LIMITS,
  COLUMN_RATIOS,
  COLUMNS_STACK_BELOW,
  PHONE_STYLES_BELOW,
  STYLE_LIMITS,
  type ColumnLayout,
  type DesignScope,
  type PartAlign,
  type PartStyle,
  type PartSurface,
  type PhoneLayout,
  type ShownOn,
  type StyleChange,
  type StyleField,
} from "./html/part-style";
export {
  planReversal,
  type Reversal,
  type SkippedReversal,
  type WrittenEdit,
} from "./html/reversal";
