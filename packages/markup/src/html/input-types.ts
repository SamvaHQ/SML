import { isObject } from "../internal/guards";

// Writes the TypeScript a sender's code checks its input against, from the portable JSON Schema a
// template publishes. A schema is data from outside: a name becomes an identifier of ASCII letters
// and digits, a string becomes a string literal, and prose stays inside its comment.
//
// TypeScript states less than JSON Schema does. What it cannot state is written in the JSDoc of the
// place it constrains.

/** A node of a type expression, and whether it needs parentheses inside another. */
interface Expression {
  readonly text: string;
  readonly rank: "atom" | "intersection" | "union";
}

const atom = (text: string): Expression => ({ text, rank: "atom" });
const UNKNOWN = atom("unknown");
const NEVER = atom("never");

const union = (members: readonly Expression[]): Expression => {
  if (members.some((member) => member.text === "unknown")) return UNKNOWN;
  const kept = [
    ...new Map(
      members.filter((member) => member.text !== "never").map((member) => [member.text, member]),
    ).values(),
  ];
  if (kept.length <= 1) return kept[0] ?? NEVER;
  return { text: kept.map((member) => member.text).join(" | "), rank: "union" };
};

const intersection = (members: readonly Expression[]): Expression => {
  if (members.some((member) => member.text === "never")) return NEVER;
  const kept = [
    ...new Map(
      members.filter((member) => member.text !== "unknown").map((member) => [member.text, member]),
    ).values(),
  ];
  if (kept.length <= 1) return kept[0] ?? UNKNOWN;
  return {
    text: kept
      .map((member) => (member.rank === "union" ? `(${member.text})` : member.text))
      .join(" & "),
    rank: "intersection",
  };
};

/** A schema nested deeper than this reads as `unknown`. */
const MAX_DEPTH = 64;

/** A field of a JSON object, or `undefined` for anything else. */
export const own = (value: unknown, key: string): unknown =>
  isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;

const entries = (value: unknown): readonly (readonly [string, unknown])[] =>
  isObject(value) ? Object.entries(value) : [];

/** A JSON array, or an empty one for anything else. */
export const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The order that is the same in every language. */
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The value a local JSON Pointer reference (`#`, `#/$defs/x`) names, or `undefined`. */
export const resolvePointer = (root: unknown, reference: string): unknown => {
  if (reference === "#") return root;
  if (!reference.startsWith("#/")) return undefined;
  let value = root;
  for (const segment of reference.slice(2).split("/")) {
    const key = segment.replaceAll("~1", "/").replaceAll("~0", "~");
    value = Array.isArray(value)
      ? /^(0|[1-9][0-9]*)$/.test(key)
        ? value[Number(key)]
        : undefined
      : own(value, key);
    if (value === undefined) return undefined;
  }
  return value;
};

const quoted = (value: string): string =>
  JSON.stringify(value).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");

const propertyKey = (name: string): string =>
  /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : quoted(name);

