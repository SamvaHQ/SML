import type { OutputUnit } from "@cfworker/json-schema";

import type { Channel } from "../compiled-template";
import { jsonValidator } from "../input-schema";
import { isObject } from "../internal/guards";
import { resolvePointer } from "../internal/schema-pointer";
import type { PrepareNeed } from "../prepare/ir";
import type { PrepareRead } from "../prepare/lower";
import { didYouMean } from "../sml/suggest";
import type { DeclaredInput, DeclaredInputs } from "./declared-inputs";
import type { HtmlFindings } from "./findings";
import { inputSite, type InputKind } from "./lower";
import type {
  InputUse,
  TemplateTrace,
  TraceCondition,
  TracePreparation,
  TraceSource,
  TraceValue,
} from "./trace";

// An HTML or text entry declares no schema. The fields it reads say what a delivery must carry, and
// the examples beside it say what type each field has. This derives the portable JSON Schema both
// imply, so a send is checked the same way whichever language wrote the template.

export type Kind = "string" | "number" | "boolean" | "object" | "array" | "null";
type InputSchema = Readonly<Record<string, unknown>>;

export interface Slot {
  /** The dotted path, with `*` for any row. */
  readonly path: readonly string[];
  readonly children: Map<string, Slot>;
  row: Slot | undefined;
  /** Reads that end here. */
  readonly reads: PrepareRead[];
  /** Reads that show nothing without this field, here or below. */
  readonly needed: PrepareRead[];
}

interface Observation {
  readonly example: string;
  readonly value: unknown;
}

const slot = (path: readonly string[]): Slot => ({
  path,
  children: new Map(),
  row: undefined,
  reads: [],
  needed: [],
});

const kindOf = (value: unknown): Kind | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
    case "object":
      return typeof value as Kind;
    default:
      return undefined;
  }
};

/** The type the first example that has a field gives it. */
export const exampleKind = (
  examples: ReadonlyMap<string, unknown>,
  path: readonly string[],
): InputKind | undefined => {
  let values: readonly unknown[] = [...examples.values()];
  for (const segment of path)
    values = values.flatMap((value): readonly unknown[] => {
      if (segment === "*") return Array.isArray(value) ? value : [];
      return isObject(value) && Object.hasOwn(value, segment) ? [value[segment]] : [];
    });
  for (const value of values) {
    const kind = kindOf(value);
    if (kind !== undefined && kind !== "null") return kind;
  }
  return undefined;
};

export const KIND_NAMES: Readonly<Record<Kind, string>> = {
  string: "text",
  number: "a number",
  boolean: "true or false",
  object: "an object",
  array: "a list",
  null: "null",
};

/** Apply the same declaration to shared examples and to each channel's inferred schema. */
export const withNullability = (
  schema: InputSchema,
  declared: boolean | undefined,
  inferred = false,
): InputSchema => {
  // An untyped field accepts every JSON value, including null, unless explicitly restricted.
  if (schema.type === undefined && declared === false)
    return { ...schema, type: Object.keys(KIND_NAMES).filter((kind) => kind !== "null") };
  if (!(declared ?? inferred) || typeof schema.type !== "string") return schema;
  return {
    ...schema,
    type: [schema.type, "null"],
    ...(Array.isArray(schema.enum) ? { enum: [...schema.enum, null] } : {}),
  };
};

export const readPath = (path: readonly string[]): string => path.join(".");

/** Reads in a subtree, for a finding about a field no example has. */
export const readsBelow = (node: Slot): readonly PrepareRead[] => [
  ...node.reads,
  ...[...node.children.values()].flatMap(readsBelow),
  ...(node.row === undefined ? [] : readsBelow(node.row)),
];

/** Whether a read shows nothing without the segment of its path at `index`. */
const needsSegment = (read: PrepareRead, index: number): boolean =>
  // A condition hides its content and a row key is never delivered: neither needs the field.
  read.use !== "condition" && read.use !== "key" && read.proven[index] !== true;

/** The paths of a read, its own and those above it, that it shows nothing without. */
export const neededPaths = (read: PrepareRead): readonly string[] =>
  read.input.flatMap((segment, index) =>
    segment !== "*" && needsSegment(read, index) ? [readPath(read.input.slice(0, index + 1))] : [],
  );

