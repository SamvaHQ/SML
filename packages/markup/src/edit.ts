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
