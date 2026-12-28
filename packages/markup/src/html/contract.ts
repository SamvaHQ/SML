import type { Channel, CompiledTemplate } from "../compiled-template";
import { isObject } from "../internal/guards";
import {
  whatsappBindings,
  type WhatsAppBinding,
  type WhatsAppParameterPlace,
} from "../whatsapp/bindings";
import type { WhatsAppRegistration } from "../whatsapp/registration";
import { resolvePointer } from "./input-types";

// What each entry promises, and to whom: a delivery sends what the schema accepts, a host fills the
// placeholders its bindings name, and the provider approved a registration. Two versions are
// compared as three reviews that do not stand in for one another. A difference that cannot be
// ordered as looser or tighter is reported as breaking, never left out.

type Json = Readonly<Record<string, unknown>>;

/** A review example, by the part of the registration that shows it. */
export interface ContractExample {
  readonly path: string;
  readonly value: unknown;
}

/** A registration as a contract stores it. */
export interface ContractRegistration {
  readonly language: string;
  readonly category: string;
  readonly parameterFormat: string;
  readonly ttlSeconds?: number;
  /** Meta's `components` without their examples. */
  readonly components: readonly Json[];
  readonly assets: readonly { readonly card?: number; readonly type: string }[];
  readonly flows: readonly string[];
  /** What is submitted beside the approved wording. `digests.registration` leaves it out. */
  readonly review: {
    /** The day of the rules this was checked against. It is never compared. */
    readonly rules: string;
    readonly examples: readonly ContractExample[];
    readonly missing: readonly WhatsAppParameterPlace[];
    readonly complete: boolean;
  };
}

export interface EntryContract {
  readonly id: string;
  readonly channel: Channel;
  readonly locale?: string;
  /** What a delivery must send: the template's schema, canonical. */
  readonly validation: unknown;
  /** What fills each registered placeholder. WhatsApp only. */
  readonly binding?: unknown;
  /** What the provider approved, as a `ContractRegistration`. WhatsApp only. */
  readonly registration?: unknown;
  /** SHA-256 of the canonical JSON; for `registration`, without its `review`. */
  readonly digests: {
    readonly validation: string;
    readonly binding?: string;
    readonly registration?: string;
  };
}

type Review = "validation" | "binding" | "registration";

export interface ContractChange {
  readonly review: Review;
  /** The id of the entry. */
  readonly entry: string;
  readonly channel: Channel;
  readonly locale?: string;
  readonly path: string;
  readonly change: string;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly breaking: boolean;
  readonly message: string;
}

/** A change before it is told which entry and review it belongs to. */
type Finding = Omit<ContractChange, "review" | "entry" | "channel" | "locale">;

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const record = (value: unknown): Json => (isObject(value) ? (value as Json) : {});
const own = (value: Json, key: string): unknown =>
  Object.hasOwn(value, key) ? value[key] : undefined;

/** The same JSON with every object's keys in order. */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .toSorted(byCodeUnit)
      .flatMap((key) => (value[key] === undefined ? [] : [[key, canonical(value[key])] as const])),
  );
};

const stable = (value: unknown): string => JSON.stringify(canonical(value)) ?? "";

// ── Writing a contract ───────────────────────────────────────────────────────

const ANNOTATIONS: ReadonlySet<string> = new Set([
  "title",
  "description",
  "default",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly",
  "$comment",
]);
const SCHEMA_MAPS: ReadonlySet<string> = new Set([
  "properties",
  "$defs",
  "definitions",
  "patternProperties",
  "dependentSchemas",
]);
const SCHEMA_VALUES: ReadonlySet<string> = new Set([
  "additionalProperties",
  "items",
  "contains",
  "not",
  "if",
  "then",
  "else",
  "propertyNames",
]);
const SCHEMA_LISTS: ReadonlySet<string> = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);

const sorted = (values: readonly unknown[]): readonly unknown[] =>
  [...new Map(values.map((value) => [stable(value), canonical(value)]))]
    .toSorted(([a], [b]) => byCodeUnit(a, b))
    .map(([, value]) => value);

/** A schema without annotations, with keys and the order-free lists sorted. */
const canonicalSchema = (schema: unknown): unknown => {
  if (!isObject(schema)) return canonical(schema);
  return Object.fromEntries(
    Object.keys(schema)
      .toSorted(byCodeUnit)
      .flatMap((key): (readonly [string, unknown])[] => {
        const value = schema[key];
        if (value === undefined || ANNOTATIONS.has(key)) return [];
        if (SCHEMA_MAPS.has(key))
          return [
            [
              key,
              Object.fromEntries(
                Object.keys(record(value))
                  .toSorted(byCodeUnit)
                  .map((name) => [name, canonicalSchema(record(value)[name])]),
              ),
            ],
          ];
        if (SCHEMA_VALUES.has(key)) return [[key, canonicalSchema(value)]];
        if (SCHEMA_LISTS.has(key)) return [[key, list(value).map(canonicalSchema)]];
        if (key === "required") return list(value).length === 0 ? [] : [[key, sorted(list(value))]];
        if (key === "enum") return [[key, sorted(list(value))]];
        if (key === "type" && Array.isArray(value)) {
          const types = sorted(value);
          return [[key, types.length === 1 ? types[0] : types]];
        }
        return [[key, canonical(value)]];
      }),
  );
};

