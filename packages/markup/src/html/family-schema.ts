import { dereference, encodePointer, initialBaseURI } from "@cfworker/json-schema";

import type { DiagnosticCode } from "../diagnostic-codes";
import { projectDirectory, resolveFromDirectory } from "../email/theme-imports";
import { INPUT_SCHEMA_DIALECT, inputSchema, jsonSchema, type InputSchema } from "../input-schema";
import { isObject } from "../internal/guards";
import { unescapePointer } from "../internal/schema-pointer";
import type { HtmlFindings } from "./findings";
import { jsonSource, parseJson } from "./json";
import type { InputKind } from "./lower";
import type { Kind } from "./schema";
import { literalsOf } from "./schema-values";
import type { TraceSource } from "./trace";

// `schema.json` beside a message is its input contract: JSON Schema 2020-12, with `$ref` to its own
// `$defs` or to other JSON files of the project. This reads one, and answers what it says of a
// field. The examples of a family imply types when it has none.

export type Schema = Readonly<Record<string, unknown>>;
type Pointer = readonly string[];

/** A schema, and the place in a project file that holds it. */
export interface Located {
  readonly schema: unknown;
  readonly file: string;
  readonly at: Pointer;
  /** It is the one shape of a union with `null`, so a value may be null instead. */
  readonly nullable?: true;
}

export const SCHEMA_FILE = "schema.json";

export const ANNOTATIONS: ReadonlySet<string> = new Set([
  "$schema",
  "$defs",
  "$comment",
  "title",
  "description",
  "default",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly",
]);
const MAPS: ReadonlySet<string> = new Set(["properties", "patternProperties", "dependentSchemas"]);
const LISTS: ReadonlySet<string> = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);
const VALUES: ReadonlySet<string> = new Set([
  "additionalProperties",
  "items",
  "contains",
  "not",
  "if",
  "then",
  "else",
  "propertyNames",
]);

/** The definitions a schema applies to the very value it describes, rather than to a part of it. */
const applied = (schema: unknown): readonly string[] => {
  if (!isObject(schema)) return [];
  const { $ref: reference } = schema;
  return [
    ...(typeof reference === "string" ? [reference.replace("#/$defs/", "")] : []),
    ...["allOf", "anyOf", "oneOf"].flatMap((key) => [schema[key]].flat().flatMap(applied)),
    ...["not", "if", "then", "else"].flatMap((key) => applied(schema[key])),
    ...entriesOf(schema.dependentSchemas).flatMap(([, inner]) => applied(inner)),
  ];
};

/** A definition that applies itself to the value it describes, which no value could settle. */
const circular = (definitions: Definitions): string | undefined => {
  const reaches = new Map(
    [...definitions.values()].map((item) => [item.name, applied(item.schema)]),
  );
  return [...reaches.keys()].find((name) => {
    const seen = new Set(reaches.get(name));
    for (const next of seen) for (const further of reaches.get(next) ?? []) seen.add(further);
    return seen.has(name);
  });
};

const step = (value: unknown, part: string): unknown => {
  if (Array.isArray(value))
    return /^\d+$/.test(part) ? (value[Number(part)] as unknown) : undefined;
  return isObject(value) && Object.hasOwn(value, part) ? value[part] : undefined;
};

export const under = (located: Located, ...parts: readonly string[]): Located => ({
  file: located.file,
  schema: parts.reduce(step, located.schema),
  at: [...located.at, ...parts],
});

export const entriesOf = (value: unknown): readonly (readonly [string, unknown])[] =>
  isObject(value) ? Object.entries(value) : [];

const ALL_KINDS: readonly Kind[] = ["string", "number", "boolean", "object", "array", "null"];

const kindOfValue = (value: unknown): Kind => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value === "string"
    ? "string"
    : typeof value === "number"
      ? "number"
      : typeof value === "boolean"
        ? "boolean"
        : "object";
};

const expression = (pattern: unknown): RegExp | undefined => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- The platform reports a malformed expression only by throwing.
  try {
    return typeof pattern === "string" ? new RegExp(pattern, "u") : undefined;
  } catch {
    return undefined;
  }
};

/** The definitions bundled schemas refer to, by where each is written. */
export type Definitions = Map<string, { readonly name: string; readonly schema: unknown }>;

