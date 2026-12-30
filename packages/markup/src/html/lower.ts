// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import {
  acceptsStyle,
  BOUND_STYLES,
  isBoundStyle,
  isLanguageTag,
  styleExpectation,
  type BoundStyle,
} from "../binding-constraints";
import type {
  CompiledEach,
  CompiledIf,
  CompiledNode,
  CompiledPredicate,
  CompiledStyle,
  CompiledValue,
} from "../compiled-template";
import { DIAGNOSTIC_CODES, type DiagnosticCode } from "../diagnostic-codes";
import { buildLineMap, lineColumn } from "../diagnostic-model";
import type { EmailBrand } from "../email/brand";
import { reservedBrandAttributes, type BrandPlugin } from "../email/brand-plugin";
import { emailElement, isUrlAttribute, type EmailElementSpec } from "../email/elements";
import { checkAttribute } from "../email/html";
import { projectDirectory, resolveFromDirectory } from "../email/theme-imports";
import { callFormatter, createFmt } from "../fmt";
import {
  isValueNode,
  type SemanticComponent,
  type SemanticIntrinsic,
  type SemanticProp,
} from "../ir/nodes";
import type { FrontmatterField } from "../markdown/types";
import { VIEW_VARIABLE } from "../prepare/ir";
import {
  fieldNames,
  fieldOf,
  inputsOf,
  itemOf,
  mayBeAbsent,
  membersOf,
  present,
  type Shape,
} from "../prepare/shape";
import { didYouMean } from "../sml/suggest";
import { METADATA_TAGS, SHELL_TAGS } from "./document";
import { locationOf, type HtmlFindings } from "./findings";
import { isIssueTag, type IssueInput, type IssueTag } from "./issue";
import {
  blankNode,
  elementsOf,
  isInputPath,
  literalOf,
  pathOf,
  type HtmlAttribute,
  type HtmlDocument,
  type HtmlElement,
  type HtmlNode,
  type ValuePart,
} from "./parse";
import { readInlineStyle } from "./style";
import { EACH } from "./text";
import type { TraceCondition, TraceField, TraceNode, TraceSource, TraceValue } from "./trace";

// Lowers an authored HTML tree to semantic nodes. Components and slots are expanded here, so
// nothing about them reaches the compiled template: what remains is text, elements, conditions and
// loops over input paths, and the brand components, which each target draws its own way.

/** A JSON type, as a schema names it. */
export type InputKind = "string" | "number" | "boolean" | "object" | "array";

/** One read of the input, for the schema an entry's examples and reads imply. */
export interface InputRead {
  /** The absolute path, with `*` for any row: `["order", "items", "*", "price"]`. */
  readonly input: readonly string[];
  /**
   * For each segment of `input`, whether a condition around this read already proved it present.
   * A loop proves the position exists. Only a guard proves the row is non-null.
   */
  readonly proven: readonly boolean[];
  /** `value` is a read by a preparation, which computes with the field instead of showing it. */
  readonly use: "text" | "attribute" | "list" | "condition" | "key" | "value";
  /** The types a `value` read works with; any when absent. */
  readonly needs?: readonly InputKind[];
  /** The message shows the field through a value of its preparation. */
  readonly prepared?: true;
  readonly where: TraceSource;
  readonly callers: readonly TraceSource[];
}

const REGISTRY: Readonly<Record<string, { readonly fix: string } | undefined>> = DIAGNOSTIC_CODES;

/** The invocations around a scope, as a trace states them. */
const around = (scope: Scope): Pick<TraceNode, "callers" | "slots"> => ({
  callers: scope.callers,
  ...(scope.slots.length === 0 ? {} : { slots: scope.slots }),
});

/**
 * Where a read names its input path: the placeholder itself, or for a prop the attribute that
 * passed the path into the outermost component.
 */
export const inputSite = (value: {
  readonly source: TraceSource;
  readonly callers: readonly TraceSource[];
  readonly through?: readonly TraceSource[] | undefined;
}): { readonly where: TraceSource; readonly callers: readonly TraceSource[] } => {
  const { through = [] } = value;
  return { where: through.at(-1) ?? value.source, callers: value.callers.slice(through.length) };
};

/** A place in the input: how the compiled template spells it, and its absolute path. */
interface InputPlace {
  readonly path: string;
  readonly input: readonly string[];
  /** What a preparation put there, for a place under `view`. */
  readonly prepared?: Prepared | undefined;
}

interface Prepared {
  readonly shape: Shape;
  /** The authored path: `view.shipments.*.id`. */
  readonly view: readonly string[];
  /** How many of the last segments of the path name fields of the input. */
  readonly fields: number;
}

type Prop =
  | {
      readonly kind: "input";
      readonly place: InputPlace;
      readonly through: readonly TraceSource[];
    }
  | {
      readonly kind: "text";
      readonly text: string;
      readonly document: HtmlDocument;
      readonly source: TraceSource;
      readonly callers: readonly TraceSource[];
    }
  | {
      readonly kind: "value";
      readonly value: CompiledValue;
      /** The file the value starts in. */
      readonly document: HtmlDocument;
    }
  | { readonly kind: "flag" };

interface ComponentFrame {
  readonly tag: string;
  readonly invocation: TraceSource;
  readonly props: ReadonlyMap<string, Prop>;
  readonly slot: { readonly nodes: readonly HtmlNode[]; readonly scope: Scope };
}

export interface Scope {
  readonly document: HtmlDocument;
  readonly component: ComponentFrame | undefined;
  readonly variables: ReadonlyMap<string, InputPlace>;
  /** Component invocations around the node, innermost first. */
  readonly callers: readonly TraceSource[];
  /** Component invocations whose slot this content was written in, innermost first. */
  readonly slots: readonly TraceSource[];
  /** Compiled paths a surrounding condition proved present, prefixes included. */
  readonly proven: ReadonlySet<string>;
  /** The conditions around this place, innermost first, wherever each was written. */
  readonly conditions: readonly TraceCondition[];
  /** A loop around this place repeats it. */
  readonly repeated: boolean;
  /** Component files being expanded, to refuse a cycle. */
  readonly stack: readonly string[];
}

export const entryScope = (document: HtmlDocument): Scope => ({
  document,
  component: undefined,
  variables: new Map(),
  callers: [],
  slots: [],
  proven: new Set(),
  conditions: [],
  repeated: false,
  stack: [],
});

export interface LowerHtmlOptions {
  /** The parsed component files, by tag. */
  readonly components: ReadonlyMap<string, HtmlDocument>;
  /** The tag of every component in the project, to suggest one for a misspelling. */
  readonly componentTags: readonly string[];
  readonly findings: HtmlFindings;
  readonly brandPlugin: BrandPlugin;
  /** The brand `<brand-logo>` and `<brand-footer>` show. */
  readonly brand?: EmailBrand | undefined;
  /** The issue this file is the layout of. */
  readonly issue?: IssueInput | undefined;
  /** The served URL of a project asset, or `undefined` when the project has no such asset. */
  readonly assetUrl: (path: string) => string | undefined;
  /** The file that stands for an asset in the message's language, `mark.hi.png` for `mark.png`. */
  readonly localAsset?: ((path: string) => string) | undefined;
  /** What `prepare.js` returns, when the family has one. Compiled when the message first reads it. */
  readonly view?: (() => Shape) | undefined;
  /** Told of each prepared value the message looks into, and of each field it reads of one. */
  readonly viewed?: ((shape: Shape, field?: string) => void) | undefined;
  /** The literal choices a declaration gives one field. */
  readonly choices?: (path: readonly string[]) => readonly unknown[] | undefined;
  /** The caller holds only part of the project: trust a component it cannot see. */
  readonly lenient?: boolean | undefined;
}

const MAX_DEPTH = 24;

