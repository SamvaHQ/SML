import {
  compareContracts,
  entryContract,
  type ContractChange,
  type InputFact,
  type InputUse,
  type TraceSource,
  type TraceValue,
} from "@samva/markup/compiler";
import type { SourceReplacement } from "@samva/markup/edit";

import { accepts, renderInput } from "./case-run";
import { compileProject, hasErrors, type CompiledEntry } from "./compile";
import { contractFile, factsOf } from "./input-cases";
import type { CurrentMessage, FormerMessage } from "./sender-impact";

// A change of the source that takes a new requirement away again. It is offered only after it was
// compiled: the message must still say the same for every example, and take an input without the
// field again. What it still asks is told with it. What a field should fall back to is the author's
// to decide, so no text is ever invented. A `data-if` hides its element for 0, false and blank text
// too, and no set of examples shows every place a value can reach. So a guard is offered only where
// the contract and the source prove that it hides nothing else, whatever a sender gives.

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

/** A repair that holds up, or what to do where the one there is would hide something. */
export type RepairAnswer =
  | { readonly repair: SenderRepair; readonly fix?: undefined }
  | { readonly repair?: undefined; readonly fix?: string | undefined };

type Proposal = Omit<SenderRepair, "remaining">;

interface RepairInput {
  readonly before: FormerMessage;
  readonly after: CurrentMessage;
  readonly path: string;
  readonly uses: readonly InputUse[];
}

