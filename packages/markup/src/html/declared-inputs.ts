import type { TemplateDiagnostic } from "../email/diagnostics";
import { INPUT_SCHEMA_DIALECT } from "../input-schema";
import { isObject } from "../internal/guards";
import { didYouMean } from "../sml/suggest";
import { HtmlFindings } from "./findings";
import { duplicateKey, jsonKeySource, jsonSource, parseJson } from "./json";
import type { InputKind } from "./lower";
import { constraintProblems, type InputProblem } from "./schema";
import type { TemplateTrace, TraceDeclaration, TraceSource } from "./trace";

// `inputs.json` beside a message states a few facts about the fields its senders supply: a type no
// example shows, the values one can have, or that it may be left out. The compiler infers the rest
// from what the message reads and from its examples. A fact stated here is never overruled by a
// guess. What contradicts it is an error, at the place that does.

export const INPUTS_FILE = "inputs.json";

type DeclaredKind = InputKind;
type Scalar = string | number | boolean;

/** What `inputs.json` says of one field, or of every row of a list. */
export interface DeclaredInput {
  /** The input path, with `*` for any row. */
  readonly path: readonly string[];
  /** Where the file states it. */
  readonly at: readonly string[];
  readonly kind: DeclaredKind | undefined;
  readonly integer: boolean;
  readonly values: readonly Scalar[] | undefined;
  /** `true` promises that a sender may leave it out; `false` that every sender supplies it. */
  readonly optional: boolean | undefined;
  readonly nullable: boolean | undefined;
  readonly limits: Readonly<Record<string, number>>;
  readonly properties: ReadonlyMap<string, DeclaredInput>;
  readonly items: DeclaredInput | undefined;
}

type Fields = ReadonlyMap<string, DeclaredInput>;

const NONE: Fields = new Map();

const KINDS: Readonly<Record<string, DeclaredKind>> = {
  string: "string",
  number: "number",
  integer: "number",
  boolean: "boolean",
  object: "object",
  array: "array",
};

/** The lower and the upper limit a kind of value can have. */
const LIMITS = [
  { kind: "number", low: "minimum", high: "maximum", whole: false },
  { kind: "string", low: "minLength", high: "maxLength", whole: true },
  { kind: "array", low: "minItems", high: "maxItems", whole: true },
] as const;

const WORDS: ReadonlySet<string> = new Set([
  "type",
  "enum",
  "optional",
  "nullable",
  "items",
  "properties",
  ...LIMITS.flatMap(({ low, high }) => [low, high]),
]);

const FULL_SCHEMA =
  "References, unions and relations between fields need a complete schema.json in its place.";

const isScalar = (value: unknown): value is Scalar =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean";

/** How the file states what a path such as `walks.*.distance` leads to. */
const nested = ([name = "", ...rest]: readonly string[]): string => {
  const inside = ([next, ...others]: readonly string[]): string =>
    next === undefined
      ? "{ … }"
      : next === "*"
        ? `{ "items": ${inside(others)} }`
        : `{ "properties": { ${nested([next, ...others])} } }`;
  return `"${name}": ${inside(rest)}`;
};

export class DeclaredInputs {
  readonly fields: Fields;

  constructor(
    readonly path: string,
    private readonly source: string,
    private readonly findings: HtmlFindings,
  ) {
    const parsed = parseJson(source);
    const value = "value" in parsed ? parsed.value : undefined;
    const repeated = "problem" in parsed ? undefined : duplicateKey({ file: path, source });
    if ("problem" in parsed)
      this.report(
        { ...this.at([]), start: parsed.start },
        `${path} is not JSON: ${parsed.problem}`,
        "Write one JSON object with a key for each field.",
      );
    else if (!isObject(value))
      this.refuse(
        [],
        `${path} holds something other than one JSON object.`,
        'Write a key for each field, such as { "note": { "optional": true } }.',
      );
    else if (repeated !== undefined)
      this.report(
        repeated.where,
        `${path} states \`${repeated.name}\` twice in one object, and JSON keeps only the last.`,
        "Put both facts in one place.",
      );
    this.fields = isObject(value) && repeated === undefined ? this.readAll(value, [], []) : NONE;
  }

  /** The fields of one object. A name that is a path would be a field no message can read. */
  private readAll(
    value: Readonly<Record<string, unknown>>,
    path: readonly string[],
    at: readonly string[],
  ): Fields {
    return new Map(
      Object.keys(value).flatMap((name): [string, DeclaredInput][] => {
        const pointer = [...at, name];
        if (!/[.*]/.test(name)) return [[name, this.read(value[name], [...path, name], pointer)]];
        const parts = name.split(".").map((part) => (/^\d+$/.test(part) ? "*" : part));
        const clear =
          parts[0] !== "*" && parts.every((part) => part === "*" || /^[^*]+$/.test(part));
        this.report(
          jsonKeySource({ file: this.path, source: this.source }, pointer),
          `${this.path} names \`${name}\` as one field, and a field’s name has no dots or \`*\`.`,
          `${clear ? `Write ${nested(parts)}. ` : ""}The fields of an object go under its "properties", and what each row of a list holds under its "items".`,
        );
        return [];
      }),
    );
  }

