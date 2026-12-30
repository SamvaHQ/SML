import { ABSENT, join, membersOf, present, signature, without, type Shape } from "./shape";

// What is known at one point of a `prepare.js`: what each variable holds, and which values a
// condition around this point proved present.

export interface State {
  readonly variables: ReadonlyMap<string, Shape>;
  /**
   * Access paths proved present: `‹order›.note`, `‹groups›.get(‹id›)`. A path can also be proved
   * only not to be `null` or not to be `undefined`, and a Map to have a key: `‹groups›.has(‹id›)`.
   */
  readonly facts: ReadonlySet<string>;
}

export const variableKey = (id: string): string => `‹${id}›`;

/** The fact that a value is not `null`, or not `undefined`. */
export const isNot = (key: string, nothing: "null" | "undefined"): string => `${key}≠${nothing}`;

const FIELD_PATH = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

/** What a value is once the facts about it, by the key that names it, are applied. */
export const narrowed = (shape: Shape, key: string, facts: ReadonlySet<string>): Shape => {
  let known = facts.has(key) ? present(shape) : shape;
  // A loop visits an existing row. A missing index has a separate absent alternative,
  // and a named field may be omitted even when it isn't null.
  if (known.kind === "input" && known.path.at(-1) === "*" && facts.has(isNot(key, "null")))
    known = { ...known, proven: new Set([...known.proven, known.path.join(".")]) };
  for (const nothing of ["null", "undefined"] as const)
    if (facts.has(isNot(key, nothing))) known = without(known, nothing);
  const fields = [...facts].flatMap((fact) => {
    const rest = fact.startsWith(`${key}.`) ? fact.slice(key.length + 1) : "";
    return FIELD_PATH.test(rest) ? [rest] : [];
  });
  if (fields.length === 0) return known;
  return join(
    ...membersOf(known).map((item) =>
      item.kind === "input"
        ? {
            ...item,
            proven: new Set([
              ...item.proven,
              ...fields.map((field) => [...item.path, field].join(".")),
            ]),
          }
        : item,
    ),
  );
};

/**
 * Each variable with what the facts prove of it, which outlasts the facts: a variable that was
 * checked on one way and set on the other has a value after both.
 */
const settled = ({ variables, facts }: State): State => ({
  variables: new Map(
    [...variables].map(([name, shape]) => [name, narrowed(shape, variableKey(name), facts)]),
  ),
  facts,
});

/** What holds where two ways of getting there meet. `undefined` is a way that is never taken. */
export const meet = (...states: readonly (State | undefined)[]): State | undefined => {
  const [first, ...rest] = states.filter((state) => state !== undefined).map(settled);
  return rest.reduce<State | undefined>(
    (left, right) =>
      left && {
        variables: new Map(
          [...new Set([...left.variables.keys(), ...right.variables.keys()])].map((name) => [
            name,
            // A variable one way never declared is out of scope after both.
            join(
              ...[left.variables.get(name), right.variables.get(name)].filter(
                (s) => s !== undefined,
              ),
            ),
          ]),
        ),
        facts: new Set([...left.facts].filter((fact) => right.facts.has(fact))),
      },
    first,
  );
};

export const learn = (state: State | undefined, facts: readonly string[]): State | undefined =>
  state === undefined || facts.length === 0
    ? state
    : { ...state, facts: new Set([...state.facts, ...facts]) };

/** Drop what is no longer known once something named in a fact changes. */
export const forget = (state: State, changed: string): State => ({
  ...state,
  facts: new Set([...state.facts].filter((fact) => !fact.includes(changed))),
});

export const assign = (state: State, id: string, shape: Shape): State => ({
  variables: new Map(state.variables).set(id, shape),
  facts: forget(state, variableKey(id)).facts,
});

export const holds = (state: State | undefined, id: string): Shape =>
  state?.variables.get(id) ?? ABSENT;

export const describeState = (state: State | undefined): string =>
  state === undefined
    ? ""
    : [
        ...[...state.variables].map(([name, shape]) => `${name}=${signature(shape)}`).toSorted(),
        ...[...state.facts].toSorted(),
      ].join(";");
