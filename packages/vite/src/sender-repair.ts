import {
  compareContracts,
  entryContract,
  type ContractChange,
  type InputUse,
  type TraceSource,
  type TraceValue,
} from "@samva/markup/compiler";
import type { SourceReplacement } from "@samva/markup/edit";

import { accepts, renderInput } from "./case-run";
import { compileProject, hasErrors, type CompiledEntry } from "./compile";
import type { CurrentMessage, FormerMessage } from "./sender-impact";

// A change of the source that takes a new requirement away again. It is offered only after it was
// compiled: the message must still say the same for every example, and take an input without the
// field again. What it still asks is told with it. What a field should fall back to is the author's to decide, so no text is ever invented.

export interface SenderRepair {
  /** `restore` shows the value the place showed before; `guard` shows the place only with the field. */
  readonly kind: "restore" | "guard";
  readonly message: string;
  /** The place it changes, in the version it repairs. */
  readonly source: TraceSource;
  readonly file: string;
  /** Offsets into the file as the version it repairs has it. */
  readonly replacements: readonly SourceReplacement[];
  /**
   * What a sender would still have to change with it. A guard makes a field optional and may still
   * leave it a narrower type than an open input took.
   */
  readonly remaining: readonly Pick<ContractChange, "path" | "message">[];
}

type Proposal = Omit<SenderRepair, "remaining">;

interface RepairInput {
  readonly before: FormerMessage;
  readonly after: CurrentMessage;
  readonly path: string;
  readonly uses: readonly InputUse[];
}

/** The message with its own file changed, or nothing when that does not compile. */
const withSource = async (
  { entry, input }: CurrentMessage,
  source: string,
): Promise<CompiledEntry | undefined> => {
  const { templates } = await compileProject({
    ...input,
    files: { ...input.files, [entry.entryPath]: source },
    entries: [entry.entryPath],
    issues: [],
  });
  const [changed] = templates;
  return changed !== undefined &&
    hasErrors([...changed.diagnostics, ...Object.values(changed.fixtureDiagnostics ?? {}).flat()])
    ? undefined
    : changed;
};

const samePlace = (left: TraceSource, right: TraceSource): boolean =>
  left.file === right.file && left.start === right.start && left.end === right.end;

/**
 * The value the earlier version had where this one reads the field: the one in the same position of
 * a message whose other values are all still in theirs.
 */
const formerValue = (
  { entry: before }: FormerMessage,
  { entry: after }: CurrentMessage,
  source: TraceSource,
): TraceValue | undefined => {
  const [left, right] = [before.trace?.values ?? [], after.trace?.values ?? []];
  const index = right.findIndex((value) => samePlace(value.source, source));
  const shape = ({ field, attribute }: TraceValue): string => `${field} ${attribute ?? ""}`;
  return index >= 0 &&
    left.length === right.length &&
    left.every((value, at) => shape(value) === shape(right[at]!))
    ? left[index]
    : undefined;
};

/** The prepared value a place showed before, when it came from the field the place reads now. */
const restored = (
  { before, after, path }: RepairInput,
  use: InputUse,
  text: string,
): Proposal | undefined => {
  const former = formerValue(before, after, use.source);
  if (former?.view === undefined || former.source.file !== use.source.file) return undefined;
  if (former.input !== path && former.computed?.from.includes(path) !== true) return undefined;
  const { file, start, end } = use.source;
  const was = before.source.slice(former.source.start, former.source.end);
  const now = text.slice(start, end);
  return was === "" || was === now
    ? undefined
    : {
        kind: "restore",
        message: `Show \`${was}\` here again. It comes from \`${path}\` and has a value without it.`,
        source: use.source,
        file,
        replacements: [{ start, end, before: now, after: was }],
      };
};