interface BrandAttribute {
  readonly prop: string;
  /** `text` may read the input. The others size and place the block, so they are fixed. */
  readonly takes: "text" | "class" | "number" | readonly string[];
}

/** The tags that show the brand a build resolved. A component file of the same name replaces one. */
export const BRAND_TAGS: Readonly<
  Record<
    string,
    {
      readonly name: "BrandLogo" | "BrandFooter";
      readonly attributes: Readonly<Record<string, BrandAttribute>>;
    }
  >
> = {
  "brand-logo": {
    name: "BrandLogo",
    attributes: {
      width: { prop: "width", takes: "number" },
      alt: { prop: "alt", takes: "text" },
      align: { prop: "align", takes: ["left", "center", "right"] },
      class: { prop: "className", takes: "class" },
    },
  },
  "brand-footer": {
    name: "BrandFooter",
    attributes: {
      "unsubscribe-label": { prop: "unsubscribeLabel", takes: "text" },
      class: { prop: "className", takes: "class" },
    },
  },
};

const DATE_FORMATS = ["short", "medium", "long", "full"] as const;
const PRIVATE_USE = /[\uE000-\uE003]/;
/** Attributes that place an element rather than belong to it. */
export const STRUCTURAL: ReadonlySet<string> = new Set(["data-if", "data-each", "data-key"]);
/** An address whose site is settled: its host has ended, and no `@` or `\` moves it elsewhere. */
const URL_WITH_HOST = /^(?:https:\/\/[^/?#\s@\\]+[/?#]|mailto:|tel:)/i;
/** `https://known.example@elsewhere.example` reads as one site and opens another. */
const NAMES_USER = /^https:\/\/[^/?#]*@/i;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** `track-href` as the component reads it: `props.trackHref`. */
const propName = (attribute: string): string =>
  attribute.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());

const attributeName = (prop: string): string =>
  prop.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

const prefixes = (path: string): readonly string[] => {
  const segments = path.split(".");
  return segments.map((_, index) => segments.slice(0, index + 1).join("."));
};

/** What the conditions around a place already found present of the input path it reads. */
const guards = (scope: Scope, place: InputPlace): Pick<TraceValue, "guarded"> => {
  const compiled = prefixes(place.path);
  const guarded = prefixes(place.input.join(".")).filter((_, index) => {
    const path = compiled[index - place.input.length + compiled.length];
    return path !== undefined && scope.proven.has(path);
  });
  return guarded.length === 0 ? {} : { guarded };
};

/** The conditions a place is shown under, for a value the input fills. */
const conditioned = ({ conditions }: Scope): Pick<TraceValue, "conditions"> =>
  conditions.length === 0 ? {} : { conditions };

const joined = (parts: readonly CompiledValue[]): CompiledValue =>
  parts.length === 0 ? "" : parts.length === 1 ? parts[0]! : { concat: parts };

const pieces = (value: CompiledValue): readonly CompiledValue[] =>
  typeof value === "object" && value !== null && "concat" in value
    ? value.concat.flatMap(pieces)
    : [value];

/** A value with its neighboring literal pieces joined, so one written in parts reads as a whole. */
const folded = (value: CompiledValue): CompiledValue => {
  const parts: CompiledValue[] = [];
  for (const piece of pieces(value)) {
    const last = parts.at(-1);
    if (typeof piece === "string" && typeof last === "string")
      parts[parts.length - 1] = last + piece;
    else parts.push(piece);
  }
  return joined(parts);
};

/** The `props.*` names a component file reads, in the order it reads them. */
const declaredProps = (document: HtmlDocument): readonly string[] => {
  const names = new Set<string>();
  const note = (path: string): void => {
    const [head, name] = path.trim().split(".");
    if (head === "props" && name !== undefined) names.add(name);
  };
  const parts = (list: readonly ValuePart[]): void => {
    for (const part of list) if (part.kind === "path") note(part.path);
  };
  const visit = (nodes: readonly HtmlNode[]): void => {
    for (const node of nodes) {
      if (node.kind === "text") {
        parts(node.parts);
        continue;
      }
      for (const attribute of node.attributes) {
        parts(attribute.parts);
        const literal = literalOf(attribute) ?? "";
        if (attribute.name === "data-if" || attribute.name.startsWith("data-bind-")) note(literal);
        if (attribute.name === "data-each") note(EACH.exec(literal.trim())?.[2] ?? "");
      }
      visit(node.children);
    }
  };
  visit(document.children);
  return [...names];
};

/** The root name a message reads its prepared values by. */
export const VIEW = "view";

const isField = (shape: Shape): boolean =>
  membersOf(shape).every((item) => item.kind === "input" || item.kind === "absent");

/** The one input path a prepared value is, when it is one field passed through. */
const passed = (shape: Shape): readonly string[] | undefined => {
  const members = membersOf(shape).filter((item) => item.kind !== "absent");
  const [only] = members;
  return members.length === 1 && only?.kind === "input" ? only.path : undefined;
};

const preparedPlace = (path: string, prepared: Prepared): InputPlace => ({
  path,
  input: passed(prepared.shape) ?? prepared.view,
  prepared,
});

/** The place of one row of a list, or `undefined` when a preparation returned something else. */
const rowOf = (list: InputPlace, variable: string): InputPlace | undefined => {
  if (list.prepared === undefined) return { path: variable, input: [...list.input, "*"] };
  const shape = itemOf(list.prepared.shape);
  return shape === undefined
    ? undefined
    : preparedPlace(variable, { shape, view: [...list.prepared.view, "*"], fields: 0 });
};

/** What a trace says a value reads. */
const reading = (place: InputPlace): Pick<TraceValue, "input" | "view" | "computed"> => {
  if (place.prepared === undefined) return { input: place.input.join(".") };
  const { shape, view } = place.prepared;
  const input = passed(shape);
  const computed = membersOf(shape).find((item) => item.kind === "scalar");
  return {
    ...(input === undefined ? {} : { input: input.join(".") }),
    view: view.join("."),
    ...(computed === undefined ? {} : { computed: { source: computed.at, from: inputsOf(shape) } }),
  };
};

const withoutCss = ({ css: _css, ...brand }: EmailBrand): Omit<EmailBrand, "css"> => {
  void _css;
  return brand;
};

/** A range of the Markdown file, as a trace states it. */
const placeIn = (
  { file, source }: IssueInput,
  { start, end }: { readonly start: number; readonly end: number },
): TraceSource => ({ file, start, end, ...lineColumn(buildLineMap(source), start) });

export class HtmlLowerer {
  readonly reads: InputRead[] = [];
  readonly values: TraceValue[] = [];
  private actions = 0;
  private currentAction: number | undefined;

  /** Lower one link or button: every value recorded on the way belongs to it. */
  action<Result>(lower: () => Result): Result {
    const outer = this.currentAction;
    this.currentAction = this.actions++;
    const result = lower();
    this.currentAction = outer;
    return result;
  }

  private record(value: TraceValue): void {
    this.values.push(
      this.currentAction === undefined ? value : { ...value, action: this.currentAction },
    );
  }
  /** Every place that shows the issue. */
  readonly issueSites: TraceSource[] = [];
  /** Assets a relative URL named. */
  readonly assets = new Set<string>();
  private readonly nodes: TraceNode[] = [];
  private readonly loopNames = new Map<string, number>();
  private readonly reserved: ReadonlySet<string>;

  constructor(private readonly options: LowerHtmlOptions) {
    this.reserved = reservedBrandAttributes(options.brandPlugin);
  }

  /** The traced node a provisional `src` names; see `stamp`. */
  traced(id: number): TraceNode | undefined {
    return this.nodes[id];
  }

  /**
   * Register an authored node and return the provisional `src` that names it. The compile replaces
   * it with the node's line and column once the tree is final and the trace is in document order.
   */
  stamp(kind: TraceNode["kind"], source: TraceSource, scope: Scope): readonly [number, number] {
    this.nodes.push({ kind, source, ...around(scope) });
    return [this.nodes.length - 1, 0];
  }

  error(
    scope: Scope,
    range: { readonly start: number; readonly end: number },
    ...finding: readonly [code: DiagnosticCode, message: string, fix: string]
  ): void {
    this.options.findings.add(scope.document.at(range), ...finding, { callers: scope.callers });
  }

  // ── Values ────────────────────────────────────────────────────────────────

  /** What a written path means where it is written. Reports a path the scope cannot see. */
  private lookup(
    scope: Scope,
    written: string,
    range: { readonly start: number; readonly end: number },
  ): Prop | undefined {
    const [head = "", ...rest] = written.split(".");
    const variable = scope.variables.get(head);
    const at = (
      base: InputPlace,
      segments: readonly string[],
      through: readonly TraceSource[] = [],
    ): Prop | undefined => {
      const place = this.under(scope, base, segments, range);
      return place === undefined ? undefined : { kind: "input", place, through };
    };
    if (variable !== undefined) return at(variable, rest);
    if (scope.component === undefined && head === VIEW && this.options.view !== undefined)
      return at(
        {
          path: VIEW_VARIABLE,
          input: [VIEW],
          prepared: { shape: this.options.view(), view: [VIEW], fields: 0 },
        },
        rest,
      );
    if (scope.component === undefined)
      return {
        kind: "input",
        place: { path: written, input: written.split(".") },
        through: [],
      };
    const [name, ...fields] = rest;
    if (head !== "props" || name === undefined) {
      this.error(
        scope,
        range,
        "component-scope",
        `\`${written}\` is not visible inside <${scope.component.tag}>, which reads only its props.`,
        `Read props.${propName(rest.at(-1) ?? head)} here, and pass data-bind-${attributeName(rest.at(-1) ?? head)}="${written}" where the component is used.`,
      );
      return undefined;
    }
    const prop = scope.component.props.get(name);
    if (prop === undefined) return undefined;
    if (fields.length === 0) return prop;
    if (prop.kind === "input") return at(prop.place, fields, prop.through);
    this.error(
      scope,
      range,
      "invalid-binding-type",
      `\`props.${name}\` is text where <${scope.component.tag}> is used, so it has no \`${fields.join(".")}\`.`,
      `Pass the object with data-bind-${attributeName(name)}, or read props.${name}.`,
    );
    return undefined;
  }

  /** The place of a field, or a finding when a preparation never sets it. */
  private under(
    scope: Scope,
    base: InputPlace,
    segments: readonly string[],
    range: { readonly start: number; readonly end: number },
  ): InputPlace | undefined {
    if (base.prepared === undefined)
      return {
        path: [base.path, ...segments].join("."),
        input: [...base.input, ...segments],
      };
    let place = base;
    for (const segment of segments) {
      const { shape, view, fields } = place.prepared!;
      const owner = scope.proven.has(place.path) ? present(shape) : shape;
      const found = fieldOf(owner, segment);
      if (found === undefined) {
        const near = didYouMean(segment, fieldNames(owner));
        this.error(
          scope,
          range,
          "unknown-field",
          `prepare.js never sets \`${segment}\` on \`${view.join(".")}\`.`,
          near === undefined
            ? `Return it from prepare, or read ${
                fieldNames(owner)
                  .map((name) => `\`${name}\``)
                  .join(", ") || "another value"
              }.`
            : `Did you mean \`${near}\`?`,
        );
        return undefined;
      }
      this.options.viewed?.(owner, segment);
      place = preparedPlace(`${place.path}.${segment}`, {
        shape: found,
        view: [...view, segment],
        fields: isField(owner) ? fields + 1 : 0,
      });
    }
    return place;
  }

  /** Refuse a prepared value where it cannot be shown or may not be there. */
  private usable(
    scope: Scope,
    place: InputPlace,
    use: "text" | "list",
    where: TraceSource,
    callers: readonly TraceSource[],
    optional: boolean,
  ): void {
    if (place.prepared === undefined) return;
    const { shape, view } = place.prepared;
    const add = (
      code: "unguarded-optional" | "invalid-binding-type",
      message: string,
      fix: string,
    ) => this.options.findings.add(where, code, message, fix, { callers });
    if (!optional && mayBeAbsent(shape) && !scope.proven.has(place.path))
      add(
        "unguarded-optional",
        `prepare.js can leave \`${view.join(".")}\` out, and this always shows it.`,
        `Guard this with data-if, or give it a value in prepare.js with ??.`,
      );
    const shown = membersOf(shape).find((item) =>
      item.kind === "scalar"
        ? item.type === "boolean"
        : item.kind === "constant"
          ? item.value instanceof Object
          : item.kind !== "input" && item.kind !== "absent",
    );
    if (use === "text" && shown !== undefined)
      add(
        "invalid-binding-type",
        `\`${view.join(".")}\` is ${
          shown.kind === "scalar"
            ? "true or false"
            : shown.kind === "record"
              ? "an object"
              : "a list"
        }, and this shows one value.`,
        shown.kind === "scalar"
          ? "Use data-if to choose between two elements."
          : shown.kind === "record"
            ? `Read one of its fields, such as ${[...view, fieldNames(shape)[0] ?? "name"].join(".")}.`
            : `Repeat an element with data-each="item in ${view.join(".")}".`,
      );
  }

  /** Whether the scope's component was given the prop a path starts with. */
  private missingProp(scope: Scope, written: string): string | undefined {
    const [head = "", name] = written.split(".");
    return scope.component !== undefined &&
      !scope.variables.has(head) &&
      head === "props" &&
      name !== undefined &&
      !scope.component.props.has(name)
      ? name
      : undefined;
  }

  private read(
    scope: Scope,
    place: InputPlace,
    use: InputRead["use"],
    where: TraceSource,
    through: readonly TraceSource[] = [],
    optional = false,
  ): void {
    const site = inputSite({ source: where, callers: scope.callers, through });
    if (place.prepared !== undefined) {
      const { shape, fields } = place.prepared;
      this.options.viewed?.(shape);
      if (use === "text" || use === "attribute" || use === "list")
        this.usable(
          scope,
          place,
          use === "list" ? "list" : "text",
          site.where,
          site.callers,
          optional,
        );
      for (const item of membersOf(shape)) {
        if (item.kind !== "input") continue;
        const proven = item.path.map((segment, index) => {
          if (optional || item.proven.has(item.path.slice(0, index + 1).join("."))) return true;
          // A guarded result of row?.field can only be shown for a present row.
          // Reads made while computing it are checked separately in prepare.js.
          if (segment === "*" && scope.proven.has(place.path)) return true;
          const after = item.path.length - 1 - index;
          return (
            after <= fields &&
            scope.proven.has(
              place.path
                .split(".")
                .slice(0, after === 0 ? undefined : -after)
                .join("."),
            )
          );
        });
        this.reads.push({ input: item.path, proven, use, prepared: true, ...site });
      }
      return;
    }
    const compiled = prefixes(place.path);
    // A loop variable stands for the list's path and its row, so the segments before it are proven.
    const offset = place.input.length - compiled.length;
    const proven = place.input.map(
      (_, index) => optional || index < offset || scope.proven.has(compiled[index - offset]!),
    );
    this.reads.push({
      input: place.input,
      proven,
      use,
      ...site,
    });
  }

  private choices({ prepared, input }: InputPlace): readonly unknown[] | undefined {
    if (prepared === undefined) return this.options.choices?.(input);
    return membersOf(prepared.shape).flatMap((item) => {
      if (item.kind === "input") return this.options.choices?.(item.path) ?? [undefined];
      if (item.kind === "constant") return [item.value];
      if (item.kind === "scalar" && item.literals) return item.literals;
      return [undefined];
    });
  }

  /** One `{{ path }}` or `data-bind-*` read, as a value. */
  private bound(
    scope: Scope,
    written: string,
    range: { readonly start: number; readonly end: number },
    use: { readonly field: TraceField; readonly attribute?: string | undefined },
    constraint?: "lang" | BoundStyle,
  ): CompiledValue | undefined {
    const missing = this.missingProp(scope, written);
    if (missing !== undefined) {
      const { tag, invocation } = scope.component!;
      this.options.findings.add(
        invocation,
        "missing-prop",
        `<${tag}> needs \`${attributeName(missing)}\`, which it reads as props.${missing}.`,
        `Add ${attributeName(missing)}="…", or data-bind-${attributeName(missing)}="order.field" to read the input.`,
        { callers: [scope.document.at(range), ...scope.callers.slice(1)] },
      );
      return undefined;
    }
    const prop = this.lookup(scope, written, range);
    if (prop === undefined) return undefined;
    const source = scope.document.at(range);
    const traced = { ...use, source, ...around(scope) };
    switch (prop.kind) {
      case "input":
        this.read(
          scope,
          prop.place,
          use.attribute === undefined ? "text" : "attribute",
          source,
          prop.through,
          isBoundStyle(constraint),
        );
        this.record({
          ...traced,
          ...reading(prop.place),
          ...(prop.through.length === 0 ? {} : { through: prop.through }),
          ...guards(scope, prop.place),
          ...(isBoundStyle(constraint) ? { optional: true as const } : {}),
          ...conditioned(scope),
        });
        if (constraint !== undefined) {
          const choices = this.choices(prop.place);
          if (constraint === "lang") {
            if (choices?.length && choices.every(isLanguageTag))
              return { bind: prop.place.path, languages: choices };
            this.error(
              scope,
              range,
              "invalid-locale",
              "The document language needs a fixed list of language tags.",
              'Declare an enum such as ["en", "fr"] in inputs.json or schema.json, or choose between literal tags in prepare.js.',
            );
            return undefined;
          }
          if (
            scope.conditions.length === 0 &&
            !scope.repeated &&
            choices?.length &&
            choices.every((value) => !acceptsStyle(constraint, value))
          )
            this.error(
              scope,
              range,
              "invalid-style-value",
              `None of the choices for ${written} can be used as ${constraint}.`,
              `Use ${styleExpectation(constraint)}.`,
            );
        }
        return { bind: prop.place.path };
      case "text":
        this.record({
          ...traced,
          source: prop.source,
          callers: prop.callers,
          text: prop.text,
          through: [source],
        });
        return prop.text;
      case "value":
        if (isBoundStyle(constraint)) {
          this.error(
            scope,
            range,
            "binding-syntax",
            "A bound style takes a whole value.",
            "Pass one field to the component or compute the value in prepare.js.",
          );
          return undefined;
        }
        return prop.value;
      case "flag":
        return "";
    }
  }

  /** Record this read before the preparation is projected to the fields the email uses. */
  documentLanguage(scope: Scope, attribute: HtmlAttribute): CompiledValue | undefined {
    const path = pathOf(attribute);
    return path === undefined
      ? undefined
      : this.bound(scope, path, attribute.parts[0]!, { field: "body", attribute: "lang" }, "lang");
  }

  private literal(scope: Scope, part: Extract<ValuePart, { kind: "text" }>): string {
    if (PRIVATE_USE.test(part.text))
      this.error(
        scope,
        part,
        "reserved-character",
        "This text contains a private-use character the compiler reserves.",
        "Remove the characters U+E000 to U+E003.",
      );
    return part.text;
  }

  /** Literal text and placeholders, each as its own value. */
  parts(
    scope: Scope,
    parts: readonly ValuePart[],
    use: { readonly field: TraceField; readonly attribute?: string | undefined },
  ): CompiledValue[] {
    return parts.flatMap((part): CompiledValue[] => {
      if (part.kind === "path") {
        const value = this.bound(scope, part.path, part, use);
        return value === undefined ? [] : [value];
      }
      const text = this.literal(scope, part);
      if (text.trim() !== "")
        this.record({
          ...use,
          source: scope.document.at(part),
          ...around(scope),
          text,
          ...(part.translation === undefined
            ? {}
            : { translation: part.translation.name, translationFile: part.translation.file }),
        });
      return [text];
    });
  }

  /** Literal text and placeholders as one value: a subject, or an attribute. */
  value(
    scope: Scope,
    parts: readonly ValuePart[],
    use: { readonly field: TraceField; readonly attribute?: string | undefined },
  ): CompiledValue {
    return joined(this.parts(scope, parts, use));
  }

  /** The path a `data-*` directive names, or a finding. */
  private directivePath(scope: Scope, attribute: HtmlAttribute): string | undefined {
    const written = literalOf(attribute)?.trim();
    if (written !== undefined && isInputPath(written)) return written;
    this.error(
      scope,
      attribute,
      "binding-syntax",
      `\`${attribute.name}\` takes one input path, without braces or an expression.`,
      `Write ${attribute.name}="order.field".`,
    );
    return undefined;
  }

  // ── Structure ─────────────────────────────────────────────────────────────

  content(nodes: readonly HtmlNode[], scope: Scope): CompiledNode[] {
    return nodes.flatMap((node) =>
      node.kind === "text"
        ? this.parts(scope, node.parts, { field: "body" })
        : this.element(node, scope),
    );
  }

  private element(element: HtmlElement, scope: Scope): CompiledNode[] {
    const each = element.attributes.find((attribute) => attribute.name === "data-each");
    const key = element.attributes.find((attribute) => attribute.name === "data-key");
    if (each === undefined) {
      if (key !== undefined)
        this.error(
          scope,
          key,
          "invalid-directive",
          "`data-key` identifies the rows of a `data-each`, and this element does not repeat.",
          'Remove it, or add data-each="item in order.items".',
        );
      return this.conditional(element, scope);
    }
    const match = EACH.exec(literalOf(each)?.trim() ?? "");
    const [, name = "", list = ""] = match ?? [];
    if (match === null || !isInputPath(list)) {
      this.error(
        scope,
        each,
        "invalid-directive",
        "`data-each` names one row and the list it comes from.",
        'Write data-each="item in order.items".',
      );
      return [];
    }
    if (name === "props" || scope.variables.has(name)) {
      this.error(
        scope,
        each,
        "invalid-directive",
        `\`${name}\` already has a meaning here, so a row cannot take that name.`,
        "Choose another name for the row.",
      );
      return [];
    }
    if (this.missingProp(scope, list) !== undefined) {
      this.bound(scope, list, each, { field: "body" });
      return [];
    }
    const target = this.lookup(scope, list, each);
    if (target === undefined) return [];
    if (target.kind !== "input") {
      this.error(
        scope,
        each,
        "invalid-binding-type",
        `\`${list}\` is text here, and a loop needs a list from the input.`,
        `Pass the list with data-bind-${attributeName(list.split(".")[1] ?? "items")}.`,
      );
      return [];
    }
    const where = scope.document.at(each);
    this.read(scope, target.place, "list", where, target.through);
    this.record({
      field: "body",
      attribute: "data-each",
      source: where,
      ...around(scope),
      ...reading(target.place),
      ...(target.through.length === 0 ? {} : { through: target.through }),
      ...guards(scope, target.place),
      ...conditioned(scope),
    });
    // Names are unique across the template: a slot's content runs inside its component's loops.
    const count = (this.loopNames.get(name) ?? 0) + 1;
    this.loopNames.set(name, count);
    const variable = count === 1 ? `$${name}` : `$${name}_${count}`;
    const row = rowOf(target.place, variable);
    if (row === undefined) {
      this.error(
        scope,
        each,
        "invalid-binding-type",
        `\`${list}\` is not a list, and a loop needs one.`,
        "Return a list from prepare, such as [...groups.values()].",
      );
      return [];
    }
    const inner: Scope = {
      ...scope,
      variables: new Map(scope.variables).set(name, row),
      repeated: true,
    };
    const keyPath = key === undefined ? undefined : this.directivePath(inner, key);
    let rowKey: string | undefined;
    if (key !== undefined && keyPath !== undefined) {
      if (keyPath !== name && !keyPath.startsWith(`${name}.`))
        this.error(
          scope,
          key,
          "invalid-directive",
          `\`data-key\` identifies a row by one of its own fields, and \`${keyPath}\` is not one.`,
          `Write data-key="${name}.id".`,
        );
      else {
        const place = this.lookup(inner, keyPath, key);
        if (place?.kind === "input") {
          rowKey = place.place.path;
          this.read(inner, place.place, "key", scope.document.at(key));
        }
      }
    }
    const src = this.stamp("loop", scope.document.at(element), scope);
    this.nodes[src[0]] = {
      ...this.nodes[src[0]]!,
      loops: [
        {
          variable,
          list: target.place.path,
          ...(rowKey === undefined ? {} : { key: rowKey }),
        },
      ],
    };
    return [
      {
        each: { bind: target.place.path },
        as: variable,
        children: this.conditional(element, inner),
        src,
      } satisfies CompiledEach,
    ];
  }

  private conditional(element: HtmlElement, scope: Scope): CompiledNode[] {
    const condition = element.attributes.find((attribute) => attribute.name === "data-if");
    if (condition === undefined) return this.rendered(element, scope);
    const written = this.directivePath(scope, condition);
    if (written === undefined) return [];
    // A component's optional prop that was not given: the element is not there.
    if (this.missingProp(scope, written) !== undefined) return [];
    const target = this.lookup(scope, written, condition);
    if (target === undefined) return [];
    let test: CompiledPredicate;
    const source = scope.document.at(condition);
    let inner: Scope = { ...scope, conditions: [{ source }, ...scope.conditions] };
    if (target.kind === "input") {
      const read = reading(target.place);
      this.read(scope, target.place, "condition", source, target.through);
      this.record({
        field: "condition",
        attribute: "data-if",
        source,
        ...around(scope),
        ...read,
        ...(target.through.length === 0 ? {} : { through: target.through }),
      });
      test = { present: target.place.path };
      inner = {
        ...scope,
        proven: new Set([...scope.proven, ...prefixes(target.place.path)]),
        conditions: [{ source, reads: read.view ?? read.input }, ...scope.conditions],
      };
    } else if (target.kind === "value") test = { truthy: target.value };
    else {
      const shown = target.kind === "flag" || target.text !== "";
      return shown ? this.rendered(element, scope) : [];
    }
    const src = this.stamp("condition", scope.document.at(element), scope);
    return [{ if: test, then: this.rendered(element, inner), src } satisfies CompiledIf];
  }

  private rendered(element: HtmlElement, scope: Scope): CompiledNode[] {
    const { tag } = element;
    if (tag === "slot") return this.slot(element, scope);
    if (tag.includes("-")) return this.component(element, scope);
    if (METADATA_TAGS.has(tag)) {
      this.error(
        scope,
        element,
        "misplaced-metadata",
        `<${tag}> describes the message, so it sits in the <head> of email.html and not inside its content.`,
        `Move <${tag}> to <head>, or to the top level of an entry without one.`,
      );
      return [];
    }
    const spec = SHELL_TAGS.has(tag) || tag === "style" ? undefined : emailElement(tag);
    if (spec === undefined) {
      this.error(
        scope,
        { start: element.start, end: element.openEnd },
        "unsupported-element",
        SHELL_TAGS.has(tag)
          ? `<${tag}> belongs to the document around the message, and this is inside it.`
          : tag === "style"
            ? "A stylesheet applies to the whole message, so <style> does not sit inside its content."
            : `<${tag}> is not part of the supported email vocabulary.`,
        SHELL_TAGS.has(tag)
          ? "Remove it and keep its content. Only email.html holds a whole document."
          : tag === "style"
            ? "Move it to <head>, or to the top level of this file."
            : `Use an element such as div, p, h1, a, img or table. A component's name has a hyphen, as in components/my-${tag}.html.`,
      );
      return [];
    }
    const lower = () => [this.intrinsic(element, spec, scope)];
    return tag === "a" ? this.action(lower) : lower();
  }

  private intrinsic(element: HtmlElement, spec: EmailElementSpec, scope: Scope): CompiledNode {
    const src = this.stamp("element", scope.document.at(element), scope);
    const attrs: Record<string, CompiledValue> = {};
    let style: CompiledStyle | undefined;
    const styleBindings: [BoundStyle, CompiledValue][] = [];
    for (const attribute of element.attributes) {
      if (STRUCTURAL.has(attribute.name)) continue;
      const bindTo = attribute.name.startsWith("data-bind-")
        ? attribute.name.slice("data-bind-".length)
        : undefined;
      const name = bindTo ?? attribute.name;
      if (this.refusedAttribute(element, attribute, name, bindTo !== undefined, scope)) continue;
      if (bindTo?.startsWith("style-")) {
        const property = bindTo.slice("style-".length);
        if (!isBoundStyle(property)) {
          this.error(
            scope,
            attribute,
            "unsupported-style-property",
            `Cannot bind ${property} in a style.`,
            `Bind one of ${BOUND_STYLES.join(", ")}.`,
          );
          continue;
        }
        const path = this.directivePath(scope, attribute);
        if (path === undefined) continue;
        const value = this.bound(
          scope,
          path,
          attribute,
          { field: "body", attribute: name },
          property,
        );
        if (value === undefined) continue;
        if (typeof value === "string" && !acceptsStyle(property, value))
          this.error(
            scope,
            attribute,
            "invalid-style-value",
            `Invalid ${property} in this component.`,
            `Use ${styleExpectation(property)}.`,
          );
        styleBindings.push([property, value]);
        continue;
      }
      if (name === "style") {
        style = readInlineStyle(literalOf(attribute) ?? "", (message) =>
          this.error(scope, attribute, "invalid-style", message, "Write property: value pairs."),
        );
        continue;
      }
      if (name === "class") {
        const classes = (literalOf(attribute) ?? "").split(/\s+/).filter((item) => item !== "");
        if (classes.length > 0) attrs.class = classes.join(" ");
        continue;
      }
      if (Object.hasOwn(attrs, name)) {
        this.error(
          scope,
          attribute,
          "duplicate-attribute",
          `<${element.tag}> sets \`${name}\` both literally and from the input.`,
          "Keep one of them.",
        );
        continue;
      }
      const value = this.attribute(element, attribute, name, bindTo !== undefined, scope);
      if (value !== undefined) attrs[name] = value;
    }
    const refused = this.options.findings.blocking;
    for (const [name, attribute] of Object.entries(spec.attributes))
      if (attribute.required === true && !Object.hasOwn(attrs, name)) {
        const written = element.attributes.some(
          (item) => item.name === name || item.name === `data-bind-${name}`,
        );
        if (written && refused) continue;
        this.error(
          scope,
          { start: element.start, end: element.openEnd },
          "missing-attribute",
          `<${element.tag}> requires the ${name} attribute.`,
          name === "alt"
            ? 'Describe the image with alt="…", or write alt="" when it is decoration.'
            : `Add ${name}="…", or data-bind-${name}="order.field".`,
        );
      }
    const children = spec.content === "void" ? [] : this.content(element.children, scope);
    return {
      type: ["inline", "link", "image", "break"].includes(spec.layout) ? "inline" : "block",
      tag: element.tag,
      ...(Object.keys(attrs).length === 0 ? {} : { attrs }),
      ...(style === undefined ? {} : { style }),
      ...(styleBindings.length === 0 ? {} : { styleBindings }),
      ...(children.length === 0 ? {} : { children }),
      src,
    } satisfies SemanticIntrinsic;
  }

  /** Report an attribute the message can never carry. */
  private refusedAttribute(
    element: HtmlElement,
    attribute: HtmlAttribute,
    name: string,
    bound: boolean,
    scope: Scope,
  ): boolean {
    const refuse = (code: DiagnosticCode, message: string, fix: string): true => {
      this.error(scope, attribute, code, message, fix);
      return true;
    };
    if (/^on/.test(name))
      return refuse(
        "event-handler",
        `\`${name}\` is an event handler; a message cannot run scripts.`,
        "Remove it.",
      );
    if (name === "data-input-schema")
      return refuse(
        "invalid-input-schema",
        "Only <html> can select a sender contract.",
        'Move data-input-schema="full" to <html>, or rename this data attribute.',
      );
    if (this.reserved.has(name) || name.startsWith("data-samva"))
      return refuse(
        "reserved-attribute",
        `\`${name}\` is written by the compiler and cannot be authored.`,
        "Remove it.",
      );
    if ((name === "class" || name === "style") && (bound || literalOf(attribute) === undefined))
      return refuse(
        name === "class" ? "dynamic-class" : "invalid-style",
        `\`${name}\` is fixed when the message is compiled, so it cannot read the input.`,
        `Write the ${name === "class" ? "classes" : "declarations"} literally, and use data-if to choose between two elements.`,
      );
    if (name === "" || attribute.name === "data-bind")
      return refuse(
        "invalid-directive",
        "`data-bind-` names the attribute it fills.",
        'Write data-bind-href="order.trackingUrl".',
      );
    void element;
    return false;
  }

  private attribute(
    element: HtmlElement,
    attribute: HtmlAttribute,
    name: string,
    bound: boolean,
    scope: Scope,
  ): CompiledValue | undefined {
    const use = { field: "body" as const, attribute: name };
    let value: CompiledValue | undefined;
    let author: HtmlDocument;
    if (bound) {
      const path = this.directivePath(scope, attribute);
      if (path === undefined) return undefined;
      value = this.bound(scope, path, attribute, use);
      author = this.author(scope, [{ kind: "path", path, start: 0, end: 0 }]);
    } else {
      value = this.value(scope, attribute.parts, use);
      author = this.author(scope, attribute.parts);
    }
    if (value === undefined) return undefined;
    value = folded(value);
    const url = isUrlAttribute(element.tag, name);
    if (typeof value !== "string") {
      if (url && typeof value === "object" && value !== null && "concat" in value) {
        const [first] = value.concat;
        if (typeof first !== "string" || !URL_WITH_HOST.test(first)) {
          this.error(
            scope,
            attribute,
            "unsafe-url",
            `The destination of this ${name} would come from the input, so its site cannot be checked.`,
            `Write the site literally, as in https://example.com/t/{{ order.trackingId }}, or read a whole URL with data-bind-${name}.`,
          );
          return undefined;
        }
      }
      return value;
    }
    if (value === this.options.brandPlugin.unsubscribeUrlPlaceholder) {
      this.error(
        scope,
        attribute,
        "reserved-url",
        "That URL is the unsubscribe placeholder, which only a brand footer can write.",
        "Remove it.",
      );
      return undefined;
    }
    if (url && !HAS_SCHEME.test(value) && !value.startsWith("#")) {
      const named = resolveFromDirectory(
        projectDirectory(author.file),
        value.replace(/[?#].*$/, ""),
      );
      const path = named === undefined ? undefined : (this.options.localAsset?.(named) ?? named);
      const served = path === undefined ? undefined : this.options.assetUrl(path);
      if (path === undefined || served === undefined) {
        this.error(
          scope,
          attribute,
          "unresolved-asset",
          path === undefined
            ? `\`${value}\` leaves the project.`
            : `\`${value}\` is not an asset in the project; ${author.file} resolves it to ${path}.`,
          "Point at a file such as ./assets/logo.png, relative to the file that names it, or at an https URL.",
        );
        return undefined;
      }
      this.assets.add(path);
      return served;
    }
    if (url && NAMES_USER.test(value)) {
      this.error(
        scope,
        attribute,
        "unsafe-url",
        `The part of this ${name} before \`@\` looks like its site and is not.`,
        "Write the address without a user name.",
      );
      return undefined;
    }
    const checked = checkAttribute(element.tag, name, value, [
      locationOf(scope.document.at(attribute)),
    ]);
    if (checked.text === undefined && checked.diagnostics.length === 0) {
      const spec = emailElement(element.tag);
      const known = [...Object.keys(spec?.attributes ?? {}), "id", "title", "lang", "dir", "role"];
      const near = didYouMean(name, known);
      this.error(
        scope,
        attribute,
        "unsupported-attribute",
        `<${element.tag}> does not support the ${name} attribute.`,
        near === undefined
          ? `Supported: ${known.join(", ")}, class, style, data-* and aria-*.`
          : `Did you mean \`${near}\`?`,
      );
      return undefined;
    }
    for (const diagnostic of checked.diagnostics)
      this.options.findings.shared.items.push({
        ...diagnostic,
        fix: REGISTRY[diagnostic.code]?.fix,
        origins: [...diagnostic.origins, ...scope.callers.map(locationOf)],
        span: { start: attribute.start, end: attribute.end },
      });
    return value;
  }

  /** The file a value starts in, which a relative URL is resolved from: a prop's is its caller's. */
  private author(scope: Scope, parts: readonly ValuePart[]): HtmlDocument {
    for (const part of parts) {
      if (part.kind === "text") return scope.document;
      const prop = this.propAt(scope, part.path);
      if (prop?.kind === "text" && prop.text !== "") return prop.document;
      if (prop?.kind === "value" && prop.value !== "") return prop.document;
      if (prop === undefined || prop.kind === "input") return scope.document;
    }
    return scope.document;
  }

  /** The prop a path names, without recording a read. */
  private propAt(scope: Scope, written: string): Prop | undefined {
    const [head = "", name = "", ...rest] = written.split(".");
    return head === "props" && !scope.variables.has(head) && rest.length === 0
      ? scope.component?.props.get(name)
      : undefined;
  }

  // ── Components ────────────────────────────────────────────────────────────

  private slot(element: HtmlElement, scope: Scope): CompiledNode[] {
    const { component } = scope;
    if (component === undefined) {
      this.error(
        scope,
        element,
        "invalid-slot",
        "<slot> marks where a component places its caller's content, and this is not a component.",
        "Write the content here, or move this markup to components/.",
      );
      return [];
    }
    const extra = element.attributes.find((attribute) => !STRUCTURAL.has(attribute.name));
    if (extra !== undefined) {
      this.error(
        scope,
        extra,
        "invalid-slot",
        "A component has one unnamed slot, so <slot> takes no attributes.",
        "Remove the attribute, and pass a second piece of content as a prop.",
      );
      return [];
    }
    return component.slot.nodes.every(blankNode)
      ? this.content(element.children, scope)
      : this.content(component.slot.nodes, {
          ...component.slot.scope,
          // The caller's names, under every condition the component shows its slot on.
          proven: scope.proven,
          conditions: scope.conditions,
          repeated: scope.repeated,
          slots: [component.invocation, ...component.slot.scope.slots],
        });
  }

  private component(element: HtmlElement, scope: Scope): CompiledNode[] {
    const { tag } = element;
    const opening = { start: element.start, end: element.openEnd };
    if (tag.startsWith("wa-")) {
      this.error(
        scope,
        opening,
        "wrong-channel",
        `<${tag}> belongs in whatsapp.html.`,
        "Write the email with HTML elements and your own components.",
      );
      return [];
    }
    const document = this.options.components.get(tag);
    if (document === undefined) {
      const brand = Object.hasOwn(BRAND_TAGS, tag) ? BRAND_TAGS[tag] : undefined;
      if (brand !== undefined) return this.brandComponent(element, brand, scope);
      if (isIssueTag(tag)) return this.issueSlot(element, tag, scope);
      if (this.options.lenient === true) return this.content(element.children, scope);
      const near = didYouMean(tag, [...this.options.componentTags, ...Object.keys(BRAND_TAGS)]);
      this.error(
        scope,
        opening,
        "unknown-component",
        `<${tag}> has no file at components/${tag}.html.`,
        near === undefined
          ? `Create components/${tag}.html, or use an HTML element.`
          : `Did you mean <${near}>?`,
      );
      return [];
    }
    const path = document.file;
    if (scope.stack.includes(path)) {
      this.error(
        scope,
        opening,
        "recursive-partial",
        `<${tag}> contains itself through ${[...scope.stack.slice(scope.stack.indexOf(path)), path].join(" → ")}.`,
        "Remove one of the uses; a component cannot render itself.",
      );
      return [];
    }
    if (scope.stack.length >= MAX_DEPTH) {
      this.error(
        scope,
        opening,
        "nesting-limit",
        `Components nest at most ${MAX_DEPTH} deep.`,
        "Flatten the components.",
      );
      return [];
    }
    const invocation = scope.document.at(element);
    const declared = declaredProps(document);
    const props = this.props(element, scope, declared);
    const slots = elementsOf(document.children).filter((item) => item.tag === "slot");
    if (slots.length > 1)
      this.options.findings.add(
        document.at(slots[1]!),
        "invalid-slot",
        "This component has two slots, so its caller's content would appear twice.",
        "Keep one <slot></slot>.",
      );
    if (slots.length === 0 && !element.children.every(blankNode))
      this.error(
        scope,
        element,
        "invalid-slot",
        `<${tag}> has no <slot>, so the content written here would disappear.`,
        `Add <slot></slot> to ${path}, or remove the content.`,
      );
    // The component's own stylesheet is part of the message's, not of its content.
    const shown = document.children.filter((node) => node.kind === "text" || node.tag !== "style");
    return this.content(shown, {
      document,
      component: {
        tag,
        invocation,
        props,
        slot: { nodes: element.children, scope },
      },
      variables: new Map(),
      callers: [invocation, ...scope.callers],
      slots: [],
      proven: scope.proven,
      conditions: scope.conditions,
      repeated: scope.repeated,
      stack: [...scope.stack, path],
    });
  }

  /** Refuse content where a tag has no place to show it. */
  private emptyTag(element: HtmlElement, scope: Scope): void {
    if (!element.children.every(blankNode))
      this.error(
        scope,
        element,
        "invalid-slot",
        `<${element.tag}> shows no content of its own, so what is written here would disappear.`,
        `Write <${element.tag}></${element.tag}>, and move the content beside it.`,
      );
  }

  private unknownAttribute(
    element: HtmlElement,
    attribute: HtmlAttribute,
    known: readonly string[],
    scope: Scope,
  ): void {
    const near = didYouMean(attribute.name, known);
    this.error(
      scope,
      attribute,
      "unknown-prop",
      `<${element.tag}> does not take \`${attribute.name}\`${known.length === 0 ? "; it takes no attributes" : ` (it takes ${known.map((name) => `\`${name}\``).join(", ")})`}.`,
      near === undefined ? "Remove it." : `Did you mean \`${near}\`?`,
    );
  }

  // ── The brand ─────────────────────────────────────────────────────────────

  private brandComponent(
    element: HtmlElement,
    { name, attributes }: (typeof BRAND_TAGS)[string],
    scope: Scope,
  ): CompiledNode[] {
    this.emptyTag(element, scope);
    const props: Record<string, SemanticProp> = {};
    for (const attribute of element.attributes) {
      if (STRUCTURAL.has(attribute.name)) continue;
      const bound = attribute.name.startsWith("data-bind-");
      const written = bound ? attribute.name.slice("data-bind-".length) : attribute.name;
      const spec = Object.hasOwn(attributes, written) ? attributes[written] : undefined;
      if (spec === undefined) {
        this.unknownAttribute(element, attribute, Object.keys(attributes), scope);
        continue;
      }
      if (Object.hasOwn(props, spec.prop)) {
        this.error(
          scope,
          attribute,
          "duplicate-attribute",
          `<${element.tag}> sets \`${written}\` both literally and from the input.`,
          "Keep one of them.",
        );
        continue;
      }
      const value =
        spec.takes === "text"
          ? this.brandText(attribute, written, bound, scope)
          : this.brandSetting(element, attribute, written, spec.takes, bound, scope);
      if (value !== undefined) props[spec.prop] = value;
    }
    const { brand } = this.options;
    if (brand === undefined) {
      // A structural check has no brand to look for, and says nothing of the message without one.
      if (this.options.lenient !== true)
        this.error(
          scope,
          { start: element.start, end: element.openEnd },
          "brand-unavailable",
          `<${element.tag}> shows the brand, and this build has none.`,
          `Create or select a brand, or write components/${element.tag}.html to show your own.`,
        );
      return [];
    }
    return [
      {
        type: "component",
        name,
        ...(Object.keys(props).length === 0 ? {} : { props }),
        brand: withoutCss(brand),
        src: this.stamp("element", scope.document.at(element), scope),
      } satisfies SemanticComponent,
    ];
  }

  private brandText(
    attribute: HtmlAttribute,
    name: string,
    bound: boolean,
    scope: Scope,
  ): CompiledValue | undefined {
    const use = { field: "body", attribute: name } as const;
    if (!bound) return folded(this.value(scope, attribute.parts, use));
    const path = this.directivePath(scope, attribute);
    return path === undefined ? undefined : this.bound(scope, path, attribute, use);
  }

  private brandSetting(
    element: HtmlElement,
    attribute: HtmlAttribute,
    name: string,
    takes: Exclude<BrandAttribute["takes"], "text">,
    bound: boolean,
    scope: Scope,
  ): string | number | undefined {
    const written = bound ? undefined : literalOf(attribute)?.trim().replace(/\s+/g, " ");
    if (written === undefined) {
      this.error(
        scope,
        attribute,
        takes === "class" ? "dynamic-class" : "invalid-attribute-value",
        `\`${name}\` is fixed when the message is compiled, so it cannot read the input.`,
        "Write it literally, and use data-if to choose between two elements.",
      );
      return undefined;
    }
    if (takes === "class") return written === "" ? undefined : written;
    if (takes === "number") {
      if (/^[1-9]\d{0,3}$/.test(written)) return Number(written);
      this.error(
        scope,
        attribute,
        "invalid-attribute-value",
        `\`${name}\` of <${element.tag}> is a whole number of pixels, and \`${written}\` is not one.`,
        `Write ${name}="120".`,
      );
      return undefined;
    }
    if (takes.includes(written)) return written;
    this.error(
      scope,
      attribute,
      "invalid-attribute-value",
      `\`${name}\` of <${element.tag}> is ${takes.join(", ")}, and \`${written}\` is none of them.`,
      `Write ${name}="${takes[0]!}".`,
    );
    return undefined;
  }

  // ── The issue ─────────────────────────────────────────────────────────────

  private issueSlot(element: HtmlElement, tag: IssueTag, scope: Scope): CompiledNode[] {
    const { issue } = this.options;
    const opening = { start: element.start, end: element.openEnd };
    const refuse = (
      at: { readonly start: number; readonly end: number },
      message: string,
      fix: string,
    ): CompiledNode[] => {
      this.error(scope, at, "issue-slot", message, fix);
      return [];
    };
    if (issue === undefined)
      return refuse(
        opening,
        `<${tag}> places a Markdown issue, and this message is not the layout of one.`,
        "Remove it, or move the file to the project's layout.html.",
      );
    this.emptyTag(element, scope);
    const site = scope.document.at(element);
    if (tag === "issue-content") this.issueSites.push(site);
    if (scope.repeated || scope.conditions.length > 0)
      return refuse(
        opening,
        `<${tag}> is inside a data-if or a data-each, and every reader gets the same issue once.`,
        "Move it out of the condition or the loop.",
      );
    const known = tag === "issue-date" ? ["format", "locale"] : [];
    const set = new Map<string, string>();
    for (const attribute of element.attributes) {
      const written = literalOf(attribute);
      if (!known.includes(attribute.name)) {
        this.unknownAttribute(element, attribute, known, scope);
        continue;
      }
      if (written === undefined)
        return refuse(
          attribute,
          `\`${attribute.name}\` of <${tag}> is fixed when the issue is compiled, so it cannot read the input.`,
          `Write it literally, as in ${attribute.name}="${attribute.name === "format" ? "long" : "en-GB"}".`,
        );
      set.set(attribute.name, written.trim());
    }
    if (tag === "issue-content")
      return issue.nodes.map((node) => this.issueNode(node, issue, element, scope));
    const { title, date } = issue.frontmatter;
    const placed = { field: "body", ...around(scope) } as const;
    if (tag === "issue-title") {
      const source = this.fieldSource("title", issue);
      this.record({ ...placed, source: source ?? site, text: title, through: [site] });
      return [title];
    }
    const format = set.get("format");
    if (format !== undefined && !(DATE_FORMATS as readonly string[]).includes(format))
      return refuse(
        opening,
        `\`${format}\` is not a date format.`,
        `Write format="${DATE_FORMATS.join('", "')}", or leave it out for medium.`,
      );
    // oxlint-disable-next-line samva/no-try-catch-or-throw -- Intl refuses a malformed locale by throwing; it is reported where it is written.
    try {
      const shown = callFormatter(createFmt(), "date", [
        date ?? "1970-01-01",
        format,
        set.get("locale"),
      ]);
      if (date === undefined) return [];
      const source = this.fieldSource("date", issue);
      this.record({
        ...placed,
        source: site,
        ...(source === undefined ? {} : { computed: { source, from: [] } }),
      });
      return [shown];
    } catch (error) {
      // oxlint-disable-next-line samva/no-try-catch-or-throw -- Anything else is a defect of the formatter.
      if (!(error instanceof RangeError)) throw error;
      return refuse(
        opening,
        `\`${set.get("locale") ?? ""}\` is not a language tag.`,
        'Write a tag such as locale="en-GB".',
      );
    }
  }

  /** Where the issue's frontmatter writes one of its fields. */
  fieldSource(field: FrontmatterField, issue: IssueInput): TraceSource | undefined {
    const range = issue.fields[field];
    return range && placeIn(issue, range);
  }

  /** One node of the issue, placed where the layout shows it and traced to the Markdown. */
  private issueNode(
    node: CompiledNode,
    issue: IssueInput,
    slot: HtmlElement,
    scope: Scope,
  ): CompiledNode {
    if (isValueNode(node) || !("type" in node)) return node;
    const [line, column] = node.src ?? [1, 1];
    const named = node.type === "component" ? node.name : node.tag;
    const here = issue.sourceNodes.filter(({ src }) => src[0] === line && src[1] === column);
    const written = here.find(({ tag }) => tag === named) ?? here[0];
    const source: TraceSource =
      written === undefined
        ? { file: issue.file, start: 0, end: 0, line, column }
        : placeIn(issue, written);
    this.nodes.push({
      kind: "element",
      source,
      callers: [],
      slots: [scope.document.at(slot), ...scope.slots],
    });
    const src = [this.nodes.length - 1, 0] as const;
    const children =
      node.children === undefined
        ? {}
        : { children: node.children.map((child) => this.issueNode(child, issue, slot, scope)) };
    if (node.type !== "component" || !(node.name === "BrandLogo" || node.name === "BrandFooter"))
      return { ...node, ...children, src };
    const { brand } = this.options;
    if (brand === undefined) {
      if (this.options.lenient !== true)
        this.options.findings.add(
          source,
          "brand-unavailable",
          `<${node.name}> shows the brand, and this build has none.`,
          "Create or select a brand, or remove it from the issue.",
        );
      return "";
    }
    return { ...node, ...children, brand: withoutCss(brand), src };
  }

  private props(
    element: HtmlElement,
    scope: Scope,
    declared: readonly string[],
  ): ReadonlyMap<string, Prop> {
    const props = new Map<string, Prop>();
    for (const attribute of element.attributes) {
      if (STRUCTURAL.has(attribute.name)) continue;
      const directive = attribute.name.startsWith("data-bind-");
      // One placeholder passes the field itself, as data-bind does, so the component can guard it.
      const bound = directive || pathOf(attribute) !== undefined;
      const written = directive ? attribute.name.slice("data-bind-".length) : attribute.name;
      const name = propName(written);
      if (!declared.includes(name)) {
        const near = didYouMean(name, declared);
        this.error(
          scope,
          attribute,
          "unknown-prop",
          `<${element.tag}> does not read \`${written}\`${declared.length === 0 ? "; it takes no props" : ` (it reads ${declared.map((item) => `\`${attributeName(item)}\``).join(", ")})`}.`,
          near === undefined
            ? `Remove it, or read props.${name} in the component.`
            : `Did you mean \`${directive ? "data-bind-" : ""}${attributeName(near)}\`?`,
        );
        // The prop the author meant is not also missing.
        if (near !== undefined && !props.has(near)) props.set(near, { kind: "flag" });
        continue;
      }
      if (props.has(name)) {
        this.error(
          scope,
          attribute,
          "duplicate-attribute",
          `<${element.tag}> is given \`${written}\` twice, once literally and once from the input.`,
          "Keep one of them.",
        );
        continue;
      }
      const prop = bound
        ? this.boundProp(scope, attribute)
        : this.literalProp(scope, attribute, written);
      if (prop !== undefined) props.set(name, prop);
      // An invalid prop is already reported; the component must not also call it missing.
      else props.set(name, { kind: "flag" });
    }
    return props;
  }

  private boundProp(scope: Scope, attribute: HtmlAttribute): Prop | undefined {
    const path = pathOf(attribute) ?? this.directivePath(scope, attribute);
    if (path === undefined) return undefined;
    if (this.missingProp(scope, path) !== undefined) {
      this.bound(scope, path, attribute, { field: "body" });
      return undefined;
    }
    const target = this.lookup(scope, path, attribute);
    if (target?.kind !== "input") return target;
    return { ...target, through: [scope.document.at(attribute), ...target.through] };
  }

  private literalProp(scope: Scope, attribute: HtmlAttribute, name: string): Prop {
    if (!attribute.hasValue) return { kind: "flag" };
    const text = literalOf(attribute);
    if (text === undefined)
      return {
        kind: "value",
        value: folded(this.value(scope, attribute.parts, { field: "body", attribute: name })),
        document: this.author(scope, attribute.parts),
      };
    for (const part of attribute.parts) if (part.kind === "text") this.literal(scope, part);
    return {
      kind: "text",
      text,
      document: scope.document,
      source: scope.document.at({ start: attribute.valueStart, end: attribute.valueEnd }),
      callers: scope.callers,
    };
  }
}
