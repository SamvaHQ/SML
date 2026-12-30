import type { Channel } from "../compiled-template";
import { isObject } from "../internal/guards";
import type { PrepareRead } from "../prepare/lower";
import { didYouMean } from "../sml/suggest";
import {
  ANNOTATIONS,
  documentOf,
  entriesOf,
  type Definitions,
  type FamilySchema,
  type Located,
  type Schema,
  under,
} from "./family-schema";
import type { HtmlFindings } from "./findings";
import { KIND_NAMES, planReads, readPath, readsBelow, type Kind, type Slot } from "./schema";

// Each channel of a family asks a delivery only for what it reads. Its schema keeps the family's
// constraints on those fields and requires a field it always shows, so a change to a field only the
// email reads leaves the contract of the WhatsApp message and the SMS as it was.

export interface ProjectSchemaOptions {
  readonly channel: Channel;
  readonly reads: readonly PrepareRead[];
  readonly findings: HtmlFindings;
  /** Fields that hold a code or an id: `items.*.sku`. */
  readonly strings?: readonly string[] | undefined;
}

/** Keywords that relate fields to each other. */
const RELATIONS = [
  "anyOf",
  "oneOf",
  "not",
  "if",
  "then",
  "else",
  "dependentSchemas",
  "propertyNames",
] as const;
/** Keywords that relate the rows of a list to each other. */
const ROW_RELATIONS = [...RELATIONS, "contains", "prefixItems"] as const;
/** The limits on how many of something there are, and which of two limits is the narrower. */
const ARRAY_LIMITS = { minItems: Math.max, maxItems: Math.min } as const;
const OBJECT_LIMITS = { minProperties: Math.max, maxProperties: Math.min } as const;

/** The narrowest of each limit some schemas state. */
const narrowest = (
  facets: readonly Located[],
  limits: Readonly<Record<string, (...values: number[]) => number>>,
): Readonly<Record<string, number>> =>
  Object.fromEntries(
    Object.entries(limits).flatMap(([keyword, narrower]) => {
      const values = facets.flatMap(({ schema }) => {
        const value = isObject(schema) ? schema[keyword] : undefined;
        return typeof value === "number" ? [value] : [];
      });
      return values.length === 0 ? [] : [[keyword, narrower(...values)]];
    }),
  );

const nameKinds = (kinds: readonly Kind[]): string =>
  kinds.map((kind) => KIND_NAMES[kind]).join(" or ");

const distinct = (schemas: readonly Schema[]): readonly Schema[] => [
  ...new Map(schemas.map((schema) => [JSON.stringify(schema), schema])).values(),
];

const isOpen = (schema: Schema): boolean => Object.keys(schema).length === 0;

const all = (schemas: readonly Schema[]): Schema => {
  const stated = distinct(schemas.filter((schema) => !isOpen(schema)));
  return stated.length === 0 ? {} : stated.length === 1 ? stated[0]! : { allOf: stated };
};

const anyOf = (schemas: readonly Schema[]): Schema => {
  const stated = distinct(schemas);
  return stated.length === 1 ? stated[0]! : { anyOf: stated };
};

/** What part of a contract says of the fields a message reads. */
interface Part {
  /** It lets through every value the part does. */
  readonly schema: Schema;
  /** It lets through no other, so the part says nothing of a field the message does not read. */
  readonly exact: boolean;
}
const NOTHING_SAID: Part = { schema: {}, exact: true };
const LEFT_OUT: Part = { schema: {}, exact: false };
/** How many parts of one contract are followed; past that, what they say is left out. */
const MAX_PARTS = 5_000;

/** The same schema for a value that cannot be null. */
const withoutNull = (schema: Schema, kinds: readonly Kind[]): Schema => {
  const only = <Item>(items: readonly Item[]): Item | readonly Item[] =>
    items.length === 1 ? items[0]! : items;
  const type = Array.isArray(schema.type)
    ? only(schema.type.filter((item) => item !== "null"))
    : (schema.type ?? only(kinds));
  return {
    ...schema,
    type,
    ...(Array.isArray(schema.enum) ? { enum: schema.enum.filter((item) => item !== null) } : {}),
  };
};