/** The parts of a message by a name that survives another part being added. */
const partsOf = (components: readonly unknown[], prefix = ""): Map<string, Json> => {
  const parts = new Map<string, Json>();
  const add = (name: string, part: unknown) => {
    let key = `${prefix}${name}`;
    for (let count = 2; parts.has(key); count += 1) key = `${prefix}${name}${count}`;
    parts.set(key, record(part));
  };
  for (const component of components) {
    const { type, buttons, cards } = record(component);
    const kind = String(type).toLowerCase();
    if (kind === "buttons" && Array.isArray(buttons))
      for (const [index, button] of buttons.entries()) add(`buttons[${index}]`, button);
    else if (kind === "carousel" && Array.isArray(cards))
      for (const [index, card] of cards.entries())
        for (const [key, part] of partsOf(
          list(record(card).components),
          `${prefix}cards[${index}].`,
        ))
          parts.set(key, part);
    else add(kind, component);
  }
  return parts;
};

const examplesIn = (value: unknown, path: string): readonly ContractExample[] => {
  if (Array.isArray(value))
    return value.flatMap((item, index) => examplesIn(item, `${path}[${index}]`));
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([key, item]) =>
    key === "example" ? [{ path, value: canonical(item) }] : examplesIn(item, `${path}.${key}`),
  );
};

const withoutExamples = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutExamples);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      key === "example" ? [] : [[key, withoutExamples(item)] as const],
    ),
  );
};

const storedRegistration = (registration: WhatsAppRegistration): ContractRegistration => {
  const { language, category, parameterFormat, ttlSeconds, components, assets, flows } =
    registration;
  return canonical({
    language,
    category,
    parameterFormat,
    ttlSeconds,
    components: components.map(withoutExamples),
    assets: assets.map(({ card, type }) => ({ card, type })),
    flows,
    review: {
      rules: registration.rules,
      examples: [...partsOf(components)].flatMap(([path, part]) => examplesIn(part, path)),
      // Where a value was written, and what it reads, are not part of what is reviewed.
      missing: registration.missing.map(({ component, card, button, parameter }) => ({
        component,
        card,
        button,
        parameter,
      })),
      complete: registration.complete,
    },
  }) as ContractRegistration;
};

const approved = ({ review: _, ...rest }: ContractRegistration) => rest;