const pascal = (value: string): string =>
  value
    .split(/[^A-Za-z0-9]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");

const rootName = (name: string): string => {
  const base = pascal(name) || "Template";
  return `${/^[0-9]/.test(base) ? "T" : ""}${base}Input`;
};

const kindOf = (value: unknown): string =>
  value === null ? "null" : Array.isArray(value) ? "array" : typeof value;

const literalType = (value: unknown, depth = 0): Expression => {
  if (value === null || typeof value === "boolean") return atom(String(value));
  if (typeof value === "string") return atom(quoted(value));
  if (typeof value === "number")
    return atom(Number.isFinite(value) ? JSON.stringify(value) : "number");
  if (depth > MAX_DEPTH) return UNKNOWN;
  if (Array.isArray(value))
    return atom(`[${value.map((item) => literalType(item, depth + 1).text).join(", ")}]`);
  if (!isObject(value)) return UNKNOWN;
  const fields = Object.keys(value)
    .toSorted(byCodeUnit)
    .map((key) => `${propertyKey(key)}: ${literalType(value[key], depth + 1).text}`);
  return atom(fields.length === 0 ? "{ [key: string]: never }" : `{ ${fields.join("; ")} }`);
};

/** The values `const` and `enum` allow, or `undefined` when the schema names none. */
const literalsOf = (schema: unknown): readonly unknown[] | undefined => {
  if (!isObject(schema)) return undefined;
  const { enum: listed } = schema;
  if (!Object.hasOwn(schema, "const")) return Array.isArray(listed) ? listed : undefined;
  const only = schema.const;
  return !Array.isArray(listed) ||
    listed.some((item) => JSON.stringify(item) === JSON.stringify(only))
    ? [only]
    : [];
};

const declaredTypes = (schema: unknown): readonly string[] | undefined => {
  const type = own(schema, "type");
  if (type === undefined) return undefined;
  return [type].flat().filter((item): item is string => typeof item === "string");
};

const OBJECT_KEYWORDS = ["properties", "required", "additionalProperties", "patternProperties"];
const has = (schema: unknown, keywords: readonly string[]): boolean =>
  keywords.some((keyword) => own(schema, keyword) !== undefined);

/** Whether a member of a composition is itself written as an object. */
const objectShaped = (schema: unknown): boolean =>
  has(schema, ["$ref", ...OBJECT_KEYWORDS]) || (declaredTypes(schema)?.includes("object") ?? false);

/** Keywords the type expresses, or that say nothing about a value. */
const EXPRESSED: ReadonlySet<string> = new Set([
  "$schema",
  "$id",
  "$anchor",
  "$defs",
  "definitions",
  "$ref",
  "$comment",
  "title",
  "description",
  "default",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly",
  "type",
  "enum",
  "const",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "prefixItems",
  "anyOf",
  "allOf",
]);

/** Keywords written in JSDoc, in the order they are written. */
const NOTED = [
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "minimum",
  "exclusiveMinimum",
  "maximum",
  "exclusiveMaximum",
  "multipleOf",
  "minItems",
  "maxItems",
  "uniqueItems",
  "contains",
  "minProperties",
  "maxProperties",
  "propertyNames",
  "dependentSchemas",
  "not",
];

const shortJson = (value: unknown): string => {
  const text = JSON.stringify(value) ?? "";
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
};

/** What a schema requires of a value and its type does not say. */
const notes = (schema: unknown, root: unknown, prefix = "", depth = 0): readonly string[] => {
  if (!isObject(schema) || depth > MAX_DEPTH) return [];
  const found: string[] = [];
  const add = (text: string) => found.push(`${prefix}${text}`);
  const nested = (value: unknown, label: string) =>
    found.push(...notes(value, root, `${prefix}${label}`, depth + 1));
  const { $ref: reference } = schema;
  if (typeof reference === "string" && resolvePointer(root, reference) === undefined)
    add(`$ref ${shortJson(reference)} does not resolve`);
  if (declaredTypes(schema)?.includes("integer")) add("integer");
  for (const keyword of NOTED)
    if (Object.hasOwn(schema, keyword)) add(`${keyword} ${shortJson(schema[keyword])}`);
  const conditional = ["if", "then", "else"].filter((keyword) => Object.hasOwn(schema, keyword));
  if (conditional.length > 0)
    add(conditional.map((keyword) => `${keyword} ${shortJson(schema[keyword])}`).join(" "));
  const patterns = entries(schema.patternProperties).map(([pattern]) => pattern);
  if (patterns.length > 0)
    add(`patternProperties ${patterns.toSorted(byCodeUnit).map(quoted).join(", ")}`);
  if (Object.hasOwn(schema, "oneOf")) add("oneOf: exactly one alternative applies");
  const handled = new Set([...NOTED, "if", "then", "else", "patternProperties", "oneOf"]);
  for (const key of Object.keys(schema).toSorted(byCodeUnit))
    if (!EXPRESSED.has(key) && !handled.has(key)) add(`${key} ${shortJson(schema[key])}`);
  nested(schema.items, "items: ");
  for (const [index, item] of list(schema.prefixItems).entries()) nested(item, `item ${index}: `);
  nested(schema.additionalProperties, "other keys: ");
  for (const keyword of ["anyOf", "oneOf", "allOf"])
    for (const member of list(schema[keyword])) nested(member, "");
  return [...new Set(found)];
};

/** A JSDoc block at an indent, or nothing. No line can end the comment early. */
const comment = (lines: readonly string[], indent: string): string => {
  const safe = lines.map((line) => line.replaceAll("*/", "*\\/").replaceAll("@ts-", "@ ts-"));
  if (safe.length === 0) return "";
  if (safe.length === 1) return `${indent}/** ${safe[0]!} */\n`;
  const body = safe.map((line) => `${indent} *${line === "" ? "" : ` ${line}`}\n`).join("");
  return `${indent}/**\n${body}${indent} */\n`;
};

const documented = (schema: unknown, root: unknown, description?: string): readonly string[] => {
  const written = description ?? own(schema, "description");
  return [
    ...(typeof written === "string" && written !== ""
      ? written.split(/\r\n|[\r\n\u2028\u2029]/)
      : []),
    ...notes(schema, root),
  ];
};

/** The references a schema makes outside any object or array, where an alias cannot name itself. */
const bareReferences = (schema: unknown, depth = 0): readonly string[] => {
  if (!isObject(schema) || depth > MAX_DEPTH) return [];
  return [
    ...(typeof schema.$ref === "string" ? [schema.$ref] : []),
    ...["anyOf", "oneOf", "allOf"].flatMap((keyword) =>
      list(schema[keyword]).flatMap((member) => bareReferences(member, depth + 1)),
    ),
  ];
};

const circles = (root: unknown, from: string, to: string): boolean => {
  const seen = new Set([from]);
  // The set grows while it is walked, so every reference reached is followed once.
  for (const reference of seen) {
    if (reference === to) return true;
    for (const next of bareReferences(resolvePointer(root, reference))) seen.add(next);
  }
  return false;
};

/** The declarations of one schema: the root alias, then one for each place a `$ref` names. */
const declarationsOf = (
  root: unknown,
  name: string,
  description: string | undefined,
  claim: (base: string) => string,
): readonly string[] => {
  const aliases = new Map<string, string>([["#", name]]);

  const referenced = (reference: string, owner: string | undefined): Expression => {
    if (resolvePointer(root, reference) === undefined) return UNKNOWN;
    // `type A = B | null` with `type B = A` is an error, and no value is described by it.
    if (owner !== undefined && circles(root, reference, owner)) return UNKNOWN;
    let alias = aliases.get(reference);
    if (alias === undefined) {
      const segments = reference
        .slice(2)
        .split("/")
        .filter((segment) => segment !== "$defs" && segment !== "definitions");
      alias = claim(`${name}${pascal(segments.join("-"))}`);
      aliases.set(reference, alias);
    }
    return atom(alias);
  };

  /** `owner` is the alias being written while nothing wraps the position, else `undefined`. */
  const typeOf = (
    schema: unknown,
    indent: string,
    depth: number,
    owner: string | undefined,
  ): Expression => {
    if (schema === false) return NEVER;
    if (!isObject(schema) || depth > MAX_DEPTH) return UNKNOWN;
    const members = (keyword: string) =>
      list(schema[keyword]).map((member) => typeOf(member, indent, depth + 1, owner));
    const composed: Expression[] = [];
    if (typeof schema.$ref === "string") composed.push(referenced(schema.$ref, owner));
    for (const keyword of ["anyOf", "oneOf"])
      if (list(schema[keyword]).length > 0) composed.push(union(members(keyword)));
    composed.push(...members("allOf"));

    const types = declaredTypes(schema);
    const literals = literalsOf(schema);
    if (literals !== undefined) {
      const allowed = literals.filter((value) => {
        const kind = kindOf(value);
        return (
          types === undefined ||
          types.includes(kind) ||
          (kind === "number" && Number.isInteger(value) && types.includes("integer"))
        );
      });
      return intersection([union(allowed.map((value) => literalType(value))), ...composed]);
    }
    const kinds = types ?? [
      ...(has(schema, OBJECT_KEYWORDS) ? ["object"] : []),
      ...(has(schema, ["items", "prefixItems"]) ? ["array"] : []),
    ];
    // "Any object" adds nothing to members that are already objects, and would loosen them.
    const redundant =
      composed.length > 0 &&
      kinds.length === 1 &&
      kinds[0] === "object" &&
      !has(schema, OBJECT_KEYWORDS) &&
      [schema, ...["anyOf", "oneOf", "allOf"].flatMap((keyword) => list(schema[keyword]))].every(
        (member) => member === schema || objectShaped(member),
      );
    if (kinds.length === 0 || redundant) return intersection(composed);
    const base = union(
      kinds.map((kind) => {
        switch (kind) {
          case "string":
          case "boolean":
          case "null":
            return atom(kind);
          case "number":
          case "integer":
            return atom("number");
          case "object":
            return objectType(schema, indent, depth);
          case "array":
            return arrayType(schema, indent, depth);
          default:
            return UNKNOWN;
        }
      }),
    );
    return intersection([base, ...composed]);
  };

  const objectType = (
    schema: Readonly<Record<PropertyKey, unknown>>,
    indent: string,
    depth: number,
  ): Expression => {
    const inner = `${indent}  `;
    const properties = new Map(entries(schema.properties));
    const required = new Set(
      list(schema.required).filter((item): item is string => typeof item === "string"),
    );
    const patterns = entries(schema.patternProperties).map(([, value]) => value);
    const additional = schema.additionalProperties;
    const names = [...new Set([...properties.keys(), ...required])].toSorted(byCodeUnit);
    const fieldTypes: Expression[] = [];
    const lines = names.map((field) => {
      const value = properties.has(field)
        ? properties.get(field)
        : patterns.length === 0
          ? (additional ?? true)
          : true;
      const type = typeOf(value, inner, depth + 1, undefined);
      fieldTypes.push(type);
      const optional = required.has(field) ? "" : "?";
      return `${comment(documented(value, root), inner)}${inner}${propertyKey(field)}${optional}: ${type.text};`;
    });

    const open = patterns.length > 0 || (additional !== undefined && additional !== false);
    if (open) {
      const others = union(
        [...patterns, additional ?? true]
          .filter((value) => value !== false)
          .map((value) => typeOf(value, inner, depth + 1, undefined)),
      );
      // TypeScript holds every named field to the index signature, so it has to admit them too.
      const absent = names.some((field) => !required.has(field)) ? [atom("undefined")] : [];
      const index = union([others, ...fieldTypes, ...absent]);
      lines.push(`${inner}[key: string]: ${index.text};`);
    }
    if (lines.length === 0)
      return atom(additional === false ? "{ [key: string]: never }" : "{ [key: string]: unknown }");
    return atom(`{\n${lines.join("\n")}\n${indent}}`);
  };

  const arrayType = (
    schema: Readonly<Record<PropertyKey, unknown>>,
    indent: string,
    depth: number,
  ): Expression => {
    const prefix = list(schema.prefixItems);
    const { items, minItems } = schema;
    const item = (value: unknown) => typeOf(value, indent, depth + 1, undefined);
    if (prefix.length === 0)
      return atom(items === false ? "[]" : `Array<${item(items ?? true).text}>`);
    const least = typeof minItems === "number" ? minItems : 0;
    const elements = prefix.map((value, index) => {
      const type = item(value);
      if (index < least) return type.text;
      return type.rank === "atom" ? `${type.text}?` : `(${type.text})?`;
    });
    if (items !== false) elements.push(`...Array<${item(items ?? true).text}>`);
    return atom(`[${elements.join(", ")}]`);
  };

  const declarations: string[] = [];
  // The map grows while it is walked: writing one alias names the ones it refers to.
  for (const [reference, alias] of aliases) {
    const schema = resolvePointer(root, reference);
    const doc = comment(documented(schema, root, reference === "#" ? description : undefined), "");
    declarations.push(`${doc}export type ${alias} = ${typeOf(schema, "", 0, reference).text};`);
  }
  return declarations;
};

/**
 * One TypeScript declaration module with the input type of each template: `shipped-email` is
 * `ShippedEmailInput`. The same inputs give the same text, in name order.
 */
export const inputTypes = (
  inputs: readonly {
    readonly name: string;
    readonly schema: unknown;
    readonly description?: string;
  }[],
): string => {
  const taken = new Set<string>();
  const claim = (base: string): string => {
    let name = base;
    for (let count = 2; taken.has(name); count += 1) name = `${base}${count}`;
    taken.add(name);
    return name;
  };
  // Every template is named before any helper, so a helper never takes a template's name.
  const named = inputs
    .toSorted((a, b) => byCodeUnit(a.name, b.name))
    .map((input) => ({ input, name: claim(rootName(input.name)) }));
  const declarations = named.flatMap(({ input, name }) =>
    declarationsOf(input.schema, name, input.description, claim),
  );
  const body = declarations.length === 0 ? "export {};" : declarations.join("\n\n");
  return `// Generated from template input schemas. Do not edit.\n\n${body}\n`;
};
