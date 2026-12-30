import type { CompiledSource } from "../compiled-template";
import type { DiagnosticCode } from "../diagnostic-codes";
import { FORMATTER_NAMES } from "../fmt";
import type { InputKind, InputRead } from "../html/lower";
import type { TraceSource } from "../html/trace";
import {
  child,
  children,
  keyName,
  parseSource,
  SourceSyntaxError,
  text,
  unwrap,
  type Node,
  type ParsedSource,
} from "../sml/ast";
import { didYouMean } from "../sml/suggest";
import { collectionsOf, Demand, noUses, readsField, readsWhole, type Uses } from "./demand";
import {
  PREPARE_INPUT,
  type PreparationProgram,
  type PrepareBlock,
  type PrepareCall,
  type PrepareEach,
  type PrepareSpread,
  type PrepareStep,
  type PrepareValue,
  type PrepareVisit,
} from "./ir";
import {
  ARITHMETIC,
  COMPARISON,
  EACH_METHODS,
  FORBIDDEN,
  FRESH,
  GLOBALS,
  GROUP,
  isComparison,
  LIST_METHODS,
  MAP_METHODS,
  MATH,
  REPLACED,
  SET_METHODS,
  TEXT_METHODS,
  TEXT_ONLY,
} from "./language";
import {
  ABSENT,
  fieldNames,
  fieldOf,
  inputsOf,
  isCertain,
  isUnproven,
  itemOf,
  join,
  mayBeAbsent,
  membersOf,
  NONE,
  NULL,
  present,
  signature,
  without,
  type Cell,
  type RecordPart,
  type ScalarType,
  type Shape,
} from "./shape";
import {
  assign,
  describeState,
  forget,
  holds,
  isNot,
  learn,
  meet,
  narrowed,
  variableKey,
  type State,
} from "./state";

// Compiles `prepare.js`, one ordinary synchronous function, to the operations in `./ir`. The file is
// read and never run. Each construct below has one meaning in the IR, the same one it has in
// JavaScript; a construct without a case is reported where it is written, with the form to use.
//
// The function is read repeatedly until nothing more is learned about what its lists, Maps and
// variables hold, because a loop can read what a later line of it adds. The last reading, which
// learned nothing new, says what the function returns.
//
// A message then names what it reads of that, and gets a program of its own: the operations its
// values come from and no others, so what another message shows asks nothing of this one. Every
// reading still follows the whole function. An operation is kept when it gives a value something kept
// reads, when it changes a collection or an object something kept reads, or when it decides whether
// a kept operation runs. Kept operations add to what is read, until a reading adds nothing.

export interface PrepareFinding {
  readonly where: TraceSource;
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly fix: string;
}

export interface LowerPrepareOptions {
  /** A full sender schema can admit null even at a known list position. */
  readonly nullableRows?: boolean;
  readonly file: string;
  readonly source: string;
  /** The file's place in `CompiledTemplate.sources`. */
  readonly index: number;
  /** What the examples or the schema say an input field holds, when they say. */
  readonly kindOf: (path: readonly string[]) => InputKind | undefined;
  readonly locale?: string | undefined;
  /** The style of a date whose call names none. */
  readonly dateStyle?: string | undefined;
  /** The locale's shared strings, when the project has any. */
  readonly strings?: unknown;
}

/** One read of the input by a preparation. */
export interface PrepareRead extends InputRead {
  /** A default stands in for the field when it is left out, and nothing does when it is `null`. */
  readonly defaulted?: true;
}

/** One string, or group of strings, of the locale that a preparation reads. */
export interface StringRead {
  /** Its name under `strings`: `["reset", "tries"]`. */
  readonly path: readonly string[];
  readonly where: TraceSource;
}

/** What one message takes of a preparation. */
export interface LoweredPreparation {
  readonly compiled: PreparationProgram;
  /** What the function returns, as a message reads it. */
  readonly view: Shape;
  readonly reads: readonly PrepareRead[];
  readonly strings: readonly StringRead[];
  readonly findings: readonly PrepareFinding[];
}

/** A preparation read whole, and what each message takes of it. */
export interface Preparation extends LoweredPreparation {
  /** Note that the message looks into a value of the view, or reads a field of it. */
  readonly use: (shape: Shape, field?: string) => void;
  /** The program that gives what was noted and nothing else. */
  readonly projected: () => LoweredPreparation;
}

interface Lowered {
  readonly ir: PrepareValue;
  readonly shape: Shape;
}

/** What `?.` gives when it finds nothing, for as long as the chain after it lasts. */
interface Skip {
  /** What it applies to can be missing without the input leaving it out. */
  readonly absent: boolean;
  /** The input fields the rest of the chain takes to be there. */
  readonly assumed: ReadonlySet<string>;
}

/** A link of a `?.` chain: its shape is what it gives when nothing before it was missing. */
interface Linked extends Lowered {
  readonly skip?: Skip | undefined;
}

type Binding =
  | { readonly kind: "variable"; readonly id: string; readonly constant: boolean }
  /** A counting loop can prove a position exists in the list that bounds it. */
  | { readonly kind: "counter"; readonly id: string; readonly limit: string | undefined }
  | { readonly kind: "function"; readonly node: Node; readonly scope: Scope }
  /** Declared later in the same block. */
  | { readonly kind: "pending" }
  | { readonly kind: "fmt" };

interface Scope {
  readonly names: Map<string, Binding>;
  readonly parent: Scope | undefined;
}

/** A function being expanded: what it returned so far, and the states it returned in. */
interface Frame {
  /** Its name for `Demand.after`. */
  readonly id: string;
  /** Whether what it returns is read. */
  readonly result: boolean;
  returned: Shape;
  readonly exits: (State | undefined)[];
}

interface Loop {
  /** Its name for `Demand.after`; none for a function a method runs once per item. */
  readonly id: string | undefined;
  readonly next: (State | undefined)[];
  readonly stop: (State | undefined)[];
}

/** What reading one part of the file found, before it is known whether the part is kept. */
interface Notes extends Uses {
  readonly reads: PrepareRead[];
  readonly findings: PrepareFinding[];
  /** It changes something kept operations read, so it is kept whatever becomes of its value. */
  effect: boolean;
}

/** The methods that change what they are called on. */
const CHANGING: ReadonlySet<string> = new Set(["push", "set", "add", "delete"]);

const MAX_PASSES = 40;
const MAX_CALLS = 400;
const MAX_CALL_DEPTH = 12;
const EXPORT = "prepare";
/** How the places the file itself creates values at begin; see `site`. */
const TOP = "-1/";

const describe = (shape: Shape): string => {
  const [first] = membersOf(shape).filter((item) => item.kind !== "absent");
  switch (first?.kind) {
    case "list":
      return "a list";
    case "set":
      return "a Set";
    case "map":
      return "a Map";
    case "record":
      return "an object";
    case "scalar":
      return first.type === "text"
        ? "text"
        : first.type === "boolean"
          ? "true or false"
          : "a number";
    default:
      return "this value";
  }
};

type Kind = "list" | "set" | "map" | "record" | "text" | "number" | "boolean" | "unknown";

/** Visit every operation of a program. The JSON inside a literal is not one. */
const eachOperation = (value: unknown, visit: (operation: object) => void): void => {
  if (Array.isArray(value)) for (const item of value) eachOperation(item, visit);
  else if (value instanceof Object) {
    visit(value);
    if (!("lit" in value)) for (const item of Object.values(value)) eachOperation(item, visit);
  }
};

/** Leave out the names nothing reads, where giving one its value does nothing else. */
const withoutUnread = (steps: PrepareBlock): PrepareBlock => {
  const read = new Set<string>();
  eachOperation(steps, (operation) => {
    if ("get" in operation) read.add(String(operation.get));
  });
  let left = 0;
  const isUnread = (item: unknown): boolean =>
    item instanceof Object &&
    "let" in item &&
    "value" in item &&
    item.value instanceof Object &&
    ("lit" in item.value || "get" in item.value) &&
    !read.has(String(item.let));
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value))
      return value.flatMap((item: unknown) => {
        if (!isUnread(item)) return [visit(item)];
        left += 1;
        return [];
      });
    return value instanceof Object && !("lit" in value)
      ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]))
      : value;
  };
  // oxlint-disable-next-line samva/no-unsafe-type-assertion -- Every operation is copied as it is; only whole steps are left out.
  const kept = visit(steps) as PrepareBlock;
  // A name read only to name something else is itself unread once that is left out.
  return left === 0 ? kept : withoutUnread(kept);
};

/** A construct without an operation. What it would have done is unknown, so it is never left out. */
const UNSUPPORTED: ReadonlySet<DiagnosticCode> = new Set(["prepare-syntax", "prepare-missing"]);

/** Whether two ways do the same, wherever each is written. */
const isSame = (left: unknown, right: unknown): boolean => {
  const placeless = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(placeless)
      : value instanceof Object && !("lit" in value)
        ? Object.fromEntries(
            Object.entries(value).flatMap(([key, item]) =>
              key === "src" ? [] : [[key, placeless(item)]],
            ),
          )
        : value;
  return JSON.stringify(placeless(left)) === JSON.stringify(placeless(right));
};

class PrepareLowerer {
  /** What a message needs. Without one, everything is kept. */
  private demand: Demand | undefined;
  private notes: Notes = this.blank();
  /** The literals taken from the locale's strings, with which string each is. */
  private readonly strings = new Map<object, StringRead>();
  /** What a loop or a spread is written over, the only place for the `values()` of a collection. */
  private readonly visited = new WeakSet<Node>();
  private readonly cells = new Map<string, Cell>();
  /** The collections a list was made to go over, by the list. */
  private readonly origins = new Map<string, readonly string[]>();
  /** The collections changed since the innermost pattern began. */
  private altered = new Set<string>();
  private readonly added = new Map<string, Map<string, Cell>>();
  private readonly heads = new Map<string, State | undefined>();
  private readonly ids = new Map<string, string>();
  private readonly taken = new Set<string>([PREPARE_INPUT]);
  private changed = false;
  private state: State | undefined;
  private frame: Frame = { id: "", result: true, returned: NONE, exits: [] };
  /** The call that stands as a statement, whose value nothing reads. */
  private statementCall: Node | undefined;
  private loops: Loop[] = [];
  /** The calls being expanded, outermost first. */
  private calls: { readonly site: Node; readonly target: Node }[] = [];
  private expanded = 0;
  private readonly program: ParsedSource;

  constructor(private readonly options: LowerPrepareOptions) {
    this.program = parseSource(options.file, options.source, "javascript");
  }

  // ── What is kept ──────────────────────────────────────────────────────────

  private blank(): Notes {
    return { ...noUses(), reads: [], findings: [], effect: this.demand === undefined };
  }
  /** Read a part of the file and hold back what it found. */
  private apart<Result>(read: () => Result): readonly [Result, Notes] {
    const outer = this.notes;
    const own = this.blank();
    this.notes = own;
    const result = read();
    this.notes = outer;
    return [result, own];
  }
  private keep(part: Notes): void {
    const { notes } = this;
    notes.variables.push(...part.variables);
    notes.collections.push(...part.collections);
    notes.fields.push(...part.fields);
    notes.kept.push(...part.kept);
    notes.reads.push(...part.reads);
    notes.effect ||= part.effect;
    for (const finding of part.findings) this.note(finding);
  }
  private leave(part: Notes): void {
    for (const finding of part.findings) if (UNSUPPORTED.has(finding.code)) this.note(finding);
  }
  private note(finding: PrepareFinding): void {
    const { findings } = this.notes;
    if (
      !findings.some(
        (item) => item.where.start === finding.where.start && item.code === finding.code,
      )
    )
      findings.push(finding);
  }
  /**
   * The steps that use a value, with the value. Without any, the value is computed only for what it
   * changes, and left out when it changes nothing that is kept.
   */
  private using(value: PrepareValue, given: Notes, use: () => PrepareStep[]): PrepareStep[] {
    const [steps, rest] = this.apart(use);
    if (steps.length > 0 || given.effect) this.keep(given);
    else this.leave(given);
    this.keep(rest);
    return steps.length > 0 || !given.effect ? steps : [{ do: value }];
  }
  /** Whether a test chooses between two ways of doing the same, so nothing asks for it. */
  private isIdle(tested: Notes, then: unknown, otherwise: unknown): boolean {
    return this.demand !== undefined && !tested.effect && isSame(then, otherwise);
  }
  /** Whatever holds a list, Map or Set can look into it. */
  private look(shape: Shape): void {
    this.notes.collections.push(...collectionsOf(shape));
  }
  private changes(shape: Shape): void {
    for (const id of collectionsOf(shape)) this.altered.add(id);
    if (this.demand?.collection(shape) === true) this.notes.effect = true;
  }
  /**
   * Record that something a loop does at the start of each turn is kept. It comes before the body,
   * so `continue` skips none of it, and whatever ends the loop skips it for the turns left.
   */
  private everyTurn(node: Node): void {
    const id = this.loops.at(-1)?.id;
    if (id !== undefined) this.notes.kept.push([id, node.start]);
  }
  /** Whether a jump at a place skips something its function or its loop keeps. */
  private decides(node: Node, jump: "next" | "stop" | "return"): boolean {
    const { demand, frame } = this;
    if (demand === undefined || (jump === "return" && frame.result)) return true;
    const loops = this.loops.flatMap(({ id }) => (id === undefined ? [] : [id]));
    if (jump === "next") return demand.after(loops.at(-1) ?? "", node.start);
    // The loop does not come back to what is before the jump either.
    return (
      loops.slice(jump === "stop" ? -1 : 0).some((loop) => demand.after(loop, -1)) ||
      (jump === "return" && demand.after(frame.id, node.start))
    );
  }