class Projection {
  private readonly definitions: Definitions = new Map();
  private readonly strings: ReadonlySet<string>;
  /**
   * The objects the message reads every declared field of, and the lists it reads every row of whole.
   * What counts or compares all they hold says the same of what the message reads.
   */
  private readonly entire = new Set<Slot>();
  private parts = 0;

  constructor(
    private readonly family: FamilySchema,
    private readonly options: ProjectSchemaOptions,
  ) {
    this.strings = new Set(options.strings);
  }

  run(): Schema {
    const root = this.object(
      planReads(this.options.reads, this.family.full),
      [this.family.root],
      false,
    );
    // Walking the reads above still checks every path and its use against the family.
    return this.family.full ? this.family.input!.schema : documentOf(root, this.definitions);
  }

  private report(
    slot: Slot,
    code: "unknown-field" | "invalid-binding-type" | "unguarded-optional",
    message: string,
    fix: string,
    reads: readonly PrepareRead[] = slot.reads.length > 0
      ? slot.reads
      : readsBelow(slot).slice(0, 1),
  ): void {
    for (const { where, callers } of reads)
      this.options.findings.add(where, code, message, fix, { callers });
  }

  private whole(located: Located): Schema {
    return this.family.bundled(located, this.definitions).schema;
  }

  private unknown(slot: Slot, located: readonly Located[]): void {
    const name = slot.path.at(-1)!;
    const near = didYouMean(name, this.family.names(located));
    this.report(
      slot,
      "unknown-field",
      `${this.family.path} declares no \`${readPath(slot.path)}\`.`,
      near === undefined
        ? "Declare it there, or read a field it declares."
        : `Did you mean \`${readPath([...slot.path.slice(0, -1), near])}\`?`,
      readsBelow(slot),
    );
  }

  /** Projection narrows a container to its use. Full contracts must already guarantee that type. */
  private expects(slot: Slot, located: readonly Located[], kind: "object" | "array"): boolean {
    const kinds = this.family.kinds(located);
    if (
      this.family.full &&
      (kinds === undefined || kinds.some((value) => value !== kind && value !== "null"))
    ) {
      this.report(
        slot,
        "invalid-binding-type",
        `${this.family.path} does not guarantee that \`${readPath(slot.path)}\` is ${KIND_NAMES[kind]} when present.`,
        `Declare "type": "${kind}" for this value in every alternative.`,
      );
      return false;
    }
    if (kinds === undefined || kinds.includes(kind)) return true;
    this.report(
      slot,
      "invalid-binding-type",
      `${this.family.path} says \`${readPath(slot.path)}\` is ${nameKinds(kinds)}, and this needs ${KIND_NAMES[kind]}.`,
      "Read a field of the declared type, or change the schema.",
    );
    return false;
  }

  private type(located: readonly Located[], kind: "object" | "array", needed: boolean): Schema {
    const nullable = !needed && this.family.kinds(located)?.includes("null") !== false;
    return { type: nullable ? [kind, "null"] : kind };
  }

  private object(slot: Slot, located: readonly Located[], optional = true): Schema {
    if (!this.expects(slot, located, "object")) return {};
    const facets = this.family.conjuncts(located);
    const properties: Record<string, Schema> = {};
    const required: string[] = [];
    for (const [name, child] of [...slot.children].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
      const { always, sometimes, covered } = this.family.field(located, name);
      const candidates = always.length > 0 ? [always] : sometimes.map((item) => [item]);
      if (candidates.length === 0) {
        this.unknown(child, located);
        continue;
      }
      const promised = this.family.requires(facets, name);
      if (child.needed.length > 0 || promised) required.push(name);
      // A silent alternative leaves the field unconstrained, even if it is required.
      if (this.family.full && always.length === 0 && !covered) candidates.push([]);
      // A field of some branches of a union is what the branches that can be shown say it is.
      const fits =
        this.family.full || candidates.length === 1
          ? candidates
          : candidates.filter((item) => this.fits(child, this.family.kinds(item)));
      const shapes = (fits.length > 0 ? fits : candidates.slice(0, 1)).map((item) =>
        this.field(child, item, promised),
      );
      // An object of a branch that is silent about the field can hold anything there, so it is asked
      // only for what the message needs. What the other branches say of it is in the relation.
      properties[name] = always.length > 0 || covered ? anyOf(shapes) : this.asked(child);
    }
    const type = this.type(located, "object", !optional || slot.needed.length > 0);
    this.know(slot, this.names(slot, located));
    const limits = this.sized(slot, located, required.length);
    const relations = this.relations(facets, slot, RELATIONS, type);
    return {
      ...type,
      ...limits,
      properties,
      // A field the contract does not name would count toward a limit it has no place in.
      ...(Object.keys(limits).length > 0 && this.family.closed(located)
        ? { additionalProperties: false }
        : {}),
      ...(required.length === 0 ? {} : { required }),
      ...(relations.length === 0 ? {} : { allOf: relations }),
    };
  }