/** The reads of a message as a tree of the input. */
export const planReads = (reads: readonly PrepareRead[], checkRows = false): Slot => {
  const root = slot([]);
  for (const read of reads) {
    let node = root;
    for (const [index, segment] of read.input.entries()) {
      if (segment === "*") {
        node.row ??= slot([...node.path, "*"]);
        node = node.row;
        if (checkRows && needsSegment(read, index)) node.needed.push(read);
        continue;
      }
      let next = node.children.get(segment);
      if (next === undefined) {
        next = slot([...node.path, segment]);
        node.children.set(segment, next);
      }
      node = next;
      if (needsSegment(read, index)) node.needed.push(read);
    }
    node.reads.push(read);
    // A loop makes a list of what it names, even when its content reads nothing from the row.
    if (read.use === "list") node.row ??= slot([...node.path, "*"]);
  }
  return root;
};

/** The fields these reads need, with nothing standing in for them. */
export const needsOf = (reads: readonly PrepareRead[]): readonly PrepareNeed[] => {
  const needs = (node: Slot): readonly PrepareNeed[] => [
    ...(node.needed.length > 0
      ? [{ path: node.path }]
      : node.reads.some((read) => read.defaulted === true)
        ? [{ path: node.path, defaulted: true as const }]
        : []),
    ...[...node.children.values()].flatMap(needs),
    ...(node.row === undefined ? [] : needs(node.row)),
  ];
  return needs(planReads(reads));
};

export interface InferSchemaOptions {
  readonly channel: Channel;
  readonly reads: readonly PrepareRead[];
  readonly examples: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
  readonly findings: HtmlFindings;
  /** Fields that hold a code or an id, which a number would shorten: `items.*.sku`. */
  readonly strings?: readonly string[] | undefined;
  /** What `inputs.json` says of some fields. */
  readonly declared?: DeclaredInputs | undefined;
}

/** Whether a declaration gives a type to everything a message reads of a field. */
const settles = (declared: DeclaredInput | undefined, node: Slot): boolean =>
  declared?.kind !== undefined &&
  (node.row === undefined || node.row.reads.length + node.row.children.size === 0
    ? [...node.children].every(([name, child]) => settles(declared.properties.get(name), child))
    : settles(declared.items, node.row));

