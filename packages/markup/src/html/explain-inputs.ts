import type { CompiledTemplate } from "../compiled-template";
import { isObject } from "../internal/guards";
import { resolvePointer } from "../internal/schema-pointer";
import { exampleKind, inputUses } from "./schema";
import type { InputUse, TemplateTrace, TraceSource } from "./trace";

// Why a message asks for what it asks for. The schema of a compiled template says which fields a
// delivery holds and nothing of where that came from; this puts each beside the example, the
// declaration or the place in the source that says so, and names what nothing says yet.

/** What gives a field its type. */
export type InputTypeEvidence =
  /** `inputs.json` or `schema.json` states it. */
  | "declared"
  /** An example has a value of it. */
  | "example"
  /** The message can only use that type: a list it repeats, a calculation. */
  | "use"
  /** Nothing does. The message shows the field, so it is taken to be text. */
  | "assumed";

/** One field a message reads, and why it asks for it the way it does. */
export interface InputFact {
  /** The input path, with `*` for any row. */
  readonly path: string;
  readonly types: readonly string[];
  readonly typeFrom: InputTypeEvidence;
  readonly presence: "required" | "optional";
  readonly nullable: boolean;
  /** The values and limits `inputs.json` or `schema.json` states. */
  readonly limits: Readonly<Record<string, unknown>>;
  /** Every place that cannot do without the field. Empty when each has a guard or a default. */
  readonly uses: readonly InputUse[];
  /** Where the message reads it when it is there. */
  readonly reads: readonly TraceSource[];
  /** What `inputs.json` says of it, or the `schema.json` that describes it. */
  readonly declared?:
    | {
        readonly file: string;
        readonly source?: TraceSource | undefined;
        readonly optional?: boolean | undefined;
        readonly nullable?: boolean | undefined;
      }
    | undefined;
  /** The examples that have a value for it. */
  readonly examples: readonly string[];
  /** The least that would settle what is only assumed. */
  readonly unproven?: string | undefined;
}

const LIMIT_WORDS = [
  "enum",
  "const",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
] as const;

/** How many references and levels one field is followed through. */
const DEEPEST = 16;

type Json = Readonly<Record<string, unknown>>;

const followed = (schema: unknown, root: Json, depth = 0): Json => {
  if (!isObject(schema)) return {};
  const { $ref: reference } = schema;
  return typeof reference === "string" && depth < DEEPEST
    ? { ...followed(resolvePointer(root, reference), root, depth + 1), ...schema }
    : schema;
};

/** Every field a message asks its sender for or can use, in the order of their paths. */
export const explainInputs = (
  template: Pick<CompiledTemplate, "schema">,
  trace: TemplateTrace,
  examples: Readonly<Record<string, unknown>>,
): readonly InputFact[] => {
  const facts: InputFact[] = [];
  const { declared } = trace;
  const root: Json = isObject(template.schema) ? template.schema : {};

  const fact = (path: readonly string[], schema: Json, required: boolean): InputFact => {
    const name = path.join(".");
    const field = declared?.fields.find((item) => item.path === name);
    const having = Object.keys(examples).filter(
      (example) => exampleKind(new Map([[example, examples[example]]]), path) !== undefined,
    );
    const stated = [schema["type"]].flat().filter((type) => typeof type === "string");
    const container = stated.includes("array") || stated.includes("object");
    const shown = trace.values.some(
      ({ input, field: part }) => input === name && part !== "condition",
    );
    const typeFrom: InputTypeEvidence =
      field?.type !== undefined || declared?.kind === "schema"
        ? "declared"
        : having.length > 0
          ? "example"
          : container || !shown
            ? "use"
            : "assumed";
    const rows = stated.includes("array") && isObject(schema["items"]);
    const empty =
      rows &&
      Object.values(examples).every(
        (example) => exampleKind(new Map([["", example]]), [...path, "*"]) === undefined,
      );
    const unproven =
      typeFrom === "assumed"
        ? `No example has a value for it, so text is assumed. Add one to an example, or give it a type in inputs.json.`
        : empty && typeFrom !== "declared"
          ? "No example has a row, so what a row holds is assumed. Add a row to one example, or describe it in inputs.json."
          : undefined;
    return {
      path: name,
      types: stated.filter((type) => type !== "null"),
      typeFrom,
      presence: required ? "required" : "optional",
      nullable: stated.length === 0 || stated.includes("null"),
      limits: Object.fromEntries(
        LIMIT_WORDS.flatMap((word) => (schema[word] === undefined ? [] : [[word, schema[word]]])),
      ),
      uses: inputUses(trace, name),
      reads: [
        ...trace.values.filter(({ input }) => input === name).map(({ source }) => source),
        ...(trace.preparation?.reads ?? [])
          .filter(({ input }) => input === name)
          .map(({ source }) => source),
      ],
      ...(field === undefined
        ? declared?.kind === "schema"
          ? { declared: { file: declared.file } }
          : {}
        : {
            declared: {
              file: field.source.file,
              source: field.source,
              ...(field.optional === undefined ? {} : { optional: field.optional }),
              ...(field.nullable === undefined ? {} : { nullable: field.nullable }),
            },
          }),
      examples: having,
      ...(unproven === undefined ? {} : { unproven }),
    };
  };

  const walk = (path: readonly string[], schema: Json, depth: number): void => {
    if (depth > DEEPEST) return;
    const { properties, items, required } = schema;
    const names = Array.isArray(required) ? required : [];
    if (isObject(properties))
      for (const name of Object.keys(properties)) {
        const inner = followed(properties[name], root);
        facts.push(fact([...path, name], inner, names.includes(name)));
        walk([...path, name], inner, depth + 1);
      }
    if (isObject(items)) {
      const row = followed(items, root);
      // A row that is one value is a fact of its own; one with fields is told by them.
      if (row["type"] !== undefined && row["properties"] === undefined)
        facts.push(fact([...path, "*"], row, true));
      walk([...path, "*"], row, depth + 1);
    }
  };
  walk([], followed(root, root), 0);
  return facts;
};