  private know(slot: Slot, entire: boolean): void {
    if (entire) this.entire.add(slot);
    else this.entire.delete(slot);
  }

  /** Whether the message reads every field the contract gives an object. */
  private names(slot: Slot, located: readonly Located[]): boolean {
    const declared = this.family.declared(located);
    return declared !== undefined && [...declared].every((name) => slot.children.has(name));
  }

  /** Whether the message reads all there is of a value, however deep. */
  private readsWhole(slot: Slot, located: readonly Located[]): boolean {
    const kinds = this.family.kinds(located);
    if (kinds === undefined) return false;
    if (slot.row !== undefined)
      return this.family.rows(located).rows.every((items) => this.readsWhole(slot.row!, items));
    if (slot.children.size === 0) return !kinds.includes("object") && !kinds.includes("array");
    return (
      this.names(slot, located) &&
      [...slot.children].every(([name, child]) => {
        const { always, sometimes } = this.family.field(located, name);
        return this.readsWhole(child, [...always, ...sometimes]);
      })
    );
  }

  /**
   * The limits on how many fields an object has. They count the fields a message does not read too,
   * and a delivery may leave those out, so only a message that reads them all is held to them.
   */
  private sized(
    slot: Slot,
    located: readonly Located[],
    required: number,
  ): Readonly<Record<string, number>> {
    const facets = this.family.conjuncts(located);
    const stated = narrowest(facets, OBJECT_LIMITS);
    if (this.entire.has(slot)) return stated;
    const { minProperties = 0, maxProperties = Infinity } = stated;
    const declared = this.family.closed(located) ? this.family.declared(located)?.size : undefined;
    // The fields it asks for, or those there are, can settle a limit by themselves.
    const open = [
      ...(minProperties > required ? ["minProperties"] : []),
      ...(maxProperties < (declared ?? Infinity) ? ["maxProperties"] : []),
    ];
    for (const facet of facets) for (const keyword of open) this.unchecked(slot, facet, keyword);
    return {};
  }

  /** Report a constraint of the contract that the schema of this message cannot carry. */
  private unchecked(slot: Slot, facet: Located, keyword: string): void {
    if (this.family.full) return;
    const at = under(facet, keyword);
    if (at.schema === undefined || at.schema === false) return;
    const what = slot.path.length === 0 ? "the input" : `\`${readPath(slot.path)}\``;
    this.family.warn(
      at,
      "unchecked-constraint",
      `\`${keyword}\` ${keyword === "uniqueItems" ? "compares every field of the rows" : "counts every field"} of ${what}, and this message does not read them all, so its deliveries are not held to it.`,
      keyword === "uniqueItems"
        ? "Check the rows before sending, or read every field the schema gives them."
        : "List the fields that must be there under `required`, or check the number before sending.",
    );
  }

  /** What these keywords of a contract say of the fields a message reads. */
  private relations(
    facets: readonly Located[],
    slot: Slot,
    keywords: readonly string[],
    type: Schema,
  ): readonly Schema[] {
    const stated = facets.flatMap((facet): Schema[] => {
      if (!isObject(facet.schema)) return [];
      // A union of one shape with null is that shape, which is a facet of its own.
      const single = this.family.nullable(facet)?.at.at(-2);
      const kept = Object.fromEntries(
        Object.entries(facet.schema).filter(
          ([keyword]) => keywords.includes(keyword) && keyword !== single,
        ),
      );
      const { schema } = this.part({ ...facet, schema: kept }, slot);
      if (isOpen(schema)) return [];
      return [
        facet.nullable === true && Array.isArray(type.type)
          ? { anyOf: [{ type: "null" }, schema] }
          : schema,
      ];
    });
    return distinct(stated);
  }

