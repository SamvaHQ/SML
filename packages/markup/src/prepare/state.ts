import { ABSENT, join, signature, type Shape } from "./shape";

// What is known at one point of a `prepare.js`: what each variable holds, and which values a
// condition around this point proved present.

export interface State {
  readonly variables: ReadonlyMap<string, Shape>;
  /** Access paths proved present: `‹order›.note`, `‹groups›.get(‹id›)`. */
  readonly facts: ReadonlySet<string>;
}

export const variableKey = (id: string): string => `‹${id}›`;

/** What holds where two ways of getting there meet. `undefined` is a way that is never taken. */
export const meet = (...states: readonly (State | undefined)[]): State | undefined => {
  const [first, ...rest] = states.filter((state) => state !== undefined);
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
