import {
  checkInput,
  compareContracts,
  entryContract,
  inputUses,
  type ContractChange,
  type EntryContract,
  type InputUse,
} from "@samva/markup/compiler";
import type { EmailDiagnostic, TemplateDiagnostic } from "@samva/markup/diagnostics";
import { inputSchema, jsonSchema } from "@samva/markup/input-schema";

import {
  finding,
  renderChannelFixture,
  renderEmailFixtures,
  type CompiledEntry,
  type FailedEntry,
} from "./compile";
import { isObject } from "./internal/guards";

// What a change of a message means for the code that sends it. Examples that render the same do not
// answer that: a field every example holds can become one that every send must hold. The contracts
// of both versions say so, and an input that one version takes and the other refuses shows it.

/** An input the earlier version takes and this one refuses, made from an example by leaving out. */
export interface InputRegression {
  readonly example: string;
  /** The fields left out of it, with row indexes. */
  readonly edits: readonly { readonly omit: readonly (string | number)[] }[];
  /** Why this version refuses it. */
  readonly diagnostics: readonly TemplateDiagnostic[];
}

/** One difference in what a message promises, with what shows it when the sender must act on it. */
export interface SenderChange extends ContractChange {
  /** For a field that is required now: every place that cannot do without it. */
  readonly uses?: readonly InputUse[] | undefined;
  readonly regression?: InputRegression | undefined;
}

/** What a change of a message asks of the code that sends it. */
export type SenderImpact =
  | { readonly status: "unchanged" }
  /** `added` and `removed` are messages that are in only one of the two versions. */
  | {
      readonly status: "changed" | "added" | "removed";
      readonly changes: readonly SenderChange[];
    }
  /** One version does not compile, so nothing can be said about what changed. */
  | {
      readonly status: "unknown";
      readonly reason: string;
      readonly diagnostics: readonly EmailDiagnostic[];
    };

/** Whether a build takes an input, by the check that refuses an example its schema does not allow. */
export const accepts = ({ compiled, trace }: CompiledEntry, input: unknown): boolean =>
  trace === undefined
    ? inputSchema(jsonSchema(compiled.schema)).validate(input)
    : checkInput(compiled, trace, input).length === 0;

/** Whether a message can be sent with an input: its schema takes it, and it renders. */
const sends = (
  entry: CompiledEntry,
  channel: EntryContract["channel"],
  input: unknown,
): boolean => {
  if (!accepts(entry, input)) return false;
  const given = { ...entry, fixtures: { given: input }, fixtureDiagnostics: undefined };
  return channel === "email"
    ? renderEmailFixtures(given).every(({ rendered }) => rendered !== undefined)
    : renderChannelFixture(given, channel, "given").ok;
};

interface Omission {
  readonly input: unknown;
  readonly omit: readonly (string | number)[];
}

/** An input without the field at `path`, which `*` finds in the first row that holds it. */
const without = (input: unknown, [segment, ...rest]: readonly string[]): Omission | undefined => {
  if (segment === undefined) return undefined;
  if (segment === "*" && Array.isArray(input)) {
    for (const [index, row] of input.entries()) {
      const found = without(row, rest);
      if (found !== undefined)
        return { input: input.with(index, found.input), omit: [index, ...found.omit] };
    }
    return undefined;
  }
  if (!isObject(input) || !Object.hasOwn(input, segment)) return undefined;
  if (rest.length === 0) {
    const { [segment]: _, ...others } = input;
    return { input: others, omit: [segment] };
  }
  const found = without(input[segment], rest);
  return found === undefined
    ? undefined
    : { input: { ...input, [segment]: found.input }, omit: [segment, ...found.omit] };
};

/** The first example that both versions send, and only the earlier one without the field. */
const regressionOf = (
  before: CompiledEntry,
  after: CompiledEntry,
  { path, channel }: ContractChange,
): InputRegression | undefined => {
  const { trace, compiled } = after;
  if (trace === undefined) return undefined;
  for (const [example, input] of Object.entries(after.fixtures)) {
    const omission = without(input, path.split("."));
    if (omission === undefined) continue;
    const diagnostics = checkInput(compiled, trace, omission.input);
    if (
      diagnostics.length > 0 &&
      sends(after, channel, input) &&
      sends(before, channel, omission.input)
    )
      return { example, edits: [{ omit: omission.omit }], diagnostics };
  }
  return undefined;
};

const contractsOf = ({
  compiled,
  registration,
  locale,
  channels,
}: CompiledEntry): Promise<readonly EntryContract[]> =>
  Promise.all(
    channels.map((channel) => entryContract({ template: compiled, registration, locale, channel })),
  );