  /**
   * A part of the contract with the fields the message does not read left out. Leaving one out can
   * only let more through, so where a part has to refuse what another lets through (`not`, `if` and
   * the other branches of `oneOf`) it is kept only when nothing was left out of it.
   */
  private part(located: Located, slot: Slot, inside: ReadonlySet<string> = new Set()): Part {
    const { schema } = located;
    if (schema === false) return { schema: { not: {} }, exact: true };
    if (!isObject(schema)) return NOTHING_SAID;
    const key = JSON.stringify([located.file, located.at, Object.keys(schema)]);
    this.parts += 1;
    if (inside.has(key) || this.parts > MAX_PARTS) return LEFT_OUT;
    const { row } = slot;
    if (row === undefined && slot.children.size === 0) return this.leaf(located, slot);
    const within = new Set([...inside, key]);
    const same = (...at: readonly string[]): Part => this.part(under(located, ...at), slot, within);

    const own: Record<string, unknown> = {};
    const others: Schema[] = [];
    const fields = new Map<string, Schema[]>();
    let exact = true;
    const take = (part: Part): Schema => {
      exact &&= part.exact;
      return part.schema;
    };
    const field = (name: string, child: Slot, ...at: readonly string[]): void => {
      const said = take(this.part(under(located, ...at), child));
      if (!isOpen(said)) fields.set(name, [...(fields.get(name) ?? []), said]);
    };

    for (const [keyword, value] of Object.entries(schema)) {
      if (ANNOTATIONS.has(keyword) || keyword === "then" || keyword === "else") continue;
      switch (keyword) {
        case "type":
          own.type = value;
          break;
        case "$ref": {
          const target = this.family.target(located, value);
          others.push(take(target === undefined ? LEFT_OUT : this.part(target, slot, within)));
          break;
        }
        case "enum":
        case "const": {
          const values: readonly unknown[] = keyword === "enum" ? [value].flat() : [value];
          if (values.some((item) => isObject(item) || Array.isArray(item))) exact = false;
          else own[keyword] = value;
          break;
        }
        case "allOf":
          for (const index of [value].flat().keys())
            others.push(take(same(keyword, String(index))));
          break;
        case "anyOf":
        case "oneOf": {
          const branches = [value].flat().map((_, index) => same(keyword, String(index)));
          others.push(take(this.union(keyword, branches, row === undefined ? "object" : "array")));
          break;
        }
        case "not": {
          const refused = same(keyword);
          if (refused.exact) others.push({ not: refused.schema });
          else exact = false;
          break;
        }
        case "if":
          others.push(take(this.choice(same(keyword), same("then"), same("else"))));
          break;
        case "dependentSchemas":
          for (const [name] of entriesOf(value)) {
            const child = slot.children.get(name);
            const said = child === undefined ? LEFT_OUT : same(keyword, name);
            if (isOpen(take(said))) continue;
            others.push({ dependentSchemas: { [name]: said.schema } });
          }
          break;
        case "properties":
          for (const [name] of entriesOf(value)) {
            const child = slot.children.get(name);
            if (child === undefined) exact = false;
            else field(name, child, keyword, name);
          }
          break;
        case "patternProperties":
          exact = false;
          for (const [pattern] of entriesOf(value))
            for (const [name, child] of slot.children)
              if (new RegExp(pattern, "u").test(name)) field(name, child, keyword, pattern);
          break;
        case "additionalProperties": {
          if (value === true) break;
          const named = Object.keys(isObject(schema.properties) ? schema.properties : {});
          const patterns = entriesOf(schema.patternProperties).map(([name]) => name);
          for (const [name, child] of slot.children)
            if (
              !named.includes(name) &&
              !patterns.some((pattern) => new RegExp(pattern, "u").test(name))
            )
              field(name, child, keyword);
          exact = false;
          break;
        }
        case "required": {
          const listed = [value].flat();
          const read = listed.filter((name) => typeof name === "string" && slot.children.has(name));
          if (read.length < listed.length) exact = false;
          if (read.length > 0) own.required = read;
          break;
        }
        case "minItems":
        case "maxItems":
          if (row === undefined) exact = false;
          else own[keyword] = value;
          break;
        case "items":
        case "contains":
          if (row === undefined) exact = false;
          else {
            const said = take(this.part(under(located, keyword), row));
            if (!isOpen(said) || keyword === "contains") own[keyword] = said;
          }
          break;
        case "prefixItems":
          if (row === undefined) exact = false;
          else {
            const said = [value]
              .flat()
              .map((_, index) => take(this.part(under(located, keyword, String(index)), row)));
            if (!said.every(isOpen)) own[keyword] = said;
          }
          break;
        case "minProperties":
        case "maxProperties":
        case "uniqueItems":
          if (this.entire.has(slot)) own[keyword] = value;
          else {
            exact = false;
            this.unchecked(slot, located, keyword);
          }
          break;
        case "propertyNames":
          own[keyword] = this.whole(under(located, keyword));
          break;
        default:
          // What is left limits every field, or a kind of value the message has no use for here.
          exact = false;
      }
    }
    if (fields.size > 0)
      own.properties = Object.fromEntries([...fields].map(([name, said]) => [name, all(said)]));
    return { schema: all([own, ...others]), exact };
  }