/** The message with its own file changed, or nothing when that does not compile. */
const withSource = async (
  { entry: { entryPath }, input, compile }: CurrentMessage,
  source: string,
): Promise<CompiledEntry | undefined> => {
  const changed =
    compile === undefined
      ? (
          await compileProject({
            ...input,
            files: { ...input.files, [entryPath]: source },
            entries: [entryPath],
            issues: [],
          })
        ).templates[0]
      : await compile(entryPath, source);
  if (changed === undefined || changed.entryPath !== entryPath) return undefined;
  return hasErrors([
    ...changed.diagnostics,
    ...Object.values(changed.fixtureDiagnostics ?? {}).flat(),
  ])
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

/** An element that `data-if` could go on, as its author wrote it. */
interface Holder {
  readonly start: number;
  /** `<em` */
  readonly tag: string;
  /** The whole opening tag. */
  readonly opening: string;
  /** What stands in it beside the place. */
  readonly rest: string;
  /** The path as the element names it. */
  readonly read: string;
}

/** The element that holds the place, when it says nothing yet of when it shows. */
const holderOf = ({ after }: RepairInput, use: InputUse, text: string): Holder | undefined => {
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
  const content = [
    text.slice(at + opening.length, start),
    text.slice(end, holder.source.end).replace(/<\/[a-z][\w-]*\s*>\s*$/i, ""),
  ];
  return { start: at, tag, opening, rest: content.join(" "), read };
};

/** `data-if` on that element, for the path the place reads. */
const guarded = (
  { path }: RepairInput,
  use: InputUse,
  { start, tag, read }: Holder,
  mayBeBlank: boolean,
): Proposal => ({
  kind: "guard",
  message: `Add \`data-if="${read}"\` to the \`${tag}>\` around it, so it shows only when \`${path}\` has a value.${mayBeBlank ? ` It is hidden when \`${path}\` is blank too, where it has nothing to show.` : ""}`,
  source: use.source,
  file: use.source.file,
  replacements: [
    { start, end: start + tag.length, before: tag, after: `${tag} data-if="${read}"` },
  ],
});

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

/** Values that are there and that `data-if` takes for none, and what says a field never has one. */
const FALSY = [
  {
    value: 0,
    named: "0",
    type: "number",
    never: 'If every value is 1 or more, say so with "minimum": 1',
  },
  {
    value: false,
    named: "false",
    type: "boolean",
    never: 'If it is always true, say so with "enum": [true]',
  },
  {
    value: "",
    named: "blank text",
    type: "string",
    never: 'If it is never blank, say so with "minLength": 1',
  },
] as const;

type Falsy = (typeof FALSY)[number];

/** Whether a contract leaves room for a value. What it does not plainly rule out, it may take. */
const allows = ({ types, limits }: InputFact, { value, type }: Falsy): boolean => {
  const kinds = types.map((kind) => (kind === "integer" ? "number" : kind));
  if (kinds.length > 0 && !kinds.includes(type)) return false;
  const { enum: values, const: only } = limits;
  if (Array.isArray(values) && !values.includes(value)) return false;
  if (only !== undefined && only !== value) return false;
  const limit = (word: string): number | undefined => {
    const stated = limits[word];
    return typeof stated === "number" ? stated : undefined;
  };
  return type === "number"
    ? !(
        (limit("minimum") ?? 0) > 0 ||
        (limit("maximum") ?? 0) < 0 ||
        (limit("exclusiveMinimum") ?? -1) >= 0 ||
        (limit("exclusiveMaximum") ?? 1) <= 0
      )
    : type !== "string" || (limit("minLength") ?? 0) < 1;
};

/** Elements that are only their text: no link, image, cell or row of a list goes with them. */
const TEXT_ONLY = /^<(?:p|span|em|strong|b|i|u|s|small|div|h[1-6])$/i;

const wordsOf = (text: string): readonly string[] =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Whether an element holds nothing but the place and new words about it. A sender who leaves the
 * field out must still be sent whatever the message said before.
 */
const holdsOnly = (
  { before, after }: RepairInput,
  use: InputUse,
  { tag, opening, rest }: Holder,
): boolean => {
  const { trace } = after.entry;
  const said = new Set(
    (before.entry.trace?.values ?? []).flatMap(({ text = "" }) => wordsOf(text)),
  );
  return (
    before.entry.trace !== undefined &&
    trace?.values.some(
      ({ field, attribute, source }) =>
        field === "body" && attribute === undefined && samePlace(source, use.source),
    ) === true &&
    TEXT_ONLY.test(tag) &&
    /^<[\w-]+(?:\s+class="[^"]*")?\s*>$/.test(opening) &&
    !/[<>]|\{\{/.test(rest) &&
    !wordsOf(rest).some((word) => said.has(word)) &&
    // An image a stylesheet puts behind it is no part of the element's source.
    trace.files.every((path) => {
      const file = after.input.files[path];
      return (
        typeof file !== "string" || !/url\(/i.test(file.replace(/@font-face\s*\{[^}]*\}/gi, ""))
      );
    })
  );
};

const FLAGGED = /^[a-z_$][\w$]*$/i;

/** What to do about a field where a guard is not proven safe, for the author to choose. */
const withheld = ({ after, path }: RepairInput, falsy: Falsy | undefined): string => {
  const flag = FLAGGED.test(path) ? `, with \`${path} != null\` as the flag` : "";
  const [hides, shows] =
    falsy === undefined
      ? ["everything in this element", "To keep the rest of it"]
      : [
          `this element for ${falsy.named}`,
          falsy.value === "" ? "To display it for blank text" : `To display ${falsy.named}`,
        ];
  return [
    `Have every sender supply it. Use \`data-if\` only if hiding ${hides} is intentional.`,
    `${shows}, return a presence flag and the value from prepare.js and read both from \`view\`${flag}.`,
    ...(falsy === undefined ? [] : [`${falsy.never} in ${contractFile(after.entry)}.`]),
  ].join(" ");
};

/**
 * One change that repairs a new requirement, or nothing when none holds up. It is looked for only
 * where the field is read once, in the message's own file: a component or a preparation is shared,
 * and what repairs it here could change another message.
 */
export const findRepair = async (input: RepairInput): Promise<RepairAnswer> => {
  const { before, after, path, uses } = input;
  const [use, ...others] = uses;
  const source = after.input.files[after.entry.entryPath];
  if (
    use === undefined ||
    others.length > 0 ||
    use.source.file !== after.entry.entryPath ||
    typeof source !== "string"
  )
    return {};
  const holds = async (proposal: Proposal): Promise<SenderRepair | undefined> => {
    const entry = await withSource(after, withReplacements(source, proposal.replacements));
    if (entry === undefined || !saysTheSame(after.entry, entry)) return undefined;
    const asked = await stillAsked(before.entry, entry);
    return asked.some((change) => change.path === path && asks(change) !== undefined)
      ? undefined
      : { ...proposal, remaining: asked.map(({ path: at, message }) => ({ path: at, message })) };
  };
  const former = restored(input, use, source);
  const restore = former && (await holds(former));
  if (restore !== undefined) return { repair: restore };

  const holder = holderOf(input, use, source);
  const read = after.entry.trace?.values.find((value) =>
    samePlace(value.source, use.source),
  )?.input;
  const fact = factsOf(after.entry).find((item) => item.path === (read ?? path));
  if (holder === undefined || fact === undefined) return {};
  const falsy = FALSY.filter((item) => allows(fact, item));
  const proposed = guarded(input, use, holder, falsy.length > 0);
  // The guard may be the one the element had, and then the message is its author's own again.
  const alone =
    withReplacements(source, proposed.replacements) === before.source ||
    holdsOnly(input, use, holder);
  // Blank text leaves an element that has nothing else in it empty, and any other value shows.
  const shown = falsy.find(({ value }) => value !== "" || !alone || holder.rest.trim() !== "");
  if (shown !== undefined || !alone) return { fix: withheld(input, shown) };
  const guard = await holds(proposed);
  if (guard !== undefined) return { repair: guard };
  return {};
};
