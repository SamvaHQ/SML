/** Compare compiled snapshots without loading or saving a project. */
export { accepts, CASE_LIMITS, CaseRunner, type CaseResult } from "./case-run";
export { channelsOf } from "./compile";
export {
  describeEdit,
  errorsIn,
  introducedInExamples,
  newExample,
  type EditSide,
} from "./edit-analysis";
export { caseFromId, factsOf } from "./input-cases";
export { byFixture } from "./internal/fixture-diagnostics";
export { addressedImages, compareContent, exampleContent, nameImages } from "./message-diff";
export { familyOf, rowKeysOf } from "./row-keys";
export { senderImpact, senderWarnings, type CompileChanged } from "./sender-impact";