  /** What a contract says of a field that is read as one value. */
  private leaf(located: Located, slot: Slot): Part {
    if (slot.reads.length === 0) return LEFT_OUT;
    const kinds = this.family.kinds([located]);
    // A condition asks whether the value is there, so what is in an object or a list is not read.
    const whole =
      slot.reads.some((read) => read.use !== "condition" && read.use !== "key") ||
      (kinds !== undefined && !kinds.includes("object") && !kinds.includes("array"));
    if (whole) return { schema: this.whole(located), exact: true };
    return kinds === undefined ? LEFT_OUT : { schema: { type: kinds }, exact: false };
  }

  /** A union of parts. One that lets every value of the kind through relates nothing. */
  private union(
    keyword: "anyOf" | "oneOf",
    branches: readonly Part[],
    kind: "object" | "array",
  ): Part {
    const exact = branches.every((branch) => branch.exact);
    const schemas = branches.map((branch) => branch.schema);
    if (exact && keyword === "oneOf") return { schema: { oneOf: schemas }, exact };
    if (schemas.some(isOpen)) return exact ? NOTHING_SAID : LEFT_OUT;
    const isKind = (schema: Schema): boolean =>
      Object.keys(schema).length === 1 && [schema.type].flat().includes(kind);
    return schemas.some(isKind) ? LEFT_OUT : { schema: anyOf(schemas), exact };
  }

  /** `if`, `then` and `else`. A test that lost a field cannot say which of the two applies. */
  private choice(test: Part, then: Part, otherwise: Part): Part {
    const exact = test.exact && then.exact && otherwise.exact;
    if (isOpen(then.schema) && (isOpen(otherwise.schema) || !test.exact))
      return exact ? NOTHING_SAID : LEFT_OUT;
    if (!test.exact)
      return isOpen(otherwise.schema)
        ? LEFT_OUT
        : { schema: anyOf([then.schema, otherwise.schema]), exact };
    return {
      schema: {
        if: test.schema,
        ...(isOpen(then.schema) ? {} : { then: then.schema }),
        ...(isOpen(otherwise.schema) ? {} : { else: otherwise.schema }),
      },
      exact,
    };
  }