/** The input schema an entry's reads and examples imply. */
export const inferSchema = (options: InferSchemaOptions): InputSchema => {
  const { channel, findings, declared } = options;
  const proven = options.examples.size > 0;
  const strings = new Set(options.strings);

  const wrongKind = (node: Slot, observed: Observation, expected: string, fix: string): void => {
    const read = node.reads[0] ?? node.needed[0] ?? readsBelow(node)[0];
    if (read === undefined) return;
    findings.add(
      read.where,
      "invalid-binding-type",
      `\`${readPath(node.path)}\` is ${KIND_NAMES[kindOf(observed.value) ?? "null"]} in example "${observed.example}", and this needs ${expected}.`,
      fix,
      { callers: read.callers },
    );
  };

  /** The message cannot do what `inputs.json` says. The reading place is where an edit breaks it. */
  const contradicts = (
    said: DeclaredInput,
    reads: readonly PrepareRead[],
    code: "unguarded-optional" | "invalid-binding-type",
    message: string,
    fix: string,
  ): void => {
    const { file, line } = declared!.at(said.at);
    for (const read of reads)
      findings.add(
        read.where,
        code,
        `\`${readPath(said.path)}\` ${message}, which ${file}:${line} says.`,
        fix,
        { callers: read.callers },
      );
  };

  /** Refuse a declared type the message has no use for, and say whether it was refused. */
  const unfit = (
    node: Slot,
    said: DeclaredInput | undefined,
    kinds: readonly Kind[],
    reads: readonly PrepareRead[],
  ): boolean => {
    if (said?.kind === undefined || kinds.includes(said.kind)) return false;
    contradicts(
      said,
      reads.length > 0 ? reads : readsBelow(node).slice(0, 1),
      "invalid-binding-type",
      `needs to be ${kinds.map((kind) => KIND_NAMES[kind]).join(" or ")} here, and it is ${KIND_NAMES[said.kind]}`,
      `Read a field of the declared type, or change ${declared!.path}.`,
    );
    return true;
  };

  /** No example shows the field: a likely typo when it is always read, an unproven one otherwise. */
  const unseen = (node: Slot, siblings: readonly string[]): void => {
    if (!proven) return;
    const name = node.path.at(-1)!;
    const near = didYouMean(name, siblings);
    const suggestion =
      near === undefined
        ? `Add ${readPath(node.path)} to an example, or remove this.`
        : `Did you mean \`${readPath([...node.path.slice(0, -1), near])}\`?`;
    const needed = new Set(node.needed);
    for (const read of readsBelow(node)) {
      const always = needed.has(read);
      findings.add(
        read.where,
        always ? "unknown-field" : "unproven-binding",
        always
          ? `No example has \`${readPath(node.path)}\`, and nothing around this checks for it.`
          : `No example has \`${readPath(node.path)}\`, so nothing shows this working.`,
        suggestion,
        { callers: read.callers, ...(always ? {} : { severity: "warning" as const }) },
      );
    }
  };

  const objectSchema = (
    node: Slot,
    observed: readonly Observation[],
    fields: DeclaredInput["properties"] | undefined,
  ): InputSchema => {
    const present = observed.filter((item) => isObject(item.value));
    const siblings = [
      ...new Set([
        ...present.flatMap((item) => (isObject(item.value) ? Object.keys(item.value) : [])),
        ...(fields?.keys() ?? []),
      ]),
    ];
    const properties: Record<string, InputSchema> = {};
    const required: string[] = [];
    for (const [name, child] of [...node.children].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
      const values = present.flatMap((item): Observation[] =>
        isObject(item.value) && Object.hasOwn(item.value, name)
          ? [{ example: item.example, value: item.value[name] }]
          : [],
      );
      const said = fields?.get(name);
      if (values.length === 0 && present.length > 0 && !settles(said, child))
        unseen(child, siblings);
      const optional = child.needed.length === 0;
      if (!optional || said?.optional === false) required.push(name);
      const schema = fieldSchema(child, values, said);
      // A default stands in for a field that is left out, and not for one that is null.
      const defaults = child.reads.filter((read) => read.defaulted === true);
      if (said?.optional === true && !optional)
        contradicts(
          said,
          child.needed,
          "unguarded-optional",
          "is needed here, and a sender may leave it out",
          `Show it under data-if="${readPath(child.path)}", or show a prepared value that has a default.`,
        );
      if (said?.nullable === true && !(optional && defaults.length === 0))
        contradicts(
          said,
          optional ? defaults : child.needed,
          "unguarded-optional",
          "cannot be null here, and it may be null",
          optional
            ? "Write ?? where the value is used, which covers null as well as a field left out."
            : `Show it under data-if="${readPath(child.path)}", or show a prepared value that replaces null.`,
        );
      properties[name] = withNullability(schema, said?.nullable, optional && defaults.length === 0);
    }
    return { type: "object", properties, ...(required.length === 0 ? {} : { required }) };
  };

  const fieldSchema = (
    node: Slot,
    observed: readonly Observation[],
    said: DeclaredInput | undefined,
  ): InputSchema => {
    // An example of another type than the declared one is refused where the example is written.
    const values = observed.filter(
      (item) =>
        item.value !== null && (said?.kind === undefined || kindOf(item.value) === said.kind),
    );
    const limits = {
      ...said?.limits,
      ...(said?.values === undefined ? {} : { enum: said.values }),
    };
    if (node.row !== undefined) {
      unfit(node, said, ["array"], node.reads);
      const wrong = values.find((item) => !Array.isArray(item.value));
      if (wrong !== undefined)
        wrongKind(node, wrong, "a list", "Name a list, or show the value without data-each.");
      const rows = values.flatMap((item) =>
        Array.isArray(item.value)
          ? item.value.map((value: unknown): Observation => ({ example: item.example, value }))
          : [],
      );
      const list = node.reads.find((read) => read.use === "list");
      if (
        proven &&
        values.length > 0 &&
        wrong === undefined &&
        rows.length === 0 &&
        list &&
        !settles(said, node)
      )
        findings.add(
          list.where,
          "unproven-binding",
          `\`${readPath(node.path)}\` is empty in every example, so no row has been checked.`,
          "Add a row to one example.",
          { callers: list.callers, severity: "warning" },
        );
      return { type: "array", ...limits, items: fieldSchema(node.row, rows, said?.items) };
    }
    if (node.children.size > 0) {
      unfit(node, said, ["object"], []);
      const wrong = values.find((item) => !isObject(item.value));
      const reading = node.reads.find((read) => read.use === "text" || read.use === "attribute");
      if (wrong !== undefined) wrongKind(node, wrong, "an object", "Read a field the example has.");
      else if (reading !== undefined)
        findings.add(
          reading.where,
          "invalid-binding-type",
          `\`${readPath(node.path)}\` is an object, and this shows one value.`,
          `Read one of its fields, such as ${readPath(node.path)}.${[...node.children.keys()][0]!}.`,
          { callers: reading.callers },
        );
      return objectSchema(node, observed, said?.properties);
    }
    // A loop that shows nothing of its row asks nothing of it, whatever the examples hold.
    if (node.reads.length === 0) return {};
    const kinds = new Map<Kind, Observation>();
    for (const item of values) {
      const kind = kindOf(item.value);
      if (kind !== undefined && !kinds.has(kind)) kinds.set(kind, item);
    }
    const [first, second] = [...kinds];
    if (first !== undefined && second !== undefined) {
      const read = node.reads[0]!;
      findings.add(
        read.where,
        "example-type-conflict",
        `\`${readPath(node.path)}\` is ${KIND_NAMES[first[0]]} in example "${first[1].example}" and ${KIND_NAMES[second[0]]} in "${second[1].example}".`,
        "Use one type in every example; it is the type a delivery must send.",
        { callers: read.callers },
      );
    }
    const shown = node.reads.find((read) => read.use === "text" || read.use === "attribute");
    const computed = node.reads.filter((read) => read.use === "value");
    for (const read of computed) {
      const { needs } = read;
      if (first === undefined || needs === undefined || needs.some((kind) => kind === first[0]))
        continue;
      findings.add(
        read.where,
        "invalid-binding-type",
        `\`${readPath(node.path)}\` is ${KIND_NAMES[first[0]]} in example "${first[1].example}", and this needs ${needs.map((kind) => KIND_NAMES[kind]).join(" or ")}.`,
        "Send that type, or compute with another field.",
        { callers: read.callers },
      );
    }
    if (first === undefined)
      for (const read of computed)
        if (read.needs !== undefined) unfit(node, said, read.needs, [read]);
    const declaredType = said?.integer === true ? "integer" : said?.kind;
    if (shown === undefined && computed.length > 0) {
      const only = computed.flatMap((read) => (read.needs?.length === 1 ? read.needs : []))[0];
      const type = declaredType ?? first?.[0] ?? only;
      if (type === undefined) return {};
      return type === "array" ? { type, ...limits, items: {} } : { type, ...limits };
    }
    if (shown === undefined) {
      // Only a condition or a row key reads it.
      if (first?.[0] === "array")
        wrongKind(
          node,
          first[1],
          "a value that is off when it is absent, empty text, 0 or false",
          "An empty list still counts as present. Send true or false instead.",
        );
      if (first === undefined)
        unfit(node, said, ["string", "number", "boolean", "object"], node.reads);
      const type = declaredType ?? first?.[0];
      return type === undefined ? {} : { type, ...limits };
    }
    if (first !== undefined && first[0] !== "string" && first[0] !== "number")
      wrongKind(
        node,
        first[1],
        "text or a number",
        first[0] === "object"
          ? "Read one of its fields."
          : first[0] === "array"
            ? 'Repeat an element with data-each="item in …".'
            : "Send the words to show, or use data-if to choose between two elements.",
      );
    const exact = strings.has(readPath(node.path));
    if (first === undefined) unfit(node, said, exact ? ["string"] : ["string", "number"], [shown]);
    if (exact && first?.[0] === "number")
      wrongKind(
        node,
        first[1],
        "text",
        'A number loses its leading zeros. Write it in quotes, as "048291".',
      );
    const type = declaredType ?? (first?.[0] === "number" && !exact ? "number" : "string");
    // A WhatsApp message is approved with words in each place, so a blank one is never meant.
    return type === "string" && channel === "whatsapp" && node.needed.length > 0
      ? { type, ...limits, minLength: Math.max(1, said?.limits["minLength"] ?? 0) }
      : { type, ...limits };
  };

  const root = objectSchema(
    planReads(options.reads),
    [...options.examples].map(([example, value]) => ({ example, value })),
    declared?.fields,
  );
  return { $schema: "https://json-schema.org/draft/2020-12/schema", ...root };
};

