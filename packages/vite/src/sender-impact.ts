import {
  checkInput,
  compareContracts,
  entryContract,
  inputUses,
  type ContractChange,
  type EntryContract,
  type InputUse,
  type TraceSource,
} from "@samva/markup/compiler";
import type { EmailDiagnostic, TemplateDiagnostic } from "@samva/markup/diagnostics";

import { accepts, renderInput } from "./case-run";
import { finding, type CompiledEntry, type CompileProjectInput, type FailedEntry } from "./compile";
import { factsOf, madeCase, placeOf, type InputCase } from "./input-cases";
import { asks, findRepair, type SenderRepair } from "./sender-repair";

// What a change of a message means for the code that sends it. Examples that render the same do not
// answer that: a field every example holds can become one that every send must hold. The contracts
// of both versions say so, and an input that one version takes and the other refuses shows it.

/** An input the earlier version takes and this one refuses, made from an example. */
export interface InputRegression extends Pick<InputCase, "id" | "label" | "example" | "edits"> {
  /** Why this version refuses it. */
  readonly diagnostics: readonly TemplateDiagnostic[];
}

/** One difference in what a message promises, with what shows it when the sender must act on it. */
export interface SenderChange extends ContractChange {
  /** For a field that needs a value now: every place that cannot do without it. */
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

/** What a sender has to change before it can send the new version of one message. */
export interface SenderWarning extends TemplateDiagnostic {
  /** The id and the file of the message, which a warning about a shared file does not show. */
  readonly template: string;
  readonly entryPath: string;
  /** The input path the warning is about. */
  readonly path: string;
  /** An input that was accepted before and is refused now. */
  readonly regression?: InputRegression | undefined;
  /** A change that was compiled and compared, and lets a sender leave the field out again. */
  readonly repair?: SenderRepair | undefined;
}

const contractsOf = ({
  compiled,
  registration,
  locale,
  channels,
}: CompiledEntry): Promise<readonly EntryContract[]> =>
  Promise.all(
    channels.map((channel) => entryContract({ template: compiled, registration, locale, channel })),
  );

/** How many examples are tried for one that shows a change. */
const MOST_EXAMPLES = 12;

/** Shows each change of one message with an input, trying every example once. */
class Evidence {
  private readonly facts;
  private readonly taken = new Map<string, boolean>();

  constructor(
    private readonly before: CompiledEntry,
    private readonly after: CompiledEntry,
  ) {
    this.facts = factsOf(after);
  }

  private takes(example: string): boolean {
    const known = this.taken.get(example);
    if (known !== undefined) return known;
    const taken = accepts(this.after, this.after.fixtures[example]);
    this.taken.set(example, taken);
    return taken;
  }

  /** The first example this version takes as it is and refuses with the change only it refuses. */
  private regression(path: string, how: "omit" | "null"): InputRegression | undefined {
    const { compiled, trace, fixtures } = this.after;
    if (trace === undefined) return undefined;
    for (const example of Object.keys(fixtures).slice(0, MOST_EXAMPLES)) {
      const at = placeOf(fixtures[example], path.split("."));
      const made =
        at === undefined ? undefined : madeCase(this.after, example, [{ do: how, at }], this.facts);
      if (made === undefined || !this.takes(example)) continue;
      const diagnostics = checkInput(compiled, trace, made.input);
      if (
        diagnostics.length > 0 &&
        accepts(this.before, made.input) &&
        renderInput(this.before, made.case.label, made.input).ok
      ) {
        const { id, label, edits } = made.case;
        return { id, label, example, edits, diagnostics };
      }
    }
    return undefined;
  }

  of(change: ContractChange): SenderChange {
    const how = asks(change);
    if (how === undefined) return change;
    const uses = this.after.trace === undefined ? [] : inputUses(this.after.trace, change.path);
    const regression = this.regression(change.path, how);
    return {
      ...change,
      ...(uses.length === 0 ? {} : { uses }),
      ...(regression === undefined ? {} : { regression }),
    };
  }
}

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
  if (changes.length === 0) return { status: "unchanged" };
  const evidence = new Evidence(before, after);
  return { status: "changed", changes: changes.map((change) => evidence.of(change)) };
};