const READ = /^(?:\{\{\s*|[\w:-]+\s*=\s*")([\w$.]+)(?:\s*\}\}|")$/;

/** `data-if` on the element that holds the place, when that element says nothing of the kind yet. */
const guarded = ({ after }: RepairInput, use: InputUse, text: string): Proposal | undefined => {
  const { file, start, end } = use.source;
  const read = READ.exec(text.slice(start, end))?.[1];
  const [holder] = (after.entry.trace?.nodes ?? [])
    .filter(
      ({ kind, source }) =>
        kind === "element" && source.file === file && source.start <= start && source.end >= end,
    )
    .toSorted(
      (left, right) =>
        left.source.end - left.source.start - (right.source.end - right.source.start),
    );
  if (read === undefined || holder === undefined) return undefined;
  const at = holder.source.start;
  const tag = /^<[a-z][\w-]*/i.exec(text.slice(at, holder.source.end))?.[0];
  const opening = /^<(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(text.slice(at, holder.source.end))?.[0];
  if (tag === undefined || opening === undefined || /\sdata-(?:if|each)\b/.test(opening))
    return undefined;
  return {
    kind: "guard",
    message: `Add \`data-if="${read}"\` to the \`${tag}>\` around it, so it shows only when the field is there.`,
    source: use.source,
    file,
    replacements: [
      { start: at, end: at + tag.length, before: tag, after: `${tag} data-if="${read}"` },
    ],
  };
};

export const withReplacements = (
  source: string,
  replacements: readonly SourceReplacement[],
): string =>
  replacements
    .toSorted((left, right) => right.start - left.start)
    .reduce(
      (text, { start, end, after }) => text.slice(0, start) + after + text.slice(end),
      source,
    );

/** What a difference asks a sender to do now: hold a field, or give one that is not null. */
export const asks = ({
  review,
  change,
  before,
  after,
}: ContractChange): "omit" | "null" | undefined => {
  if (review !== "validation") return undefined;
  if (change === "required-added") return "omit";
  if (change !== "type-changed" || before === undefined || after === undefined) return undefined;
  const [had, has] = [[before].flat(), [after].flat()];
  // Only null went; a field that also changed type is told as the contract tells it.
  return had.includes("null") && had.filter((type) => type !== "null").join() === has.join()
    ? "null"
    : undefined;
};

/** What a version still asks of its senders that an earlier one did not. */
const stillAsked = async (before: CompiledEntry, after: CompiledEntry) => {
  const [channel = "email"] = after.channels;
  const [was, is] = await Promise.all(
    [before, after].map(({ compiled, locale }) =>
      entryContract({ template: compiled, locale, channel }),
    ),
  );
  return compareContracts([was!], [is!]).filter(
    ({ review, breaking }) => review === "validation" && breaking,
  );
};

const saysTheSame = (left: CompiledEntry, right: CompiledEntry): boolean =>
  Object.entries(left.fixtures).every(([name, input]) => {
    if (!accepts(left, input)) return true;
    const [one, other] = [renderInput(left, name, input), renderInput(right, name, input)];
    return !one.ok || (other.ok && accepts(right, input) && one.digest === other.digest);
  });

/**
 * One change that repairs a new requirement, or nothing when none holds up. It is looked for only
 * where the field is read once, in the message's own file: a component or a preparation is shared,
 * and what repairs it here could change another message.
 */
export const findRepair = async (input: RepairInput): Promise<SenderRepair | undefined> => {
  const { before, after, path, uses } = input;
  const [use, ...others] = uses;
  const source = after.input.files[after.entry.entryPath];
  if (
    use === undefined ||
    others.length > 0 ||
    use.source.file !== after.entry.entryPath ||
    typeof source !== "string"
  )
    return undefined;
  for (const repair of [restored(input, use, source), guarded(input, use, source)]) {
    if (repair === undefined) continue;
    // oxlint-disable-next-line no-await-in-loop -- The second is compiled only when the first does not hold.
    const entry = await withSource(after, withReplacements(source, repair.replacements));
    if (entry === undefined || !saysTheSame(after.entry, entry)) continue;
    // oxlint-disable-next-line no-await-in-loop -- As above.
    const asked = await stillAsked(before.entry, entry);
    if (asked.some((change) => change.path === path && asks(change) !== undefined)) continue;
    return {
      ...repair,
      remaining: asked.map(({ path: at, message }) => ({ path: at, message })),
    };
  }
  return undefined;
};