/** One way an input does not match an inferred schema. */
export interface InputProblem {
  /** Where in the input, with row indexes. */
  readonly path: readonly (string | number)[];
  readonly kind: "missing" | "type" | "blank" | "constraint";
  readonly expected: string;
  readonly actual: string;
}

/** The path of a field in a message, from its place in one input: `walks.0.trail` is `walks.*.trail`. */
export const inputPath = (path: readonly (string | number)[]): string =>
  path.map((part) => (typeof part === "number" ? "*" : part)).join(".");

/** Keywords an inferred schema can hold; `structuralProblems` checks all of them itself. */
const INFERRED: ReadonlySet<string> = new Set([
  "$schema",
  "type",
  "properties",
  "required",
  "items",
]);

const isInferred = (schema: unknown): boolean =>
  !isObject(schema) ||
  (Object.keys(schema).every((key) => INFERRED.has(key)) &&
    ![schema.type].flat().includes("integer") &&
    isInferred(schema.items) &&
    (!isObject(schema.properties) || Object.values(schema.properties).every(isInferred)));

/** Compare an input with a channel's schema, naming the exact field of every problem. */
export const inputProblems = (
  schema: unknown,
  value: unknown,
  channel: Channel,
): readonly InputProblem[] => {
  const problems = structuralProblems(schema, value, [], channel === "whatsapp");
  return problems.length > 0 || !isObject(schema) || isInferred(schema)
    ? problems
    : constraintProblems(schema, value);
};

