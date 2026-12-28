import { ident, parse, type CssNode } from "css-tree";

import { attributeTest, type Specificity } from "./css";
import type { EmailNode } from "./jsx-runtime";
import type { Combinator, EmailElementNode } from "./selectors";
import { classListOf, matchesAttribute } from "./selectors";

// Matches a selector against a message before it is sent. What the input repeats or leaves out is
// not settled yet, so an answer about position, such as whether a row is the last one, can be
// "not known". A rule whose answer is known for every element can be resolved while compiling.

/** `undefined` when the input decides. */
export type Match = boolean | undefined;

const all = (values: Iterable<Match>): Match => {
  let result: Match = true;
  for (const value of values) {
    if (value === false) return false;
    if (value === undefined) result = undefined;
  }
  return result;
};
const any = (values: Iterable<Match>): Match => {
  let result: Match = false;
  for (const value of values) {
    if (value === true) return true;
    if (value === undefined) result = undefined;
  }
  return result;
};
/** One of these, without saying which: known only when they agree. */
const either = (values: readonly Match[]): Match =>
  values.every((value) => value === values[0]) ? values[0] : undefined;

type Test = (at: Position) => Match;

interface Compound {
  readonly tests: readonly Test[];
  /** Whether it asks where its element sits among its siblings or under its parent. */
  readonly placed: boolean;
  /** How this compound relates to the one after it. */
  readonly after?: Combinator | undefined;
}

export interface StructuralSelector {
  readonly matches: (at: Position) => Match;
  /** The specificity CSS gives it: `:where()` counts nothing, `:is()` and `:not()` their argument. */
  readonly specificity: Specificity;
  /** Whether it asks where an element sits among its siblings or under its parent. */
  readonly positional: boolean;
  /** The element and the ones around it whose own place the selector asks for. */
  readonly placed: (at: Position) => readonly Position[];
}

/** An element among the ones it is written beside. */
export interface Position {
  readonly element: EmailElementNode;
  readonly parent: Position | undefined;
  readonly siblings: readonly Position[];
  readonly index: number;
  /** The input can leave it out. */
  readonly optional: boolean;
  /** The input can repeat it. */
  readonly repeated: boolean;
}

/** Where every element of a tree sits. */
export const positionsOf = (root: EmailNode): ReadonlyMap<EmailElementNode, Position> => {
  const found = new Map<EmailElementNode, Position>();
  const visit = (nodes: readonly EmailNode[], parent: Position | undefined): void => {
    const siblings: Position[] = [];
    const collect = (list: readonly EmailNode[], optional: boolean, repeated: boolean): void => {
      for (const node of list)
        if (node.type === "Fragment")
          collect(
            node.children,
            optional || node.varies !== undefined,
            repeated || node.varies === "repeat",
          );
        else if (node.type === "Element")
          siblings.push({
            element: node,
            parent,
            siblings,
            index: siblings.length,
            optional,
            repeated,
          });
    };
    collect(nodes, false, false);
    for (const position of siblings) {
      found.set(position.element, position);
      visit(position.element.children, position);
    }
  };
  visit([root], undefined);
  return found;
};

/** Whether the element is number `a·n + b` of its siblings, counted from one end. */
const nth =
  (a: number, b: number, fromEnd: boolean, sameTag: boolean): Test =>
  ({ element, siblings, index, repeated }) => {
    const before = (fromEnd ? siblings.slice(index + 1) : siblings.slice(0, index)).filter(
      (other) => !sameTag || other.element.tag === element.tag,
    );
    const least = before.filter((other) => !other.optional).length + 1;
    if (!repeated && least === before.length + 1) {
      const steps = a === 0 ? 0 : (least - b) / a;
      return a === 0 ? least === b : Number.isInteger(steps) && steps >= 0;
    }
    return a <= 0 && least > b ? false : undefined;
  };

const NTH: Readonly<Record<string, readonly [fromEnd: boolean, sameTag: boolean]>> = {
  "nth-child": [false, false],
  "nth-last-child": [true, false],
  "nth-of-type": [false, true],
  "nth-last-of-type": [true, true],
};
const ONLY: Readonly<Record<string, readonly Test[]>> = {
  "first-child": [nth(0, 1, false, false)],
  "last-child": [nth(0, 1, true, false)],
  "only-child": [nth(0, 1, false, false), nth(0, 1, true, false)],
  "first-of-type": [nth(0, 1, false, true)],
  "last-of-type": [nth(0, 1, true, true)],
  "only-of-type": [nth(0, 1, false, true), nth(0, 1, true, true)],
};
const COMBINATORS: Readonly<Record<string, Combinator>> = {
  ">": "child",
  "+": "adjacent",
  "~": "sibling",
};

const add = (left: Specificity, right: Specificity): Specificity => [
  left[0] + right[0],
  left[1] + right[1],
  left[2] + right[2],
];
const strongest = (list: readonly Specificity[]): Specificity =>
  list.reduce(
    (best, item) =>
      (item[0] - best[0] || item[1] - best[1] || item[2] - best[2]) > 0 ? item : best,
    [0, 0, 0],
  );

/** `an+b` as two numbers. */
const readNth = (node: CssNode | undefined): readonly [number, number] | undefined => {
  if (node?.type !== "Nth" || (node.selector !== null && node.selector !== undefined))
    return undefined;
  const { nth: value } = node;
  if (value.type === "Identifier")
    return value.name === "odd" ? [2, 1] : value.name === "even" ? [2, 0] : undefined;
  if (value.type !== "AnPlusB") return undefined;
  const step =
    value.a === null || value.a === undefined
      ? 0
      : Number(`${value.a}`.replace(/^([+-]?)$/, "$11"));
  const offset = value.b === null || value.b === undefined ? 0 : Number(value.b);
  return Number.isInteger(step) && Number.isInteger(offset) ? [step, offset] : undefined;
};

