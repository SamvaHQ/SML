import { checkInput, type InputFact } from "@samva/markup/compiler";
import type { TemplateDiagnostic } from "@samva/markup/diagnostics";
import { inputSchema, jsonSchema } from "@samva/markup/input-schema";

import {
  renderChannelFixture,
  renderEmailFixtures,
  type CompiledEntry,
  type TemplateChannel,
} from "./compile";
import {
  CASES_VERSION,
  factsOf,
  madeCase,
  planCases,
  type CaseEdit,
  type CaseGap,
  type InputCase,
  type MadeInput,
} from "./input-cases";
import { digestOf } from "./internal/edit-journal";
import { isObject } from "./internal/guards";
import { repeatedKey, rowKeysOf, type RowKeys } from "./row-keys";

// What a message does with a case: the check a send makes first, and the render only of what it
// lets through. A refusal is an answer, not a failure. Whether the words are right is for a person.

export type CaseOutcome =
  /** The message takes the input and shows something. */
  | "rendered"
  /** The message refuses it, as its contract says it does. */
  | "refused"
  /** The contract takes the input and the message cannot be rendered with it. */
  | "failed";

export interface CaseResult extends InputCase {
  readonly outcome: CaseOutcome;
  /** It comes out exactly as its example does. */
  readonly same?: true | undefined;
  /** It failed only because the field cannot hold just any text, which the contract does not say. */
  readonly textual?: true | undefined;
  /** Why a person should look at it. */
  readonly look?: string | undefined;
  /** What it says, as plain text. */
  readonly text?: string | undefined;
  /** Why it was refused or could not be rendered. */
  readonly diagnostics: readonly TemplateDiagnostic[];
}

/** What a check of generated cases covered of one message, and what it did not. */
export interface CaseCoverage {
  readonly version: number;
  /** The seed combinations were chosen by. */
  readonly seed?: number | undefined;
  /** What the cases were planned from. */
  readonly facts: readonly InputFact[];
  readonly results: readonly CaseResult[];
  /** What no case was made for. */
  readonly gaps: readonly CaseGap[];
  /** How many more single changes the limit left out. Combinations have no end to count to. */
  readonly omitted: number;
}

/** Whether a build takes an input, by the check that refuses an example its schema does not allow. */
export const accepts = ({ compiled, trace }: CompiledEntry, input: unknown): boolean =>
  trace === undefined
    ? inputSchema(jsonSchema(compiled.schema)).validate(input)
    : checkInput(compiled, trace, input).length === 0;

type Rendered =
  | { readonly ok: true; readonly digest: string; readonly text: string }
  | { readonly ok: false; readonly diagnostics: readonly TemplateDiagnostic[] };

/** A digest of everything a message says for an input it takes. */
export const renderInput = (entry: CompiledEntry, name: string, input: unknown): Rendered => {
  const channel: TemplateChannel = entry.channels[0] ?? "email";
  const given = { ...entry, fixtures: { [name]: input }, fixtureDiagnostics: undefined };
  if (channel === "email") {
    const { rendered, diagnostics } = renderEmailFixtures(given)[0]!;
    return rendered === undefined
      ? { ok: false, diagnostics }
      : {
          ok: true,
          digest: digestOf([rendered.subject, rendered.preheader ?? "", rendered.html].join("\0")),
          text: [rendered.subject, rendered.text].join("\n\n"),
        };
  }
  const result = renderChannelFixture(given, channel, name);
  return result.ok
    ? {
        ok: true,
        digest: digestOf(result.channel === "sms" ? result.text : JSON.stringify(result.message)),
        text: result.channel === "sms" ? result.text : result.message.body,
      }
    : result;
};

const fieldOf = ({ path }: InputCase, facts: readonly InputFact[]): InputFact | undefined =>
  facts.find((fact) => fact.path === path);

/** Changes that ask whether the message refuses an input. The others only try a value. */
const ASKS: ReadonlySet<string> = new Set(["omit", "null"]);

/** Changes of the text in a field. A field that is not free text, such as a date, refuses some. */
const TEXTUAL: ReadonlySet<string> = new Set(["blank", "long", "unicode", "markup"]);

const texts = (input: unknown): readonly string[] =>
  typeof input === "string"
    ? [input]
    : Array.isArray(input)
      ? input.flatMap(texts)
      : isObject(input)
        ? Object.values(input).flatMap(texts)
        : [];

/** A renderer's message with what it quotes of the input left out. */
const withoutValues = (message: string, input: unknown): string =>
  texts(input)
    .filter((text) => text !== "")
    .toSorted((left, right) => right.length - left.length)
    .reduce((said, text) => said.replaceAll(JSON.stringify(text), "that text"), message);

/** Runs cases of one entry, rendering each example it compares with once. */
export class CaseRunner {
  private readonly bases = new Map<string, string | undefined>();