  // ── Findings, reads and places ────────────────────────────────────────────

  private at(node: Node): TraceSource {
    return {
      file: this.options.file,
      start: node.start,
      end: node.end,
      ...this.program.position(node.start),
    };
  }

  private src(node: Node): CompiledSource {
    const { line, column } = this.program.position(node.start);
    return [line, column, this.options.index];
  }

  private report(node: Node, code: DiagnosticCode, message: string, fix: string): Lowered {
    this.note({ where: this.at(node), code, message, fix });
    return { ir: { absent: true }, shape: NONE };
  }
  private refuse(node: Node, message: string, fix: string): Lowered {
    return this.report(node, "prepare-syntax", message, fix);
  }

  private read(
    shape: Shape,
    use: InputRead["use"],
    node: Node,
    needs?: readonly InputKind[],
    defaulted = false,
  ): void {
    for (const item of membersOf(shape)) {
      if (item.kind !== "input" || item.path.length === 0) continue;
      if (item.path.at(-1) === "*" && use === "condition") continue;
      const proven = item.path.map((_, index) =>
        item.proven.has(item.path.slice(0, index + 1).join(".")),
      );
      this.notes.reads.push({
        input: item.path,
        proven,
        use,
        ...(needs === undefined ? {} : { needs }),
        ...(defaulted && isUnproven(item) ? { defaulted: true as const } : {}),
        where: this.at(node),
        callers: [],
      });
    }
  }

  private scalar(type: ScalarType, node: Node, ...from: readonly Shape[]): Shape {
    return {
      kind: "scalar",
      type,
      from: new Set(from.flatMap(inputsOf)),
      at: this.at(node),
      ...(node.type === "StringLiteral" ? { literals: [text(node, "value") ?? ""] } : {}),
    };
  }

  // ── What collections hold ─────────────────────────────────────────────────

  /** One place in the source, expanded through one chain of calls. */
  private site(node: Node, part = ""): string {
    return [...this.calls.map((call) => call.site.start), `${node.start}-${node.end}`, part].join(
      "/",
    );
  }
  private cell(node: Node, part: string): Cell {
    const id = this.site(node, part);
    let cell = this.cells.get(id);
    if (cell === undefined) this.cells.set(id, (cell = { id, shape: NONE }));
    return cell;
  }
  private grow(cell: Cell, shape: Shape): void {
    const next = join(cell.shape, shape);
    if (signature(next) === signature(cell.shape)) return;
    cell.shape = next;
    this.changed = true;
  }
  private listOf(node: Node, item: Shape, part = "item"): Shape {
    const cell = this.cell(node, part);
    this.grow(cell, item);
    return { kind: "list", cell };
  }
  private tuple(node: Node, items: readonly Shape[], part = "tuple"): Shape {
    return {
      kind: "list",
      cell: this.cell(node, part),
      tuple: items.map((item, index) => {
        const cell = this.cell(node, `${part}${index}`);
        this.grow(cell, item);
        return cell;
      }),
    };
  }
  private mapOf(node: Node, key: Shape, value: Shape): Shape {
    const cells = [this.cell(node, "key"), this.cell(node, "value")] as const;
    this.grow(cells[0], key);
    this.grow(cells[1], value);
    return {
      kind: "map",
      key: cells[0],
      value: cells[1],
      entry: { kind: "list", cell: this.cell(node, "entry"), tuple: cells },
    };
  }

  private kindOf(shape: Shape): Kind | "none" {
    const kinds = new Set(
      membersOf(shape)
        .filter((item) => !mayBeAbsent(item))
        .map((item): Kind => {
          switch (item.kind) {
            case "input": {
              const known = this.options.kindOf(item.path);
              switch (known) {
                case "array":
                  return "list";
                case "object":
                  return "record";
                case "string":
                  return "text";
                case "number":
                case "boolean":
                  return known;
                default:
                  return item.path.length === 0 ? "record" : "unknown";
              }
            }
            case "scalar":
              return item.type;
            case "constant":
              return Array.isArray(item.value)
                ? "list"
                : typeof item.value === "string"
                  ? "text"
                  : typeof item.value === "number"
                    ? "number"
                    : typeof item.value === "boolean"
                      ? "boolean"
                      : "record";
            case "list":
            case "set":
            case "map":
            case "record":
              return item.kind;
            default:
              return "unknown";
          }
        }),
    );
    if (kinds.size === 0) return "none";
    kinds.delete("unknown");
    const [only] = kinds;
    return kinds.size === 1 ? only! : "unknown";
  }

  /** Check what an operation needs, and note that it reads the input. */
  private need(value: Lowered, node: Node, kinds: readonly InputKind[], what: string): void {
    if (this.absent(value.shape, node, what)) return;
    this.read(value.shape, "value", node, kinds);
    const kind = this.kindOf(value.shape);
    const accepted: Readonly<Record<InputKind, Kind>> = {
      array: "list",
      object: "record",
      string: "text",
      number: "number",
      boolean: "boolean",
    };
    if (kind === "none" || kind === "unknown" || kinds.some((item) => accepted[item] === kind))
      return;
    // An input field of the wrong type is reported with the example that shows it.
    if (membersOf(value.shape).some((item) => item.kind === "input")) return;
    this.report(
      node,
      "invalid-binding-type",
      `This needs ${what}, and it is ${describe(value.shape)}.`,
      "Use a value of that kind.",
    );
  }

  /** Report a value that can be missing where one is needed. */
  private absent(shape: Shape, node: Node, what: string): boolean {
    if (!mayBeAbsent(shape)) return false;
    this.report(
      node,
      "unguarded-optional",
      `\`${this.spelled(node)}\` can be missing here, and this needs ${what}.`,
      `Check for it first with if (${this.spelled(node)}), or give a value to use instead with ??.`,
    );
    return true;
  }

  private spelled(node: Node): string {
    const written = this.program.source.slice(node.start, node.end).replaceAll(/\s+/g, " ");
    return written.length > 48 ? `${written.slice(0, 47)}…` : written;
  }

  // ── Names ─────────────────────────────────────────────────────────────────