/** A schema document, with the definitions it refers to. */
export const documentOf = (schema: Schema, definitions: Definitions): Schema => ({
  $schema: INPUT_SCHEMA_DIALECT,
  ...schema,
  ...(definitions.size === 0
    ? {}
    : {
        $defs: Object.fromEntries(
          [...definitions.values()]
            .toSorted((a, b) => (a.name < b.name ? -1 : 1))
            .map((item) => [item.name, item.schema]),
        ),
      }),
});

/** What a contract says of one field of an object. */
export interface FieldSchemas {
  /** What it says whatever the object holds besides. */
  readonly always: readonly Located[];
  /** What the branches of its unions say. */
  readonly sometimes: readonly Located[];
  /** Whether every object says something of the field, since each branch of some union does. */
  readonly covered: boolean;
}

/** The input contract of a message family. */
export class FamilySchema {
  private readonly documents = new Map<
    string,
    { readonly source: string; readonly value: unknown }
  >();
  private broken = false;
  private hasFileReferences = false;
  private readonly references = new Map<string, { where: Located; target: Located }>();
  /** The whole contract as one document, or `undefined` when a finding says why it is none. */
  readonly input: InputSchema<unknown> | undefined;

  constructor(
    readonly path: string,
    private readonly text: (path: string) => string | undefined,
    private readonly findings: HtmlFindings,
    readonly full = false,
  ) {
    this.load(path);
    const root = this.root;
    const definitions: Definitions = new Map();
    const { schema, names } = this.bundled(root, definitions, false);
    if (this.broken) return;
    const circle = names.get(circular(definitions) ?? "");
    if (circle !== undefined) {
      this.refuse(
        circle,
        "This schema refers back to itself for the same value.",
        "Refer to it from a field or from `items`, so each step describes a smaller value.",
      );
      return;
    }
    // oxlint-disable-next-line samva/no-try-catch-or-throw -- The converter refuses a schema outside the portable subset by throwing; the finding is placed where the schema says it.
    try {
      // A self-contained sender contract keeps even unused definitions, original pointers and
      // the author's choice to omit $schema. Rewriting any of them changes its validation identity.
      const original = full && !this.hasFileReferences && isObject(root.schema);
      const input = inputSchema(
        jsonSchema<unknown>(original ? root.schema : documentOf(schema, definitions)),
      );
      if (original && this.references.size > 0 && !this.resolvable(input.schema)) return;
      if (full) {
        const kinds = this.kinds([root]);
        if (kinds?.length !== 1 || kinds[0] !== "object") {
          this.refuse(
            root,
            "A full sender schema must require an object as the input.",
            'Set "type": "object" at the root of schema.json.',
          );
          return;
        }
      }
      this.input = input;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error; // oxlint-disable-line samva/no-try-catch-or-throw -- Not a statement about the schema.
      const pointer = /#((?:\/[^\s:]+)*)/.exec(error.message)?.[1] ?? "";
      const parts = pointer.split("/").slice(1);
      const definition = parts[0] === "$defs" ? names.get(parts[1] ?? "") : undefined;
      const where =
        definition === undefined
          ? { ...root, at: parts }
          : { ...definition, at: [...definition.at, ...parts.slice(2)] };
      this.refuse(
        where,
        `${error.message.replace(/ ?(?:at )?#(?:\/[^\s:]*)*/, "").trim()} in ${where.file}.`,
        "Use the JSON Schema keywords the README lists; express a format as a pattern.",
      );
    }
  }

  /** The project files the contract is written in. */
  get files(): readonly string[] {
    return [...this.documents.keys()];
  }

  get root(): Located {
    return { schema: this.documents.get(this.path)?.value ?? {}, file: this.path, at: [] };
  }

  private source(where: Located): TraceSource {
    return jsonSource(
      { file: where.file, source: this.documents.get(where.file)?.source ?? "" },
      where.at,
    );
  }

  /** Report something true of the contract as it stands, where it is written. */
  warn(where: Located, code: DiagnosticCode, message: string, fix: string): void {
    this.findings.add(this.source(where), code, message, fix, { severity: "warning" });
  }

  private refuse(where: Located, message: string, fix: string): void {
    this.broken = true;
    this.findings.add(this.source(where), "invalid-schema", message, fix);
  }

