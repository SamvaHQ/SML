import { fieldNames, fieldOf, membersOf, type Shape } from "./shape";

// What a message needs of its preparation, and what an operation of the preparation needs of the
// others. Names are those the compiler already tells values apart by: a variable by its declaration,
// a list, Map, Set or record by the place in the source that creates it. Two names for one list are
// therefore one list here, and a change through either is a change to what the other reads.

/** What some operations read, or a message reads. */
export interface Uses {
  readonly variables: string[];
  /** The lists, Maps and Sets it looks into, by where they are created. */
  readonly collections: string[];
  readonly fields: (readonly [record: string, name: string])[];
  /** The last place each function or loop keeps an operation at, which a jump over it decides. */
  readonly kept: (readonly [scope: string, offset: number])[];
}

export const noUses = (): Uses => ({ variables: [], collections: [], fields: [], kept: [] });

/** Where a list, Map or Set of a shape is created. */
export const collectionsOf = (shape: Shape): readonly string[] =>
  membersOf(shape).flatMap((item) =>
    item.kind === "list" || item.kind === "set"
      ? [item.cell.id]
      : item.kind === "map"
        ? [item.key.id]
        : [],
  );

/** Every record a field can come from: the one it is read of, and those copied into that one. */
export const readsField = (uses: Uses, shape: Shape, name: string): void => {
  const seen = new Set<string>();
  const visit = (from: Shape): void => {
    for (const item of membersOf(from)) {
      if (item.kind !== "record" || seen.has(item.id)) continue;
      seen.add(item.id);
      uses.fields.push([item.id, name]);
      for (const part of item.parts) if ("spread" in part) visit(part.spread.shape);
    }
  };
  visit(shape);
};

/** Every field of a record, for what reads the record as a whole. */
export const readsWhole = (uses: Uses, shape: Shape): void => {
  for (const name of fieldNames(shape)) readsField(uses, shape, name);
};

/** Everything found to be needed so far. It only grows, so finding out more ends. */
export class Demand {
  private readonly variables = new Set<string>();
  private readonly collections = new Set<string>();
  private readonly fields = new Map<string, Set<string>>();
  private readonly kept = new Map<string, number>();

  /** Add what is needed, and say whether any of it is new. */
  add(uses: Uses): boolean {
    let grew = false;
    const into = (known: Set<string>, name: string): void => {
      if (known.has(name)) return;
      known.add(name);
      grew = true;
    };
    for (const name of uses.variables) into(this.variables, name);
    for (const name of uses.collections) into(this.collections, name);
    for (const [record, name] of uses.fields) {
      let names = this.fields.get(record);
      if (names === undefined) this.fields.set(record, (names = new Set()));
      into(names, name);
    }
    for (const [scope, offset] of uses.kept) {
      if (offset <= (this.kept.get(scope) ?? -1)) continue;
      this.kept.set(scope, offset);
      grew = true;
    }
    return grew;
  }

  variable(name: string): boolean {
    return this.variables.has(name);
  }
  collection(shape: Shape): boolean {
    return collectionsOf(shape).some((name) => this.collections.has(name));
  }
  field(record: string, name: string): boolean {
    return this.fields.get(record)?.has(name) === true;
  }
  /** Whether a copied object gives a field that is needed and no later field of the record replaces. */
  spread(record: string, from: Shape, later: ReadonlySet<string>): boolean {
    return [...(this.fields.get(record) ?? [])].some(
      (name) => !later.has(name) && fieldOf(from, name) !== undefined,
    );
  }
  /** Whether anything a function or a loop keeps comes after a place in it. */
  after(scope: string, offset: number): boolean {
    return (this.kept.get(scope) ?? -1) > offset;
  }
}