const digestOf = async (value: unknown): Promise<string> => {
  const bytes = new TextEncoder().encode(stable(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};

/**
 * The contract of one compiled entry. A template that declares several channels, which only a TSX
 * entry does, has one contract per `channel`; without it the WhatsApp message is read, else the
 * SMS, else the email.
 */
export const entryContract = async (result: {
  readonly template: CompiledTemplate;
  readonly registration?: WhatsAppRegistration | undefined;
  readonly locale?: string | undefined;
  readonly channel?: Channel | undefined;
}): Promise<EntryContract> => {
  const { template } = result;
  const channel =
    result.channel ?? (template.whatsapp ? "whatsapp" : template.sms ? "sms" : "email");
  const locale = result.locale ?? template.locale;
  const validation = canonicalSchema(template.schema);
  const binding =
    channel === "whatsapp" && template.whatsapp !== undefined
      ? canonical(whatsappBindings(template.whatsapp))
      : undefined;
  const registration =
    channel === "whatsapp" && result.registration !== undefined
      ? storedRegistration(result.registration)
      : undefined;
  return {
    id: template.template,
    channel,
    ...(locale === undefined ? {} : { locale }),
    validation,
    ...(binding === undefined ? {} : { binding }),
    ...(registration === undefined ? {} : { registration }),
    digests: {
      validation: await digestOf(validation),
      ...(binding === undefined ? {} : { binding: await digestOf(binding) }),
      ...(registration === undefined
        ? {}
        : { registration: await digestOf(approved(registration)) }),
    },
  };
};

// ── Reading a stored contract ────────────────────────────────────────────────

/** Deeper than this, a stored value is refused and two schemas are not compared. */
const MAX_DEPTH = 128;
const MAX_VALUES = 500_000;

const isJson = (value: unknown, budget: { left: number }, depth = 0): boolean => {
  budget.left -= 1;
  if (budget.left < 0 || depth > MAX_DEPTH) return false;
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJson(item, budget, depth + 1));
  return isObject(value) && Object.values(value).every((item) => isJson(item, budget, depth + 1));
};

const isString = (value: unknown): value is string => typeof value === "string";
const isStrings = (value: unknown): boolean => Array.isArray(value) && value.every(isString);
const optional = (value: unknown, check: (given: unknown) => boolean): boolean =>
  value === undefined || check(value);
const isNumber = (value: unknown): boolean => typeof value === "number";

const NUMERIC_KEYWORDS = [
  "minProperties",
  "maxProperties",
  "minItems",
  "maxItems",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
];

const isSchema = (schema: unknown): boolean => {
  if (typeof schema === "boolean") return true;
  if (!isObject(schema)) return false;
  return Object.entries(schema).every(([key, value]) => {
    if (SCHEMA_MAPS.has(key)) return isObject(value) && Object.values(value).every(isSchema);
    if (SCHEMA_VALUES.has(key)) return isSchema(value);
    if (SCHEMA_LISTS.has(key)) return Array.isArray(value) && value.every(isSchema);
    if (key === "required") return isStrings(value);
    if (key === "type") return isString(value) || isStrings(value);
    if (key === "enum") return Array.isArray(value);
    if (key === "$ref" || key === "pattern") return isString(value);
    if (key === "uniqueItems") return typeof value === "boolean";
    return NUMERIC_KEYWORDS.includes(key) ? isNumber(value) : true;
  });
};

const PARAMETER_COMPONENTS = ["header", "body", "limited_time_offer", "button"];
const isPlace = (value: unknown): value is WhatsAppParameterPlace =>
  isObject(value) &&
  PARAMETER_COMPONENTS.some((component) => component === value.component) &&
  optional(value.card, isNumber) &&
  optional(value.button, isNumber) &&
  isString(value.parameter);

const isBindings = (value: unknown): value is readonly WhatsAppBinding[] =>
  Array.isArray(value) &&
  value.every((item: unknown) => isPlace(item) && isStrings(record(item).inputs));

const isRegistration = (value: unknown): value is ContractRegistration => {
  if (!isObject(value) || !isObject(value.review)) return false;
  const { review } = value;
  return (
    isString(value.language) &&
    isString(value.category) &&
    isString(value.parameterFormat) &&
    optional(value.ttlSeconds, isNumber) &&
    Array.isArray(value.components) &&
    value.components.every(isObject) &&
    Array.isArray(value.assets) &&
    value.assets.every(
      (asset: unknown) => isObject(asset) && isString(asset.type) && optional(asset.card, isNumber),
    ) &&
    isStrings(value.flows) &&
    isString(review.rules) &&
    Array.isArray(review.examples) &&
    review.examples.every(
      (example: unknown) =>
        isObject(example) && isString(example.path) && example.value !== undefined,
    ) &&
    Array.isArray(review.missing) &&
    review.missing.every(isPlace) &&
    typeof review.complete === "boolean"
  );
};

const CHANNELS = ["email", "sms", "whatsapp"];
const isDigest = (value: unknown): boolean => isString(value) && /^[0-9a-f]{64}$/.test(value);

const isContract = (value: unknown): value is EntryContract =>
  isObject(value) &&
  isString(value.id) &&
  CHANNELS.some((channel) => channel === value.channel) &&
  optional(value.locale, isString) &&
  isSchema(value.validation) &&
  optional(value.binding, isBindings) &&
  optional(value.registration, isRegistration) &&
  isObject(value.digests) &&
  isDigest(value.digests.validation) &&
  optional(value.digests.binding, isDigest) &&
  optional(value.digests.registration, isDigest);

const identityOf = ({ id, channel, locale }: EntryContract): string =>
  JSON.stringify([id, channel, locale ?? null]);

/** Contracts read back from JSON, or `undefined` when any part of the value is malformed. */
export const readContracts = (value: unknown): readonly EntryContract[] | undefined => {
  if (!Array.isArray(value) || !isJson(value, { left: MAX_VALUES })) return undefined;
  if (!value.every(isContract)) return undefined;
  return new Set(value.map(identityOf)).size === value.length ? value : undefined;
};

// ── Comparing schemas ────────────────────────────────────────────────────────

const TYPES = ["null", "boolean", "object", "array", "string", "number", "integer"];
const TYPE_NAMES: Readonly<Record<string, string>> = {
  null: "null",
  boolean: "true or false",
  object: "an object",
  array: "a list",
  string: "text",
  number: "a number",
  integer: "a whole number",
};

const typesOf = (schema: Json): ReadonlySet<string> => {
  const declared = own(schema, "type");
  const types = new Set(declared === undefined ? TYPES : [declared].flat().filter(isString));
  if (types.has("number")) types.add("integer");
  return types;
};

const typeNames = (types: Iterable<string>): string => {
  const given = new Set(types);
  if (given.has("number")) given.delete("integer");
  return [...given]
    .toSorted(byCodeUnit)
    .map((type) => TYPE_NAMES[type] ?? type)
    .join(" or ");
};

const within = <Item>(part: Iterable<Item>, whole: ReadonlySet<Item>): boolean =>
  [...part].every((item) => whole.has(item));

/** Lower bounds, with what their absence means, and upper bounds. */
const LOWER_BOUNDS: Readonly<Record<string, number>> = {
  minLength: 0,
  minItems: 0,
  minProperties: 0,
  minimum: -Infinity,
  exclusiveMinimum: -Infinity,
};
const UPPER_BOUNDS = [
  "maxLength",
  "maxItems",
  "maxProperties",
  "maximum",
  "exclusiveMaximum",
] as const;

/** Keywords `compareSchemas` orders itself, and those that constrain nothing. */
const ORDERED: ReadonlySet<string> = new Set([
  ...ANNOTATIONS,
  ...NUMERIC_KEYWORDS,
  ...SCHEMA_LISTS,
  "$schema",
  "$defs",
  "definitions",
  "$ref",
  "type",
  "enum",
  "const",
  "pattern",
  "uniqueItems",
  "properties",
  "required",
  "additionalProperties",
  "patternProperties",
  "items",
  "not",
  "contains",
  "propertyNames",
  "dependentSchemas",
  "if",
  "then",
  "else",
]);

const referencesIn = (value: unknown, found: Set<string>, depth = 0): void => {
  if (depth > MAX_DEPTH) return;
  if (Array.isArray(value)) for (const item of value) referencesIn(item, found, depth + 1);
  else if (isObject(value))
    for (const [key, item] of Object.entries(value))
      if (key === "$ref" && isString(item)) found.add(item);
      else referencesIn(item, found, depth + 1);
};

/** A schema together with everything it refers to, so that two can be told apart. */
const fingerprint = (schema: unknown, root: unknown): string => {
  const references = new Set<string>();
  referencesIn(schema, references);
  // The set grows while it is walked, so it ends with every reference reachable from here.
  for (const reference of references) referencesIn(resolvePointer(root, reference), references);
  return stable([
    schema,
    [...references]
      .toSorted(byCodeUnit)
      .map((reference) => [reference, resolvePointer(root, reference) ?? null]),
  ]);
};

const joined = (path: string, segment: string | number): string =>
  path === "" ? String(segment) : `${path}.${segment}`;
const named = (path: string): string => (path === "" ? "The input" : `\`${path}\``);

/** Every way two schemas differ in what they accept. */
const compareSchemas = (beforeRoot: unknown, afterRoot: unknown): readonly Finding[] => {
  if (stable(beforeRoot) === stable(afterRoot)) return [];
  const findings: Finding[] = [];
  const followed = new Set([JSON.stringify(["#", "#"])]);

  const report = (
    path: string,
    change: string,
    breaking: boolean,
    message: string,
    before?: unknown,
    after?: unknown,
  ): void => {
    findings.push({
      path,
      change,
      breaking,
      message,
      ...(before === undefined ? {} : { before }),
      ...(after === undefined ? {} : { after }),
    });
  };

  const unordered = (path: string, what: string, before?: unknown, after?: unknown) =>
    report(
      path,
      "constraint-changed",
      true,
      `${named(path)} has a different ${what}, which could not be compared.`,
      before,
      after,
    );

  /** A constraint that only one side has, or that both state differently. */
  const constraint = (
    path: string,
    keyword: string,
    before: unknown,
    after: unknown,
    same = (): boolean => before === after,
  ) => {
    if (before === undefined && after === undefined) return;
    if (before !== undefined && after !== undefined && same()) return;
    if (before === undefined)
      report(
        path,
        "constraint-changed",
        true,
        `${named(path)} now has a \`${keyword}\` constraint.`,
        undefined,
        after,
      );
    else if (after === undefined)
      report(
        path,
        "constraint-changed",
        false,
        `${named(path)} no longer has a \`${keyword}\` constraint.`,
        before,
      );
    else unordered(path, `\`${keyword}\``, before, after);
  };

  const compare = (before: unknown, after: unknown, path: string, depth: number): void => {
    const left = stable(before ?? true);
    // Equal text can still differ through a reference.
    if (left === stable(after ?? true) && !left.includes('"$ref"')) return;
    if (depth > MAX_DEPTH) return unordered(path, "schema nested too deeply");
    if (before === false || after === false) {
      if (before === after) return;
      report(
        path,
        "constraint-changed",
        after === false,
        after === false
          ? `${named(path)} no longer accepts any value.`
          : `${named(path)} now accepts a value again.`,
        before,
        after,
      );
      return;
    }
    const a = record(before);
    const b = record(after);
    const from = own(a, "$ref");
    const to = own(b, "$ref");
    if (isString(from) || isString(to)) return references(a, b, path, depth);
    keywords(a, b, path, depth);
  };

  const follow = (
    key: string,
    before: unknown,
    after: unknown,
    path: string,
    depth: number,
  ): void => {
    if (followed.has(key)) return;
    followed.add(key);
    if (before === undefined || after === undefined)
      return unordered(path, "`$ref` that does not resolve");
    compare(before, after, path, depth + 1);
  };

  const references = (a: Json, b: Json, path: string, depth: number): void => {
    const rest = ({ $ref: _, $defs: __, $schema: ___, ...others }: Json): Json => others;
    const from = own(a, "$ref");
    const to = own(b, "$ref");
    const [leftRest, rightRest] = [rest(a), rest(b)];
    if (isString(from) && isString(to)) {
      follow(
        JSON.stringify([from, to]),
        resolvePointer(beforeRoot, from),
        resolvePointer(afterRoot, to),
        path,
        depth,
      );
      compare(leftRest, rightRest, path, depth + 1);
    } else if (isString(from) && Object.keys(leftRest).length === 0)
      follow(
        JSON.stringify([from, null, stable(b)]),
        resolvePointer(beforeRoot, from),
        b,
        path,
        depth,
      );
    else if (isString(to) && Object.keys(rightRest).length === 0)
      follow(JSON.stringify([null, to, stable(a)]), a, resolvePointer(afterRoot, to), path, depth);
    else unordered(path, "`$ref`", a, b);
  };

  const keywords = (a: Json, b: Json, path: string, depth: number): void => {
    const [left, right] = [typesOf(a), typesOf(b)];
    const [wider, narrower] = [within(left, right), within(right, left)];
    if (!wider || !narrower) {
      const was = typeNames(left);
      const is = typeNames(right);
      report(
        path,
        "type-changed",
        !wider,
        wider
          ? `${named(path)} now also accepts ${typeNames([...right].filter((type) => !left.has(type)))}.`
          : narrower
            ? `${named(path)} no longer accepts ${typeNames([...left].filter((type) => !right.has(type)))}.`
            : `${named(path)} changed from ${was} to ${is}, which could not be compared as looser or tighter.`,
        own(a, "type"),
        own(b, "type"),
      );
    }
    allowedValues(a, b, path);
    for (const [keyword, unbounded] of Object.entries(LOWER_BOUNDS))
      bound(path, keyword, own(a, keyword), own(b, keyword), unbounded, 1);
    for (const keyword of UPPER_BOUNDS)
      bound(path, keyword, own(a, keyword), own(b, keyword), Infinity, -1);
    for (const keyword of ["pattern", "multipleOf"])
      constraint(path, keyword, own(a, keyword), own(b, keyword));
    constraint(
      path,
      "uniqueItems",
      own(a, "uniqueItems") === true ? true : undefined,
      own(b, "uniqueItems") === true ? true : undefined,
    );
    if (left.has("object") && right.has("object")) fields(a, b, path, depth);
    if (left.has("array") && right.has("array")) items(a, b, path, depth);
    compositions(a, b, path);
    for (const keyword of ["not", "contains", "propertyNames", "dependentSchemas"]) {
      const [was, is] = [own(a, keyword), own(b, keyword)];
      constraint(
        path,
        keyword,
        was,
        is,
        () => fingerprint(was, beforeRoot) === fingerprint(is, afterRoot),
      );
    }
    const condition = (schema: Json) =>
      own(schema, "if") === undefined ||
      (own(schema, "then") === undefined && own(schema, "else") === undefined)
        ? undefined
        : { if: schema.if, then: schema.then, else: schema.else };
    const [was, is] = [condition(a), condition(b)];
    constraint(
      path,
      "if",
      was,
      is,
      () => fingerprint(was, beforeRoot) === fingerprint(is, afterRoot),
    );
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
      if (
        !ORDERED.has(key) &&
        fingerprint(own(a, key), beforeRoot) !== fingerprint(own(b, key), afterRoot)
      )
        unordered(path, `\`${key}\``, own(a, key), own(b, key));
  };

  const allowedValues = (a: Json, b: Json, path: string): void => {
    const allowed = (schema: Json): readonly unknown[] | undefined => {
      const listed = own(schema, "enum");
      if (!Object.hasOwn(schema, "const")) return Array.isArray(listed) ? listed : undefined;
      const only = stable(schema.const);
      return !Array.isArray(listed) || listed.some((item) => stable(item) === only)
        ? [schema.const]
        : [];
    };
    const [was, is] = [allowed(a), allowed(b)];
    if (was === undefined && is === undefined) return;
    const left = new Set(was?.map(stable));
    const right = new Set(is?.map(stable));
    const narrower = is !== undefined && (was === undefined || within(right, left));
    const wider = was !== undefined && (is === undefined || within(left, right));
    if (narrower && wider) return;
    const change = narrower ? "enum-narrowed" : wider ? "enum-widened" : "enum-changed";
    const message = narrower
      ? `${named(path)} accepts fewer values.`
      : wider
        ? `${named(path)} accepts more values.`
        : `${named(path)} accepts a different set of values, which could not be compared.`;
    report(path, change, !wider, message, was, is);
  };

  /** `direction` is 1 where a greater number is tighter, and -1 where it is looser. */
  const bound = (
    path: string,
    keyword: string,
    before: unknown,
    after: unknown,
    unbounded: number,
    direction: 1 | -1,
  ): void => {
    const was = typeof before === "number" ? before : unbounded;
    const is = typeof after === "number" ? after : unbounded;
    if (was === is) return;
    const tighter = (is - was) * direction > 0;
    report(
      path,
      "constraint-changed",
      tighter,
      `${named(path)} has a ${tighter ? "tighter" : "looser"} \`${keyword}\`.`,
      before,
      after,
    );
  };

  const fields = (a: Json, b: Json, path: string, depth: number): void => {
    const side = (schema: Json) => ({
      properties: record(own(schema, "properties")),
      required: new Set(list(own(schema, "required")).filter(isString)),
      others: own(schema, "additionalProperties") ?? true,
      patterns: record(own(schema, "patternProperties")),
    });
    const [left, right] = [side(a), side(b)];
    const wildcard = joined(path, "*");

    if (left.others === false || right.others === false) {
      if (left.others !== right.others)
        report(
          path,
          "constraint-changed",
          right.others === false,
          right.others === false
            ? `${named(path)} no longer accepts unlisted fields.`
            : `${named(path)} now accepts unlisted fields.`,
          left.others,
          right.others,
        );
    } else compare(left.others, right.others, wildcard, depth + 1);

    for (const pattern of new Set([
      ...Object.keys(left.patterns),
      ...Object.keys(right.patterns),
    ])) {
      const [was, is] = [own(left.patterns, pattern), own(right.patterns, pattern)];
      if (was !== undefined && is !== undefined) compare(was, is, wildcard, depth + 1);
      // Beside closed or typed unlisted fields, a pattern loosens as much as it tightens.
      else if (left.others === true && right.others === true)
        constraint(path, "patternProperties", was, is);
      else unordered(path, "`patternProperties`", was, is);
    }

    const names = new Set([
      ...Object.keys(left.properties),
      ...left.required,
      ...Object.keys(right.properties),
      ...right.required,
    ]);
    for (const name of [...names].toSorted(byCodeUnit)) {
      const at = joined(path, name);
      const was = own(left.properties, name);
      const is = own(right.properties, name);
      const existed = was !== undefined || left.required.has(name);
      const exists = is !== undefined || right.required.has(name);
      if (!existed) {
        const patterned = Object.keys(left.patterns).length > 0;
        if (right.required.has(name))
          report(at, "required-added", true, `${named(at)} is now required.`, undefined, is);
        else if (patterned)
          report(
            at,
            "field-added",
            true,
            `${named(at)} was added where patterns applied, so it could not be compared.`,
            undefined,
            is,
          );
        else {
          const count = findings.length;
          if (left.others !== true && left.others !== false)
            compare(left.others, is, at, depth + 1);
          if (findings.length === count)
            report(
              at,
              "field-added",
              false,
              `${named(at)} is a new optional field.`,
              undefined,
              is,
            );
        }
      } else if (!exists) {
        const patterned = Object.keys(right.patterns).length > 0;
        const breaking = right.others === false || patterned;
        report(
          at,
          "field-removed",
          breaking,
          right.others === false
            ? `${named(at)} is no longer accepted.`
            : patterned
              ? `${named(at)} was removed where patterns apply, so it could not be compared.`
              : `${named(at)} is no longer a named field.`,
          was,
        );
        if (!breaking && right.others !== true) compare(was ?? true, right.others, at, depth + 1);
      } else {
        if (left.required.has(name) !== right.required.has(name)) {
          const added = right.required.has(name);
          report(
            at,
            added ? "required-added" : "required-removed",
            added,
            `${named(at)} is ${added ? "now" : "no longer"} required.`,
          );
        }
        compare(was ?? left.others, is ?? right.others, at, depth + 1);
      }
    }
  };

  const items = (a: Json, b: Json, path: string, depth: number): void => {
    const [left, right] = [list(own(a, "prefixItems")), list(own(b, "prefixItems"))];
    const [was, is] = [own(a, "items"), own(b, "items")];
    if (left.length === right.length) {
      for (const [index, item] of left.entries())
        compare(item, right[index], joined(path, index), depth + 1);
      compare(was ?? true, is ?? true, joined(path, "*"), depth + 1);
    } else if (left.length === 0 && was === undefined)
      constraint(path, "prefixItems", undefined, right);
    else if (right.length === 0 && is === undefined)
      constraint(path, "prefixItems", left, undefined);
    else unordered(path, "tuple", left, right);
  };

  const compositions = (a: Json, b: Json, path: string): void => {
    for (const keyword of ["allOf", "anyOf", "oneOf"]) {
      const [was, is] = [own(a, keyword), own(b, keyword)];
      if (was === undefined && is === undefined) continue;
      const left = list(was).map((member) => fingerprint(member, beforeRoot));
      const right = list(is).map((member) => fingerprint(member, afterRoot));
      if (was === undefined || is === undefined) {
        constraint(path, keyword, was, is);
        continue;
      }
      // A repeated member changes what `oneOf` accepts, and nothing else.
      if (keyword === "oneOf") {
        if (stable(left.toSorted(byCodeUnit)) !== stable(right.toSorted(byCodeUnit)))
          unordered(path, "`oneOf` union", was, is);
        continue;
      }
      const [leftSet, rightSet] = [new Set(left), new Set(right)];
      const grew = within(leftSet, rightSet);
      const shrank = within(rightSet, leftSet);
      if (grew && shrank) continue;
      if (!grew && !shrank) {
        unordered(path, `\`${keyword}\` union`, was, is);
        continue;
      }
      const breaking = keyword === "allOf" ? grew : shrank;
      report(
        path,
        "constraint-changed",
        breaking,
        `${named(path)} has ${grew ? "more" : "fewer"} \`${keyword}\` members.`,
        was,
        is,
      );
    }
  };

  compare(beforeRoot, afterRoot, "", 0);
  return findings;
};

// ── Comparing bindings and registrations ─────────────────────────────────────

const placeName = ({ component, card, button, parameter }: WhatsAppParameterPlace): string =>
  [
    ...(card === undefined ? [] : [`card[${card}]`]),
    button === undefined ? component : `${component}[${button}]`,
    parameter,
  ].join(".");

const reading = (inputs: readonly (readonly string[])[]): string => {
  const paths = inputs.flat();
  return paths.length === 0 ? "a fixed value" : paths.map((path) => `\`${path}\``).join(" and ");
};

const compareBindings = (
  before: readonly WhatsAppBinding[],
  after: readonly WhatsAppBinding[],
): readonly Finding[] => {
  // Several fixed values can share a place, such as the products of one section.
  const byPlace = (bindings: readonly WhatsAppBinding[]) => {
    const places = new Map<string, (readonly string[])[]>();
    for (const binding of bindings) {
      const name = placeName(binding);
      places.set(name, [...(places.get(name) ?? []), binding.inputs]);
    }
    return places;
  };
  const [left, right] = [byPlace(before), byPlace(after)];
  return [...new Set([...left.keys(), ...right.keys()])].flatMap((path): Finding[] => {
    const [was, is] = [left.get(path), right.get(path)];
    if (was === undefined)
      return [
        {
          path,
          change: "parameter-added",
          breaking: true,
          after: is!.flat(),
          message: `Parameter \`${path}\` is new and reads ${reading(is!)}.`,
        },
      ];
    if (is === undefined)
      return [
        {
          path,
          change: "parameter-removed",
          breaking: true,
          before: was.flat(),
          message: `Parameter \`${path}\` is no longer filled.`,
        },
      ];
    if (stable(was) === stable(is)) return [];
    return [
      {
        path,
        change: "parameter-remapped",
        breaking: true,
        before: was.flat(),
        after: is.flat(),
        message: `Parameter \`${path}\` now reads ${reading(is)} instead of ${reading(was)}.`,
      },
    ];
  });
};

const textOf = (part: Json | undefined): unknown =>
  part?.text ?? record(part?.limited_time_offer).text;

const settings = [
  ["language", "language-changed", "language"],
  ["category", "category-changed", "category"],
  ["parameterFormat", "parameter-format-changed", "parameter format"],
  ["ttlSeconds", "ttl-changed", "time to live"],
] as const;

const compareRegistrations = (
  before: ContractRegistration,
  after: ContractRegistration,
): readonly Finding[] => {
  const findings: Finding[] = [];
  const changed = (
    path: string,
    change: string,
    message: string,
    was: unknown,
    is: unknown,
    breaking = true,
  ) =>
    findings.push({
      path,
      change,
      breaking,
      message,
      ...(was === undefined ? {} : { before: was }),
      ...(is === undefined ? {} : { after: is }),
    });

  for (const [key, change, name] of settings)
    if (before[key] !== after[key])
      changed(key, change, `The ${name} of the template changed.`, before[key], after[key]);

  const left = partsOf(before.components);
  const right = partsOf(after.components);
  for (const path of new Set([...left.keys(), ...right.keys()])) {
    const [was, is] = [left.get(path), right.get(path)];
    if (stable(was) === stable(is)) continue;
    const happened = was === undefined ? "was added" : is === undefined ? "was removed" : "changed";
    const change = /(^|\.)buttons\[[0-9]+\]$/.test(path)
      ? "button-changed"
      : was === undefined
        ? "component-added"
        : is === undefined
          ? "component-removed"
          : textOf(was) !== textOf(is)
            ? "text-changed"
            : "component-changed";
    changed(path, change, `The reviewed \`${path}\` ${happened}.`, was, is);
  }

  // Nothing above explains a difference in what was approved, so it is reported whole.
  if (findings.length === 0 && stable(approved(before)) !== stable(approved(after)))
    changed(
      "",
      "registration-changed",
      "The registration changed in a way that could not be compared.",
      approved(before),
      approved(after),
    );

  const examples = ({ review }: ContractRegistration) =>
    new Map(review.examples.map((example) => [example.path, example.value]));
  const [shown, shows] = [examples(before), examples(after)];
  const count = findings.length;
  for (const path of new Set([...shown.keys(), ...shows.keys()])) {
    const [was, is] = [shown.get(path), shows.get(path)];
    if (stable(was) !== stable(is))
      changed(
        path,
        "example-changed",
        `The review example of \`${path}\` changed.`,
        was,
        is,
        false,
      );
  }
  const readiness = ({ review }: ContractRegistration) => ({
    missing: review.missing,
    complete: review.complete,
  });
  if (findings.length === count && stable(readiness(before)) !== stable(readiness(after)))
    changed(
      "missing",
      "example-changed",
      "The values that still need a review example changed.",
      readiness(before),
      readiness(after),
      false,
    );
  return findings;
};

// ── Comparing contracts ──────────────────────────────────────────────────────

const REVIEWS: readonly Review[] = ["validation", "binding", "registration"];

const SUBJECTS: Readonly<Record<Review, string>> = {
  validation: "input schema",
  binding: "bindings",
  registration: "registration",
};

/** One review of an entry that has it on both sides, on one side, or on neither. */
const compareReview = (
  review: Review,
  before: unknown,
  after: unknown,
  entry: EntryContract,
): readonly Finding[] => {
  if (before === undefined && after === undefined) return [];
  if (before === undefined || after === undefined) {
    const removed = after === undefined;
    return [
      {
        path: "",
        change: removed ? "entry-removed" : "entry-added",
        breaking: true,
        message: removed
          ? `The ${entry.channel} entry \`${entry.id}\` no longer records its ${SUBJECTS[review]}, so it could not be compared.`
          : `The ${entry.channel} entry \`${entry.id}\` had no recorded ${SUBJECTS[review]}, so it could not be compared.`,
      },
    ];
  }
  if (review === "validation") return compareSchemas(before, after);
  if (review === "binding" && isBindings(before) && isBindings(after))
    return compareBindings(before, after);
  if (review === "registration" && isRegistration(before) && isRegistration(after))
    return compareRegistrations(before, after);
  if (stable(before) === stable(after)) return [];
  return [
    {
      path: "",
      change: "constraint-changed",
      breaking: true,
      message: `The ${SUBJECTS[review]} of \`${entry.id}\` could not be compared.`,
    },
  ];
};

/**
 * How `after` differs from `before`, entry by entry, where an entry is one id, channel and locale.
 * Each change belongs to one review.
 */
export const compareContracts = (
  before: readonly EntryContract[],
  after: readonly EntryContract[],
): readonly ContractChange[] => {
  const left = new Map(before.map((entry) => [identityOf(entry), entry]));
  const right = new Map(after.map((entry) => [identityOf(entry), entry]));
  return [...new Set([...left.keys(), ...right.keys()])]
    .toSorted(byCodeUnit)
    .flatMap((identity): ContractChange[] => {
      const was = left.get(identity);
      const is = right.get(identity);
      const entry = (is ?? was)!;
      const at = {
        entry: entry.id,
        channel: entry.channel,
        ...(entry.locale === undefined ? {} : { locale: entry.locale }),
      };
      if (was === undefined || is === undefined)
        return REVIEWS.filter((review) => entry[review] !== undefined).map((review) => ({
          review,
          ...at,
          path: "",
          change: was === undefined ? "entry-added" : "entry-removed",
          breaking: was !== undefined,
          message: `The ${entry.channel} entry \`${entry.id}\` was ${was === undefined ? "added" : "removed"}.`,
        }));
      return REVIEWS.flatMap((review) =>
        compareReview(review, was[review], is[review], entry).map((finding) => ({
          review,
          ...at,
          ...finding,
        })),
      );
    });
};