  private load(path: string): unknown {
    const known = this.documents.get(path);
    if (known !== undefined) return known.value;
    const source = this.text(path) ?? "";
    const parsed = parseJson(source);
    const value = "value" in parsed ? parsed.value : undefined;
    this.documents.set(path, { source, value });
    this.broken ||= !isObject(value);
    if ("problem" in parsed)
      this.findings.add(
        { ...jsonSource({ file: path, source }), start: parsed.start },
        "invalid-schema",
        `${path} is not JSON: ${parsed.problem}`,
        "Write one JSON Schema object.",
      );
    else if (!isObject(value))
      this.findings.add(
        jsonSource({ file: path, source }),
        "invalid-schema",
        `${path} holds something other than one JSON object.`,
        "Write one JSON Schema object.",
      );
    return value;
  }

  // ── References ─────────────────────────────────────────────────────────────

  /** The delivery validator indexes schema positions by URI. A pointer can name a JSON value
   * outside those positions, or spell an indexed name another way (for example, %2B for +). */
  private resolvable(schema: Schema): boolean {
    const targets = dereference(schema);
    for (const [reference, { where, target }] of this.references) {
      const url = new URL(reference, initialBaseURI);
      // A reference to "#" names the root URI, without the trailing hash.
      if (reference === "#") url.hash = "";
      if (Object.hasOwn(targets, url.href)) continue;
      const supported = "#/" + target.at.map(encodePointer).join("/");
      this.refuse(
        where,
        `A delivery cannot resolve \`${reference}\` in the preserved schema.`,
        Object.hasOwn(targets, new URL(supported, initialBaseURI).href)
          ? `Write \`${supported}\` as the local reference.`
          : "Refer to a schema such as #/$defs/address.",
      );
      return false;
    }
    return true;
  }

  /** What a `$ref` names, or nothing after a finding. */
  target(from: Located, reference: unknown): Located | undefined {
    const where = under(from, "$ref");
    const fix =
      'Write "#/$defs/address", or "../../schemas/address.json" for a file of the project.';
    if (typeof reference !== "string") return undefined;
    const [name = "", pointer = ""] = reference.split("#");
    let file = from.file;
    if (name !== "") {
      this.hasFileReferences = true;
      const path = /^[a-z][a-z0-9+.-]*:/i.test(name)
        ? undefined
        : resolveFromDirectory(projectDirectory(from.file), name);
      if (path === undefined || !path.endsWith(".json") || this.text(path) === undefined) {
        this.refuse(where, `\`${reference}\` is not a schema of this project.`, fix);
        return undefined;
      }
      file = path;
    }
    if (pointer !== "" && !pointer.startsWith("/")) {
      this.refuse(where, `\`${reference}\` names an anchor, which is not supported.`, fix);
      return undefined;
    }
    const parts = pointer
      .split("/")
      .slice(1)
      .flatMap((part) => unescapePointer(part) ?? []);
    if (parts.length < pointer.split("/").length - 1) {
      this.refuse(where, `\`${reference}\` is not a valid reference.`, fix);
      return undefined;
    }
    const found = under({ schema: this.load(file), file, at: [] }, ...parts);
    if (found.schema === undefined && isObject(this.documents.get(file)?.value))
      this.refuse(where, `\`${reference}\` names nothing in ${file}.`, fix);
    return found.schema === undefined ? undefined : found;
  }

  /** The schemas a value must match all of: this one, what it refers to and its `allOf`. */
  conjuncts(located: readonly Located[]): readonly Located[] {
    const found: Located[] = [];
    const seen = new Set<string>();
    const queue = [...located];
    for (const next of queue) {
      const key = JSON.stringify([next.file, next.at]);
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(next);
      if (!isObject(next.schema)) continue;
      const inherit = (inner: Located): Located =>
        next.nullable === undefined ? inner : { ...inner, nullable: true };
      if (next.schema.$ref !== undefined) {
        const target = this.target(next, next.schema.$ref);
        if (target !== undefined) queue.push(inherit(target));
      }
      const { allOf } = next.schema;
      if (Array.isArray(allOf))
        for (const index of allOf.keys()) queue.push(inherit(under(next, "allOf", String(index))));
      const only = this.nullable(next);
      if (only !== undefined) queue.push({ ...only, nullable: true });
    }
    return found;
  }

  /** The other branch of a union with `null`, which is one shape that may be absent. */
  nullable(located: Located): Located | undefined {
    for (const keyword of ["anyOf", "oneOf"]) {
      const branches = step(located.schema, keyword);
      if (!Array.isArray(branches)) continue;
      const others = [...branches.keys()].filter(
        (index) =>
          step(branches[index], "type") !== "null" && step(branches[index], "const") !== null,
      );
      if (others.length === 1 && branches.length > 1)
        return under(located, keyword, String(others[0]));
    }
    return undefined;
  }