  /** What the message itself needs of a field, whatever the contract says of it. */
  private asked(slot: Slot): Schema {
    const typed = (...kinds: readonly Kind[]): Schema => {
      const types = slot.needed.length > 0 ? kinds : [...kinds, "null"];
      return { type: types.length === 1 ? types[0] : types };
    };
    if (slot.row !== undefined) return { ...typed("array"), items: this.asked(slot.row) };
    if (slot.children.size > 0) {
      const required = [...slot.children].flatMap(([name, { needed }]) =>
        needed.length > 0 ? [name] : [],
      );
      return {
        ...typed("object"),
        properties: Object.fromEntries(
          [...slot.children].map(([name, child]) => [name, this.asked(child)]),
        ),
        ...(required.length === 0 ? {} : { required: required.toSorted() }),
      };
    }
    if (slot.reads.some((read) => read.use === "text" || read.use === "attribute")) {
      const shown = this.strings.has(readPath(slot.path))
        ? typed("string")
        : typed("string", "number");
      return this.options.channel === "whatsapp" && slot.needed.length > 0
        ? { ...shown, minLength: 1 }
        : shown;
    }
    const needs = slot.reads.flatMap((read) => (read.use === "value" ? [read.needs ?? []] : []));
    const [first = [], ...rest] = needs;
    const common = first.filter((kind) => rest.every((kinds) => kinds.includes(kind)));
    return common.length === 0 ? {} : typed(...common);
  }

  private array(slot: Slot, located: readonly Located[]): Schema {
    if (!this.expects(slot, located, "array")) return {};
    const facets = this.family.conjuncts(located);
    const row = slot.row!;
    const { rows, most } = this.family.rows(located);
    const limits = narrowest(facets, ARRAY_LIMITS);
    const bounds =
      most === undefined
        ? limits
        : { ...limits, maxItems: Math.min(most, limits.maxItems ?? most) };
    const type = this.type(located, "array", slot.needed.length > 0);
    // Two rows can differ in a field the message does not read, and nothing it reads says so.
    this.know(
      slot,
      rows.every((items) => this.readsWhole(row, items)),
    );
    const unique = facets.some(({ schema }) => isObject(schema) && schema.uniqueItems === true);
    if (unique && !this.entire.has(slot))
      for (const facet of facets) this.unchecked(slot, facet, "uniqueItems");
    const reads = row.children.size > 0 || row.row !== undefined || row.reads.length > 0;
    if (reads && rows.length === 0)
      this.report(
        slot,
        "unknown-field",
        `${this.family.path} does not say what \`${readPath(slot.path)}\` holds.`,
        "Give the list an `items` schema.",
      );
    const shown = distinct(reads ? rows.map((items) => this.field(row, items)) : []);
    // Rows that are all alike are said once, and a tuple of them only has an end.
    const kept = this.relations(
      facets,
      slot,
      shown.length === 1
        ? ROW_RELATIONS.filter((keyword) => keyword !== "prefixItems")
        : ROW_RELATIONS,
      type,
    );
    return {
      ...type,
      ...bounds,
      ...(unique && this.entire.has(slot) ? { uniqueItems: true } : {}),
      items: shown.length > 0 ? anyOf(shown) : {},
      ...(kept.length === 0 ? {} : { allOf: kept }),
    };
  }

  /** Whether a value of these kinds can be shown the way the message shows this field. */
  private fits(slot: Slot, kinds: readonly Kind[] | undefined): boolean {
    if (kinds === undefined) return true;
    if (slot.row !== undefined) return kinds.includes("array");
    if (slot.children.size > 0) return kinds.includes("object");
    return slot.reads.every(
      (read) =>
        (read.use !== "text" && read.use !== "attribute") ||
        kinds.includes("string") ||
        kinds.includes("number"),
    );
  }