const inside = (error: OutputUnit, union: OutputUnit): boolean =>
  error.keywordLocation.startsWith(`${union.keywordLocation}/`);

const decodePointer = (part: string): string => part.replaceAll("~1", "/").replaceAll("~0", "~");

/** What a schema says at the place a validator names, through its local references. */
const pointed = (schema: Readonly<Record<string, unknown>>, location: string): unknown => {
  const follow = (from: unknown, parts: readonly string[]): unknown =>
    parts.reduce<unknown>((value, part) => {
      if (Array.isArray(value)) return value[Number(part)] as unknown;
      if (!isObject(value)) return undefined;
      const next = value[part];
      return part === "$ref" && typeof next === "string" ? resolvePointer(schema, next) : next;
    }, from);
  return follow(schema, location.split("/").slice(1).map(decodePointer));
};

/** Keywords whose failure is the failure of something inside, which is reported on its own. */
const CONTAINERS: ReadonlySet<string> = new Set([
  "properties",
  "patternProperties",
  "items",
  "prefixItems",
  "$ref",
  "allOf",
  "then",
  "else",
  "if",
  "dependentSchemas",
]);
const UNIONS: ReadonlySet<string> = new Set(["anyOf", "oneOf", "not"]);

const EXPECTATIONS: Readonly<Record<string, (value: unknown) => string>> = {
  enum: (value) => `one of ${JSON.stringify(value).slice(1, -1).replaceAll(",", ", ")}`,
  const: (value) => JSON.stringify(value),
  pattern: (value) => `text matching ${String(value)}`,
  minLength: (value) => `${String(value)} or more characters`,
  maxLength: (value) => `${String(value)} or fewer characters`,
  minimum: (value) => `${String(value)} or more`,
  maximum: (value) => `${String(value)} or less`,
  exclusiveMinimum: (value) => `more than ${String(value)}`,
  exclusiveMaximum: (value) => `less than ${String(value)}`,
  multipleOf: (value) => `a multiple of ${String(value)}`,
  minItems: (value) => `${String(value)} or more rows`,
  maxItems: (value) => `${String(value)} or fewer rows`,
  uniqueItems: () => "rows that differ from each other",
  type: (value) => [value].flat().map(String).join(" or "),
  additionalProperties: () => "no field of this name",
};

