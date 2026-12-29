import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "@effect/vitest";

import { inputTypes } from "../src/html/input-types";
import { inputSchema, jsonSchema } from "../src/input-schema";

const SHIPPED = {
  name: "shipped-email",
  description: "A shipment that left the warehouse.",
  schema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      id: { type: "string", minLength: 1, pattern: "^A-", description: "The order number." },
      note: { type: ["string", "null"] },
      count: { type: "integer", minimum: 1 },
      event: {
        oneOf: [
          {
            type: "object",
            properties: { kind: { const: "shipped" }, carrier: { type: "string" } },
            required: ["kind", "carrier"],
          },
          {
            type: "object",
            properties: { kind: { const: "delayed" }, days: { type: "number" } },
            required: ["kind", "days"],
          },
        ],
      },
      position: {
        type: "array",
        prefixItems: [{ type: "number" }, { type: "number" }],
        items: false,
        minItems: 2,
      },
      tree: { $ref: "#/$defs/node" },
      tags: { type: "array", items: { enum: ["gift", "rush"] }, maxItems: 3 },
      "x-ref": { type: "string" },
      meta: { type: "object", additionalProperties: { type: "string" } },
    },
    required: ["id", "count", "event", "position"],
    additionalProperties: false,
    $defs: {
      node: {
        type: "object",
        properties: {
          label: { type: "string" },
          children: { type: "array", items: { $ref: "#/$defs/node" } },
        },
        required: ["label"],
      },
    },
  },
};

const EXPECTED = `// Generated from template input schemas. Do not edit.

/** A shipment that left the warehouse. */
export type ShippedEmailInput = {
  /**
   * integer
   * minimum 1
   */
  count: number;
  /** oneOf: exactly one alternative applies */
  event: {
    carrier: string;
    kind: "shipped";
  } | {
    days: number;
    kind: "delayed";
  };
  /**
   * The order number.
   * minLength 1
   * pattern "^A-"
   */
  id: string;
  meta?: {
    [key: string]: string;
  };
  note?: string | null;
  /** minItems 2 */
  position: [number, number];
  /** maxItems 3 */
  tags?: Array<"gift" | "rush">;
  tree?: ShippedEmailInputNode;
  "x-ref"?: string;
};

export type ShippedEmailInputNode = {
  children?: Array<ShippedEmailInputNode>;
  label: string;
};
`;

const require = createRequire(import.meta.url);

