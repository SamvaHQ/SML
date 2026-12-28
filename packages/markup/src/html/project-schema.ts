import type { Channel } from "../compiled-template";
import { isObject } from "../internal/guards";
import { didYouMean } from "../sml/suggest";
import {
  documentOf,
  entriesOf,
  type Definitions,
  type FamilySchema,
  type Located,
  type Schema,
} from "./family-schema";
import type { HtmlFindings } from "./findings";
import type { InputRead } from "./lower";
import { KIND_NAMES, planReads, readPath, readsBelow, type Kind, type Slot } from "./schema";

// Each channel of a family asks a delivery only for what it reads. Its schema keeps the family's
// constraints on those fields and requires a field it always shows, so a change to a field only the
// email reads leaves the contract of the WhatsApp message and the SMS as it was.

export interface ProjectSchemaOptions {
  readonly channel: Channel;
  readonly reads: readonly InputRead[];
  readonly findings: HtmlFindings;
  /** Fields that hold a code or an id: `items.*.sku`. */
  readonly strings?: readonly string[] | undefined;
}

/** Keywords that relate fields to each other. One that names a read field is kept whole. */
const RELATIONS = [["anyOf"], ["oneOf"], ["not"], ["if", "then", "else"], ["dependentSchemas"]];
const ARRAY_LIMITS = ["minItems", "maxItems", "uniqueItems"] as const;

const nameKinds = (kinds: readonly Kind[]): string =>
  kinds.map((kind) => KIND_NAMES[kind]).join(" or ");

/** Whether a schema says something of one of these fields of the object it describes. */
const mentions = (schema: unknown, names: ReadonlySet<string>): boolean => {
  if (Array.isArray(schema)) return schema.some((item) => mentions(item, names));
  if (!isObject(schema)) return false;
  return Object.entries(schema).some(([key, value]) => {
    if (key === "properties" || key === "dependentSchemas")
      return entriesOf(value).some(
        ([name, inner]) =>
          names.has(name) || (key === "dependentSchemas" && mentions(inner, names)),
      );
    if (key === "required")
      return (
        Array.isArray(value) && value.some((name) => typeof name === "string" && names.has(name))
      );
    // A reference is followed by whoever asks; keeping the relation is the safe answer.
    if (key === "$ref" || key === "patternProperties" || key === "propertyNames") return true;
    return ["allOf", "anyOf", "oneOf", "not", "if", "then", "else"].includes(key)
      ? mentions(value, names)
      : false;
  });
};