/** What a JSON Schema refuses in a value, at the field each refusal is about. */
export const constraintProblems = (
  schema: Readonly<Record<string, unknown>>,
  value: unknown,
): readonly InputProblem[] => {
  const { valid, errors } = jsonValidator(schema)(value);
  if (valid) return [];
  // What a union refuses is the union itself: no one branch is what the author meant.
  const unions = errors.filter((error) => UNIONS.has(error.keyword));
  const outside = errors.filter(
    (error) =>
      !CONTAINERS.has(error.keyword) &&
      error.keyword !== "false" &&
      !unions.some((union) => error !== union && inside(error, union)),
  );
  const found = new Map<string, InputProblem>();
  for (const { instanceLocation, keyword, keywordLocation, error } of outside) {
    const path = instanceLocation.split("/").slice(1).map(decodePointer);
    const limit = pointed(schema, keywordLocation);
    const named = /"((?:[^"\\]|\\.)+)"/.exec(error)?.[1];
    const missing = keyword === "required" ? named : undefined;
    if (keyword === "additionalProperties" && named !== undefined) {
      const owner = pointed(schema, keywordLocation.replace(/\/[^/]*$/, ""));
      // The validator also counts a declared field whose own value it refused.
      if (isObject(owner) && isObject(owner.properties) && Object.hasOwn(owner.properties, named))
        continue;
      path.push(named);
    }
    const problem: InputProblem =
      missing === undefined
        ? {
            path,
            kind: "constraint",
            expected:
              EXPECTATIONS[keyword]?.(limit) ??
              (keyword === "not"
                ? "a value the schema does not refuse"
                : "one of the shapes the schema allows"),
            actual: "",
          }
        : { path: [...path, missing], kind: "missing", expected: "a value", actual: "absent" };
    const key = JSON.stringify([problem.path, problem.expected]);
    if (!found.has(key)) found.set(key, problem);
  }
  // A false subschema forbids a field or a tuple position outright. The validator gives
  // these errors an instance pointer even in keywordLocation, so match their actual path.
  const forbidden = errors.flatMap(({ keyword, instanceLocation }) =>
    keyword === "false" &&
    !unions.some((union) => instanceLocation.startsWith(`${union.instanceLocation}/`))
      ? [instanceLocation.split("/").slice(1).map(decodePointer)]
      : [],
  );
  const reported = new Set<string>();
  if (forbidden.length > 0) {
    const mark = (path: readonly (string | number)[]) => {
      for (let i = 0; i <= path.length; i++) reported.add(JSON.stringify(path.slice(0, i)));
    };
    for (const { path } of found.values()) mark(path);
    for (const path of forbidden) if (path.length > 0) mark(path.slice(0, -1));
  }
  for (const path of forbidden) {
    const key = JSON.stringify(path);
    if (!reported.has(key))
      found.set(key, {
        path,
        kind: "constraint",
        expected: "no value at this position",
        actual: "",
      });
  }
  // A failed validator must never become a successful delivery when errors are grouped.
  return found.size > 0
    ? [...found.values()]
    : [{ path: [], kind: "constraint", expected: "an input allowed by the schema", actual: "" }];
};

const structuralProblems = (
  schema: unknown,
  value: unknown,
  path: readonly (string | number)[],
  blank: boolean,
): readonly InputProblem[] => {
  if (!isObject(schema)) return [];
  const types = [schema.type]
    .flat()
    .map((type) => (type === "integer" ? "number" : type))
    .filter((type): type is Kind => typeof type === "string");
  const kind = kindOf(value);
  if (types.length > 0 && (kind === undefined || !types.includes(kind)))
    return [
      {
        path,
        kind: "type",
        expected: types
          .filter((type) => type !== "null")
          .map((type) => KIND_NAMES[type])
          .join(" or "),
        actual: kind === undefined ? "not a JSON value" : KIND_NAMES[kind],
      },
    ];
  if (blank && typeof value === "string" && Number(schema.minLength) > 0 && value.trim() === "")
    return [{ path, kind: "blank", expected: "text", actual: "blank" }];
  if (Array.isArray(value))
    return value.flatMap((item: unknown, index) =>
      structuralProblems(schema.items, item, [...path, index], blank),
    );
  if (!isObject(value) || !isObject(schema.properties)) return [];
  const { properties } = schema;
  const missing = (Array.isArray(schema.required) ? schema.required : [])
    .filter((name): name is string => typeof name === "string" && !Object.hasOwn(value, name))
    .flatMap((name): readonly InputProblem[] => {
      const field = properties[name];
      // An absent object is reported as the fields it should have carried.
      const inner =
        isObject(field) && isObject(field.properties)
          ? structuralProblems(field, {}, [...path, name], blank)
          : [];
      return inner.length > 0
        ? inner
        : [{ path: [...path, name], kind: "missing", expected: "a value", actual: "absent" }];
    });
  return [
    ...missing,
    ...Object.entries(properties).flatMap(([name, field]) =>
      Object.hasOwn(value, name)
        ? structuralProblems(field, value[name], [...path, name], blank)
        : [],
    ),
  ];
};