const matchFrom = (parts: readonly Compound[], index: number, at: Position | undefined): Match => {
  if (at === undefined) return false;
  const own = all(parts[index]!.tests.map((test) => test(at)));
  const left = parts[index - 1];
  if (own === false || left === undefined) return own;
  const rest = (other: Position | undefined): Match => matchFrom(parts, index - 1, other);
  switch (left.after) {
    case "child":
      return all([own, rest(at.parent)]);
    case "adjacent": {
      // Whichever comes just before: the nearest sibling, or one behind it when that is left out.
      const candidates: Match[] = [];
      let settled = false;
      for (let before = at.index - 1; before >= 0 && !settled; before--) {
        candidates.push(rest(at.siblings[before]));
        settled = !at.siblings[before]!.optional;
      }
      if (!settled) candidates.push(false);
      if (at.repeated) candidates.push(...at.siblings.filter((other) => other.repeated).map(rest));
      return all([own, either(candidates)]);
    }
    case "sibling": {
      const before = at.siblings
        .slice(0, at.index)
        .map((other) => (other.optional && rest(other) !== false ? undefined : rest(other)));
      const again = at.repeated
        ? at.siblings
            .filter((other) => other.repeated)
            .map((other) => (rest(other) === false ? false : undefined))
        : [];
      return all([own, any([...before, ...again])]);
    }
    default: {
      const above: Match[] = [];
      for (let parent = at.parent; parent !== undefined; parent = parent.parent)
        above.push(rest(parent));
      return all([own, any(above)]);
    }
  }
};

const compileList = (nodes: Iterable<CssNode>): readonly StructuralSelector[] | undefined => {
  const compiled: StructuralSelector[] = [];
  for (const node of nodes) {
    const selector = node.type === "Selector" ? compileNode(node) : undefined;
    if (selector === undefined) return undefined;
    compiled.push(selector);
  }
  return compiled;
};

const compileNode = (
  selector: Extract<CssNode, { type: "Selector" }>,
): StructuralSelector | undefined => {
  const parts: Compound[] = [];
  let tests: Test[] = [];
  let specificity: Specificity = [0, 0, 0];
  let placed = false;
  for (const node of selector.children)
    switch (node.type) {
      case "TypeSelector": {
        const tag = node.name.toLowerCase();
        if (tag === "*") break;
        specificity = add(specificity, [0, 0, 1]);
        tests.push(({ element }) => element.tag === tag);
        break;
      }
      case "IdSelector":
        specificity = add(specificity, [1, 0, 0]);
        tests.push(({ element }) => element.props.id === node.name);
        break;
      case "ClassSelector": {
        const name = ident.decode(node.name);
        specificity = add(specificity, [0, 1, 0]);
        tests.push(({ element }) => classListOf(element).includes(name));
        break;
      }
      case "AttributeSelector": {
        const test = attributeTest(node);
        specificity = add(specificity, [0, 1, 0]);
        tests.push(({ element }) => matchesAttribute(element, test));
        break;
      }
      case "Combinator":
        parts.push({ tests, placed, after: COMBINATORS[node.name.trim()] ?? "descendant" });
        placed = node.name.trim() !== "";
        tests = [];
        break;
      case "PseudoClassSelector": {
        const name = node.name.toLowerCase();
        const args = node.children === null ? [] : [...node.children];
        if (Object.hasOwn(ONLY, name)) {
          specificity = add(specificity, [0, 1, 0]);
          tests.push(...ONLY[name]!);
          placed = true;
          break;
        }
        if (Object.hasOwn(NTH, name)) {
          const formula = readNth(args[0]);
          if (formula === undefined) return undefined;
          specificity = add(specificity, [0, 1, 0]);
          tests.push(nth(...formula, ...NTH[name]!));
          placed = true;
          break;
        }
        if (name !== "is" && name !== "where" && name !== "not") return undefined;
        const inner = compileList(
          args.flatMap((arg) => (arg.type === "SelectorList" ? [...arg.children] : [arg])),
        );
        if (inner === undefined) return undefined;
        if (name !== "where")
          specificity = add(specificity, strongest(inner.map((item) => item.specificity)));
        placed ||= inner.some((item) => item.positional);
        const matches: Test = (at) => any(inner.map((item) => item.matches(at)));
        tests.push(
          name === "not"
            ? (at) => {
                const value = matches(at);
                return value === undefined ? undefined : !value;
              }
            : matches,
        );
        break;
      }
      default:
        // A pseudo-element, a state such as `:hover`, or a form this file has no answer for.
        return undefined;
    }
  parts.push({ tests, placed });
  const asks = parts.filter((part) => part.placed);
  return {
    matches: (at) => matchFrom(parts, parts.length - 1, at),
    specificity,
    positional: asks.length > 0,
    placed: (at) => {
      const found: Position[] = [];
      for (let near: Position | undefined = at; near !== undefined; near = near.parent) {
        const here = near;
        if (asks.some(({ tests: own }) => all(own.map((test) => test(here))) !== false))
          found.push(here);
      }
      return found;
    },
  };
};

/** A selector whose matches the message alone decides, or `undefined` for one a client has to. */
export const compileStructural = (selector: string): StructuralSelector | undefined => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- css-tree throws on a selector it cannot parse; a client gets that one as it is written.
  try {
    const node = parse(selector, { context: "selector", positions: false });
    return node.type === "Selector" ? compileNode(node) : undefined;
  } catch {
    return undefined;
  }
};