  /** What a schema that only refers to another one refers to. */
  private referred(located: Located): Located {
    const seen = new Set<unknown>();
    let next = located;
    while (isObject(next.schema) && next.schema.$ref !== undefined && !seen.has(next.schema)) {
      seen.add(next.schema);
      const others = Object.keys(next.schema).filter(
        (key) => key !== "$ref" && !ANNOTATIONS.has(key),
      );
      const target = others.length > 0 ? undefined : this.target(next, next.schema.$ref);
      if (target === undefined) break;
      next = target;
    }
    return next;
  }

  /**
   * A schema that needs no other file: what it refers to is added to `definitions`, which the
   * document that holds it carries as `$defs`.
   */
  bundled(
    located: Located,
    definitions: Definitions,
    stripped = true,
  ): { readonly schema: Schema; readonly names: ReadonlyMap<string, Located> } {
    const names = new Map<string, Located>();
    const define = (target: Located): string => {
      const key = JSON.stringify([target.file, target.at]);
      const known = definitions.get(key);
      if (known !== undefined) return known.name;
      const wanted = (target.at.at(-1) ?? target.file.replace(/^.*\/|\.json$/g, "")).replace(
        /[^\w-]/g,
        "_",
      );
      const taken = new Set([...definitions.values()].map((item) => item.name));
      let name = wanted;
      for (let count = 2; taken.has(name); count += 1) name = `${wanted}_${count}`;
      names.set(name, target);
      definitions.set(key, { name, schema: {} });
      definitions.set(key, { name, schema: visit(target) });
      return name;
    };
    const visit = (next: Located): unknown => {
      if (!isObject(next.schema)) return next.schema;
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(next.schema)) {
        // A full document can publish an unused definition too. Check its references before
        // retaining the source document, even when no property leads to it.
        if (key === "$defs" && this.full && !stripped)
          for (const [name] of entriesOf(value)) visit(under(next, key, name));
        if (key === "$defs" || key === "$schema" || (stripped && ANNOTATIONS.has(key))) continue;
        const patterns =
          key === "pattern" ? [value] : key === "patternProperties" ? Object.keys(value ?? {}) : [];
        for (const pattern of patterns)
          if (expression(pattern) === undefined)
            this.refuse(
              under(next, key),
              `${JSON.stringify(pattern)} is not a regular expression.`,
              "Write a JavaScript regular expression, without slashes.",
            );
        if (key === "$ref") {
          const target = this.target(next, value);
          if (target !== undefined && typeof value === "string") {
            if (this.full && !stripped)
              this.references.set(value, { where: under(next, key), target });
            result.$ref = `#/$defs/${define(target)}`;
          }
        } else if (MAPS.has(key))
          result[key] = isObject(value)
            ? Object.fromEntries(
                Object.keys(value).map((name) => [name, visit(under(next, key, name))]),
              )
            : value;
        else if (LISTS.has(key))
          result[key] = Array.isArray(value)
            ? value.map((_, index) => visit(under(next, key, String(index))))
            : value;
        else if (VALUES.has(key)) result[key] = visit(under(next, key));
        else result[key] = value;
      }
      return result;
    };
    const schema = visit(stripped ? this.referred(located) : located);
    return { schema: isObject(schema) ? schema : {}, names };
  }

  // ── Reading ────────────────────────────────────────────────────────────────

  /** The kinds of value a schema lets through, or `undefined` when it does not say. */
  kinds(located: readonly Located[], depth = 0): readonly Kind[] | undefined {
    let known: readonly Kind[] | undefined;
    const narrow = (stated: readonly Kind[], nullable?: true): void => {
      known = (known ?? ALL_KINDS).filter(
        (kind) => stated.includes(kind) || (kind === "null" && nullable === true),
      );
    };
    if (depth > 8) return undefined;
    for (const { schema, ...where } of this.conjuncts(located)) {
      if (!isObject(schema)) continue;
      const types = [schema.type].flat().filter((type) => typeof type === "string");
      if (types.length > 0)
        narrow(
          ALL_KINDS.filter(
            (kind) => types.includes(kind) || (kind === "number" && types.includes("integer")),
          ),
          where.nullable,
        );
      if (Array.isArray(schema.enum)) narrow(schema.enum.map(kindOfValue), where.nullable);
      if (Object.hasOwn(schema, "const")) narrow([kindOfValue(schema.const)], where.nullable);
      for (const keyword of ["anyOf", "oneOf"]) {
        const branches = schema[keyword];
        if (!Array.isArray(branches)) continue;
        const each = [...branches.keys()].map((index) =>
          this.kinds([under({ schema, ...where }, keyword, String(index))], depth + 1),
        );
        if (!each.includes(undefined))
          narrow(
            each.flatMap((kinds) => kinds ?? []),
            where.nullable,
          );
      }
    }
    return known;
  }

  /** What a schema says of one field, and what each branch of its unions says of it. */
  field(located: readonly Located[], name: string, seen: Set<unknown> = new Set()): FieldSchemas {
    const always: Located[] = [];
    const sometimes: Located[] = [];
    let covered = false;
    const states = (inner: FieldSchemas): boolean => inner.always.length > 0 || inner.covered;
    for (const next of this.conjuncts(located)) {
      const { schema } = next;
      // A union can refer to itself; a branch already read says nothing new.
      if (!isObject(schema) || seen.has(schema)) continue;
      seen.add(schema);
      const own = under(next, "properties", name);
      const matching = entriesOf(schema.patternProperties)
        .filter(([pattern]) => expression(pattern)?.test(name) === true)
        .map(([pattern]) => under(next, "patternProperties", pattern));
      const stated = [...(own.schema === undefined ? [] : [own]), ...matching];
      always.push(...stated);
      if (stated.length === 0 && isObject(schema.additionalProperties))
        always.push(under(next, "additionalProperties"));
      if (stated.length === 0 && schema.additionalProperties === false) covered = true;
      const single = this.nullable(next);
      for (const keyword of ["anyOf", "oneOf"]) {
        const branches = schema[keyword];
        if (!Array.isArray(branches) || single?.at.at(-2) === keyword) continue;
        const silent = [...branches.keys()].filter((index) => {
          const branch = under(next, keyword, String(index));
          const inner = this.field([branch], name, seen);
          sometimes.push(...inner.always, ...inner.sometimes);
          return !states(inner) && this.kinds([branch])?.includes("object") !== false;
        });
        if (silent.length === 0) covered = true;
      }
      const ways = ["then", "else"].map((keyword) => {
        if (schema[keyword] === undefined) return false;
        const inner = this.field([under(next, keyword)], name, seen);
        sometimes.push(...inner.always, ...inner.sometimes);
        return states(inner);
      });
      if (schema.if !== undefined && !ways.includes(false)) covered = true;
      for (const [key] of entriesOf(schema.dependentSchemas)) {
        const inner = this.field([under(next, "dependentSchemas", key)], name, seen);
        sometimes.push(...inner.always, ...inner.sometimes);
      }
    }
    return { always, sometimes, covered };
  }

  /** Projection takes direct requirements. Full contracts can also guarantee a field in every branch. */
  requires(facets: readonly Located[], name: string): boolean {
    const known = new Map<unknown, boolean>();
    const required = (item: Located): boolean => {
      const { schema } = item;
      if (!isObject(schema)) return false;
      if (Array.isArray(schema.required) && schema.required.includes(name)) return true;
      if (!this.full) return false;
      const found = known.get(schema);
      if (found !== undefined) return found;
      known.set(schema, false);
      const branch = (...at: string[]) => this.conjuncts([under(item, ...at)]).some(required);
      const promised =
        ["anyOf", "oneOf"].some((keyword) => {
          const choices = schema[keyword];
          return (
            Array.isArray(choices) && choices.every((_, index) => branch(keyword, String(index)))
          );
        }) ||
        (schema.if !== undefined && branch("then") && branch("else"));
      known.set(schema, promised);
      return promised;
    };
    return facets.some(required);
  }

  /** Every field name a schema states, for a suggestion. */
  names(located: readonly Located[], depth = 0): readonly string[] {
    if (depth > 4) return [];
    return this.conjuncts(located).flatMap((next) => {
      if (!isObject(next.schema)) return [];
      const branches = ["anyOf", "oneOf"].flatMap((keyword) => {
        const value = step(next.schema, keyword);
        return Array.isArray(value)
          ? [...value.keys()].map((index) => under(next, keyword, String(index)))
          : [];
      });
      return [
        ...entriesOf(next.schema.properties).map(([name]) => name),
        ...(branches.length === 0 ? [] : this.names(branches, depth + 1)),
      ];
    });
  }

  /**
   * Every name a schema gives a field of an object, or `undefined` when it also describes fields it
   * does not name.
   */
  declared(
    located: readonly Located[],
    seen: Set<unknown> = new Set(),
  ): ReadonlySet<string> | undefined {
    const names = new Set<string>();
    for (const next of this.conjuncts(located)) {
      const { schema } = next;
      if (!isObject(schema) || seen.has(schema)) continue;
      seen.add(schema);
      if (entriesOf(schema.patternProperties).length > 0 || isObject(schema.additionalProperties))
        return undefined;
      const inner = [
        ...["anyOf", "oneOf"].flatMap((keyword) => {
          const branches = schema[keyword];
          return Array.isArray(branches)
            ? [...branches.keys()].map((index) => under(next, keyword, String(index)))
            : [];
        }),
        ...["not", "if", "then", "else"].map((keyword) => under(next, keyword)),
        ...entriesOf(schema.dependentSchemas).map(([name]) =>
          under(next, "dependentSchemas", name),
        ),
      ].map((item) => this.declared([item], seen));
      for (const [name] of [...entriesOf(schema.properties), ...entriesOf(schema.dependentSchemas)])
        names.add(name);
      for (const name of [schema.required].flat()) if (typeof name === "string") names.add(name);
      for (const found of inner) {
        if (found === undefined) return undefined;
        for (const name of found) names.add(name);
      }
    }
    return names;
  }

  /** Whether an object holds nothing but the fields a schema names. */
  closed(located: readonly Located[]): boolean {
    return this.conjuncts(located).some(
      ({ schema }) => isObject(schema) && schema.additionalProperties === false,
    );
  }

  /**
   * What a schema says of the rows of a list: once when it says the same of every row, and otherwise
   * for each position it describes and then for the rows after those. A position it lets nothing into
   * ends the list there, as `"items": false` does after a tuple.
   */
  rows(located: readonly Located[]): {
    readonly rows: readonly (readonly Located[])[];
    readonly most?: number;
  } {
    const lists = this.conjuncts(located).filter(({ schema }) => isObject(schema));
    const prefix = (next: Located): number => {
      const written = step(next.schema, "prefixItems");
      return Array.isArray(written) ? written.length : 0;
    };
    const rows = Array.from({ length: Math.max(0, ...lists.map(prefix)) + 1 }, (_, index) =>
      lists.flatMap((next) => {
        const row =
          index < prefix(next) ? under(next, "prefixItems", String(index)) : under(next, "items");
        return row.schema === undefined ? [] : [row];
      }),
    );
    const end = rows.findIndex((row) => row.some(({ schema }) => schema === false));
    // A tuple without items can still have more rows. Projection supplies their type, but a
    // preserved contract must check the untyped tail unless a length limit excludes it.
    if (this.full && end < 0 && rows.length > 1 && rows.at(-1)?.length === 0) {
      const bounded = lists.some(({ schema }) => {
        const limit = step(schema, "maxItems");
        return typeof limit === "number" && limit < rows.length;
      });
      if (!bounded) return { rows };
    }
    return {
      rows: (end < 0 ? rows : rows.slice(0, end)).filter((row) => row.length > 0),
      ...(end < 0 ? {} : { most: end }),
    };
  }

  private atPath(path: readonly string[], certain: boolean): readonly Located[] {
    let located: readonly Located[] = [this.root];
    for (const segment of path) {
      if (segment === "*") {
        const { rows } = this.rows(located);
        if (certain && rows.length !== 1) return [];
        located = rows[0] ?? [];
        continue;
      }
      const { always, sometimes } = this.field(located, segment);
      located = certain || always.length > 0 ? always : sometimes.slice(0, 1);
    }
    return located;
  }

  /** A finite set stated directly or through a reference. A single union arm proves nothing. */
  choices(path: readonly string[]): readonly unknown[] | undefined {
    return this.conjuncts(this.atPath(path, true))
      .map(({ schema }) => literalsOf(schema))
      .find((values) => values !== undefined);
  }

  /** The type the contract gives a field, for a preparation that computes with it. */
  readonly kindOf = (path: readonly string[]): InputKind | undefined => {
    const located = this.atPath(path, false);
    return located.length === 0
      ? undefined
      : this.kinds(located)?.find((kind): kind is InputKind => kind !== "null");
  };
}