const all = (schemas: readonly Schema[]): Schema => {
  const stated = schemas.filter((schema) => Object.keys(schema).length > 0);
  return stated.length === 0 ? {} : stated.length === 1 ? stated[0]! : { allOf: stated };
};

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

  constructor(
    private readonly family: FamilySchema,
    private readonly options: ProjectSchemaOptions,
  ) {
    this.strings = new Set(options.strings);
  }

  run(): Schema {
    const root = this.object(planReads(this.options.reads), [this.family.root], false);
    return documentOf(root, this.definitions);
  }

  private report(
    slot: Slot,
    code: "unknown-field" | "invalid-binding-type",
    message: string,
    fix: string,
    reads: readonly InputRead[] = slot.reads.length > 0 ? slot.reads : readsBelow(slot).slice(0, 1),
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

  /** Refuse a field whose declared kinds leave out the one the message uses it as. */
  private expects(slot: Slot, located: readonly Located[], kind: "object" | "array"): boolean {
    const kinds = this.family.kinds(located);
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
    const names = new Set(slot.children.keys());
    const properties: Record<string, Schema> = {};
    const required: string[] = [];
    for (const [name, child] of [...slot.children].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
      const { always, sometimes } = this.family.field(located, name);
      const candidates = always.length > 0 ? [always] : sometimes.map((item) => [item]);
      if (candidates.length === 0) {
        this.unknown(child, located);
        continue;
      }
      if (
        child.needed.length > 0 ||
        facets.some(({ schema }) => {
          const listed = isObject(schema) ? schema.required : undefined;
          return Array.isArray(listed) && listed.includes(name);
        })
      )
        required.push(name);
      // A field of some branches of a union is what the branches that can be shown say it is.
      const fits =
        candidates.length === 1
          ? candidates
          : candidates.filter((item) => this.fits(child, this.family.kinds(item)));
      const shapes = (fits.length > 0 ? fits : candidates.slice(0, 1)).map((item) =>
        this.field(child, item),
      );
      const distinct = [...new Map(shapes.map((shape) => [JSON.stringify(shape), shape])).values()];
      properties[name] = distinct.length === 1 ? distinct[0]! : { anyOf: distinct };
    }
    const relations = facets.flatMap((facet): Schema[] => {
      const { schema } = facet;
      if (!isObject(schema)) return [];
      const single = this.family.nullable(facet);
      return RELATIONS.flatMap((keywords): Schema[] => {
        const stated = keywords.filter((keyword) => schema[keyword] !== undefined);
        if (stated.length === 0 || single?.at.at(-2) === keywords[0]) return [];
        if (!stated.some((keyword) => mentions(schema[keyword], names))) return [];
        const kept = Object.fromEntries(stated.map((keyword) => [keyword, schema[keyword]]));
        return [this.whole({ ...facet, schema: kept })];
      });
    });
    return {
      ...this.type(located, "object", !optional || slot.needed.length > 0),
      properties,
      ...(required.length === 0 ? {} : { required }),
      ...(relations.length === 0 ? {} : { allOf: relations }),
    };
  }

  private array(slot: Slot, located: readonly Located[]): Schema {
    if (!this.expects(slot, located, "array")) return {};
    const facets = this.family.conjuncts(located);
    const row = slot.row!;
    const items = this.family.items(located);
    const limits: Record<string, unknown> = {};
    for (const { schema } of facets) {
      if (!isObject(schema)) continue;
      for (const keyword of ARRAY_LIMITS) {
        const value = schema[keyword];
        const known = limits[keyword];
        if (value === undefined) continue;
        limits[keyword] =
          typeof value === "number" && typeof known === "number"
            ? keyword === "minItems"
              ? Math.max(value, known)
              : Math.min(value, known)
            : value;
      }
    }
    const kept = facets.flatMap((facet): Schema[] =>
      isObject(facet.schema) &&
      (facet.schema.contains !== undefined || facet.schema.prefixItems !== undefined)
        ? [
            this.whole({
              ...facet,
              schema: Object.fromEntries(
                Object.entries(facet.schema).filter(([key]) =>
                  ["contains", "prefixItems"].includes(key),
                ),
              ),
            }),
          ]
        : [],
    );
    const reads = row.children.size > 0 || row.row !== undefined || row.reads.length > 0;
    if (reads && items.length === 0)
      this.report(
        slot,
        "unknown-field",
        `${this.family.path} does not say what \`${readPath(slot.path)}\` holds.`,
        "Give the list an `items` schema.",
      );
    return {
      ...this.type(located, "array", slot.needed.length > 0),
      ...limits,
      items: reads && items.length > 0 ? this.field(row, items, true) : {},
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

  private field(slot: Slot, located: readonly Located[], row = false): Schema {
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
      return this.object(slot, located, !row);
    }
    const kinds = this.family.kinds(located);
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
      if (
        needs === undefined ||
        present === undefined ||
        present.every((kind) => needs.includes(kind))
      )
        continue;
      this.report(
        slot,
        "invalid-binding-type",
        `${this.family.path} says \`${readPath(slot.path)}\` can be ${nameKinds(present.filter((kind) => !needs.includes(kind)))}, and this needs ${nameKinds(needs)}.`,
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
    // Meta refuses a send whose parameter is blank.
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
