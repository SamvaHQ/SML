// What an element looks like where a condition holds: on a phone, or in dark mode. Each element's
// rules are settled against everything else that styles it while the message is compiled, and only
// what wins is written, in one generated class. A client then has no cascade left to work out, and
// the class keeps its meaning wherever the element ends up in the markup email needs.

export interface ConditionalBlock {
  /** At-rule preludes, outermost first. */
  readonly conditions: readonly string[];
  readonly declarations: readonly (readonly [property: string, value: string])[];
}

/** FNV-1a, 32-bit, so equal content shares one class and builds are stable. */
export const classSuffix = (body: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < body.length; index++) {
    hash ^= body.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
};

/** The blocks of each generated class, weakest first. */
export type ConditionalRules = ReadonlyMap<string, readonly ConditionalBlock[]>;

/** Generated classes for conditional styles share this prefix; it is reserved for the compiler. */
export const CONDITIONAL_CLASS_PREFIX = "sml-at-";

/** The class of an element with these blocks. */
export const conditionalClass = (blocks: readonly ConditionalBlock[]): string =>
  `${CONDITIONAL_CLASS_PREFIX}${classSuffix(JSON.stringify(blocks))}`;

/** Neighbours under the same conditions as one block, each property at its last value. */
export const joinBlocks = (blocks: readonly ConditionalBlock[]): readonly ConditionalBlock[] => {
  const joined: { conditions: readonly string[]; declarations: Map<string, string> }[] = [];
  for (const { conditions, declarations } of blocks) {
    if (declarations.length === 0) continue;
    let last = joined.at(-1);
    if (last === undefined || last.conditions.join("\0") !== conditions.join("\0")) {
      last = { conditions, declarations: new Map() };
      joined.push(last);
    }
    for (const [property, value] of declarations) {
      last.declarations.delete(property);
      last.declarations.set(property, value);
    }
  }
  return joined.map(({ conditions, declarations }) => ({
    conditions,
    declarations: [...declarations],
  }));
};

/**
 * The classes as head CSS. Every rule is one class strong, so order alone decides between them: the
 * blocks of a class keep theirs, and classes under the same condition share its at-rule.
 */
export const renderConditional = (rules: ConditionalRules): string => {
  const waiting = [...rules]
    .toSorted(([left], [right]) => (left < right ? -1 : 1))
    .map(([name, blocks]) => ({ name, blocks: [...blocks] }));
  let css = "";
  for (;;) {
    const conditions = waiting.find(({ blocks }) => blocks.length > 0)?.blocks[0]?.conditions;
    if (conditions === undefined) return css;
    const shared = conditions.join("\0");
    let body = "";
    for (const { name, blocks } of waiting)
      if (blocks[0]?.conditions.join("\0") === shared)
        body += `.${name}{${blocks
          .shift()!
          .declarations.map(([property, value]) => `${property}:${value}!important`)
          .join(";")}}`;
    css += conditions.reduceRight((inner, condition) => `${condition}{${inner}}`, body);
  }
};