  private field(slot: Slot, located: readonly Located[], promised = true): Schema {
    const kinds = this.family.kinds(located);
    // A row always has a position, but like a named property it can hold null.
    if (this.family.full && slot.needed.length > 0 && (!promised || kinds?.includes("null")))
      this.report(
        slot,
        "unguarded-optional",
        `${this.family.path} lets a sender ${!promised ? "omit" : "send null for"} \`${readPath(slot.path)}\`, which this email needs.`,
        "Require a non-null value in schema.json, guard the read with data-if, or supply a fallback in prepare.js.",
        slot.needed,
      );
    const defaulted = slot.reads.filter((read) => read.defaulted === true);
    if (defaulted.length > 0 && kinds?.includes("null") === true)
      this.report(
        slot,
        "unguarded-optional",
        `${this.family.path} says \`${readPath(slot.path)}\` can be null, and a default stands in only for a field that is left out.`,
        "Write ?? where the value is used, which covers both, or take null out of the schema.",
        defaulted,
      );
    const shown = slot.reads.filter((read) => read.use === "text" || read.use === "attribute");
    if (slot.row !== undefined) return this.array(slot, located);
    if (slot.children.size > 0) {
      if (shown.length > 0)
        this.report(
          slot,
          "invalid-binding-type",
          `\`${readPath(slot.path)}\` is an object, and this shows one value.`,
          `Read one of its fields, such as ${readPath(slot.path)}.${[...slot.children.keys()][0]!}.`,
          shown,
        );
      return this.object(slot, located, slot.path.at(-1) !== "*");
    }
    const values = slot.reads.filter((read) => read.use === "value");
    // A condition or a row key asks whether the value is there, not what is in it.
    if (shown.length === 0 && values.length === 0) {
      if (slot.reads.some((read) => read.use === "condition") && kinds?.includes("array"))
        this.report(
          slot,
          "invalid-binding-type",
          `${this.family.path} says \`${readPath(slot.path)}\` is a list, and an empty list still counts as present.`,
          "Send true or false instead.",
        );
      if (kinds === undefined || kinds.includes("object") || kinds.includes("array"))
        return kinds === undefined ? {} : { type: kinds };
    }
    const present = kinds?.filter((kind) => kind !== "null");
    const refused = present?.filter((kind) => kind !== "string" && kind !== "number") ?? [];
    if (shown.length > 0 && (present === undefined || refused.length > 0))
      this.report(
        slot,
        "invalid-binding-type",
        present === undefined
          ? `${this.family.path} gives \`${readPath(slot.path)}\` no type, and this shows it.`
          : `${this.family.path} says \`${readPath(slot.path)}\` can be ${nameKinds(refused)}, and this shows text or a number.`,
        present === undefined
          ? 'Give it "type": "string" or "type": "number".'
          : "Read a field of it, repeat it with data-each, or choose between two elements with data-if.",
        shown,
      );
    if (this.strings.has(readPath(slot.path)) && present?.includes("number") === true)
      this.report(
        slot,
        "invalid-binding-type",
        `${this.family.path} says \`${readPath(slot.path)}\` can be a number, and a code or an id is text: a number loses its leading zeros.`,
        'Give it "type": "string".',
        shown,
      );
    for (const read of values) {
      const { needs } = read;
      if (needs === undefined) continue;
      const incompatible = present?.filter((kind) => !needs.includes(kind));
      if (incompatible === undefined ? !this.family.full : incompatible.length === 0) continue;
      this.report(
        slot,
        "invalid-binding-type",
        incompatible === undefined
          ? `${this.family.path} gives \`${readPath(slot.path)}\` no type, and this needs ${nameKinds(needs)}.`
          : `${this.family.path} says \`${readPath(slot.path)}\` can be ${nameKinds(incompatible)}, and this needs ${nameKinds(needs)}.`,
        "Declare that type, or compute with another field.",
        [read],
      );
    }
    const stated = all(
      located.map((item) => this.whole(item)).filter((item) => Object.keys(item).length > 0),
    );
    // The message always shows it, so nothing else will do.
    const shape =
      slot.needed.length > 0 && kinds?.includes("null") === true
        ? withoutNull(
            stated,
            kinds.filter((kind) => kind !== "null"),
          )
        : stated;
    // A WhatsApp message is approved with words in each place, so a blank one is never meant.
    const blank =
      this.options.channel === "whatsapp" &&
      shown.length > 0 &&
      slot.needed.length > 0 &&
      present?.includes("string") === true;
    return blank && !(typeof shape.minLength === "number" && shape.minLength > 0)
      ? { ...shape, minLength: 1 }
      : shape;
  }
}

/** The schema a delivery of one channel is checked against. */
export const projectSchema = (family: FamilySchema, options: ProjectSchemaOptions): Schema =>
  new Projection(family, options).run();