  private lookup(scope: Scope | undefined, name: string): Binding | undefined {
    for (let at = scope; at !== undefined; at = at.parent) {
      const found = at.names.get(name);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  /** A name no other declaration has, which stays the same on every reading. */
  private unique(node: Node, name: string): string {
    const key = this.site(node, name);
    const known = this.ids.get(key);
    if (known !== undefined) return known;
    let id = name;
    for (let count = 2; this.taken.has(id); count++) id = `${name}_${count}`;
    this.taken.add(id);
    this.ids.set(key, id);
    return id;
  }

  private declare(scope: Scope, node: Node, name: string, constant: boolean, shape: Shape): string {
    const id = this.unique(node, name);
    scope.names.set(name, { kind: "variable", id, constant });
    if (this.state !== undefined) this.state = assign(this.state, id, shape);
    return id;
  }

  /**
   * How a condition names a value: by the variable it starts from and the fields after it. Two reads
   * with one key give one value until something in the key changes.
   */
  private keyOf(written: Node, scope: Scope): string | undefined {
    const node = unwrap(written);
    if (node.type === "Identifier") {
      const binding = this.lookup(scope, text(node, "name") ?? "");
      return binding?.kind === "variable" || binding?.kind === "counter"
        ? variableKey(binding.id)
        : undefined;
    }
    if (node.type === "StringLiteral" || node.type === "NumericLiteral")
      return JSON.stringify(node.value);
    if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") {
      const owner = this.keyOf(child(node, "object")!, scope);
      const property = child(node, "property")!;
      if (owner === undefined) return undefined;
      if (node.computed !== true) return `${owner}.${text(property, "name") ?? ""}`;
      const index = this.keyOf(property, scope);
      return index === undefined ? undefined : `${owner}[${index}]`;
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const callee = unwrap(child(node, "callee")!);
      const [argument, second] = children(node, "arguments");
      if (!/MemberExpression$/.test(callee.type) || argument === undefined || second !== undefined)
        return undefined;
      const method = text(child(callee, "property")!, "name");
      if (method !== "get" && method !== "at") return undefined;
      const owner = this.keyOf(child(callee, "object")!, scope);
      const key = this.keyOf(argument, scope);
      return owner === undefined || key === undefined ? undefined : `${owner}.${method}(${key})`;
    }
    return undefined;
  }

  /** The values a condition proves present when it is `truth`. */
  private proves(written: Node, scope: Scope, truth: boolean): readonly string[] {
    const node = unwrap(written);
    const value = (target: Node): readonly string[] => {
      const facts: string[] = [];
      // A field that has a value has an owner with one.
      for (
        let at: Node | undefined = unwrap(target);
        at !== undefined;
        at = /MemberExpression$/.test(at.type) ? unwrap(child(at, "object")!) : undefined
      ) {
        const key = this.keyOf(at, scope);
        if (key !== undefined) facts.push(key);
      }
      return facts;
    };
    switch (node.type) {
      case "UnaryExpression":
        return node.operator === "!" ? this.proves(child(node, "argument")!, scope, !truth) : [];
      case "LogicalExpression": {
        if (node.operator !== (truth ? "&&" : "||")) return [];
        return [
          ...this.proves(child(node, "left")!, scope, truth),
          ...this.proves(child(node, "right")!, scope, truth),
        ];
      }
      case "BinaryExpression": {
        const [left, right] = [unwrap(child(node, "left")!), unwrap(child(node, "right")!)];
        const operator = text(node, "operator") ?? "";
        const target = this.isNothing(right) ? left : this.isNothing(left) ? right : undefined;
        if (target !== undefined) {
          if (!operator.startsWith(truth ? "!=" : "==")) return [];
          if (operator.length === 2) return value(target);
          // `===` tells `null` and `undefined` apart, so ruling out one leaves the other.
          const nothing = (target === left ? right : left).type === "NullLiteral";
          const key = this.keyOf(target, scope);
          return [
            ...(key === undefined ? [] : [isNot(key, nothing ? "null" : "undefined")]),
            // `a?.b` is `undefined` when `a` is missing, so one that is not has an `a`.
            ...(nothing ? [] : value(target).filter((fact) => fact !== key)),
          ];
        }
        // Something equal to a literal, or ordered against one, is there.
        const literal = (item: Node) => /^(?:String|Numeric|Boolean)Literal$/.test(item.type);
        if (operator === (truth ? "===" : "!=="))
          return literal(right) ? value(left) : literal(left) ? value(right) : [];
        return isComparison(operator) ? [...value(left), ...value(right)] : [];
      }
      case "CallExpression":
      case "OptionalCallExpression": {
        if (!truth) return [];
        const callee = unwrap(child(node, "callee")!);
        const [argument] = children(node, "arguments");
        if (argument === undefined) return [];
        if (callee.type === "Identifier" && text(callee, "name") === "Boolean")
          return this.proves(argument, scope, true);
        if (/MemberExpression$/.test(callee.type)) {
          const owner = this.keyOf(child(callee, "object")!, scope);
          const key = this.keyOf(argument, scope);
          if (
            text(child(callee, "property")!, "name") === "has" &&
            owner !== undefined &&
            key !== undefined
          )
            return [`${owner}.has(${key})`];
        }
        return value(node);
      }
      default:
        return truth ? value(node) : [];
    }
  }

  private isNothing(node: Node): boolean {
    return (
      node.type === "NullLiteral" ||
      (node.type === "Identifier" && text(node, "name") === "undefined")
    );
  }

  /** What is known about a value once the facts around it are applied. */
  private known(node: Node, scope: Scope, shape: Shape): Shape {
    const key = this.keyOf(node, scope);
    return key === undefined || this.state === undefined
      ? shape
      : narrowed(shape, key, this.state.facts);
  }

  // ── Blocks ────────────────────────────────────────────────────────────────

  private inner(parent: Scope): Scope {
    return { names: new Map(), parent };
  }

  private block(statements: readonly Node[], parent: Scope): PrepareStep[] {
    const scope = this.inner(parent);
    this.hoist(statements, scope);
    const parts = statements.map((statement) =>
      this.apart(() => {
        const steps = this.statement(statement, scope);
        if (steps.length > 0)
          for (const { id } of [this.frame, ...this.loops])
            if (id !== undefined) this.notes.kept.push([id, statement.start]);
        return steps;
      }),
    );
    // From the end: a way out that does what the rest of the block does decides nothing.
    let rest: PrepareStep[] = [];
    const kept: Notes[] = [];
    for (const [steps, notes] of parts.toReversed()) {
      const [only] = steps;
      const last = rest.at(-1);
      if (
        this.demand !== undefined &&
        only !== undefined &&
        "when" in only &&
        only.else === undefined &&
        last !== undefined &&
        "return" in last &&
        !notes.effect &&
        isSame(only.do, rest)
      ) {
        this.leave(notes);
        continue;
      }
      rest = [...steps, ...rest];
      kept.unshift(notes);
    }
    for (const notes of kept) this.keep(notes);
    return rest;
  }

  /** The names a block declares hide outer ones from its first line, and functions work from it. */
  private hoist(statements: readonly Node[], scope: Scope): void {
    for (const statement of statements) {
      if (statement.type === "FunctionDeclaration") {
        const name = keyName(child(statement, "id"));
        if (name !== undefined) scope.names.set(name, { kind: "function", node: statement, scope });
      }
      if (statement.type === "VariableDeclaration")
        for (const declarator of children(statement, "declarations"))
          for (const name of this.namesIn(child(declarator, "id")!))
            scope.names.set(name, { kind: "pending" });
    }
  }

  private namesIn(pattern: Node): readonly string[] {
    switch (pattern.type) {
      case "Identifier":
        return [text(pattern, "name") ?? ""];
      case "ObjectPattern":
        return children(pattern, "properties").flatMap((property) => {
          const value = child(property, "value") ?? child(property, "argument");
          return value === undefined ? [] : this.namesIn(value);
        });
      case "ArrayPattern":
        return children(pattern, "elements").flatMap((element) => this.namesIn(element));
      case "AssignmentPattern":
        return this.namesIn(child(pattern, "left")!);
      case "RestElement":
        return this.namesIn(child(pattern, "argument")!);
      default:
        return [];
    }
  }

  private body(node: Node, scope: Scope): PrepareStep[] {
    return node.type === "BlockStatement"
      ? this.block(children(node, "body"), scope)
      : this.block([node], scope);
  }

  private statement(node: Node, scope: Scope): PrepareStep[] {
    // Nothing after a return, continue or break runs.
    if (this.state === undefined) return [];
    const src = this.src(node);
    switch (node.type) {
      case "EmptyStatement":
      case "FunctionDeclaration":
        if (node.async === true || node.generator === true) this.plainFunction(node);
        return [];
      case "BlockStatement":
        return this.block(children(node, "body"), scope);
      case "VariableDeclaration":
        return this.declaration(node, scope);
      case "ExpressionStatement":
        return this.effect(unwrap(child(node, "expression")!), scope).map((step) => ({
          ...step,
          src,
        }));
      case "IfStatement": {
        const test = child(node, "test")!;
        const [when, tested] = this.apart(() => this.condition(test, scope));
        const before = this.state;
        this.state = learn(before, this.proves(test, scope, true));
        const [then, whenTrue] = this.apart(() => this.body(child(node, "consequent")!, scope));
        const after = this.state;
        this.state = learn(before, this.proves(test, scope, false));
        const alternate = child(node, "alternate");
        const [otherwise, whenFalse] = this.apart(() =>
          alternate === undefined ? [] : this.body(alternate, scope),
        );
        this.state = meet(after, this.state);
        const decides = !this.isIdle(tested, then, otherwise);
        if (decides) this.keep(tested);
        else this.leave(tested);
        this.keep(whenTrue);
        this.keep(whenFalse);
        if (!decides) return then;
        return [{ when, do: then, ...(otherwise.length === 0 ? {} : { else: otherwise }), src }];
      }
      case "ForOfStatement":
        return this.forOf(node, scope);
      case "ForStatement":
        return this.counted(node, scope);
      case "ReturnStatement": {
        const argument = child(node, "argument");
        const [value, given] = this.apart(() =>
          argument === undefined
            ? { ir: { absent: true } as const, shape: ABSENT }
            : this.value(argument, scope),
        );
        this.frame.returned = join(this.frame.returned, value.shape);
        this.frame.exits.push(this.state);
        this.state = undefined;
        const { result } = this.frame;
        const ends = this.decides(node, "return");
        return this.using(value.ir, given, () =>
          result || (ends && given.effect) ? [{ return: value.ir }] : [],
        )
          .concat(ends && !result && !given.effect ? [{ return: { absent: true } }] : [])
          .map((step) => ({ ...step, src }));
      }
      case "ContinueStatement":
      case "BreakStatement": {
        const loop = this.loops.at(-1);
        if (child(node, "label") !== undefined || loop === undefined) {
          this.refuse(node, "A label is not supported.", "Move the inner loop to a function.");
          return [];
        }
        const next = node.type === "ContinueStatement";
        (next ? loop.next : loop.stop).push(this.state);
        this.state = undefined;
        if (!this.decides(node, next ? "next" : "stop")) return [];
        return [next ? { next: true, src } : { stop: true, src }];
      }
      case "WhileStatement":
      case "DoWhileStatement":
      case "ForInStatement":
        this.refuse(
          node,
          "This loop has no list behind it, so it might never end.",
          "Write for (const item of items), or for (let i = 0; i < items.length; i++).",
        );
        return [];
      case "SwitchStatement":
        this.refuse(node, "`switch` is not supported.", "Write if and else if.");
        return [];
      case "ThrowStatement":
      case "TryStatement":
        this.refuse(
          node,
          "A message either renders or does not, so prepare cannot throw or catch.",
          "Check for the value with if, or use ??.",
        );
        return [];
      default:
        this.refuse(
          node,
          "This statement is not supported in prepare.js.",
          "Use const, let, if, for…of and return.",
        );
        return [];
    }
  }

  private declaration(node: Node, scope: Scope): PrepareStep[] {
    if (node.kind === "var") {
      this.refuse(node, "`var` is visible outside its block.", "Write const or let.");
      return [];
    }
    return children(node, "declarations").flatMap((declarator) => {
      const pattern = child(declarator, "id")!;
      const written = child(declarator, "init");
      const init = written === undefined ? undefined : unwrap(written);
      if (pattern.type === "Identifier" && init !== undefined && this.isFunction(init)) {
        if (this.plainFunction(init))
          scope.names.set(text(pattern, "name") ?? "", { kind: "function", node: init, scope });
        return [];
      }
      const [value, given] = this.apart(() =>
        init === undefined
          ? { ir: { absent: true } as const, shape: ABSENT }
          : pattern.type === "ArrayPattern"
            ? this.gathered(init, scope)
            : this.value(init, scope),
      );
      const src = this.src(declarator);
      return this.using(value.ir, given, () =>
        this.bind(pattern, value, scope, node.kind === "const", init ?? pattern),
      ).map((step) => ({ ...step, src }));
    });
  }

  /** Give the names of a pattern that are read their values. */
  private bind(
    pattern: Node,
    value: Lowered,
    scope: Scope,
    constant: boolean,
    from: Node,
  ): PrepareStep[] {
    switch (pattern.type) {
      case "Identifier": {
        const name = text(pattern, "name") ?? "";
        const id = this.declare(scope, pattern, name, constant, value.shape);
        return this.demand?.variable(id) === false ? [] : [{ let: id, value: value.ir }];
      }
      case "AssignmentPattern": {
        // A default replaces only `undefined`. The input is then held to leaving the field out, so
        // a field that has a default is never `null`.
        const [otherwise, given] = this.apart(() => {
          this.read(value.shape, "condition", from, undefined, true);
          const before = this.state;
          const standIn = this.value(child(pattern, "right")!, scope);
          this.state = meet(before, this.state);
          return standIn;
        });
        const sent = membersOf(without(value.shape, "undefined")).map((item) =>
          item.kind === "input" ? present(item) : item,
        );
        const ir: PrepareValue = { default: [value.ir, otherwise.ir] };
        const shape = join(...sent, otherwise.shape);
        return this.using(ir, given, () =>
          this.bind(child(pattern, "left")!, { ir, shape }, scope, constant, from),
        );
      }
      case "ObjectPattern":
      case "ArrayPattern": {
        const [steps, held] = this.hold(pattern, value);
        const properties = children(
          pattern,
          pattern.type === "ObjectPattern" ? "properties" : "elements",
        );
        const [, owned] = this.apart(() => {
          this.look(value.shape);
          if (pattern.type === "ObjectPattern")
            this.owner(held, from, "an object to take fields from");
        });
        const parts = (): PrepareStep[] =>
          properties.flatMap((part) => {
            if (part.type === "RestElement" && pattern.type === "ObjectPattern") {
              this.refuse(
                part,
                "`...rest` of an object has no fixed fields.",
                "Name the fields you need.",
              );
              return [];
            }
            if (pattern.type === "ObjectPattern") {
              const key = keyName(child(part, "key"));
              if (key === undefined || part.computed === true) {
                this.refuse(part, "A field is named literally.", "Write { name }.");
                return [];
              }
              const [field, given] = this.apart(() => this.member(held, key, part, false));
              return this.using(field.ir, given, () =>
                this.bind(child(part, "value")!, field, scope, constant, part),
              );
            }
            // Holes keep their place in the list.
            const index = this.position(pattern, part);
            if (this.isAltered(value.shape))
              this.refuse(
                part,
                "A default before this one changes the list they are taken from.",
                "Read each item in its own const, such as const first = items[0] ?? 0.",
              );
            if (part.type === "RestElement") {
              const ir: PrepareValue = { call: "slice", args: [held.ir, index] };
              const [shape, given] = this.apart(() =>
                this.listOf(part, this.items(held, from) ?? NONE),
              );
              return this.using(ir, given, () =>
                this.bind(child(part, "argument")!, { ir, shape }, scope, constant, part),
              );
            }
            const [item, given] = this.apart(() => this.itemAt(held, index, from));
            return this.using(item.ir, given, () => this.bind(part, item, scope, constant, part));
          });
        const { altered } = this;
        this.altered = new Set();
        const [taken, rest] = this.apart(parts);
        for (const id of altered) this.altered.add(id);
        if (taken.length > 0) this.keep(owned);
        else this.leave(owned);
        this.keep(rest);
        return taken.length === 0 ? [] : [...steps, ...taken];
      }
      default:
        this.refuse(pattern, "This pattern is not supported.", "Name the values one by one.");
        return [];
    }
  }

  /** Whether a list, or what it goes over, changed since the innermost pattern began. */
  private isAltered(shape: Shape): boolean {
    const from = (id: string): readonly string[] => [
      id,
      ...(this.origins.get(id) ?? []).flatMap(from),
    ];
    return collectionsOf(shape)
      .flatMap(from)
      .some((id) => this.altered.has(id));
  }

  private position(pattern: Node, part: Node): number {
    const { elements } = pattern;
    return Array.isArray(elements) ? elements.indexOf(part) : 0;
  }

  /**
   * Name the value a pattern takes apart, so it is computed once. A variable is its own name unless
   * the pattern has a default, which can give that variable another value before the next part.
   */
  private hold(pattern: Node, value: Lowered): readonly [PrepareStep[], Lowered] {
    if (value.ir instanceof Object && "get" in value.ir && !hasDefault(pattern)) return [[], value];
    const id = this.unique(pattern, "_value");
    return [[{ let: id, value: value.ir }], { ir: { get: id }, shape: value.shape }];
  }

  // ── Loops ─────────────────────────────────────────────────────────────────

  /**
   * Read a body that runs any number of times. It starts from what is true before the first turn and
   * after every turn; what it learns about that is kept for the next reading.
   */
  private repeated<Result>(
    node: Node,
    run: () => Result,
    exits: (loop: Loop, head: State | undefined) => readonly (State | undefined)[],
    isLoop = true,
  ): Result {
    const site = this.site(node, "loop");
    const head = meet(this.state, this.heads.get(site));
    const loop: Loop = { id: isLoop ? site : undefined, next: [], stop: [] };
    this.loops.push(loop);
    this.state = head;
    const result = run();
    this.loops.pop();
    const back = meet(head, this.state, ...loop.next);
    if (describeState(back) !== describeState(this.heads.get(site))) {
      this.heads.set(site, back);
      this.changed = true;
    }
    this.state = meet(...exits(loop, back));
    return result;
  }

  private forOf(node: Node, scope: Scope): PrepareStep[] {
    if (node.await === true) {
      this.refuse(node, "`for await` waits, and prepare is synchronous.", "Write for…of.");
      return [];
    }
    const right = child(node, "right")!;
    const [[list, item], given] = this.apart(() => {
      const over = this.iterable(right, scope);
      return [over, this.items(over, right)] as const;
    });
    if (item === undefined) {
      this.keep(given);
      return [];
    }
    const left = child(node, "left")!;
    if (left.type !== "VariableDeclaration" || left.kind === "var") {
      this.refuse(left, "A loop declares its own row.", "Write for (const item of items).");
      return [];
    }
    const pattern = child(children(left, "declarations")[0]!, "id")!;
    const [loop, turn] = this.apart(() =>
      this.repeated(
        node,
        () => {
          const inside = this.inner(scope);
          const constant = left.kind === "const";
          let variable: string;
          let steps: PrepareStep[] = [];
          if (pattern.type === "Identifier")
            variable = this.declare(inside, pattern, text(pattern, "name") ?? "", constant, item);
          else {
            variable = this.unique(pattern, "_row");
            steps = this.bind(
              pattern,
              { ir: { get: variable }, shape: item },
              inside,
              constant,
              right,
            );
            if (steps.length > 0) this.everyTurn(pattern);
          }
          steps = [...steps, ...this.body(child(node, "body")!, inside)];
          return { for: variable, of: list.ir, do: steps, src: this.src(node) };
        },
        (turns, head) => [head, ...turns.stop],
      ),
    );
    const kept = loop.do.length > 0 || given.effect;
    if (kept) this.keep(given);
    else this.leave(given);
    this.keep(turn);
    return kept ? [loop] : [];
  }

  /** `for (let i = 0; i < n; i++)`: a counter the body does not change. */
  private counted(node: Node, scope: Scope): PrepareStep[] {
    const unsupported = (at: Node): PrepareStep[] => {
      this.refuse(
        at,
        "A counting loop has one counter that moves by a fixed step toward a limit.",
        "Write for (let i = 0; i < items.length; i++), or for (const item of items).",
      );
      return [];
    };
    const [init, test, update] = [child(node, "init"), child(node, "test"), child(node, "update")];
    const [declarator, other] = init === undefined ? [] : children(init, "declarations");
    const id = declarator === undefined ? undefined : child(declarator, "id");
    const start = declarator === undefined ? undefined : child(declarator, "init");
    if (init?.kind !== "let" || other !== undefined || id?.type !== "Identifier" || !start)
      return unsupported(init ?? node);
    const name = text(id, "name") ?? "";
    const names = (item: Node | undefined): boolean =>
      item?.type === "Identifier" && text(item, "name") === name;
    const operator = text(test ?? node, "operator") ?? "";
    if (test?.type !== "BinaryExpression" || !names(child(test, "left")) || !isComparison(operator))
      return unsupported(test ?? node);
    let by: number | undefined;
    if (update?.type === "UpdateExpression" && names(child(update, "argument")))
      by = update.operator === "++" ? 1 : -1;
    if (update?.type === "AssignmentExpression" && names(child(update, "left"))) {
      const amount = child(update, "right")?.value;
      if (typeof amount === "number" && update.operator === "+=") by = amount;
      if (typeof amount === "number" && update.operator === "-=") by = -amount;
    }
    if (update === undefined || !by || by > 0 !== operator.startsWith("<"))
      return unsupported(update ?? node);
    const [from, begun] = this.apart(() => {
      const value = this.value(start, scope);
      this.need(value, start, ["number"], "a number");
      return value;
    });
    const [[to, limited, steps, counter], body] = this.apart(() =>
      this.repeated(
        node,
        () => {
          const inside = this.inner(scope);
          const turn = this.unique(id, name);
          const limit = child(test, "right")!;
          const bounded =
            this.options.nullableRows &&
            operator === "<" &&
            typeof from.ir === "number" &&
            Number.isInteger(from.ir) &&
            from.ir >= 0 &&
            Number.isInteger(by);
          inside.names.set(name, {
            kind: "counter",
            id: turn,
            limit: bounded ? this.keyOf(limit, scope) : undefined,
          });
          this.state = this.state && assign(this.state, turn, this.scalar("number", id));
          const [end, reached] = this.apart(() => {
            const value = this.value(limit, inside);
            this.need(value, limit, ["number"], "a number");
            return value;
          });
          if (reached.effect) this.everyTurn(limit);
          return [end, reached, this.body(child(node, "body")!, inside), turn] as const;
        },
        (loop, head) => [head, ...loop.stop],
      ),
    );
    const kept = steps.length > 0 || begun.effect || limited.effect;
    for (const part of [begun, limited])
      if (kept) this.keep(part);
      else this.leave(part);
    this.keep(body);
    return kept
      ? [
          {
            count: counter,
            from: from.ir,
            while: COMPARISON[operator],
            to: to.ir,
            by,
            do: steps,
            src: this.src(node),
          },
        ]
      : [];
  }

  /**
   * The value a loop, a spread or a `new Map` goes over. Only here can it be the `keys()`,
   * `values()` or `entries()` of a collection, which give each item as it is when it is reached.
   */
  private iterable(written: Node, scope: Scope): Lowered {
    this.visited.add(unwrap(written));
    return this.value(written, scope);
  }

  /** The same, as a list of what it goes over. */
  private gathered(node: Node, scope: Scope): Lowered {
    const value = this.iterable(node, scope);
    const kind = this.kindOf(value.shape);
    if (!(value.ir instanceof Object && "visit" in value.ir) && kind !== "map" && kind !== "set")
      return value;
    const item = this.items(value, node);
    return {
      ir: { list: [{ spread: value.ir }] },
      shape: this.over(this.listOf(node, item ?? NONE, "gathered"), value.shape),
    };
  }

  /** Remember that a list goes over a collection. */
  private over(list: Shape, collection: Shape): Shape {
    for (const id of collectionsOf(list)) this.origins.set(id, collectionsOf(collection));
    return list;
  }

  /** What a loop or a spread visits, once for each turn. */
  private items(list: Lowered, node: Node): Shape | undefined {
    if (this.absent(list.shape, node, "a list")) return undefined;
    this.read(list.shape, "list", node);
    const found = membersOf(list.shape).map((item) => {
      if (item.kind === "map") return item.entry;
      if (item.kind === "set") return item.cell.shape;
      return itemOf(item);
    });
    if (found.some((item) => item === undefined)) {
      this.report(
        node,
        "invalid-binding-type",
        `A loop needs a list, and \`${this.spelled(node)}\` is ${describe(list.shape)}.`,
        "Name a list, a Map or a Set.",
      );
      return undefined;
    }
    return join(...found.filter((item) => item !== undefined));
  }

  // ── Statements that change something ──────────────────────────────────────

  private effect(node: Node, scope: Scope): PrepareStep[] {
    if (node.type === "AssignmentExpression")
      return this.assignment(
        child(node, "left")!,
        text(node, "operator") ?? "=",
        child(node, "right")!,
        node,
        scope,
      );
    if (node.type === "UpdateExpression")
      return this.assignment(
        child(node, "argument")!,
        node.operator === "++" ? "+=" : "-=",
        { ...node, type: "NumericLiteral", value: 1 },
        node,
        scope,
      );
    this.statementCall = node;
    const [value, given] = this.apart(() => this.value(node, scope));
    return this.using(value.ir, given, () => []);
  }

  private assignment(
    written: Node,
    operator: string,
    right: Node,
    node: Node,
    scope: Scope,
  ): PrepareStep[] {
    const target = unwrap(written);
    const before = operator.slice(0, -1);
    const compute = (): Lowered => {
      if (before === "") return this.value(right, scope);
      if (ARITHMETIC.has(before)) return this.arithmetic(before, target, right, node, scope);
      if (before === "??" || before === "||" || before === "&&")
        return this.logical(before, target, right, scope);
      return this.refuse(node, `\`${operator}\` is not supported.`, "Write the operation out.");
    };
    if (target.type === "Identifier") {
      const name = text(target, "name") ?? "";
      const binding = this.lookup(scope, name);
      if (binding?.kind !== "variable" || binding.constant) {
        this.refuse(
          target,
          binding?.kind === "counter"
            ? `The loop moves \`${name}\`, so its body cannot.`
            : `\`${name}\` cannot be assigned here.`,
          "Declare a variable with let.",
        );
        return [];
      }
      const [value, given] = this.apart(compute);
      if (this.state !== undefined) this.state = assign(this.state, binding.id, value.shape);
      return this.using(value.ir, given, () => {
        if (this.demand?.variable(binding.id) === false) return [];
        this.notes.effect = true;
        return [{ let: binding.id, value: value.ir }];
      });
    }
    if (target.type !== "MemberExpression" || target.computed === true) {
      this.refuse(
        target,
        "Only a variable or a named field can be assigned.",
        "Collect values under computed names in a Map: totals.set(key, value).",
      );
      return [];
    }
    const object = child(target, "object")!;
    const field = text(child(target, "property")!, "name") ?? "";
    if (this.keyOf(object, scope) === undefined || FORBIDDEN.has(field)) {
      this.refuse(
        target,
        "The object a field is set on has to have a name.",
        "Put the object in a const first.",
      );
      return [];
    }
    const [[owner, value], given] = this.apart(() => {
      const on = this.value(object, scope);
      return [on, compute()] as const;
    });
    const isRead =
      this.demand === undefined ||
      membersOf(owner.shape).some(
        (item) => item.kind === "record" && this.demand!.field(item.id, field),
      );
    if (isRead || given.effect) this.keep(given);
    else this.leave(given);
    if (isRead) this.notes.effect = true;
    const [missing, reported] = this.apart(() => this.absent(owner.shape, object, "an object"));
    if (isRead) this.keep(reported);
    if (missing) return [];
    for (const item of membersOf(owner.shape)) {
      if (item.kind !== "record") {
        this.changesInput(item, object);
        continue;
      }
      if (this.isShared(item.id, object)) continue;
      const cells = this.added.get(item.id)!;
      const cell = cells.get(field) ?? { id: `${item.id}.${field}`, shape: NONE };
      cells.set(field, cell);
      this.grow(cell, value.shape);
    }
    if (this.state !== undefined) this.state = forget(this.state, `.${field}`);
    if (isRead) return [{ put: field, of: owner.ir, value: value.ir }];
    return given.effect ? [{ do: owner.ir }, { do: value.ir }] : [];
  }

  private changesInput(shape: Shape, node: Node): void {
    if (shape.kind === "none") return;
    this.refuse(
      node,
      shape.kind === "input"
        ? "The input cannot be changed; the rest of the message reads it too."
        : `This changes ${describe(shape)}, which has no fields to set.`,
      "Build a new object or list, such as { ...item, name: value } or [...items, item].",
    );
  }

  /** A value created outside the function would keep its changes between two messages. */
  private isShared(id: string, node: Node): boolean {
    if (!id.startsWith(TOP)) return false;
    this.refuse(
      node,
      "This was created outside prepare, so a change to it would last into the next message.",
      "Create it inside prepare.",
    );
    return true;
  }

  // ── Values ────────────────────────────────────────────────────────────────

  private condition(node: Node, scope: Scope): PrepareValue {
    const value = this.value(node, scope);
    this.read(value.shape, "condition", node);
    return value.ir;
  }

  private value(written: Node, scope: Scope): Lowered {
    const value = this.expression(written, scope);
    this.look(value.shape);
    return value;
  }

  private expression(written: Node, scope: Scope): Lowered {
    const node = unwrap(written);
    switch (node.type) {
      case "StringLiteral":
        return { ir: text(node, "value") ?? "", shape: this.scalar("text", node) };
      case "NumericLiteral":
        return typeof node.value === "number" && Number.isFinite(node.value)
          ? { ir: node.value, shape: this.scalar("number", node) }
          : this.refuse(node, "This number is too large.", "Use a smaller number.");
      case "BooleanLiteral":
        return { ir: node.value === true, shape: this.scalar("boolean", node) };
      case "NullLiteral":
        return { ir: null, shape: NULL };
      case "Identifier":
        return this.identifier(node, scope);
      case "TemplateLiteral":
        return this.template(node, scope);
      case "ArrayExpression":
        return this.array(node, scope);
      case "ObjectExpression":
        return this.object(node, scope);
      case "MemberExpression":
      case "OptionalMemberExpression":
      case "CallExpression":
      case "OptionalCallExpression":
        return this.unlinked(this.link(node, scope));
      case "NewExpression":
        return this.construct(node, scope);
      case "ConditionalExpression": {
        const test = child(node, "test")!;
        const [when, tested] = this.apart(() => this.condition(test, scope));
        const [[then, otherwise], ways] = this.apart(() =>
          this.either(
            () => this.value(child(node, "consequent")!, scope),
            () => this.value(child(node, "alternate")!, scope),
            this.proves(test, scope, true),
            this.proves(test, scope, false),
          ),
        );
        const shape = join(then.shape, otherwise.shape);
        const decides = !this.isIdle(tested, then.ir, otherwise.ir);
        if (decides) this.keep(tested);
        else this.leave(tested);
        this.keep(ways);
        return {
          ir: decides ? { if: when, then: then.ir, else: otherwise.ir } : then.ir,
          shape,
        };
      }
      case "LogicalExpression":
        return this.logical(
          text(node, "operator") ?? "",
          child(node, "left")!,
          child(node, "right")!,
          scope,
        );
      case "UnaryExpression":
        return this.unary(node, scope);
      case "BinaryExpression":
        return this.binary(node, scope);
      case "ArrowFunctionExpression":
      case "FunctionExpression":
        return this.refuse(
          node,
          "A function cannot be stored in a value.",
          "Call it, or pass it to a list method such as .map().",
        );
      case "AssignmentExpression":
      case "UpdateExpression":
        return this.refuse(
          node,
          "An assignment stands on its own line here.",
          "Assign first, then use the variable.",
        );
      case "AwaitExpression":
        return this.refuse(
          node,
          "prepare is synchronous.",
          "Read what the message needs before the send, and put it in the input.",
        );
      case "RegExpLiteral":
        return this.refuse(node, "A pattern is not supported.", GLOBALS.RegExp!);
      default:
        return this.refuse(
          node,
          "This expression is not supported in prepare.js.",
          "Compute the value before the send and put it in the input.",
        );
    }
  }

  /** Read two ways of which one is taken, and go on from what holds after both. */
  private either(
    first: () => Lowered,
    second: () => Lowered,
    whenFirst: readonly string[],
    whenSecond: readonly string[],
  ): readonly [Lowered, Lowered] {
    const before = this.state;
    this.state = learn(before, whenFirst);
    const one = first();
    const after = this.state;
    this.state = learn(before, whenSecond);
    const other = second();
    this.state = meet(after, this.state);
    return [one, other];
  }

  private identifier(node: Node, scope: Scope): Lowered {
    const name = text(node, "name") ?? "";
    const binding = this.lookup(scope, name);
    switch (binding?.kind) {
      case "variable":
      case "counter":
        this.notes.variables.push(binding.id);
        return {
          ir: { get: binding.id },
          shape: this.known(node, scope, holds(this.state, binding.id)),
        };
      case "function":
        return this.refuse(node, `\`${name}\` is a function here.`, `Call it: ${name}(…).`);
      case "fmt":
        return this.refuse(node, "`fmt` holds formatters.", "Call one, such as fmt.date(value).");
      case "pending":
        return this.refuse(
          node,
          `\`${name}\` is read before the line that declares it.`,
          "Move the declaration up.",
        );
      default:
        if (name === "undefined") return { ir: { absent: true }, shape: ABSENT };
        return this.unknownName(node, name, scope);
    }
  }

  private unknownName(node: Node, name: string, scope: Scope): Lowered {
    const global = Object.hasOwn(GLOBALS, name) ? GLOBALS[name] : undefined;
    if (global !== undefined)
      return this.refuse(node, `\`${name}\` is not available in prepare.js.`, global);
    const names: string[] = [];
    for (let at: Scope | undefined = scope; at !== undefined; at = at.parent)
      names.push(...at.names.keys());
    const near = didYouMean(name, names);
    return this.refuse(
      node,
      `\`${name}\` is not declared in prepare.js.`,
      near === undefined
        ? "Read a field of the input, or declare it."
        : `Did you mean \`${near}\`?`,
    );
  }

  private asText(value: Lowered, node: Node): PrepareValue {
    this.need(value, node, ["string", "number"], "text or a number");
    return value.ir;
  }

  private template(node: Node, scope: Scope): Lowered {
    const quasis = children(node, "quasis");
    const expressions = children(node, "expressions").map((item) => ({
      item,
      value: this.value(item, scope),
    }));
    const parts = quasis.flatMap((quasi, index): PrepareValue[] => {
      const cooked = (quasi.value as { readonly cooked?: unknown }).cooked;
      const expression = expressions[index];
      return [
        ...(typeof cooked === "string" && cooked !== "" ? [cooked] : []),
        ...(expression === undefined ? [] : [this.asText(expression.value, expression.item)]),
      ];
    });
    return {
      ir: { concat: parts },
      shape: this.scalar("text", node, ...expressions.map(({ value }) => value.shape)),
    };
  }

  private spread(node: Node, scope: Scope): readonly [PrepareSpread, Shape] {
    const argument = child(node, "argument")!;
    const list = this.iterable(argument, scope);
    return [{ spread: list.ir }, this.items(list, argument) ?? NONE];
  }

  private array(node: Node, scope: Scope): Lowered {
    const { elements } = node;
    if (Array.isArray(elements) && elements.includes(null))
      return this.refuse(node, "This list has a gap.", "Write undefined, or remove the comma.");
    const written = children(node, "elements");
    const spreads = written.some((item) => item.type === "SpreadElement");
    const parts = written.map((item): readonly [PrepareValue | PrepareSpread, Shape] => {
      if (item.type === "SpreadElement") return this.spread(item, scope);
      const value = this.value(item, scope);
      return [value.ir, value.shape];
    });
    const shapes = parts.map(([, shape]) => shape);
    return {
      ir: { list: parts.map(([part]) => part) },
      shape:
        spreads || shapes.length === 0
          ? this.listOf(node, join(...shapes))
          : this.tuple(node, shapes),
    };
  }

  private object(node: Node, scope: Scope): Lowered {
    const id = this.site(node, "record");
    const entries: (readonly [string, PrepareValue] | PrepareSpread)[] = [];
    const parts: RecordPart[] = [];
    const written = children(node, "properties");
    for (const [index, property] of written.entries()) {
      const cell = this.cell(node, `field${index}`);
      if (property.type === "SpreadElement") {
        const argument = child(property, "argument")!;
        const [from, given] = this.apart(() => {
          const value = this.value(argument, scope);
          // Spreading nothing adds nothing, so a missing object is allowed.
          this.read(value.shape, "condition", argument);
          return value;
        });
        const { shape } = from;
        const later = new Set(
          written.slice(index + 1).flatMap((item) => keyName(child(item, "key")) ?? []),
        );
        const kept = given.effect || this.demand?.spread(id, shape, later) === true;
        if (kept) this.keep(given);
        else this.leave(given);
        const kind = this.kindOf(shape);
        if (kind !== "record" && kind !== "unknown" && kind !== "none")
          this.report(
            argument,
            "invalid-binding-type",
            `\`...\` in an object copies an object, and this is ${describe(shape)}.`,
            "Name the field that holds it.",
          );
        this.grow(cell, shape);
        if (kept) entries.push({ spread: from.ir });
        parts.push({ spread: cell });
        continue;
      }
      const name = keyName(child(property, "key"));
      const value = child(property, "value");
      if (
        property.type !== "ObjectProperty" ||
        property.computed === true ||
        name === undefined ||
        value === undefined ||
        FORBIDDEN.has(name)
      ) {
        this.refuse(
          property,
          "An object here has fields with fixed names.",
          "Use a Map for names that come from the input: new Map(), then map.set(key, value).",
        );
        continue;
      }
      const [lowered, given] = this.apart(() => this.value(value, scope));
      this.grow(cell, lowered.shape);
      parts.push({ name, cell });
      if (given.effect || this.demand?.field(id, name) === true) {
        this.keep(given);
        entries.push([name, lowered.ir]);
      } else this.leave(given);
    }
    let added = this.added.get(id);
    if (added === undefined) this.added.set(id, (added = new Map()));
    return { ir: { record: entries }, shape: { kind: "record", id, parts, added } };
  }

  // ── Fields and items ──────────────────────────────────────────────────────

  /** Check that something can have fields before one is read. */
  private owner(value: Lowered, node: Node, what: string): void {
    if (this.absent(value.shape, node, what)) return;
    this.read(value.shape, "value", node, ["object"]);
  }

  /** Read a field, an item or a call as a link of the chain it is in. */
  private link(written: Node, scope: Scope): Linked {
    const node = unwrap(written);
    const linked = /MemberExpression$/.test(node.type)
      ? this.access(node, scope)
      : this.call(node, scope);
    this.look(linked.shape);
    return linked;
  }

  /** What a whole chain gives. When a `?.` in it finds nothing, everything after it is skipped. */
  private unlinked({ ir, shape, skip }: Linked): Lowered {
    if (skip === undefined) return { ir, shape };
    const members = membersOf(shape).map((item) =>
      item.kind === "input"
        ? {
            ...item,
            proven: new Set([...item.proven].filter((path) => !skip.assumed.has(path))),
          }
        : item,
    );
    // A field of the input says by its path that it can be left out.
    const missing = skip.absent || members.some((item) => item.kind !== "input");
    return { ir, shape: join(...members, ...(missing ? [ABSENT] : [])) };
  }

  /** The value a field or a method is read from, with what a `?.` before or at this point skips. */
  private ownerOf(object: Node, at: Node, scope: Scope): Linked {
    if (at.optional !== true)
      return at.type.startsWith("Optional") &&
        /(?:Member|Call)Expression$/.test(unwrap(object).type)
        ? this.link(object, scope)
        : this.value(object, scope);
    const owner = this.value(object, scope);
    this.read(owner.shape, "condition", object);
    if (isCertain(owner.shape, this.options.nullableRows)) return owner;
    const shape = present(owner.shape);
    const proven = (of: Shape) =>
      membersOf(of).flatMap((item) => (item.kind === "input" ? [...item.proven] : []));
    const before = new Set(proven(owner.shape));
    return {
      ir: owner.ir,
      shape,
      skip: {
        absent: mayBeAbsent(owner.shape),
        assumed: new Set(proven(shape).filter((path) => !before.has(path))),
      },
    };
  }

  /** What is read from an owner, as a link of the same chain. */
  private linked(node: Node, scope: Scope, { ir, shape }: Lowered, skip: Skip | undefined): Linked {
    const known = this.known(node, scope, shape);
    if (skip === undefined) return { ir, shape: known };
    const key = this.keyOf(node, scope);
    // A link proved present was not skipped.
    const proved = key !== undefined && this.state?.facts.has(key) === true;
    return { ir: skipping(ir), shape: known, skip: proved ? undefined : skip };
  }

  private access(node: Node, scope: Scope): Linked {
    const object = child(node, "object")!;
    const property = child(node, "property")!;
    const [held, given] = this.apart(() => this.ownerOf(object, node, scope));
    // A field of a value known now is written out, so nothing is read of what holds it.
    if (held.shape.kind !== "constant" || node.computed === true || given.effect) this.keep(given);
    else this.leave(given);
    let result: Lowered;
    if (node.computed === true) {
      const literal = property.type === "StringLiteral" ? text(property, "value") : undefined;
      if (literal !== undefined) result = this.member(held, literal, node, true);
      else {
        const index = this.value(property, scope);
        this.need(index, property, ["number"], "a position in a list");
        const at = unwrap(property);
        const binding =
          at.type === "Identifier" ? this.lookup(scope, text(at, "name") ?? "") : undefined;
        const counter =
          binding?.kind === "counter" &&
          (!this.options.nullableRows || binding.limit === `${this.keyOf(object, scope)}.length`);
        const item = this.itemAt(held, index.ir, object);
        result = counter
          ? {
              ...item,
              shape: this.options.nullableRows
                ? without(item.shape, "undefined")
                : present(item.shape),
            }
          : item;
      }
    } else {
      const name = text(property, "name") ?? "";
      result =
        name === "length" || name === "size"
          ? this.measure(held, name, node, object)
          : this.member(held, name, node, true);
    }
    return this.linked(node, scope, result, held.skip);
  }

  private isInput(shape: Shape): boolean {
    return membersOf(shape).some((item) => item.kind === "input");
  }

  /** Read `value.name`. `owned` says the owner still has to be checked. */
  private member(owner: Lowered, name: string, node: Node, check: boolean): Lowered {
    const ir: PrepareValue = { field: name, of: owner.ir };
    const written = child(node, "object") ?? node;
    if (check) this.owner(owner, written, `an object with \`${name}\``);
    const shape = present(owner.shape);
    if (shape.kind === "none") return { ir, shape: NONE };
    readsField(this.notes, shape, name);
    if (FORBIDDEN.has(name))
      return this.refuse(node, `\`${name}\` is not a field of data.`, "Read another field.");
    const found = fieldOf(shape, name);
    // A field of a value known now is written out, so only the strings a message uses travel with it.
    if (found?.kind === "constant" && owner.shape.kind === "constant") {
      const literal = { lit: found.value };
      const [table, ...path] = found.path;
      const where = this.at(child(node, "property") ?? child(node, "key") ?? node);
      if (table === "strings") this.strings.set(literal, { path, where });
      return { ir: literal, shape: found };
    }
    if (found !== undefined) return { ir, shape: found };
    const near = didYouMean(name, fieldNames(shape));
    const kind = this.kindOf(shape);
    return this.report(
      child(node, "property") ?? node,
      "unknown-field",
      kind === "record"
        ? `Nothing sets \`${name}\` on this object.`
        : `\`${name}\` is not a field of ${describe(shape)}.`,
      near !== undefined
        ? `Did you mean \`${near}\`?`
        : (REPLACED[name] ?? "Read a field the object has, or set it first."),
    );
  }

  private itemAt(owner: Lowered, index: PrepareValue, node: Node): Lowered {
    const ir: PrepareValue = { item: index, of: owner.ir };
    if (this.absent(owner.shape, node, "a list")) return { ir, shape: NONE };
    this.read(owner.shape, "list", node);
    const position = typeof index === "number" && Number.isInteger(index) && index >= 0;
    const shapes = membersOf(owner.shape).map((item) => {
      const cell = item.kind === "list" && position ? item.tuple?.[index] : undefined;
      if (cell !== undefined) return cell.shape;
      const found = itemOf(item);
      return found === undefined ? undefined : join(found, ABSENT);
    });
    if (shapes.some((item) => item === undefined))
      return this.report(
        node,
        "invalid-binding-type",
        `\`[…]\` reads a list by position, and this is ${describe(owner.shape)}.`,
        "Read a named field with a dot, or a Map with .get(key).",
      );
    return { ir, shape: join(...shapes.filter((item) => item !== undefined)) };
  }

  private measure(owner: Lowered, name: "length" | "size", node: Node, object: Node): Lowered {
    const ir: PrepareValue = { call: name, args: [owner.ir] };
    const kind = this.kindOf(owner.shape);
    if (name === "length") {
      if (kind === "record") return this.member(owner, name, node, true);
      if (kind === "map" || kind === "set")
        return this.report(node, "unknown-field", "A Map and a Set have a size.", "Write .size.");
      this.need(owner, object, ["array", "string"], "a list or text");
    } else {
      if (kind !== "map" && kind !== "set" && kind !== "none")
        return kind === "list"
          ? this.report(node, "unknown-field", "A list has a length.", "Write .length.")
          : this.member(owner, name, node, true);
      this.absent(owner.shape, object, "a Map or a Set");
    }
    return { ir, shape: this.scalar("number", node, this.contents(owner.shape)) };
  }

  /** The value a count or a joined text was computed from: a list, or for one built here its rows. */
  private contents(shape: Shape): Shape {
    if (this.isInput(shape)) return shape;
    return join(
      ...membersOf(shape).map((item) =>
        item.kind === "map" ? item.value.shape : (itemOf(item) ?? NONE),
      ),
    );
  }

  // ── Operators ─────────────────────────────────────────────────────────────

  private orElse(shape: Shape): Shape {
    return present(shape);
  }

  private logical(operator: string, left: Node, right: Node, scope: Scope): Lowered {
    const first = this.value(left, scope);
    this.read(first.shape, "condition", left);
    const before = this.state;
    this.state = learn(
      before,
      operator === "??" ? [] : this.proves(left, scope, operator === "&&"),
    );
    const second = this.value(right, scope);
    this.state = meet(before, this.state);
    if (operator === "&&")
      return {
        ir: { and: [first.ir, second.ir] },
        // What stops the chain is off: nothing, false, 0 or empty text.
        shape: join(
          second.shape,
          ...membersOf(first.shape).filter(
            (item) => item.kind !== "record" && item.kind !== "list",
          ),
        ),
      };
    return {
      ir: operator === "||" ? { or: [first.ir, second.ir] } : { fallback: [first.ir, second.ir] },
      shape: join(this.orElse(first.shape), second.shape),
    };
  }

  private unary(node: Node, scope: Scope): Lowered {
    const argument = child(node, "argument")!;
    if (node.operator === "!")
      return { ir: { not: this.condition(argument, scope) }, shape: this.scalar("boolean", node) };
    if (node.operator === "-") {
      const value = this.value(argument, scope);
      this.need(value, argument, ["number"], "a number");
      return {
        // JSON has no -0, and 0 - x is 0 where -x is -0.
        ir:
          typeof value.ir === "number" && value.ir !== 0
            ? -value.ir
            : { op: "*", args: [-1, value.ir] },
        shape: this.scalar("number", node, value.shape),
      };
    }
    return this.refuse(
      node,
      `\`${text(node, "operator")}\` is not supported.`,
      node.operator === "typeof"
        ? "The schema fixes each field's type. Check for a missing value with == null."
        : "Send a number in the input.",
    );
  }

  private arithmetic(operator: string, left: Node, right: Node, node: Node, scope: Scope): Lowered {
    const [a, b] = [this.value(left, scope), this.value(right, scope)];
    const kinds: readonly InputKind[] = operator === "+" ? ["number", "string"] : ["number"];
    const what = operator === "+" ? "a number or text" : "a number";
    this.need(a, left, kinds, what);
    this.need(b, right, kinds, what);
    const types = [this.kindOf(a.shape), this.kindOf(b.shape)];
    const type =
      operator !== "+"
        ? "number"
        : types.includes("text")
          ? "text"
          : types.every((kind) => kind === "number")
            ? "number"
            : "unknown";
    return {
      ir: { op: operator as "+", args: [a.ir, b.ir] },
      shape: this.scalar(type, node, a.shape, b.shape),
    };
  }

  private binary(node: Node, scope: Scope): Lowered {
    const operator = text(node, "operator") ?? "";
    const [left, right] = [child(node, "left")!, child(node, "right")!];
    if (ARITHMETIC.has(operator)) return this.arithmetic(operator, left, right, node, scope);
    if (isComparison(operator)) {
      const [a, b] = [this.value(left, scope), this.value(right, scope)];
      this.need(a, left, ["number", "string"], "a number or text");
      this.need(b, right, ["number", "string"], "a number or text");
      return {
        ir: { cmp: COMPARISON[operator], args: [a.ir, b.ir] },
        shape: this.scalar("boolean", node, a.shape, b.shape),
      };
    }
    const nothing = [left, right].map((item) => this.isNothing(unwrap(item)));
    const [isLeft] = nothing;
    const equal = operator.startsWith("=");
    if (["==", "!=", "===", "!=="].includes(operator) && nothing.includes(true)) {
      const target = isLeft === true ? right : left;
      const value = this.value(target, scope);
      this.read(value.shape, "condition", target);
      if (operator.length === 3) {
        if (membersOf(value.shape).some(isUnproven))
          return this.refuse(
            node,
            "A field of the input can be null or left out, and this tells them apart.",
            `Write ${equal ? "==" : "!="} null, which covers both.`,
          );
        const other = this.value(isLeft === true ? left : right, scope);
        return {
          ir: { cmp: equal ? "is" : "isNot", args: [value.ir, other.ir] },
          shape: this.scalar("boolean", node, value.shape),
        };
      }
      const missing: PrepareValue = { missing: value.ir };
      return {
        ir: equal ? missing : { not: missing },
        shape: this.scalar("boolean", node, value.shape),
      };
    }
    if (operator === "===" || operator === "!==") {
      const [a, b] = [this.value(left, scope), this.value(right, scope)];
      this.read(a.shape, "condition", left);
      this.read(b.shape, "condition", right);
      return {
        ir: { cmp: equal ? "is" : "isNot", args: [a.ir, b.ir] },
        shape: this.scalar("boolean", node, a.shape, b.shape),
      };
    }
    return this.refuse(
      node,
      `\`${operator}\` is not supported.`,
      operator === "==" || operator === "!="
        ? `Write ${operator}=, or compare with null.`
        : operator === "in"
          ? "Check the field for a value with != null."
          : "Write the operation with +, -, *, / or %.",
    );
  }

  // ── Calls ─────────────────────────────────────────────────────────────────

  private isFunction(node: Node): boolean {
    return /^(?:ArrowFunction|Function)(?:Expression|Declaration)$/.test(node.type);
  }

  private plainFunction(node: Node): boolean {
    if (node.async !== true && node.generator !== true) return true;
    this.refuse(
      node,
      "prepare and its functions are synchronous.",
      "Remove async, and read what the message needs before the send.",
    );
    return false;
  }

  private argument(node: Node, scope: Scope): { readonly value: Lowered; readonly given: Notes } {
    const [value, given] = this.apart(() => this.value(node, scope));
    return { value, given };
  }
  private args(nodes: readonly Node[], scope: Scope): readonly (Lowered & { node: Node })[] {
    return nodes.map((node) => ({ ...this.value(node, scope), node }));
  }

  private call(node: Node, scope: Scope): Linked {
    const callee = unwrap(child(node, "callee")!);
    const written = children(node, "arguments");
    if (callee.type === "Identifier") {
      const name = text(callee, "name") ?? "";
      const binding = this.lookup(scope, name);
      if (binding?.kind === "function") return this.expand(node, binding, written, scope);
      if (binding === undefined && (name === "String" || name === "Boolean")) {
        const [argument, extra] = written;
        if (argument === undefined || extra !== undefined)
          return this.refuse(node, `\`${name}\` takes one value.`, `Write ${name}(value).`);
        if (name === "Boolean")
          return {
            ir: { not: { not: this.condition(argument, scope) } },
            shape: this.scalar("boolean", node),
          };
        const value = this.value(argument, scope);
        this.need(value, argument, ["string", "number", "boolean"], "text or a number");
        return {
          ir: { call: "text", args: [value.ir] },
          shape: this.scalar("text", node, value.shape),
        };
      }
      return binding === undefined
        ? this.unknownName(callee, name, scope)
        : this.refuse(callee, `\`${name}\` is not a function.`, "Read it without calling it.");
    }
    if (!/MemberExpression$/.test(callee.type) || callee.computed === true)
      return this.refuse(node, "This call is not supported.", "Call a function by its name.");
    const object = unwrap(child(callee, "object")!);
    const method = text(child(callee, "property")!, "name") ?? "";
    if (object.type === "Identifier") {
      const global = text(object, "name") ?? "";
      const binding = this.lookup(scope, global);
      if (binding?.kind === "fmt") return this.format(node, method, written, scope);
      if (binding === undefined) return this.global(node, object, global, method, written, scope);
    }
    return this.method(node, callee, method, written, scope);
  }

  private format(node: Node, name: string, written: readonly Node[], scope: Scope): Lowered {
    const formatter = FORMATTER_NAMES.find((item) => item === name);
    if (formatter === undefined)
      return this.refuse(
        node,
        `fmt has no \`${name}\`.`,
        `The formatters are ${FORMATTER_NAMES.join(", ")}.`,
      );
    const args = this.args(written, scope);
    for (const { shape } of args) readsWhole(this.notes, shape);
    const [first, second] = args;
    if (first === undefined)
      return this.refuse(node, `fmt.${name} needs a value.`, `Write fmt.${name}(value).`);
    if (name === "list") this.items(first, first.node);
    else if (name === "date" || name === "time")
      this.need(first, first.node, ["string"], "a date as ISO text");
    else this.need(first, first.node, ["number"], "a number");
    if (name === "money" && second !== undefined)
      this.need(second, second.node, ["string"], "a currency code");
    const { dateStyle } = this.options;
    const style: readonly PrepareValue[] =
      name === "date" && second === undefined && dateStyle !== undefined
        ? [{ lit: dateStyle }]
        : [];
    return {
      ir: { format: formatter, args: [...args.map((arg) => arg.ir), ...style] },
      shape: this.scalar("text", node, ...args.map((arg) => arg.shape)),
    };
  }

  private global(
    node: Node,
    object: Node,
    owner: string,
    method: string,
    written: readonly Node[],
    scope: Scope,
  ): Lowered {
    if (owner === "Math" && MATH.has(method)) {
      const args = written.map((item): readonly [PrepareValue | PrepareSpread, Shape] => {
        if (item.type === "SpreadElement") return this.spread(item, scope);
        const value = this.value(item, scope);
        this.need(value, item, ["number"], "a number");
        return [value.ir, value.shape];
      });
      return args.length === 0
        ? this.refuse(node, `Math.${method} needs a number.`, "Pass at least one.")
        : {
            ir: { call: method as PrepareCall, args: args.map(([arg]) => arg) },
            shape: this.scalar("number", node, ...args.map(([, shape]) => shape)),
          };
    }
    if (owner === "Math")
      return this.refuse(
        node,
        `Math.${method} is not supported.`,
        method === "random"
          ? "A message is the same each time it is rendered. Send the value in the input."
          : `The functions are ${[...MATH].join(", ")}.`,
      );
    if (owner === "Map" && method === "groupBy") {
      const [list, key, extra] = written;
      if (list === undefined || key === undefined || extra !== undefined)
        return this.refuse(node, "Map.groupBy takes a list and a key.", GROUP);
      const rows = this.value(list, scope);
      const item = this.items(rows, list);
      const lambda = this.callback(node, key, scope, [item ?? NONE, this.scalar("number", node)]);
      this.read(lambda.shape, "value", key);
      return {
        ir: { each: "group", of: rows.ir, as: lambda.as, do: lambda.do },
        shape: this.mapOf(node, lambda.shape, this.listOf(node, item ?? NONE, "rows")),
      };
    }
    if (owner === "Array" && method === "from" && written.length === 1) {
      const list = this.iterable(written[0]!, scope);
      const item = this.items(list, written[0]!);
      return { ir: { list: [{ spread: list.ir }] }, shape: this.listOf(node, item ?? NONE) };
    }
    if (owner === "Object" || owner === "Array")
      return this.refuse(
        node,
        `${owner}.${method} is not supported.`,
        method === "groupBy"
          ? `${GROUP} An object would put keys that look like numbers first.`
          : owner === "Array"
            ? "Write [...items]."
            : "Name the fields you need, or send a list of { name, value } rows.",
      );
    return this.unknownName(object, owner, scope);
  }

  private construct(node: Node, scope: Scope): Lowered {
    const name = text(unwrap(child(node, "callee")!), "name") ?? "";
    const [argument, extra] = children(node, "arguments");
    if ((name !== "Map" && name !== "Set") || this.lookup(scope, name) !== undefined)
      return this.refuse(
        node,
        `\`new ${name}\` is not supported.`,
        GLOBALS[name] ?? "Use a list, an object, a Map or a Set.",
      );
    if (extra !== undefined)
      return this.refuse(extra, `\`new ${name}\` takes one list.`, `Write new ${name}(items).`);
    const from = argument === undefined ? undefined : this.gathered(argument, scope);
    const item = from === undefined ? undefined : this.items(from, argument!);
    const call = name === "Map" ? "map" : "unique";
    const ir: PrepareValue = { call, args: from === undefined ? [] : [from.ir] };
    if (name === "Set") {
      const cell = this.cell(node, "item");
      this.grow(cell, item ?? NONE);
      return { ir, shape: { kind: "set", cell } };
    }
    const pairs = membersOf(item ?? NONE).map((pair) =>
      pair.kind === "list" && pair.tuple?.length === 2 ? pair.tuple : undefined,
    );
    if (pairs.includes(undefined))
      return this.refuse(
        argument!,
        "A Map is made from pairs of a key and a value.",
        "Write new Map(items.map((item) => [item.id, item])).",
      );
    return {
      ir,
      shape: this.mapOf(
        node,
        join(...pairs.map((pair) => pair![0]!.shape)),
        join(...pairs.map((pair) => pair![1]!.shape)),
      ),
    };
  }

  /** Expand a function where it is called. */
  private expand(
    node: Node,
    target: Extract<Binding, { kind: "function" }>,
    written: readonly Node[],
    scope: Scope,
  ): Lowered {
    const spread = written.find((item) => item.type === "SpreadElement");
    if (spread !== undefined)
      return this.refuse(spread, "`...` cannot fill a function's arguments.", "Pass the list.");
    const result = this.statementCall !== node;
    const args = written.map((item) => ({
      node: item,
      ...this.argument(item, scope),
    }));
    return this.enter(node, target, () => {
      const inside = this.inner(target.scope);
      const params = children(target.node, "params");
      // Arguments are read before the function's own names exist, so none can hide another. All of
      // them are computed before a default or a pattern is, and a name takes its value either way.
      const first = params.findIndex((param) => param.type !== "Identifier");
      const staged: PrepareStep[] = [];
      const bound: PrepareStep[] = [];
      for (const [index, param] of params.entries()) {
        const arg = args[index];
        if (arg === undefined) {
          bound.push(
            ...this.bind(param, { ir: { absent: true }, shape: ABSENT }, inside, false, param),
          );
          continue;
        }
        const { value, given, node: from } = arg;
        const waits = param.type !== "Identifier" && (index > first || index < args.length - 1);
        if (!waits) {
          staged.push(
            ...this.using(value.ir, given, () => this.bind(param, value, inside, false, from)),
          );
          continue;
        }
        const id = this.unique(param, "_argument");
        const held: Lowered = { ir: { get: id }, shape: value.shape };
        staged.push(
          ...this.using(value.ir, given, () => {
            const steps = this.bind(param, held, inside, false, from);
            bound.push(...steps);
            return steps.length === 0 ? [] : [{ let: id, value: value.ir }];
          }),
        );
      }
      for (const { value, given } of args.slice(params.length))
        staged.push(...this.using(value.ir, given, () => []));
      const [body, shape] = this.functionBody(target.node, inside, result);
      return { ir: { run: [...staged, ...bound, ...body] }, shape };
    });
  }

  private enter<Result extends { readonly shape: Shape }>(
    site: Node,
    target: { readonly node: Node },
    run: () => Result,
  ): Result | Lowered {
    if (this.calls.some((call) => call.target === target.node))
      return this.refuse(site, "This function calls itself.", "Write the repetition as a loop.");
    if (this.calls.length >= MAX_CALL_DEPTH || ++this.expanded > MAX_CALLS)
      return this.refuse(
        site,
        "This file calls its functions too many times to compile.",
        "Call fewer functions inside one another.",
      );
    this.calls.push({ site, target: target.node });
    const { loops } = this;
    this.loops = [];
    const result = run();
    this.loops = loops;
    this.calls.pop();
    return result;
  }

  /** A function's steps and what it returns. `result` says whether anything reads that. */
  private functionBody(node: Node, scope: Scope, result: boolean): readonly [PrepareStep[], Shape] {
    if (!this.plainFunction(node)) return [[], NONE];
    const body = child(node, "body")!;
    if (body.type !== "BlockStatement") {
      const [value, given] = this.apart(() => this.value(body, scope));
      const src = this.src(body);
      const steps = this.using(value.ir, given, () => (result ? [{ return: value.ir }] : []));
      return [steps.map((step) => ({ ...step, src })), value.shape];
    }
    const outer = this.frame;
    const id = this.site(node, "function");
    const frame: Frame = { id, result, returned: NONE, exits: [] };
    this.frame = frame;
    const steps = this.block(children(body, "body"), scope);
    // Without a return at the end a function gives nothing.
    if (this.state !== undefined) frame.returned = join(frame.returned, ABSENT);
    this.state = meet(this.state, ...frame.exits);
    this.frame = outer;
    return [steps, frame.returned];
  }

  /** A function given to a list method, run once per item. */
  private callback(
    node: Node,
    written: Node,
    scope: Scope,
    given: readonly Shape[],
    result = true,
  ): {
    readonly as: readonly string[];
    readonly do: PrepareBlock;
    readonly shape: Shape;
    readonly keeps: readonly string[];
  } {
    const direct = unwrap(written);
    const nothing = { as: [], do: [], shape: NONE, keeps: [] } as const;
    let target: { readonly node: Node; readonly scope: Scope } | undefined;
    if (this.isFunction(direct)) target = { node: direct, scope };
    if (direct.type === "Identifier") {
      const name = text(direct, "name") ?? "";
      const binding = this.lookup(scope, name);
      if (binding?.kind === "function") target = binding;
      if (binding === undefined && name === "Boolean") {
        const id = this.unique(direct, "_item");
        this.read(given[0]!, "condition", direct);
        return {
          as: [id],
          do: [{ return: { not: { not: { get: id } } } }],
          shape: this.scalar("boolean", direct),
          keeps: [variableKey(id)],
        };
      }
    }
    if (target === undefined) {
      this.refuse(written, "This method takes a function.", "Write (item) => … here.");
      return nothing;
    }
    const { node: fn, scope: outer } = target;
    const params = children(fn, "params");
    if (params.length > given.length) {
      this.refuse(
        params[given.length]!,
        `This function is given ${given.length === 1 ? "one value" : `${given.length} values`}.`,
        "Read the list by its name.",
      );
      return nothing;
    }
    const lowered = this.enter(written, target, () =>
      this.repeated(
        node,
        () => {
          const inside = this.inner(outer);
          const steps: PrepareStep[] = [];
          const as = params.map((param, index) => {
            if (param.type === "Identifier")
              return this.declare(inside, param, text(param, "name") ?? "", false, given[index]!);
            const id = this.unique(param, "_item");
            steps.push(
              ...this.bind(param, { ir: { get: id }, shape: given[index]! }, inside, false, param),
            );
            return id;
          });
          const [body, shape] = this.functionBody(fn, inside, result);
          const expression = unwrap(child(fn, "body")!);
          return {
            as,
            do: [...steps, ...body],
            shape,
            // What a one-expression test proves about the rows it keeps.
            keeps:
              expression.type === "BlockStatement" ? [] : this.proves(expression, inside, true),
          };
        },
        (_loop, head) => [head],
        false,
      ),
    );
    return "as" in lowered ? lowered : nothing;
  }

  private method(
    node: Node,
    callee: Node,
    name: string,
    written: readonly Node[],
    scope: Scope,
  ): Linked {
    const object = child(callee, "object")!;
    const owner = this.ownerOf(object, callee, scope);
    if (CHANGING.has(name)) this.changes(owner.shape);
    if (this.absent(owner.shape, object, `a value with \`${name}\``))
      return { ir: { absent: true }, shape: NONE };
    const result = this.apply(node, object, owner, name, written, scope);
    return this.linked(node, scope, result, owner.skip);
  }

  /** `keys()`, `values()` or `entries()`, which go over a collection and are no list of it. */
  private visit(
    node: Node,
    owner: Lowered,
    name: PrepareVisit,
    item: Shape,
    ignored: readonly Lowered[],
  ): Lowered {
    if (!this.visited.has(node)) {
      const written = this.spelled(node);
      return this.refuse(
        node,
        `\`.${name}()\` is what a loop goes over, and it is no list.`,
        written.endsWith("…")
          ? `Spread it into a list, such as [...map.${name}()].`
          : `Write [...${written}].`,
      );
    }
    const shape = this.over(this.listOf(node, item), owner.shape);
    if (ignored.length === 0) return { ir: { visit: name, of: owner.ir }, shape };
    // The method uses none of its arguments, and they are computed before it is called.
    const id = this.unique(node, "_visited");
    const steps: PrepareStep[] = [
      { let: id, value: owner.ir },
      ...ignored.map(({ ir }) => ({ do: ir })),
      { return: { get: id } },
    ];
    return { ir: { visit: name, of: { run: steps } }, shape };
  }

  private apply(
    node: Node,
    object: Node,
    owner: Lowered,
    name: string,
    written: readonly Node[],
    scope: Scope,
  ): Lowered {
    const kind = this.kindOf(owner.shape);
    if (kind === "none") {
      // Nothing is known yet. Read the arguments, so that what they hold is.
      for (const item of written)
        if (item.type !== "SpreadElement" && !this.isFunction(unwrap(item)))
          this.value(item, scope);
      return { ir: { absent: true }, shape: NONE };
    }
    if (Object.hasOwn(REPLACED, name))
      return this.refuse(
        child(unwrap(child(node, "callee")!), "property")!,
        `\`.${name}()\` is not supported.`,
        REPLACED[name]!,
      );
    if (kind === "map") return this.mapMethod(node, owner, name, written, scope);
    if (kind === "set") return this.setMethod(node, owner, name, written, scope);
    if (kind === "text") return this.textMethod(node, object, owner, name, written, scope);
    if (kind === "list" || kind === "unknown") {
      if (kind === "unknown" && TEXT_ONLY.has(name))
        return this.textMethod(node, object, owner, name, written, scope);
      return this.listMethod(node, object, owner, name, written, scope);
    }
    return this.unsupported(node, name, describe(owner.shape), []);
  }

  private unsupported(node: Node, name: string, what: string, methods: readonly string[]): Lowered {
    const property = child(unwrap(child(node, "callee")!), "property") ?? node;
    const near = didYouMean(name, methods);
    return this.refuse(
      property,
      `\`.${name}()\` is not supported on ${what}.`,
      near !== undefined
        ? `Did you mean \`.${near}()\`?`
        : methods.length === 0
          ? "Read its fields."
          : `The methods are ${methods.join(", ")}.`,
    );
  }

  private mapMethod(
    node: Node,
    owner: Lowered,
    name: string,
    written: readonly Node[],
    scope: Scope,
  ): Lowered {
    const maps = membersOf(owner.shape).filter((item) => item.kind === "map");
    const keys = join(...maps.map((item) => item.key.shape));
    const values = join(...maps.map((item) => item.value.shape));
    const args = this.args(written, scope);
    const [key, value] = args;
    const call = (result: Shape): Lowered => ({
      ir: { call: name as PrepareCall, args: [owner.ir, ...args.map((arg) => arg.ir)] },
      shape: result,
    });
    if (key !== undefined && ["get", "has", "set", "delete"].includes(name))
      this.read(key.shape, "value", key.node);
    switch (name) {
      case "get": {
        if (key === undefined)
          return this.refuse(node, "`.get()` needs a key.", "Write groups.get(key).");
        const target = this.keyOf(child(unwrap(child(node, "callee")!), "object")!, scope);
        const at = this.keyOf(key.node, scope);
        const has =
          target !== undefined &&
          at !== undefined &&
          this.state?.facts.has(`${target}.has(${at})`) === true;
        return call(has ? values : join(values, ABSENT));
      }
      case "has":
        return call(this.scalar("boolean", node));
      case "delete":
        if (maps.some((item) => this.isShared(item.key.id, node))) return call(NONE);
        if (this.state !== undefined) this.state = forget(forget(this.state, ".get("), ".has(");
        return call(this.scalar("boolean", node));
      case "set": {
        if (key === undefined || value === undefined)
          return this.refuse(
            node,
            "`.set()` needs a key and a value.",
            "Write map.set(key, value).",
          );
        for (const item of maps) {
          if (this.isShared(item.key.id, node)) continue;
          this.grow(item.key, key.shape);
          this.grow(item.value, value.shape);
        }
        const target = this.keyOf(child(unwrap(child(node, "callee")!), "object")!, scope);
        const at = this.keyOf(key.node, scope);
        const certain = isCertain(value.shape, this.options.nullableRows);
        if (this.state !== undefined && !certain) this.state = forget(this.state, ".get(");
        if (target !== undefined && at !== undefined)
          this.state = learn(this.state, [
            `${target}.has(${at})`,
            ...(certain ? [`${target}.get(${at})`] : []),
          ]);
        return call(owner.shape);
      }
      case "keys":
        return this.visit(node, owner, name, keys, args);
      case "values":
        return this.visit(node, owner, name, values, args);
      case "entries":
        return this.visit(node, owner, name, join(...maps.map((item) => item.entry)), args);
      default:
        return this.unsupported(
          node,
          name,
          "a Map",
          name === "forEach" ? ["for (const [key, value] of map)"] : MAP_METHODS,
        );
    }
  }

  private setMethod(
    node: Node,
    owner: Lowered,
    name: string,
    written: readonly Node[],
    scope: Scope,
  ): Lowered {
    const sets = membersOf(owner.shape).filter((item) => item.kind === "set");
    const args = this.args(written, scope);
    const [value] = args;
    const call = (result: Shape): Lowered => ({
      ir: { call: name as PrepareCall, args: [owner.ir, ...args.map((arg) => arg.ir)] },
      shape: result,
    });
    if (name === "values" || name === "keys")
      return this.visit(node, owner, name, join(...sets.map((item) => item.cell.shape)), args);
    if (value === undefined || !["add", "has", "delete"].includes(name))
      return this.unsupported(node, name, "a Set", SET_METHODS);
    this.read(value.shape, "value", value.node);
    if (name === "has") return call(this.scalar("boolean", node));
    for (const item of sets)
      if (!this.isShared(item.cell.id, node) && name === "add") this.grow(item.cell, value.shape);
    return call(name === "add" ? owner.shape : this.scalar("boolean", node));
  }

  private textMethod(
    node: Node,
    object: Node,
    owner: Lowered,
    name: string,
    written: readonly Node[],
    scope: Scope,
  ): Lowered {
    const result = TEXT_METHODS[name];
    if (result === undefined)
      return this.unsupported(node, name, "text", Object.keys(TEXT_METHODS));
    this.need(owner, object, ["string"], "text");
    const args = this.args(written, scope);
    if (args.length < result.min || args.length > result.max)
      return this.refuse(
        node,
        `\`.${name}()\` takes ${result.min === result.max ? result.min : `${result.min} to ${result.max}`} values here.`,
        `Write .${name}(${result.example}).`,
      );
    for (const [index, arg] of args.entries()) {
      const wants = result.args[index] ?? "string";
      this.need(arg, arg.node, [wants], wants === "string" ? "text" : "a number");
    }
    const from = this.scalar(
      result.gives === "list" ? "text" : result.gives,
      node,
      owner.shape,
      ...args.map((arg) => arg.shape),
    );
    return {
      ir: { call: name as PrepareCall, args: [owner.ir, ...args.map((arg) => arg.ir)] },
      shape:
        result.gives === "list"
          ? this.listOf(node, from)
          : name === "at"
            ? join(from, ABSENT)
            : from,
    };
  }

  /** concat and flatMap take one level off lists and keep other values as they are. */
  private flattened(shape: Shape, spread?: Node): Shape {
    return join(
      ...membersOf(shape).map((part) => {
        if (part.kind === "input") {
          if (this.kindOf(part) !== "list") return part;
          // concat reads this list even if the message only counts the result.
          if (spread !== undefined) this.read(part, "list", spread);
        }
        return itemOf(part) ?? part;
      }),
    );
  }

  private listMethod(
    node: Node,
    object: Node,
    owner: Lowered,
    name: string,
    written: readonly Node[],
    scope: Scope,
  ): Lowered {
    if (EACH_METHODS.has(name)) return this.eachMethod(node, object, owner, name, written, scope);
    const item = this.items(owner, object) ?? NONE;
    const number = (type: "number" | "boolean" = "number") =>
      this.scalar(type, node, this.contents(owner.shape));
    const call = (shape: Shape, args: readonly (PrepareValue | PrepareSpread)[]): Lowered => ({
      ir: { call: name as PrepareCall, args: [owner.ir, ...args] },
      shape,
    });
    if (name === "push" || name === "concat") {
      const parts = written.map((part): readonly [PrepareValue | PrepareSpread, Shape] => {
        if (part.type === "SpreadElement") {
          const [spread, argument] = this.spread(part, scope);
          return [spread, name === "concat" ? this.flattened(argument, part) : argument];
        }
        const value = this.value(part, scope);
        if (name === "push") return [value.ir, value.shape];
        const list = this.items(value, part);
        return [value.ir, list ?? NONE];
      });
      const added = join(...parts.map(([, shape]) => shape));
      const args = parts.map(([part]) => part);
      if (name === "concat") return call(this.listOf(node, join(item, added)), args);
      for (const list of membersOf(owner.shape)) {
        if (list.kind !== "list") this.changesInput(list, object);
        else if (!this.isShared(list.cell.id, object)) this.grow(list.cell, added);
      }
      return call(number(), args);
    }
    if (name === "sort" || name === "reverse") {
      const fresh = unwrap(object);
      // A list nothing else holds can be reordered where it is.
      const owned =
        fresh.type === "ArrayExpression" ||
        (/CallExpression$/.test(fresh.type) &&
          FRESH.has(
            text(child(unwrap(child(fresh, "callee")!), "property") ?? fresh, "name") ?? "",
          ));
      if (!owned)
        return this.refuse(
          child(unwrap(child(node, "callee")!), "property")!,
          `\`.${name}()\` changes the list where it is.`,
          name === "sort"
            ? "Write const sorted = items.toSorted((a, b) => a.price - b.price)."
            : "Write const reversed = items.toReversed().",
        );
      return name === "sort"
        ? this.eachMethod(node, object, owner, "toSorted", written, scope)
        : {
            ir: {
              call: "toReversed",
              args: [owner.ir, ...this.args(written, scope).map((arg) => arg.ir)],
            },
            shape: this.listOf(node, item),
          };
    }
    const args = this.args(written, scope);
    const irs = args.map((arg) => arg.ir);
    switch (name) {
      case "slice":
        for (const arg of args) this.need(arg, arg.node, ["number"], "a position in the list");
        return call(this.listOf(node, item), irs);
      case "toReversed":
        return call(this.listOf(node, item), irs);
      case "at":
        for (const arg of args) this.need(arg, arg.node, ["number"], "a position in the list");
        return call(join(item, ABSENT), irs);
      case "includes":
      case "indexOf":
        this.read(item, "value", object);
        if (args[0] !== undefined) this.read(args[0].shape, "value", args[0].node);
        for (const arg of args.slice(1)) this.need(arg, arg.node, ["number"], "a position");
        return call(number(name === "includes" ? "boolean" : "number"), irs);
      case "join":
        this.need({ ir: null, shape: item }, object, ["string", "number"], "a list of text");
        for (const arg of args) this.need(arg, arg.node, ["string"], "text");
        return call(this.scalar("text", node, item), irs);
      case "entries":
        return this.visit(
          node,
          owner,
          name,
          this.tuple(node, [this.scalar("number", node), item]),
          args,
        );
      case "values":
        return this.visit(node, owner, name, item, args);
      case "keys":
        return this.visit(node, owner, name, this.scalar("number", node), args);
      default:
        return this.unsupported(node, name, "a list", LIST_METHODS);
    }
  }

  private eachMethod(
    node: Node,
    object: Node,
    owner: Lowered,
    name: string,
    written: readonly Node[],
    scope: Scope,
  ): Lowered {
    const item = this.items(owner, object) ?? NONE;
    const [fn, initial, extra] = written;
    if (fn === undefined || extra !== undefined || (initial !== undefined && name !== "reduce"))
      return this.refuse(
        node,
        name === "toSorted" || name === "sort"
          ? "Without a comparison, a list is ordered as text, so 10 comes before 9."
          : `\`.${name}()\` takes one function.`,
        name === "toSorted" || name === "sort"
          ? "Write .toSorted((a, b) => a.price - b.price)."
          : `Write .${name}((item) => …).`,
      );
    const position = this.scalar("number", node);
    const each = (kind: PrepareEach, given: readonly Shape[]) => {
      const lambda = this.callback(node, fn, scope, given, kind !== "forEach");
      return {
        lambda,
        ir: { each: kind, of: owner.ir, as: lambda.as, do: lambda.do } satisfies PrepareValue,
      };
    };
    switch (name) {
      case "map": {
        const { ir, lambda } = each("map", [item, position]);
        return { ir, shape: this.listOf(node, lambda.shape) };
      }
      case "flatMap": {
        const { ir, lambda } = each("flatMap", [item, position]);
        return { ir, shape: this.listOf(node, this.flattened(lambda.shape)) };
      }
      case "filter":
      case "find": {
        const { ir, lambda } = each(name, [item, position]);
        this.read(lambda.shape, "condition", fn);
        const kept = this.kept(item, lambda);
        return {
          ir,
          shape: name === "find" ? join(kept, ABSENT) : this.listOf(node, kept),
        };
      }
      case "some":
      case "every": {
        const { ir, lambda } = each(name, [item, position]);
        this.read(lambda.shape, "condition", fn);
        return { ir, shape: this.scalar("boolean", node, this.contents(owner.shape)) };
      }
      case "forEach":
        return { ir: each("forEach", [item, position]).ir, shape: ABSENT };
      case "toSorted": {
        // `undefined` is put last without being compared.
        const compared = without(item, "undefined");
        const { ir, lambda } = each("sort", [compared, compared]);
        const result = { ir: null, shape: lambda.shape };
        this.need(result, fn, ["number"], "a number that orders two items");
        return { ir, shape: this.listOf(node, item) };
      }
      default: {
        if (initial === undefined)
          return this.refuse(
            node,
            "`.reduce()` without a first value fails on an empty list.",
            "Write .reduce((total, item) => total + item.price, 0).",
          );
        const from = this.value(initial, scope);
        const total = this.cell(node, "total");
        this.grow(total, from.shape);
        const { ir, lambda } = each("reduce", [total.shape, item, position]);
        this.grow(total, lambda.shape);
        return { ir: { ...ir, from: from.ir }, shape: total.shape };
      }
    }
  }

  /** The rows a test keeps, with what the test proved about them. */
  private kept(
    item: Shape,
    lambda: { readonly as: readonly string[]; readonly keeps: readonly string[] },
  ): Shape {
    const row = lambda.as[0];
    if (row === undefined) return item;
    return narrowed(item, variableKey(row), new Set(lambda.keeps));
  }

  // ── The file ──────────────────────────────────────────────────────────────

  private pass(): { readonly steps: PrepareBlock; readonly view: Shape } {
    this.notes = this.blank();
    this.strings.clear();
    this.changed = false;
    this.expanded = 0;
    this.calls = [];
    this.loops = [];
    this.state = {
      variables: new Map([
        [PREPARE_INPUT, { kind: "input", path: [], proven: new Set<string>() } satisfies Shape],
      ]),
      facts: new Set(),
    };
    const file: Scope = { names: new Map(), parent: undefined };
    const statements: Node[] = [];
    let prepare: Node | undefined;
    for (const statement of children(this.program.program, "body")) {
      if (statement.type === "ImportDeclaration") {
        this.import(statement, file);
        continue;
      }
      if (statement.type !== "ExportNamedDeclaration") {
        if (statement.type === "ExportDefaultDeclaration") {
          this.refuse(
            statement,
            "prepare is exported by name.",
            "Write export function prepare({ order }) { … }.",
          );
          prepare ??= child(statement, "declaration");
        } else statements.push(statement);
        continue;
      }
      const declaration = child(statement, "declaration");
      const [declarator] = declaration === undefined ? [] : children(declaration, "declarations");
      const name = keyName(
        child(declaration ?? statement, "id") ?? child(declarator ?? statement, "id"),
      );
      const target =
        declaration?.type === "FunctionDeclaration"
          ? declaration
          : child(declarator ?? statement, "init");
      if (name === EXPORT && target !== undefined && this.isFunction(target)) prepare = target;
      else if (name === EXPORT || declaration === undefined)
        this.refuse(
          statement,
          "prepare is one function.",
          "Write export function prepare({ order }) { … }.",
        );
      else statements.push(declaration);
    }
    this.hoist(statements, file);
    if (prepare === undefined) {
      if (this.notes.findings.length === 0)
        this.report(
          { ...this.program.program, start: 0, end: 0 },
          "prepare-missing",
          "prepare.js exports no function named prepare.",
          "Write export function prepare({ order }) { return { … } }.",
        );
      return { steps: [], view: NONE };
    }
    // Marks what the file itself creates, which every message would share.
    const top = { site: { ...this.program.program, start: -1 }, target: this.program.program };
    this.calls = [top];
    const constants = statements.flatMap((statement) => {
      if (statement.type === "FunctionDeclaration") return this.statement(statement, file);
      if (statement.type === "VariableDeclaration" && statement.kind === "const")
        return this.declaration(statement, file);
      this.refuse(
        statement,
        "Outside prepare, this file holds constants and functions.",
        "Move the statement into prepare, or write const.",
      );
      return [];
    });
    this.calls = [];
    const inside = this.inner(file);
    const params = children(prepare, "params");
    const given: Lowered[] = [
      { ir: { get: PREPARE_INPUT }, shape: holds(this.state, PREPARE_INPUT) },
      this.settings(),
    ];
    if (params.length > given.length)
      this.refuse(
        params[2]!,
        "prepare is given the input, and { strings, locale }.",
        "Remove this parameter.",
      );
    const bound = params
      .slice(0, given.length)
      .flatMap((param, index) => this.bind(param, given[index]!, inside, false, param));
    const [steps, view] = this.functionBody(prepare, inside, true);
    if (this.notes.findings.length === 0) this.checkView(prepare, view);
    return { steps: withoutUnread([...constants, ...bound, ...steps]), view };
  }

  private settings(): Lowered {
    const value = {
      ...(this.options.locale === undefined ? {} : { locale: this.options.locale }),
      ...(this.options.strings === undefined ? {} : { strings: this.options.strings }),
    };
    const literal = { lit: value };
    // Read whole, the settings read every string.
    if (this.options.strings !== undefined)
      this.strings.set(literal, { path: [], where: this.at(this.program.program) });
    return { ir: literal, shape: { kind: "constant", value, path: [] } };
  }

  /** The strings that travel with the program, which are the ones it reads. */
  private stringsIn(steps: PrepareBlock): readonly StringRead[] {
    const found = new Map<string, StringRead>();
    eachOperation(steps, (operation) => {
      const read = this.strings.get(operation);
      if (read !== undefined) found.set(`${read.where.start}:${read.path.join(".")}`, read);
    });
    return [...found.values()];
  }

  private import(node: Node, file: Scope): void {
    const from = text(child(node, "source")!, "value") ?? "";
    const specifiers = children(node, "specifiers");
    const [only] = specifiers;
    if (
      from === "@samva/markup/fmt" &&
      specifiers.length === 1 &&
      only?.type === "ImportSpecifier" &&
      keyName(child(only, "imported")) === "fmt"
    ) {
      file.names.set(keyName(child(only, "local")) ?? "fmt", { kind: "fmt" });
      return;
    }
    this.refuse(
      node,
      `prepare.js cannot import \`${from}\`.`,
      'Write the function in this file. The one import is import { fmt } from "@samva/markup/fmt".',
    );
  }

  private checkView(prepare: Node, view: Shape): void {
    const members = membersOf(view);
    if (members.length > 0 && members.every((item) => item.kind === "record")) return;
    this.report(
      { ...prepare, end: child(prepare, "body")?.start ?? prepare.end },
      "invalid-binding-type",
      mayBeAbsent(view)
        ? "prepare can end without returning anything."
        : `prepare returns ${describe(view)}, and a message reads named values from it.`,
      "Return an object on every path, such as return { shipments }.",
    );
  }

  /** Read the file until a reading learns nothing about its values, nor about what is needed. */
  private settled(): LoweredPreparation {
    for (let count = 0; ; count++) {
      const { steps, view } = this.pass();
      const { notes } = this;
      if (this.changed && count < MAX_PASSES) continue;
      if (this.demand?.add(notes) === true) continue;
      if (this.changed)
        this.refuse(
          this.program.program,
          "A loop reaches a deeper field of the input on every turn, so its fields cannot be listed.",
          "Read a fixed number of levels.",
        );
      return {
        compiled: { steps },
        view,
        reads: notes.reads,
        strings: this.stringsIn(steps),
        findings: notes.findings,
      };
    }
  }

  lower(): Preparation {
    const whole = this.settled();
    const demand = new Demand();
    let projection: LoweredPreparation | undefined;
    return {
      ...whole,
      use: (shape, field) => {
        const uses = noUses();
        if (field === undefined) uses.collections.push(...collectionsOf(shape));
        else readsField(uses, shape, field);
        if (demand.add(uses)) projection = undefined;
      },
      projected: () => {
        this.demand = demand;
        return (projection ??= this.settled());
      },
    };
  }
}

/** Whether a pattern, or one inside it, computes a value where a part is missing. */
const hasDefault = (pattern: Node): boolean =>
  pattern.type === "AssignmentPattern" ||
  [
    ...children(pattern, "elements"),
    ...children(pattern, "properties").map((part) => child(part, "value") ?? part),
  ].some(hasDefault);

/** The same operation, which gives nothing when the value it applies to is missing. */
const skipping = (ir: PrepareValue): PrepareValue =>
  // oxlint-disable-next-line samva/no-unsafe-type-assertion -- Only a field, an item or a call is reached through `?.`.
  ir instanceof Object && !("lit" in ir) ? ({ ...ir, optional: true } as PrepareValue) : ir;

/** Compile a `prepare.js`. Every reason it cannot be compiled is a finding in its own file. */
export const lowerPreparation = (options: LowerPrepareOptions): Preparation => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- The parser reports a syntax error by throwing; it becomes a located finding.
  try {
    return new PrepareLowerer(options).lower();
  } catch (error) {
    if (!(error instanceof SourceSyntaxError)) throw error; // oxlint-disable-line samva/no-try-catch-or-throw -- Not a statement about the file.
    const lines = options.source.split("\n");
    const start =
      lines.slice(0, error.line - 1).reduce((total, line) => total + line.length + 1, 0) +
      error.column -
      1;
    const broken: LoweredPreparation = {
      compiled: { steps: [] },
      view: NONE,
      reads: [],
      strings: [],
      findings: [
        {
          where: {
            file: options.file,
            start,
            end: Math.min(start + 1, options.source.length),
            line: error.line,
            column: error.column,
          },
          code: "syntax-error",
          message: `prepare.js is not valid JavaScript: ${error.message}`,
          fix: "Correct the syntax here.",
        },
      ],
    };
    return { ...broken, use: () => undefined, projected: () => broken };
  }
};