/**
 * The first place that shows the field a problem is about, or one of the fields under it. A place
 * that shows it only when it is present comes after every place that needs it.
 */
export const problemSite = (
  problem: InputProblem,
  values: readonly TraceValue[],
  preparation?: TracePreparation,
):
  | {
      readonly where: TraceSource;
      readonly callers: readonly TraceSource[];
      /** The conditions around the place, none of which checks the field. */
      readonly conditions?: readonly TraceCondition[] | undefined;
    }
  | undefined => {
  const path = inputPath(problem.path);
  const guarded = (value: TraceValue): number => Number(value.guarded?.includes(path) === true);
  const shown = values
    .filter((value) => value.input !== undefined && value.field !== "condition")
    .toSorted((left, right) => guarded(left) - guarded(right));
  const found =
    shown.find((value) => value.input === path) ??
    shown.find((value) => value.input!.startsWith(`${path}.`));
  if (found !== undefined) return { ...inputSite(found), conditions: found.conditions };
  const read =
    preparation?.reads.find((item) => item.input === path) ??
    preparation?.reads.find((item) => item.input.startsWith(`${path}.`));
  return read === undefined ? undefined : { where: read.source, callers: [] };
};

/**
 * Every place of a message that cannot do without the field at `path`, with `*` for any row, and the
 * conditions each is shown under. A place that reads a field under it needs it as well, and comes
 * after those that read the field itself. Empty when the message asks for the field nowhere.
 */
export const inputUses = (trace: TemplateTrace, path: string): readonly InputUse[] => {
  const under = (input: string): boolean => input === path || input.startsWith(`${path}.`);
  const uses = [
    ...trace.values.flatMap((value) => {
      const { input, guarded, conditions = [] } = value;
      if (input === undefined || value.optional || value.field === "condition" || !under(input))
        return [];
      if (guarded?.includes(path) === true) return [];
      const { where, callers } = inputSite(value);
      return [{ input, use: { source: where, callers, conditions } }];
    }),
    ...(trace.preparation?.reads ?? []).flatMap(({ input, source, needs }) =>
      under(input) && needs?.includes(path) === true
        ? [{ input, use: { source, callers: [], conditions: [] } }]
        : [],
    ),
  ];
  return [
    ...uses.filter(({ input }) => input === path),
    ...uses.filter(({ input }) => input !== path),
  ].map(({ use }) => use);
};

/** Why a field that is absent is needed: a contract that says so, or a place that shows it. */
const neededBecause = (
  contract: string | undefined,
  conditions: readonly TraceCondition[],
): string => {
  if (contract !== undefined) return `${contract} requires it`;
  if (conditions.length === 0) return "this message always shows it";
  const checked = [...new Set(conditions.flatMap(({ reads }) => reads ?? []))];
  return checked.length === 0
    ? "no condition around this checks for it"
    : `the condition around this checks ${checked.map((path) => `\`${path}\``).join(" and ")} instead`;
};

/** `order.items.1.price is absent, and this message always shows it.` */
export const describeProblem = (
  problem: InputProblem,
  contract?: string,
  conditions: readonly TraceCondition[] = [],
): string => {
  const path = problem.path.length === 0 ? "the input" : `\`${problem.path.join(".")}\``;
  switch (problem.kind) {
    case "missing":
      return `${path} is absent, and ${neededBecause(contract, conditions)}`;
    case "blank":
      return `${path} is blank, and a WhatsApp message shows it`;
    case "type":
      return `${path} is ${problem.actual}, and this message needs ${problem.expected}`;
    case "constraint":
      return `${path} does not match the schema, which asks for ${problem.expected}`;
  }
};