const quoted = (paths: readonly string[]): string =>
  paths.map((path) => `\`${path}\``).join(" and ");

/** What one field's changes ask of a sender, the field to supply first. */
const requirement = (path: string, changes: readonly SenderChange[]): string => {
  const asked = new Set(changes.map(asks));
  return [
    ...(asked.has("omit") ? [`Senders must now include \`${path}\`.`] : []),
    ...(asked.has("null")
      ? [asked.has("omit") ? "It can’t be null." : `\`${path}\` can’t be null now.`]
      : []),
    ...changes.filter((change) => asks(change) === undefined).map(({ message }) => message),
  ].join(" ");
};

/** Why the condition around a place does not make it safe. */
const conditionNote = (path: string, use: InputUse | undefined): readonly string[] => {
  const checked = [...new Set(use?.conditions.flatMap(({ reads }) => reads ?? []))];
  return checked.length === 0
    ? []
    : [
        `The condition around it checks ${quoted(checked)}. It doesn’t check whether \`${path}\` was supplied.`,
      ];
};

/** The change to make, and what it leaves for senders to do about the same field. */
const repairText = (path: string, { message, remaining }: SenderRepair): string => {
  const left = remaining.filter((change) => change.path === path).map((change) => change.message);
  return left.length === 0
    ? message
    : `${message} Senders still have to act on this: ${left.join(" ")}`;
};

const locationOf = ({ file, line, column }: TraceSource) => ({
  fileName: file,
  lineNumber: line,
  columnNumber: column,
});

/** The earlier side of a change, with the text of the message's own file. */
export interface FormerMessage {
  readonly entry: CompiledEntry;
  readonly source: string;
}

/** Compile a repair in the destination project. Return undefined to decline it, or reject to stop. */
export type CompileChanged = (
  entryPath: string,
  source: string,
) => Promise<CompiledEntry | undefined>;

/** The current side of a change, with what it was compiled from. */
export interface CurrentMessage {
  readonly entry: CompiledEntry;
  readonly input: CompileProjectInput;
  /** Replaces the built-in compiler for repair attempts. */
  readonly compile?: CompileChanged | undefined;
}

/**
 * What a sender has to change before it can send the new version, one warning for each field, at
 * the first place that needs it. The edit is valid, so none of these is an error.
 */
export const senderWarnings = async (
  before: FormerMessage,
  after: CurrentMessage,
  impact: SenderImpact,
): Promise<readonly SenderWarning[]> => {
  if (impact.status !== "changed") return [];
  const breaking = impact.changes.filter((item) => item.review === "validation" && item.breaking);
  return Promise.all(
    [...Map.groupBy(breaking, ({ path }) => path)].map(async ([path, changes]) => {
      const { uses = [] } = changes.find((change) => change.uses !== undefined) ?? {};
      const { regression } = changes.find((change) => change.regression !== undefined) ?? {};
      const { repair, fix } = await findRepair({ before, after, path, uses });
      const [use] = uses;
      const notes = [
        ...conditionNote(path, use),
        ...(regression === undefined
          ? []
          : [
              `“${regression.label}, from ${regression.example}” was accepted before and is refused now.`,
            ]),
      ];
      const { source } = use ?? {};
      return {
        ...finding("sender-input-changed", "warning", requirement(path, changes)),
        origins: use === undefined ? [] : [use.source, ...use.callers].map(locationOf),
        ...(source === undefined ? {} : { span: { start: source.start, end: source.end } }),
        ...(notes.length === 0 ? {} : { notes: notes.join(" ") }),
        fix:
          (repair && repairText(path, repair)) ??
          (changes.some((change) => asks(change) !== undefined)
            ? (fix ?? `Have every sender supply it, or show it only where \`${path}\` is there.`)
            : "Have every sender follow the change, or take it back."),
        template: after.entry.id,
        entryPath: after.entry.entryPath,
        path,
        ...(regression === undefined ? {} : { regression }),
        ...(repair === undefined ? {} : { repair }),
      };
    }),
  );
};