  constructor(
    private readonly entry: CompiledEntry,
    readonly facts: readonly InputFact[] = factsOf(entry),
    /** What tells rows apart in every channel and language that shares the entry's examples. */
    private readonly rowKeys: RowKeys = rowKeysOf([entry]),
  ) {}

  private base(example: string): string | undefined {
    if (!this.bases.has(example)) {
      const rendered = renderInput(this.entry, example, this.entry.fixtures[example]);
      this.bases.set(example, rendered.ok ? rendered.digest : undefined);
    }
    return this.bases.get(example);
  }

  run(item: InputCase, input: unknown): CaseResult {
    const { compiled, trace } = this.entry;
    const refusal = trace === undefined ? [] : checkInput(compiled, trace, input);
    if (refusal.length > 0) return { ...item, outcome: "refused", diagnostics: refusal };
    const rendered = renderInput(this.entry, item.label, input);
    if (!rendered.ok)
      return {
        ...item,
        outcome: "failed",
        diagnostics: rendered.diagnostics.map((problem) => ({
          ...problem,
          message: withoutValues(problem.message, input),
        })),
        ...(item.edits.every(({ do: how }) => TEXTUAL.has(how)) ? { textual: true as const } : {}),
      };
    const same = rendered.digest === this.base(item.example);
    const blank = item.edits.some(({ do: how }) => how === "blank");
    return {
      ...item,
      outcome: "rendered",
      text: rendered.text,
      diagnostics: [],
      ...(same ? { same: true as const } : {}),
      ...(blank && !same && (fieldOf(item, this.facts)?.uses.length ?? 0) > 0
        ? { look: `Nothing guards \`${item.path}\`, so the place that shows it is empty.` }
        : {}),
    };
  }

  private repeats(input: unknown, example: string): boolean {
    return repeatedKey(this.rowKeys, this.entry.fixtures[example], input) !== undefined;
  }

  /** The fewest of a case's edits that fail the same way. */
  private shrunk(result: CaseResult): CaseResult {
    const signature = ({ outcome, diagnostics }: CaseResult): string =>
      JSON.stringify([outcome, diagnostics[0]?.code]);
    let smallest = result;
    for (let index = 0; smallest.edits.length > 1 && index < smallest.edits.length;) {
      const edits: readonly CaseEdit[] = smallest.edits.toSpliced(index, 1);
      const made = madeCase(this.entry, result.example, edits, this.facts);
      const next =
        made === undefined || this.repeats(made.input, result.example)
          ? undefined
          : this.run(made.case, made.input);
      if (next !== undefined && signature(next) === signature(result)) smallest = next;
      else index += 1;
    }
    return smallest;
  }

  /** Try the plan's cases until `limit` of them have been run. */
  cover({
    limit,
    seed,
  }: {
    readonly limit: number;
    readonly seed?: number | undefined;
  }): CaseCoverage {
    const plan = planCases(this.entry, this.facts, this.rowKeys, seed);
    const results = new Map<string, CaseResult>();
    const barred = new Map<string, CaseGap>();
    const attempt = ({ case: item, input }: MadeInput): void => {
      const result = this.run(item, input);
      // A value the contract rules out says nothing of the message, and no other was tried in its
      // place.
      if (result.outcome === "refused" && !item.edits.some(({ do: how }) => ASKS.has(how))) {
        barred.set(item.path, {
          path: item.path,
          reason: `The contract takes none of the other values that were tried: ${item.label}.`,
        });
        return;
      }
      const kept = result.outcome === "failed" ? this.shrunk(result) : result;
      results.set(kept.id, kept);
    };
    let omitted = 0;
    for (const single of plan.singles)
      if (results.size < limit) attempt(single);
      else omitted += 1;
    if (results.size < limit)
      for (const several of plan.combined) {
        attempt(several);
        if (results.size >= limit) break;
      }
    const tried = new Set([...results.values()].map(({ path }) => path));
    return {
      version: CASES_VERSION,
      ...(seed === undefined ? {} : { seed }),
      facts: this.facts,
      results: [...results.values()],
      gaps: [
        ...plan.gaps,
        ...[...barred.values()].filter(({ path }) => !tried.has(path) && omitted === 0),
      ],
      omitted,
    };
  }
}

/** The most generated cases one entry and one command run, and the same under `--stress`. */
export const CASE_LIMITS = { entry: 12, command: 96 } as const;
export const STRESS_LIMITS = { entry: 200, command: 1_000 } as const;

/** How many cases each of `count` entries may run, so that none uses up what the others need. */
export const shares = (
  count: number,
  { entry, command }: { readonly entry: number; readonly command: number },
): readonly number[] =>
  Array.from({ length: count }, (_, index) =>
    Math.min(entry, Math.floor(command / count) + (index < command % count ? 1 : 0)),
  );