const evidence = (
  before: CompiledEntry,
  after: CompiledEntry,
  change: ContractChange,
): SenderChange => {
  if (change.review !== "validation" || change.change !== "required-added") return change;
  const uses = after.trace === undefined ? [] : inputUses(after.trace, change.path);
  const regression = regressionOf(before, after, change);
  return {
    ...change,
    ...(uses.length === 0 ? {} : { uses }),
    ...(regression === undefined ? {} : { regression }),
  };
};

const unknown = (reason: string, { diagnostics }: FailedEntry): SenderImpact => ({
  status: "unknown",
  reason,
  diagnostics: diagnostics.filter(({ severity }) => severity === "error"),
});

/** A version of a message: compiled, failed, or not there. */
export type MessageVersion = CompiledEntry | FailedEntry | undefined;

const compiles = (version: MessageVersion): version is CompiledEntry =>
  version !== undefined && "compiled" in version;

/** What `after` asks of its sender that `before` did not, and the other way around. */
export const senderImpact = async (
  before: MessageVersion,
  after: MessageVersion,
): Promise<SenderImpact> => {
  if (after !== undefined && !compiles(after))
    return unknown("The message does not compile, so what it asks for is not known.", after);
  if (before !== undefined && !compiles(before))
    return unknown(
      "The earlier message does not compile, so what it asked for is not known.",
      before,
    );
  const changes = compareContracts(
    before === undefined ? [] : await contractsOf(before),
    after === undefined ? [] : await contractsOf(after),
  );
  if (before === undefined || after === undefined)
    return { status: before === undefined ? "added" : "removed", changes };
  return changes.length === 0
    ? { status: "unchanged" }
    : { status: "changed", changes: changes.map((change) => evidence(before, after, change)) };
};

/** The prepared values a message shows that come from a field: `view.meeting`. */
const preparedFrom = (entry: CompiledEntry | undefined, path: string): readonly string[] => [
  ...new Set(
    (entry?.trace?.values ?? []).flatMap(({ field, view, input, computed }) =>
      field !== "condition" &&
      view !== undefined &&
      (input === path || computed?.from.includes(path) === true)
        ? [view]
        : [],
    ),
  ),
];

const quoted = (paths: readonly string[]): string =>
  paths.map((path) => `\`${path}\``).join(" and ");

/**
 * What a sender has to change before it can send the new version, one warning for each field, at
 * the first place that needs it. The edit is valid, so none of these is an error.
 */
export const senderWarnings = (
  before: CompiledEntry | undefined,
  after: CompiledEntry | undefined,
  impact: SenderImpact,
): readonly TemplateDiagnostic[] => {
  if (impact.status !== "changed") return [];
  const breaking = impact.changes.filter((item) => item.review === "validation" && item.breaking);
  return [...Map.groupBy(breaking, ({ path }) => path)].map(([path, changes]) => {
    const { uses: [use] = [], regression } = changes.find(({ uses }) => uses !== undefined) ?? {};
    const checked = [...new Set(use?.conditions.flatMap(({ reads }) => reads ?? []))];
    const required = changes.some(({ change }) => change === "required-added");
    const kept = preparedFrom(after, path);
    const prepared = required
      ? preparedFrom(before, path).filter((view) => !kept.includes(view))
      : [];
    const guard = path.includes("*") ? "data-if" : `data-if="${path}"`;
    const origins = use === undefined ? [] : [use.source, ...use.callers];
    return {
      ...finding("sender-input-changed", "warning", changeMessage(changes, checked, path)),
      origins: origins.map(({ file, line, column }) => ({
        fileName: file,
        lineNumber: line,
        columnNumber: column,
      })),
      ...(regression === undefined
        ? {}
        : {
            notes: `Example "${regression.example}" without ${quoted([regression.edits.flatMap(({ omit }) => omit).join(".")])} was accepted before and is refused now.`,
          }),
      ...(use === undefined ? {} : { span: { start: use.source.start, end: use.source.end } }),
      fix: required
        ? `${prepared.length === 0 ? `Guard this with ${guard}` : `Show {{ ${prepared[0]!} }}, guard this with ${guard}`}, or have every sender send it.`
        : "Take the change back, or have every sender follow it.",
    };
  });
};

const changeMessage = (
  changes: readonly SenderChange[],
  checked: readonly string[],
  path: string,
): string =>
  [
    ...changes.map(({ message }) => message),
    ...(checked.length === 0
      ? []
      : [
          `The condition around it checks ${quoted(checked)}, which does not say that \`${path}\` is there.`,
        ]),
  ].join(" ");