  /** Where the file states a field: its name and everything said of it. */
  at(pointer: readonly string[]): TraceSource {
    return jsonSource({ file: this.path, source: this.source }, pointer);
  }

  private report(where: TraceSource, message: string, fix: string): void {
    this.findings.add(where, "invalid-inputs", message, fix);
  }

  private refuse(at: readonly string[], message: string, fix: string): void {
    this.report(this.at(at), message, fix);
  }

  private read(
    value: unknown,
    path: readonly string[],
    at: readonly string[],
    row = false,
  ): DeclaredInput {
    const name = `\`${path.join(".")}\``;
    const says = isObject(value) ? value : {};
    if (!isObject(value))
      this.refuse(
        at,
        `${this.path} describes ${name} with something other than an object.`,
        'Write an object, such as { "type": "string" }.',
      );
    for (const word of Object.keys(says)) {
      if (WORDS.has(word)) continue;
      const near = didYouMean(word, [...WORDS]);
      this.refuse(
        [...at, word],
        `${this.path} cannot say \`${word}\` of a field.`,
        near === undefined
          ? `Use ${[...WORDS].join(", ")}. ${FULL_SCHEMA}`
          : `Did you mean \`${near}\`? ${FULL_SCHEMA}`,
      );
    }

    const { type, enum: values } = says;
    const kinds = new Map<DeclaredKind, string>();
    const implies = (kind: DeclaredKind, word: string): void => {
      if (!kinds.has(kind)) kinds.set(kind, word);
    };
    if (typeof type === "string" && Object.hasOwn(KINDS, type)) implies(KINDS[type]!, "type");
    else if (type !== undefined)
      this.refuse(
        [...at, "type"],
        `${this.path} gives ${name} a type it cannot have.`,
        `Use one of ${Object.keys(KINDS).join(", ")}, and "nullable": true where null is allowed.`,
      );
    const listed = Array.isArray(values) && values.length > 0 && values.every(isScalar);
    const alike = listed && new Set(values.map((item) => typeof item)).size === 1;
    const distinct = alike && new Set(values).size === values.length;
    if (values !== undefined && !distinct)
      this.refuse(
        [...at, "enum"],
        `${this.path} lists values for ${name} that are not one or more different values of one type.`,
        "List text, numbers, or true and false, each once. Write null as nullable.",
      );
    if (distinct) implies(typeof values[0] as DeclaredKind, "enum");
    const limits: Record<string, number> = {};
    for (const { kind, low, high, whole } of LIMITS) {
      for (const word of [low, high]) {
        const limit = says[word];
        if (limit === undefined) continue;
        if (
          typeof limit !== "number" ||
          (whole && (!Number.isInteger(limit) || limit < 0 || limit > Number.MAX_SAFE_INTEGER))
        ) {
          this.refuse(
            [...at, word],
            `${this.path} gives ${name} a \`${word}\` that is not ${whole ? "a whole number from 0" : "a number"}.`,
            "Write a number.",
          );
          continue;
        }
        limits[word] = limit;
        implies(kind, word);
      }
      const [from, to] = [limits[low], limits[high]];
      if (from !== undefined && to !== undefined && from > to)
        this.refuse(
          [...at, high],
          `${this.path} asks for ${name} with \`${low}\` ${from} and \`${high}\` ${to}, which nothing can meet.`,
          "Swap or correct the limits.",
        );
    }
    if (says["items"] !== undefined) implies("array", "items");
    if (says["properties"] !== undefined) implies("object", "properties");
    const [first, second] = [...kinds];
    if (first !== undefined && second !== undefined)
      this.refuse(
        [...at, second[1]],
        `${this.path} says ${name} is ${first[0]} with \`${first[1]}\` and ${second[0]} with \`${second[1]}\`.`,
        "Keep the one that is true.",
      );
    for (const word of ["optional", "nullable"] as const) {
      const flag = says[word];
      if (flag === undefined) continue;
      if (row)
        this.refuse(
          [...at, word],
          `${this.path} says \`${word}\` of a row. A list is shorter without a row, and a row is never null.`,
          "Say it of the list, or of a field of the row.",
        );
      else if (typeof flag !== "boolean")
        this.refuse(
          [...at, word],
          `${this.path} gives ${name} an \`${word}\` that is not true or false.`,
          "Write true or false.",
        );
    }
    const inner = says["properties"];
    if (inner !== undefined && !isObject(inner))
      this.refuse(
        [...at, "properties"],
        `${this.path} gives ${name} \`properties\` that are not an object.`,
        "Write a key for each field of it.",
      );
    const flag = (word: "optional" | "nullable"): boolean | undefined => {
      const said = says[word];
      return typeof said === "boolean" && !row ? said : undefined;
    };
    return {
      path,
      at,
      kind: first?.[0],
      integer: type === "integer",
      values: distinct ? values : undefined,
      optional: flag("optional"),
      nullable: flag("nullable"),
      limits,
      properties: isObject(inner) ? this.readAll(inner, path, [...at, "properties"]) : NONE,
      items:
        says["items"] === undefined
          ? undefined
          : this.read(says["items"], [...path, "*"], [...at, "items"], true),
    };
  }