/** Type-check a generated module beside code that uses it, with the package's own compiler. */
const typecheck = (generated: string, use: string): string => {
  const directory = mkdtempSync(join(tmpdir(), "sml-input-types-"));
  try {
    writeFileSync(join(directory, "inputs.ts"), generated);
    writeFileSync(join(directory, "use.ts"), use);
    execFileSync(
      process.execPath,
      [
        join(dirname(require.resolve("typescript/package.json")), "bin/tsc"),
        "--noEmit",
        "--strict",
        "--exactOptionalPropertyTypes",
        "--target",
        "es2022",
        "--module",
        "preserve",
        "inputs.ts",
        "use.ts",
      ],
      { cwd: directory, stdio: "pipe" },
    );
    return "";
  } catch (error) {
    return String((error as { stdout?: Buffer }).stdout ?? error);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

describe("input types", () => {
  it("writes one alias per template and per referenced place", () => {
    expect(inputTypes([SHIPPED])).toBe(EXPECTED);
  });

  it("gives the same text whatever order the inputs and their keys are in", () => {
    const other = { name: "a-sms", schema: { type: "object", properties: {} } };
    const reordered = {
      ...SHIPPED,
      schema: {
        ...SHIPPED.schema,
        properties: Object.fromEntries(Object.entries(SHIPPED.schema.properties).toReversed()),
      },
    };
    expect(inputTypes([reordered, other])).toBe(inputTypes([other, SHIPPED]));
  });

  it("matches const against enum regardless of object key order, preserving array order", () => {
    const value = { a: 1, b: [{ x: 2, y: 3 }, 4] };
    const reordered = { b: [{ y: 3, x: 2 }, 4], a: 1 };
    const compiled = inputSchema(
      jsonSchema({
        type: "object",
        properties: { code: { const: value, enum: [reordered] } },
        required: ["code"],
      }),
    );
    expect(compiled.validate({ code: value })).toBe(true);
    const generated = inputTypes([{ name: "note", schema: compiled.schema }]);
    expect(generated).toContain("code: { a: 1; b: [{ x: 2; y: 3 }, 4] };");
    const different = { const: value, enum: [{ a: 1, b: value.b.toReversed() }] };
    expect(inputTypes([{ name: "note", schema: different }])).toContain("NoteInput = never;");
  });

  it("type-checks, accepting what the schema describes and refusing what it does not", () => {
    const use = `import type { ShippedEmailInput } from "./inputs";

const base = { id: "A-1", count: 1, position: [1, 2] } satisfies Partial<ShippedEmailInput>;

export const accepted: readonly ShippedEmailInput[] = [
  { ...base, event: { kind: "shipped", carrier: "Post" }, note: null },
  { ...base, event: { kind: "delayed", days: 2 }, tree: { label: "a", children: [{ label: "b" }] } },
];

export const union: ShippedEmailInput = {
  ...base,
  // @ts-expect-error a shipped event names a carrier, not days
  event: { kind: "shipped", days: 2 },
};
export const absent: ShippedEmailInput = {
  ...base,
  event: { kind: "delayed", days: 2 },
  // @ts-expect-error count is a number
  count: null,
};
export const tuple: ShippedEmailInput = {
  ...base,
  event: { kind: "delayed", days: 2 },
  // @ts-expect-error a position is two numbers
  position: [1],
};
export const nested: ShippedEmailInput = {
  ...base,
  event: { kind: "delayed", days: 2 },
  // @ts-expect-error every node has a label
  tree: { label: "a", children: [{}] },
};
`;
    expect(typecheck(inputTypes([SHIPPED]), use)).toBe("");
  });

  it("names colliding templates and helpers apart", () => {
    const schema = { $defs: { a: { type: "string" } }, $ref: "#/$defs/a" };
    const written = inputTypes([
      { name: "shipped_email", schema },
      { name: "shipped-email", schema },
      { name: "2fa", schema: {} },
      { name: "", schema: false },
    ]);
    expect(written.match(/^export type \w+/gm)).toEqual([
      "export type TemplateInput",
      "export type T2faInput",
      "export type ShippedEmailInput",
      "export type ShippedEmailInputA",
      "export type ShippedEmailInput2",
      "export type ShippedEmailInput2A",
    ]);
    expect(typecheck(written, "export {};\n")).toBe("");
  });

  it("keeps hostile names and prose inside their strings and comments", () => {
    const hostile = '*/ } export const stolen = 1; /*\n// @ts-nocheck\u2028"`${x}`';
    const written = inputTypes([
      {
        name: hostile,
        description: hostile,
        schema: {
          type: "object",
          properties: {
            [hostile]: { const: hostile, description: hostile, pattern: hostile },
            __proto__x: { enum: [{ [hostile]: [hostile, -1, 1e21] }] },
            constructor: { type: "string", "x-*/": "*/" },
          },
          required: ["toString"],
          patternProperties: { "*/": { type: "number" } },
          $ref: "https://example.com/*/schema",
        },
      },
    ]);
    expect(written).not.toMatch(/^export const/m);
    expect(typecheck(written, "export {};\n")).toBe("");
  });

  it("writes recursion, composition and open objects as types TypeScript accepts", () => {
    const written = inputTypes([
      {
        name: "shapes",
        schema: {
          type: "object",
          properties: {
            loop: { $ref: "#/$defs/loop" },
            json: { $ref: "#/$defs/json" },
            self: { type: "array", items: { $ref: "#" } },
            either: {
              type: "object",
              properties: { a: { type: "string" }, b: { type: "string" } },
              anyOf: [{ required: ["a"] }, { required: ["b"] }],
            },
            both: { allOf: [{ $ref: "#/properties/either" }, { type: ["object", "null"] }] },
            open: {
              type: "object",
              properties: { id: { type: "number" }, note: { type: "string" } },
              required: ["id"],
              additionalProperties: { type: "boolean" },
            },
            pair: { prefixItems: [{ type: ["string", "null"] }], items: { type: "number" } },
            none: { type: "object", additionalProperties: false },
            anything: true,
            nothing: false,
          },
          $defs: {
            loop: { anyOf: [{ $ref: "#/$defs/back" }, { type: "null" }] },
            back: { anyOf: [{ $ref: "#/$defs/loop" }, { type: "string" }] },
            json: {
              anyOf: [
                { type: "string" },
                { type: "array", items: { $ref: "#/$defs/json" } },
                { type: "object", additionalProperties: { $ref: "#/$defs/json" } },
              ],
            },
          },
        },
      },
    ]);
    const use = `import type { ShapesInput } from "./inputs";

export const accepted: ShapesInput = {
  json: ["a", { b: ["c"] }],
  self: [{ self: [] }],
  either: { b: "x" },
  open: { id: 1, extra: true },
  pair: [null, 1, 2],
  none: {},
  anything: 1,
};
// @ts-expect-error one of a and b is needed
export const neither: ShapesInput = { either: {} };
// @ts-expect-error no value fits
export const nothing: ShapesInput = { nothing: 1 };
`;
    expect(typecheck(written, use)).toBe("");
  });

  it("writes an empty module for no templates", () => {
    expect(inputTypes([])).toBe(
      "// Generated from template input schemas. Do not edit.\n\nexport {};\n",
    );
  });
});