  /** The type the file gives a field, for a preparation that computes with it. */
  readonly kindOf = (path: readonly string[]): DeclaredKind | undefined => this.find(path)?.kind;

  /**
   * What an example has that the file rules out, whichever channel reads the field. That a field must
   * be there, and whether one the file does not call nullable may be null, is left to the channels.
   */
  readonly problems = (input: unknown): readonly InputProblem[] => {
    const schema = {
      $schema: INPUT_SCHEMA_DIALECT,
      type: "object",
      properties: Object.fromEntries([...this.fields].map(([name, item]) => [name, stated(item)])),
    };
    return constraintProblems(schema, input).filter(
      ({ path }) => valueAt(input, path) !== null || this.find(path)?.nullable === false,
    );
  };

  private find(path: readonly (string | number)[]): DeclaredInput | undefined {
    let found: DeclaredInput | undefined;
    for (const [index, segment] of path.entries())
      found =
        index === 0
          ? this.fields.get(String(segment))
          : (found?.items ?? found?.properties.get(String(segment)));
    return found;
  }

  /** Every fact, for a trace, with whether the message reads the field. */
  declarations(reads: readonly string[]): readonly TraceDeclaration[] {
    const all = (item: DeclaredInput): readonly DeclaredInput[] => [
      item,
      ...[...item.properties.values()].flatMap(all),
      ...(item.items === undefined ? [] : all(item.items)),
    ];
    return [...this.fields.values()].flatMap(all).map((item) => {
      const path = item.path.join(".");
      return {
        path,
        source: this.at(item.at),
        ...(item.kind === undefined ? {} : { type: item.integer ? "integer" : item.kind }),
        ...(item.optional === undefined ? {} : { optional: item.optional }),
        ...(item.nullable === undefined ? {} : { nullable: item.nullable }),
        read: reads.some((read) => read === path || read.startsWith(`${path}.`)),
      };
    });
  }
}

const valueAt = (input: unknown, path: readonly (string | number)[]): unknown =>
  path.reduce<unknown>(
    (value, part) =>
      Array.isArray(value) ? value[Number(part)] : isObject(value) ? value[part] : undefined,
    input,
  );

const stated = (item: DeclaredInput): Readonly<Record<string, unknown>> => {
  const type = item.integer ? "integer" : item.kind;
  const open = item.nullable === true;
  return {
    ...(type === undefined ? {} : { type: open ? [type, "null"] : type }),
    ...item.limits,
    ...(item.values === undefined ? {} : { enum: open ? [...item.values, null] : item.values }),
    ...(item.properties.size === 0
      ? {}
      : {
          properties: Object.fromEntries(
            [...item.properties].map(([name, field]) => [name, stated(field)]),
          ),
        }),
    ...(item.items === undefined ? {} : { items: stated(item.items) }),
  };
};

/**
 * A warning for each field an `inputs.json` describes that no message beside it reads, given the traces of every
 * channel and language of the family. A misspelled name states nothing about the field it means, so
 * a promise made under it is not kept.
 */
export const unreadDeclarations = (
  traces: readonly TemplateTrace[],
): readonly TemplateDiagnostic[] => {
  const findings = new HtmlFindings();
  const fields = traces.flatMap((trace) => trace.declared?.fields ?? []);
  const used = new Set(fields.filter(({ read }) => read).map(({ path }) => path));
  const reads = new Set(
    traces.flatMap(({ values, preparation }) => [
      ...values.flatMap(({ input }) => (input === undefined ? [] : [input])),
      ...(preparation?.reads.map(({ input }) => input) ?? []),
    ]),
  );
  const unread = new Map(
    fields.filter(({ path }) => !used.has(path)).map((item) => [item.path, item.source]),
  );
  for (const [path, source] of unread) {
    const owner = path.split(".").slice(0, -1);
    // What is said inside an unread field is unread with it.
    if (owner.some((_, index) => unread.has(owner.slice(0, index + 1).join(".")))) continue;
    const inside = owner.length === 0 ? "" : `${owner.join(".")}.`;
    const siblings = [...reads]
      .filter((read) => read.startsWith(inside))
      .map((read) => read.slice(inside.length).split(".")[0]!)
      .filter((name) => !used.has(`${inside}${name}`));
    const near = didYouMean(path.slice(inside.length), [...new Set(siblings)]);
    findings.add(
      source,
      "unread-input",
      `No message beside ${source.file} reads \`${path}\`, so nothing is held to what it says.`,
      near === undefined ? "Correct the name, or remove it." : `Did you mean \`${inside}${near}\`?`,
      { severity: "warning" },
    );
  }
  return findings.items;
};
