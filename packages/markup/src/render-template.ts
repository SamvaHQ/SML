/* oxlint-disable eslint/no-control-regex -- URL, header and attribute validation intentionally rejects control characters. */
/* oxlint-disable samva/no-hand-rolled-object-guard, samva/no-unsafe-type-assertion -- The renderer walks untrusted JSON IR and input; the guards here are the validation, and the narrowing casts follow a key-presence check. */
/* oxlint-disable samva/no-try-catch-or-throw, samva/no-error-constructor -- The send-time renderer is a synchronous security boundary: unsafe IR or data rejects the whole render with one RenderError. */
import { TaggedError } from "better-result";

import { acceptsStyle, isBoundStyle, isLanguageTag, styleExpectation } from "./binding-constraints";
import { capabilitiesOf } from "./capabilities";
import type {
  Target,
  CompiledArithmetic,
  CompiledComparison,
  CompiledEach,
  CompiledElement,
  CompiledIf,
  CompiledNode,
  CompiledPredicate,
  CompiledRaw,
  CompiledRawPart,
  CompiledSource,
  CompiledStyle,
  CompiledTemplate,
  CompiledValue,
  CompiledWhatsAppButtonNode,
  RenderedEmail,
  RenderedPage,
  RenderedPosition,
  RenderedMessage,
  RenderedSms,
  RenderedWhatsApp,
  RenderedWhatsAppButton,
} from "./compiled-template";
import {
  COMPILED_TEMPLATE_VERSION,
  EXTENDED_TEMPLATE_VERSION,
  TEMPLATE_CAPABILITIES,
} from "./compiled-template";
import { reservedBrandAttributes, type BrandPlugin } from "./email/brand-plugin";
import { emailElement, EMAIL_GLOBAL_ATTRIBUTES, type EmailAttributeSpec } from "./email/elements";
import type { EmailElementSpec, EmailLayout } from "./email/elements";
import { samvaBrandPlugin } from "./email/samva-brand-plugin";
import { callFormatter, createFmt, type Fmt } from "./fmt";
import { resolvePointer } from "./internal/schema-pointer";
import { applyEmailPresentation } from "./ir/email-presentation";
import type { WebCssRule } from "./ir/nodes";
import { validateEmailIr } from "./ir/validate";
import { lowerEmailNodes } from "./lower/email";
import { lowerWebNodes, webBaseStyles, webElement, type WebHeadValues } from "./lower/web";
import { evaluatePreparation, PrepareRefusal, type PrepareOrigins } from "./prepare/evaluate";
import { VIEW_VARIABLE, type CompiledPreparation, type PrepareNeed } from "./prepare/ir";
import { smsSegmentInfo } from "./sms-segments";
import { messageOf } from "./whatsapp/normalize";
import { renderWhatsAppMessage } from "./whatsapp/render";
import { URL_LITERAL } from "./whatsapp/rules";

// Rendering a compiled template is a pure function of the template and the input. Untrusted data
// flows through here into markup, so every value is escaped for its context, every attribute is
// checked against the element's spec, and anything unsafe rejects the whole render. The output
// matches, byte for byte, the serializer (`./email/html`) and the text derivation (`./email/text`)
// that the compiler checks a message with.

export interface RenderDiagnostic {
  readonly code: string;
  readonly message: string;
  /** The input path the finding is about, with row indexes: `order.items.1.price`. */
  readonly path?: string | undefined;
  /** The bound style property that refused the value. */
  readonly property?: string | undefined;
  /** The operation or element that refused the value, when the template kept its sources. */
  readonly src?: CompiledSource | undefined;
}

export class RenderError extends TaggedError("RenderError")<{
  readonly diagnostics: readonly RenderDiagnostic[];
  readonly message: string;
}> {
  constructor(args: { readonly diagnostics: readonly RenderDiagnostic[] }) {
    super({
      diagnostics: args.diagnostics,
      message: `Template render rejected: ${args.diagnostics.map((item) => `${item.code}: ${item.message}`).join("; ")}`,
    });
  }
}

const fail = (code: string, message: string): never => {
  throw new RenderError({ diagnostics: [{ code, message }] });
};

/** What every channel's render reads besides the template and the input. */
interface RenderSettings {
  /** Overrides the template's `locale`. */
  readonly locale?: string | undefined;
  /** IANA time zone; defaults to UTC. */
  readonly timeZone?: string | undefined;
  /** Web only: omit the generated root background so the host supplies it. Authored styles remain. */
  readonly rootBackground?: "template" | "transparent" | undefined;
  /**
   * The brand plugin the template compiled against: its unsubscribe placeholder gets the
   * no-track marker, and only the elements `BrandFooter` wrote may carry its footer markers.
   * `samvaBrandPlugin` when omitted.
   */
  readonly brandPlugin?: BrandPlugin | undefined;
}

export type { RenderedPosition } from "./compiled-template";

/** The email render, with where each element landed in the HTML when it asked for `positions`. */
export interface PositionedEmail extends RenderedEmail {
  readonly positions?: readonly RenderedPosition[];
}

// ── Limits ────────────────────────────────────────────────────────────────────

const MAX_ITERATIONS = 10_000;
const MAX_DEPTH = 64;
/** How many missing fields one refusal names. */
const MAX_UNMET = 20;

/** Classic Outlook lays a document out correctly only under a transitional doctype. */
const EMAIL_DOCTYPE =
  '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">';

const PREHEADER_TARGET_LENGTH = 200;
const PREHEADER_PADDING = " ‌​‍‎‏﻿";

// ── Escaping and validation (mirrors ./email/html) ────────────────────────────

const escapeText = (value: string): string =>
  value.replace(
    /[&<>]/g,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character] ?? character,
  );

const escapeAttribute = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ??
      character,
  );

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const SAFE_URL_SCHEME = /^(https:\/\/|mailto:|tel:|cid:|#)/i;

/** A delivered message can resolve only an absolute URL, so relative references are refused. */
const isSafeUrl = (value: string): boolean =>
  !/^[\u0000- ]/.test(value) &&
  !CONTROL_CHARACTERS.test(value) &&
  !value.includes("\\") &&
  SAFE_URL_SCHEME.test(value);

const CSS_PROPERTY = /^(--[a-zA-Z0-9-]+|[a-zA-Z][a-zA-Z0-9-]*)$/;
const CSS_UNSAFE = /[;{}<>\\]|expression\s*\(|@import|\/\*/i;
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi;

const kebab = (property: string): string =>
  property.startsWith("--") ? property : property.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);

const UNITLESS = new Set([
  "opacity",
  "zIndex",
  "fontWeight",
  "lineHeight",
  "order",
  "flexGrow",
  "flexShrink",
  "columnCount",
  "orphans",
  "widows",
  "zoom",
  "fillOpacity",
  "strokeOpacity",
]);

const declarationValue = (property: string, value: string | number): string =>
  typeof value === "number" && value !== 0 && !UNITLESS.has(property) && !property.startsWith("--")
    ? `${value}px`
    : String(value);

const webWidth = (value: string | number): string =>
  typeof value === "number" || /^\d+(?:\.\d+)?$/.test(value) ? `${value}px` : value;

// ── Concrete tree ─────────────────────────────────────────────────────────────

interface CText {
  readonly t: "text";
  readonly v: string;
}
interface CRaw {
  readonly t: "raw";
  readonly html: string;
  readonly text: string;
}
interface CElement {
  readonly t: "el";
  readonly tag: string;
  readonly content: EmailElementSpec["content"];
  readonly layout: EmailLayout;
  /** Serialized attributes, each with its leading space. */
  readonly attrs: string;
  /** Resolved attribute values the text derivation reads (`href`, `alt`, `role`, `start`). */
  readonly props: ReadonlyMap<string, unknown>;
  readonly children: readonly CNode[];
  readonly src?: CompiledSource | undefined;
  /** The row of each loop around the element, outermost first. */
  readonly rows?: readonly number[] | undefined;
  /** Hidden by the email's styles, so the text alternative leaves it out. */
  readonly silent?: true;
}
type CNode = CText | CRaw | CElement;

/** A loop variable: its value, and its place in the input when that is one place. */
interface Bound {
  readonly value: unknown;
  readonly path?: string | undefined;
  /** For a slice of a list, the place of its first item. */
  readonly from?: number | undefined;
}
type Scope = ReadonlyMap<string, Bound>;

interface Ctx {
  readonly input: unknown;
  readonly locale: string | undefined;
  readonly timeZone: string | undefined;
  readonly plain: boolean;
  readonly brandPlugin: BrandPlugin;
  /** The attributes only the elements `BrandFooter` wrote may carry. */
  readonly reservedAttributes: ReadonlySet<string>;
  readonly diagnostics: RenderDiagnostic[];
  readonly schema: unknown;
  /** The row each enclosing loop is on. */
  readonly rows: number[];
  /** What every expression of the message can read besides the input: the prepared `$view`. */
  readonly root: Scope;
  iterations: number;
  /** A condition is being tested: it decides what is shown, and shows nothing itself. */
  testing: boolean;
  fmt: Fmt | undefined;
  /** The channel's rendered preheader, consumed by the first `{preheader:true}` marker. */
  preheader: string | undefined;
  markerUsed: boolean;
  readonly web?: {
    readonly styles: Map<string, string>;
    readonly hints: ReadonlyMap<CompiledElement, WebHeadValues>;
    readonly stylesheets: ReadonlyMap<CompiledNode, readonly WebCssRule[]>;
    readonly gridTracks: ReadonlyMap<CompiledValue, readonly (CompiledValue | undefined)[]>;
    readonly authoredCss: string[];
    title?: string;
    lang?: string;
    dir?: "ltr" | "rtl" | "auto";
    hinted: boolean;
  };
}

const report = (ctx: Ctx, code: string, message: string, path?: string): void => {
  ctx.diagnostics.push({ code, message, ...(path === undefined ? {} : { path }) });
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const has = (value: Readonly<Record<string, unknown>>, key: string): boolean =>
  Object.hasOwn(value, key);

// ── Paths ─────────────────────────────────────────────────────────────────────

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const ARRAY_INDEX = /^(0|[1-9]\d*)$/;

const step = (value: unknown, segment: string): unknown => {
  if (FORBIDDEN_SEGMENTS.has(segment)) return undefined;
  if (Array.isArray(value)) {
    return ARRAY_INDEX.test(segment) && Object.hasOwn(value, segment)
      ? (value as readonly unknown[])[Number(segment)]
      : undefined;
  }
  if (isRecord(value) && Object.hasOwn(value, segment)) return value[segment];
  return undefined;
};

const resolvePath = (ctx: Ctx, scope: Scope, path: unknown): unknown => {
  if (typeof path !== "string" || path === "") return undefined;
  const [first = "", ...rest] = path.split(".");
  if (FORBIDDEN_SEGMENTS.has(first)) return undefined;
  let current: unknown = first.startsWith("$") ? scope.get(first)?.value : step(ctx.input, first);
  for (const segment of rest) {
    if (current === undefined || current === null) return undefined;
    current = step(current, segment);
  }
  return current;
};

/** Where a compiled path points in the input, or `undefined` for a loop over a derived list. */
const inputPath = (scope: Scope, path: string): string | undefined => {
  if (!path.startsWith("$")) return path;
  const [first = "", ...rest] = path.split(".");
  const base = scope.get(first)?.path;
  return base === undefined ? undefined : [base, ...rest].join(".");
};

/** Follow local references, including the original pointers of a full sender schema. */
const referred = (ctx: Ctx, schema: unknown): unknown => {
  let next = schema;
  for (let count = 0; count < MAX_DEPTH && isRecord(next); count += 1) {
    const { $ref: reference } = next;
    if (typeof reference !== "string") return next;
    next = resolvePointer(ctx.schema, reference);
  }
  return next;
};

/** Whether a schema says something of a value, by itself or in each way a union leaves open. */
const states = (
  ctx: Ctx,
  schema: unknown,
  says: (schema: Readonly<Record<string, unknown>>) => boolean,
  depth = 0,
): boolean => {
  const found = referred(ctx, schema);
  if (depth > MAX_DEPTH || !isRecord(found)) return false;
  const inner = (item: unknown): boolean => states(ctx, item, says, depth + 1);
  const { allOf, anyOf, oneOf } = found;
  return (
    says(found) ||
    (Array.isArray(allOf) && allOf.some(inner)) ||
    [anyOf, oneOf].some((ways) => Array.isArray(ways) && ways.length > 0 && ways.every(inner))
  );
};

const refusesNull = (ctx: Ctx, schema: unknown): boolean =>
  states(ctx, schema, (found) => {
    const types = [found.type].flat();
    return (
      (found.type !== undefined && !types.includes("null")) ||
      (Array.isArray(found.enum) && !found.enum.includes(null)) ||
      (found.const !== undefined && found.const !== null)
    );
  });

/** Whether the schema says something of the field at the end of a path in the input. */
const statesOf = (
  ctx: Ctx,
  owner: readonly string[],
  says: (schema: Readonly<Record<string, unknown>>) => boolean,
): boolean => {
  const visit = (schema: unknown, value: unknown, [segment, ...rest]: readonly string[]): boolean =>
    states(ctx, schema, (found) =>
      segment === undefined
        ? says(found)
        : visit(
            Array.isArray(value) ? found.items : step(found.properties, segment),
            step(value, segment),
            rest,
          ),
    );
  return visit(ctx.schema, ctx.input, owner);
};

/**
 * Whether the schema promises a field that the input leaves out or sends as null. A row is promised
 * by being in its list, so only a null one is refused.
 */
const breaksPromise = (
  ctx: Ctx,
  path: readonly string[],
  absent: boolean,
  required: boolean,
): boolean => {
  const owner = path.slice(0, -1);
  const name = path.at(-1)!;
  const isRow = Array.isArray(owner.reduce(step, ctx.input));
  const listed = (): boolean =>
    statesOf(ctx, owner, (found) => Array.isArray(found.required) && found.required.includes(name));
  if (absent) return !isRow && listed();
  return (
    (isRow || !required || listed()) &&
    statesOf(ctx, owner, (found) =>
      refusesNull(ctx, isRow ? found.items : step(found.properties, name)),
    )
  );
};

/**
 * The part of a path the schema promises and the input leaves out. A sender validates its input
 * against that schema, so this only finds an input that skipped the validation: without it, the
 * message would go out with a blank where the field belongs.
 */
const missingField = (ctx: Ctx, path: string): string | undefined => {
  const segments = path.split(".");
  let value: unknown = ctx.input;
  for (const [index, segment] of segments.entries()) {
    value = step(value, segment);
    if (value !== undefined && value !== null) continue;
    const at = segments.slice(0, index + 1);
    return breaksPromise(ctx, at, value === undefined, true) ? at.join(".") : undefined;
  }
  return undefined;
};

/**
 * Read a bound path. One read to be shown refuses an input that lacks a field the schema requires;
 * a condition may ask about any field.
 */
const readBound = (ctx: Ctx, scope: Scope, bind: unknown): unknown => {
  const value = resolvePath(ctx, scope, bind);
  if (ctx.testing || (value !== undefined && value !== null) || typeof bind !== "string")
    return value;
  const path = inputPath(scope, bind);
  const missing = path === undefined ? undefined : missingField(ctx, path);
  if (missing !== undefined && !ctx.diagnostics.some((item) => item.path === missing))
    report(ctx, "missing-input", `The input has no ${missing}, which this message shows.`, missing);
  return value;
};

/** Whether a value is empty because of a field already reported missing, rather than malformed. */
const unsent = (ctx: Ctx, value: unknown): boolean =>
  (value === undefined || value === null || value === "") &&
  ctx.diagnostics.some((item) => item.code === "missing-input");

// ── Values ────────────────────────────────────────────────────────────────────

const invalid = (message: string): never => fail("invalid-value", message);

/** The text a value contributes: strings as is, finite numbers, nothing for null and booleans. */
const textOf = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : invalid("A non-finite number cannot be text.");
  }
  if (value === null || value === undefined || typeof value === "boolean") return "";
  return invalid("An object or array cannot be rendered as text.");
};

const finiteNumber = (value: unknown, what: string): number =>
  typeof value === "number" && Number.isFinite(value)
    ? value
    : invalid(`${what} must be a finite number.`);

const arithmetic = (op: CompiledArithmetic, left: number, right: number): number => {
  if ((op === "/" || op === "%") && right === 0) return invalid("Division by zero.");
  let result: number;
  switch (op) {
    case "+":
      result = left + right;
      break;
    case "-":
      result = left - right;
      break;
    case "*":
      result = left * right;
      break;
    case "/":
      result = left / right;
      break;
    case "%":
      result = left % right;
      break;
    default:
      return invalid(`Unknown arithmetic operator ${JSON.stringify(op)}.`);
  }
  return Number.isFinite(result) ? result : invalid("Arithmetic produced a non-finite number.");
};

const formatterContext = (ctx: Ctx): Fmt => {
  ctx.fmt ??= createFmt({ locale: ctx.locale, timeZone: ctx.timeZone });
  return ctx.fmt;
};

const applyFormat = (ctx: Ctx, name: unknown, args: readonly unknown[]): string => {
  if (typeof name !== "string") return invalid("A format node needs a formatter name.");
  try {
    return callFormatter(formatterContext(ctx), name, args);
  } catch (error) {
    return fail("format-error", error instanceof Error ? error.message : String(error));
  }
};

const nullish = (value: unknown): unknown => (value === undefined ? null : value);

const compare = (op: CompiledComparison, left: unknown, right: unknown): boolean => {
  switch (op) {
    case "eq":
      return nullish(left) === nullish(right);
    case "ne":
      return nullish(left) !== nullish(right);
    case "lt":
    case "gt":
    case "le":
    case "ge": {
      const ordered =
        (typeof left === "number" && typeof right === "number") ||
        (typeof left === "string" && typeof right === "string");
      if (!ordered) return false;
      const a = left as number | string;
      const b = right as number | string;
      if (op === "lt") return a < b;
      if (op === "gt") return a > b;
      return op === "le" ? a <= b : a >= b;
    }
    default:
      return invalid(`Unknown comparison ${JSON.stringify(op)}.`);
  }
};

const checkDepth = (depth: number): void => {
  if (depth > MAX_DEPTH) fail("render-limit", `Templates nest at most ${MAX_DEPTH} levels deep.`);
};

const evalArgs = (ctx: Ctx, scope: Scope, args: unknown, depth: number): readonly unknown[] =>
  Array.isArray(args)
    ? (args as readonly CompiledValue[]).map((arg) => evalValue(ctx, scope, arg, depth + 1))
    : invalid("Arguments must be an array.");

const evalValue = (ctx: Ctx, scope: Scope, value: CompiledValue, depth: number): unknown => {
  checkDepth(depth);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return invalid("Unknown value node.");
  const node: Readonly<Record<string, unknown>> = value;
  if (has(node, "bind")) {
    const result = readBound(ctx, scope, node.bind);
    if (has(node, "languages")) {
      if (!Array.isArray(node.languages) || !node.languages.every(isLanguageTag))
        return invalid("A document language binding needs a list of language tags.");
      if (!isLanguageTag(result) || !node.languages.includes(result))
        return fail(
          "invalid-locale",
          `Document language ${String(node.bind)} must be one of ${node.languages.join(", ")}.`,
        );
    }
    return result;
  }
  if (has(node, "lit")) return node.lit;
  if (has(node, "concat")) {
    return evalArgs(ctx, scope, node.concat, depth).map(textOf).join("");
  }
  if (has(node, "format")) {
    const args = evalArgs(ctx, scope, node.args, depth);
    if (args.some((arg) => unsent(ctx, arg))) return undefined;
    return applyFormat(ctx, node.format, args);
  }
  if (has(node, "if")) {
    return evalPredicate(ctx, scope, node.if as CompiledPredicate, depth + 1)
      ? evalValue(ctx, scope, node.then as CompiledValue, depth + 1)
      : evalValue(ctx, scope, node.else as CompiledValue, depth + 1);
  }
  if (has(node, "op")) {
    const [left, right] = evalArgs(ctx, scope, node.args, depth);
    if (unsent(ctx, left) || unsent(ctx, right)) return undefined;
    return arithmetic(
      node.op as CompiledArithmetic,
      finiteNumber(left, "An arithmetic operand"),
      finiteNumber(right, "An arithmetic operand"),
    );
  }
  if (has(node, "count")) {
    const items = evalValue(ctx, scope, node.count as CompiledValue, depth + 1);
    if (unsent(ctx, items)) return undefined;
    if (!Array.isArray(items)) return invalid("count applies to an array.");
    return selectItems(ctx, scope, items, String(node.as), node.where as CompiledPredicate, depth)
      .length;
  }
  if (has(node, "length")) {
    const measured = evalValue(ctx, scope, node.length as CompiledValue, depth + 1);
    if (unsent(ctx, measured)) return undefined;
    return typeof measured === "string" || Array.isArray(measured)
      ? measured.length
      : invalid("length applies to a string or an array.");
  }
  return invalid("Unknown value node.");
};

const evalPredicate = (
  ctx: Ctx,
  scope: Scope,
  predicate: CompiledPredicate,
  depth: number,
): boolean => {
  const { testing } = ctx;
  ctx.testing = true;
  const holds = testPredicate(ctx, scope, predicate, depth);
  ctx.testing = testing;
  return holds;
};

const testPredicate = (
  ctx: Ctx,
  scope: Scope,
  predicate: CompiledPredicate,
  depth: number,
): boolean => {
  checkDepth(depth);
  if (typeof predicate !== "object" || predicate === null || Array.isArray(predicate)) {
    return invalid("Unknown predicate.");
  }
  const node: Readonly<Record<string, unknown>> = predicate;
  if (has(node, "present")) return Boolean(resolvePath(ctx, scope, node.present));
  if (has(node, "truthy")) {
    return Boolean(evalValue(ctx, scope, node.truthy as CompiledValue, depth + 1));
  }
  if (has(node, "not")) {
    return !evalPredicate(ctx, scope, node.not as CompiledPredicate, depth + 1);
  }
  if (has(node, "and")) {
    return asArray(node.and).every((item) =>
      evalPredicate(ctx, scope, item as CompiledPredicate, depth + 1),
    );
  }
  if (has(node, "or")) {
    return asArray(node.or).some((item) =>
      evalPredicate(ctx, scope, item as CompiledPredicate, depth + 1),
    );
  }
  if (has(node, "cmp")) {
    const [left, right] = evalArgs(ctx, scope, node.args, depth);
    return compare(node.cmp as CompiledComparison, left, right);
  }
  return invalid("Unknown predicate.");
};

const asArray = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? (value as readonly unknown[]) : invalid("Expected an array.");

// ── Attributes and style ──────────────────────────────────────────────────────

const declarations = (
  ctx: Ctx,
  scope: Scope,
  entries: readonly (readonly [string, CompiledValue])[],
  depth: number,
  bound?: CompiledElement,
): string => {
  const parts: string[] = [];
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      report(ctx, "invalid-style", "A style declaration is a [property, value] pair.");
      continue;
    }
    const [property, raw] = entry;
    const tracks = ctx.web?.gridTracks.get(raw);
    const value =
      tracks === undefined
        ? evalValue(ctx, scope, raw, depth + 1)
        : tracks
            .map((track) => {
              const width =
                track === undefined ? undefined : evalValue(ctx, scope, track, depth + 1);
              if (width === undefined || width === null) return "minmax(0,1fr)";
              if (
                typeof width !== "string" &&
                !(typeof width === "number" && Number.isFinite(width))
              )
                return invalid("A Column width must be a string or finite number.");
              return webWidth(width);
            })
            .join(" ");
    if (bound) {
      if (!isBoundStyle(property)) return invalid("Unknown bound style property.");
      if (value === "") continue;
      if (!acceptsStyle(property, value)) {
        const path =
          isRecord(raw) && "bind" in raw && typeof raw.bind === "string"
            ? (inputPath(scope, raw.bind) ?? raw.bind)
            : undefined;
        ctx.diagnostics.push({
          code: "invalid-style-value",
          message: `Bound ${property}${path === undefined ? "" : ` from ${path}`} needs ${styleExpectation(property)}.`,
          property,
          path,
          src: bound.styleSource ?? bound.src,
        });
        continue;
      }
    }
    if (value === undefined || value === null) continue;
    if (typeof property !== "string" || !CSS_PROPERTY.test(property)) {
      report(
        ctx,
        "unsupported-style-property",
        `Style property ${JSON.stringify(property)} is not a CSS property name.`,
      );
      continue;
    }
    if (typeof value !== "string" && !(typeof value === "number" && Number.isFinite(value))) {
      report(ctx, "invalid-style-value", `Style ${property} must be a string or finite number.`);
      continue;
    }
    const text =
      ctx.web !== undefined &&
      ["width", "max-width"].includes(kebab(property)) &&
      typeof value === "string"
        ? webWidth(value)
        : declarationValue(property, value);
    if (CSS_UNSAFE.test(text) || CONTROL_CHARACTERS.test(text)) {
      report(
        ctx,
        "unsafe-style-value",
        `Style ${property} contains CSS that could break out of the declaration.`,
      );
      continue;
    }
    let unsafeUrl: string | undefined;
    const urls = [...text.matchAll(CSS_URL)];
    for (const match of urls) {
      const url = match[1] ?? match[2] ?? (match[3] ?? "").trim();
      if (!isSafeUrl(url)) unsafeUrl = url;
    }
    if ([...text.matchAll(/url\(/gi)].length !== urls.length) unsafeUrl = text;
    if (unsafeUrl !== undefined) {
      report(
        ctx,
        "unsafe-url",
        `Style ${property} points at ${JSON.stringify(unsafeUrl)}; email URLs must use https:, mailto:, tel:, cid: or a fragment.`,
      );
      continue;
    }
    parts.push(`${kebab(property)}:${text}`);
  }
  return parts.join(";");
};

const styleText = (ctx: Ctx, scope: Scope, style: CompiledStyle, depth: number): string => {
  checkDepth(depth);
  if (typeof style === "string") {
    if (ctx.web !== undefined) {
      const fields = style
        .split(";")
        .filter((part) => part.trim() !== "")
        .map((part) => {
          const at = part.indexOf(":");
          if (at < 1) return invalid("A static web style contains property:value declarations.");
          return [part.slice(0, at).trim(), part.slice(at + 1).trim()] as const;
        });
      return declarations(ctx, scope, fields, depth);
    }
    if (CONTROL_CHARACTERS.test(style)) {
      report(ctx, "unsafe-style-value", "A style contains control characters.");
      return "";
    }
    return style;
  }
  if (Array.isArray(style)) {
    return declarations(ctx, scope, style as readonly (readonly [string, CompiledValue])[], depth);
  }
  if (isRecord(style) && has(style, "if")) {
    return evalPredicate(ctx, scope, style.if as CompiledPredicate, depth + 1)
      ? styleText(ctx, scope, style.then as CompiledStyle, depth + 1)
      : styleText(ctx, scope, style.else as CompiledStyle, depth + 1);
  }
  report(
    ctx,
    "invalid-style",
    "An element style is a string, a declaration list or a conditional.",
  );
  return "";
};

const attributeText = (
  ctx: Ctx,
  tag: string,
  name: string,
  spec: EmailAttributeSpec,
  value: unknown,
): string | undefined => {
  if (value === undefined || value === null || value === false) return undefined;
  if (value === true) return "";
  if (typeof value !== "string" && !(typeof value === "number" && Number.isFinite(value))) {
    report(
      ctx,
      "invalid-attribute-value",
      `<${tag} ${name}> must be a string or finite number, not ${typeof value}.`,
    );
    return undefined;
  }
  const text = String(value);
  if (CONTROL_CHARACTERS.test(text)) {
    report(ctx, "invalid-attribute-value", `<${tag} ${name}> contains control characters.`);
    return undefined;
  }
  if (spec.values !== undefined && !spec.values.includes(text)) {
    report(
      ctx,
      "invalid-attribute-value",
      `<${tag} ${name}> accepts ${spec.values.join(", ")}; received ${JSON.stringify(text)}.`,
    );
    return undefined;
  }
  if (spec.type === "number" && !/^-?\d+$/.test(text)) {
    report(ctx, "invalid-attribute-value", `<${tag} ${name}> must be an integer.`);
    return undefined;
  }
  if (spec.type === "measure" && !/^\d+(\.\d+)?%?$/.test(text)) {
    report(
      ctx,
      "invalid-attribute-value",
      `<${tag} ${name}> must be a pixel count or a percentage.`,
    );
    return undefined;
  }
  if (spec.type === "url" && !isSafeUrl(text)) {
    report(
      ctx,
      "unsafe-url",
      `<${tag} ${name}> must use https:, mailto:, tel:, cid: or a fragment; received ${JSON.stringify(text)}. A relative path resolves only in an export, never in a delivered message.`,
    );
    return undefined;
  }
  return text;
};

const buildAttributes = (
  ctx: Ctx,
  scope: Scope,
  tag: string,
  spec: EmailElementSpec,
  node: CompiledElement,
  props: Map<string, unknown>,
  depth: number,
): string => {
  const emitted: string[] = [];
  const present = new Set<string>();
  let classes: string | undefined;
  const source = node.attrs ?? {};
  if (!isRecord(source)) {
    report(ctx, "invalid-attribute-value", `<${tag}> attrs must be an object.`);
    return "";
  }
  for (const [key, raw] of Object.entries(source)) {
    if (key === "key") continue;
    const name = key === "className" ? "class" : key;
    const value = evalValue(ctx, scope, raw, depth + 1);
    props.set(name, value);
    // The brand footer's unsubscribe link: its href is a placeholder the send path fills per
    // delivery, and the no-track marker keeps click tracking from rewriting it.
    if (tag === "a" && name === "href" && raw === ctx.brandPlugin.unsubscribeUrlPlaceholder) {
      if (ctx.web !== undefined && node.reserved !== true) {
        report(ctx, "reserved-url", "Only a brand footer can write its unsubscribe placeholder.");
        continue;
      }
      present.add(name);
      emitted.push(
        ` href="${escapeAttribute(ctx.brandPlugin.unsubscribeUrlPlaceholder)}" ${ctx.brandPlugin.noTrackAttribute}`,
      );
      continue;
    }
    if (name === "class") {
      if (value === undefined || value === null) continue;
      if (typeof value !== "string") {
        report(ctx, "invalid-attribute-value", `<${tag} class> must be a string.`);
        continue;
      }
      if (CONTROL_CHARACTERS.test(value)) {
        report(ctx, "invalid-attribute-value", `<${tag} class> contains control characters.`);
        continue;
      }
      if (classes !== undefined) {
        report(ctx, "duplicate-attribute", `<${tag}> sets both class and className; keep one.`);
        continue;
      }
      classes = value;
      emitted.push(` class="${escapeAttribute(value)}"`);
      continue;
    }
    if (name === "style") {
      report(
        ctx,
        "invalid-style",
        `<${tag}> writes its style on the element, not as an attribute.`,
      );
      continue;
    }
    if (/^on/i.test(name)) {
      report(
        ctx,
        "event-handler",
        `<${tag} ${name}> is an event handler; email clients strip scripting and Samva refuses it.`,
      );
      continue;
    }
    if (ctx.reservedAttributes.has(name) && node.reserved !== true) {
      report(ctx, "reserved-attribute", `<${tag} ${name}> is reserved for the brand footer.`);
      continue;
    }
    if (/^(data|aria)-[a-z0-9-]+$/.test(name)) {
      const text = attributeText(ctx, tag, name, { type: "string" }, value);
      if (text !== undefined) emitted.push(` ${name}="${escapeAttribute(text)}"`);
      continue;
    }
    const globals = EMAIL_GLOBAL_ATTRIBUTES as Readonly<Record<string, EmailAttributeSpec>>;
    const attribute = Object.hasOwn(globals, name)
      ? globals[name]
      : Object.hasOwn(spec.attributes, name)
        ? spec.attributes[name]
        : undefined;
    if (attribute === undefined) {
      report(ctx, "unsupported-attribute", `<${tag}> does not support the ${name} attribute.`);
      continue;
    }
    present.add(name);
    const text = attributeText(ctx, tag, name, attribute, value);
    if (text !== undefined) emitted.push(` ${name}="${escapeAttribute(text)}"`);
  }
  for (const [name, attribute] of Object.entries(spec.attributes)) {
    if (attribute.required === true && !present.has(name)) {
      report(ctx, "missing-attribute", `<${tag}> requires the ${name} attribute.`);
    }
  }
  if (node.style !== undefined || node.styleBindings !== undefined) {
    const fixed = node.style === undefined ? "" : styleText(ctx, scope, node.style, depth + 1);
    const bound =
      node.styleBindings === undefined
        ? ""
        : declarations(ctx, scope, node.styleBindings, depth + 1, node);
    const css = fixed && bound ? `${fixed};${bound}` : fixed || bound;
    if (css !== "" && ctx.web === undefined) emitted.push(` style="${escapeAttribute(css)}"`);
    else if (css !== "" && ctx.web !== undefined) {
      let name = ctx.web.styles.get(css);
      if (name === undefined) {
        name = `sml-web-style-${ctx.web.styles.size}`;
        ctx.web.styles.set(css, name);
      }
      // Append to the already validated authored class rather than emitting a duplicate attribute.
      const classAt = emitted.findIndex((part) => part.startsWith(' class="'));
      const combined = ` class="${escapeAttribute(classes === undefined || classes === "" ? name : `${classes} ${name}`)}"`;
      if (classAt < 0) emitted.push(combined);
      else emitted[classAt] = combined;
    }
  }
  return emitted.join("");
};

// ── Content model ─────────────────────────────────────────────────────────────

const checkContentModel = (
  ctx: Ctx,
  tag: string,
  spec: EmailElementSpec,
  children: readonly CNode[],
): void => {
  if (spec.content === "void") {
    if (children.length > 0) report(ctx, "void-element-children", `<${tag}> cannot have children.`);
    return;
  }
  if (spec.content === "text" || spec.content === "raw") {
    for (const child of children) {
      if (child.t !== "text") report(ctx, "invalid-content", `<${tag}> accepts text only.`);
    }
    return;
  }
  if (spec.childElements === undefined) return;
  for (const child of children) {
    if (child.t === "raw") continue;
    if (child.t === "text") {
      if (child.v.trim() !== "") {
        report(
          ctx,
          "invalid-content",
          `<${tag}> cannot contain text directly; put it inside <${spec.childElements[0]}>.`,
        );
      }
      continue;
    }
    if (!spec.childElements.includes(child.tag)) {
      report(
        ctx,
        "invalid-content",
        `<${tag}> accepts only ${spec.childElements.map((name) => `<${name}>`).join(", ")}; found <${child.tag}>.`,
      );
    }
  }
};

// ── Nodes ─────────────────────────────────────────────────────────────────────

const pushText = (out: CNode[], value: unknown): void => {
  if (value === null || value === undefined || typeof value === "boolean") return;
  out.push({ t: "text", v: textOf(value) });
};

const evalElement = (
  ctx: Ctx,
  scope: Scope,
  node: CompiledElement,
  depth: number,
  out: CNode[],
): void => {
  const tag = node.el;
  if (ctx.plain) {
    report(ctx, "unsupported-element", "A plain-text body cannot contain elements.");
    return;
  }
  const spec =
    typeof tag === "string"
      ? ctx.web === undefined
        ? emailElement(tag)
        : webElement(tag)
      : undefined;
  if (spec === undefined) {
    report(
      ctx,
      "unsupported-element",
      `<${String(tag)}> is not part of the supported email vocabulary.`,
    );
    return;
  }
  if (ctx.web !== undefined) {
    const hints = ctx.web.hints.get(node);
    if (hints !== undefined && !ctx.web.hinted) {
      ctx.web.hinted = true;
      if (hints.title !== undefined)
        ctx.web.title = textOf(evalValue(ctx, scope, hints.title, depth + 1));
      if (hints.titleNodes !== undefined && hints.titleNodes.length > 0) {
        const title: CNode[] = [];
        for (const part of hints.titleNodes) evalNode(ctx, scope, part, depth + 1, title);
        if (title.some((part) => part.t !== "text")) invalid("A page title contains text only.");
        ctx.web.title = title.map((part) => (part.t === "text" ? part.v : "")).join("");
      }
      if (hints.lang !== undefined)
        ctx.web.lang = textOf(evalValue(ctx, scope, hints.lang, depth + 1));
      const dir = hints.dir === undefined ? undefined : evalValue(ctx, scope, hints.dir, depth + 1);
      if (dir !== undefined && dir !== "ltr" && dir !== "rtl" && dir !== "auto")
        invalid("Page direction must be ltr, rtl or auto.");
      if (dir === "ltr" || dir === "rtl" || dir === "auto") ctx.web.dir = dir;
    }
    if (spec.content === "raw" || ["html", "head", "body", "meta", "link", "title"].includes(tag))
      return invalid("Web output is a body fragment without shell metadata or raw CSS.");
  }
  const children: CNode[] = [];
  for (const child of node.children ?? []) evalNode(ctx, scope, child, depth + 1, children);
  checkContentModel(ctx, tag, spec, children);
  if (spec.content === "raw") {
    const css = children.map((child) => (child.t === "text" ? child.v : "")).join("");
    if (/<\/|<!--/i.test(css)) {
      report(ctx, "unsafe-raw-text", `<${tag}> content cannot contain markup.`);
      return;
    }
  }
  const props = new Map<string, unknown>();
  const attrs = buildAttributes(ctx, scope, tag, spec, node, props, depth);
  out.push({
    t: "el",
    tag,
    content: spec.content,
    layout: spec.layout,
    attrs,
    props,
    children,
    src: node.src,
    ...(ctx.rows.length === 0 ? {} : { rows: [...ctx.rows] }),
    ...(node.silent === true ? { silent: true as const } : {}),
  });
};

const evalRaw = (ctx: Ctx, scope: Scope, node: CompiledRaw, depth: number, out: CNode[]): void => {
  if (ctx.plain) {
    out.push({
      t: "text",
      v: node.text === undefined ? "" : textOf(evalValue(ctx, scope, node.text, depth + 1)),
    });
    return;
  }
  const html = asArray(node.raw)
    .map((part) => rawPart(ctx, scope, part as CompiledRawPart, depth + 1))
    .join("");
  const text = node.text === undefined ? "" : textOf(evalValue(ctx, scope, node.text, depth + 1));
  out.push({ t: "raw", html, text });
};

const rawPart = (ctx: Ctx, scope: Scope, part: CompiledRawPart, depth: number): string => {
  if (typeof part === "string") return part;
  const record = part as Readonly<Record<string, unknown>>;
  if (isRecord(record) && has(record, "attr")) {
    return escapeAttribute(textOf(evalValue(ctx, scope, record.attr as CompiledValue, depth + 1)));
  }
  if (isRecord(record) && has(record, "text")) {
    return escapeText(textOf(evalValue(ctx, scope, record.text as CompiledValue, depth + 1)));
  }
  return invalid("A raw part is a string, {attr} or {text}.");
};

const loopKey = (name: string): string => (name.startsWith("$") ? name : `$${name}`);

/** The items that satisfy a `where` clause, each bound as the loop variable while it is tested. */
const selectItems = (
  ctx: Ctx,
  scope: Scope,
  items: readonly unknown[],
  as: string,
  where: CompiledPredicate | undefined,
  depth: number,
): readonly unknown[] => {
  if (where === undefined) return items;
  const key = loopKey(as);
  return items.filter((item) => {
    if (++ctx.iterations > MAX_ITERATIONS) {
      fail("render-limit", `A render iterates at most ${MAX_ITERATIONS} times.`);
    }
    const inner = new Map(scope);
    inner.set(key, { value: item });
    return evalPredicate(ctx, inner, where, depth + 1);
  });
};

const evalEach = (
  ctx: Ctx,
  scope: Scope,
  node: CompiledEach,
  depth: number,
  out: CNode[],
): void => {
  const source = evalValue(ctx, scope, node.each, depth + 1);
  if (!Array.isArray(source)) {
    if (unsent(ctx, source)) return;
    invalid("each needs an array.");
  }
  // A filtered or grouped row is not at the index the loop counts.
  const list =
    node.where === undefined &&
    node.chunk === undefined &&
    typeof node.each === "object" &&
    node.each !== null &&
    "bind" in node.each
      ? inputPath(scope, node.each.bind)
      : undefined;
  const selected = selectItems(
    ctx,
    scope,
    source as readonly unknown[],
    String(node.as),
    node.where,
    depth,
  );
  let items: readonly unknown[] = selected;
  if (node.chunk !== undefined) {
    if (!Number.isInteger(node.chunk) || node.chunk < 1) invalid("chunk is a positive integer.");
    const slices: unknown[][] = [];
    for (let at = 0; at < selected.length; at += node.chunk)
      slices.push(selected.slice(at, at + node.chunk));
    items = slices;
  }
  const itemKey = loopKey(String(node.as));
  const slices = node.slices === true && node.chunk !== undefined ? node.chunk : undefined;
  // The rows of a slice are rows of the list it was cut from.
  const cut =
    typeof node.each === "object" && node.each !== null && "bind" in node.each
      ? scope.get(node.each.bind)?.from
      : undefined;
  const from = cut ?? 0;
  const indexKey = node.index === undefined ? undefined : loopKey(String(node.index));
  for (const [index, item] of items.entries()) {
    if (++ctx.iterations > MAX_ITERATIONS) {
      fail("render-limit", `A render iterates at most ${MAX_ITERATIONS} times.`);
    }
    const inner = new Map(scope);
    inner.set(itemKey, {
      value: item,
      ...(slices === undefined
        ? list === undefined
          ? {}
          : { path: `${list}.${from + index}` }
        : {
            from: index * slices,
            ...(typeof node.each === "object" && node.each !== null && "bind" in node.each
              ? { path: inputPath(scope, node.each.bind) }
              : {}),
          }),
    });
    if (indexKey !== undefined) inner.set(indexKey, { value: index });
    if (slices === undefined) ctx.rows.push(from + index);
    for (const child of asArray(node.children)) {
      evalNode(ctx, inner, child as CompiledNode, depth + 1, out);
    }
    if (slices === undefined) ctx.rows.pop();
  }
};

const evalNode = (
  ctx: Ctx,
  scope: Scope,
  node: CompiledNode,
  depth: number,
  out: CNode[],
): void => {
  checkDepth(depth);
  if (node === null || typeof node !== "object") {
    pushText(out, node);
    return;
  }
  if (!isRecord(node)) {
    invalid("An array cannot be rendered as a node.");
    return;
  }
  if (ctx.web !== undefined) {
    const css = ctx.web.stylesheets.get(node);
    if (css !== undefined) {
      ctx.web.authoredCss.push(webCss(ctx, css, depth, scope));
      return;
    }
  }
  if (has(node, "el"))
    return evalElement(ctx, scope, node as unknown as CompiledElement, depth, out);
  if (has(node, "each")) return evalEach(ctx, scope, node as unknown as CompiledEach, depth, out);
  if (has(node, "raw")) return evalRaw(ctx, scope, node as unknown as CompiledRaw, depth, out);
  if (has(node, "preheader")) {
    if (!ctx.markerUsed && ctx.preheader !== undefined && !ctx.plain) {
      ctx.markerUsed = true;
      out.push(preheaderBlock(ctx, ctx.preheader));
    }
    return;
  }
  if (has(node, "if") && Array.isArray((node as Readonly<Record<string, unknown>>).then)) {
    const branch = evalPredicate(ctx, scope, (node as unknown as CompiledIf).if, depth + 1)
      ? (node as unknown as CompiledIf).then
      : ((node as unknown as CompiledIf).else ?? []);
    for (const child of branch) evalNode(ctx, scope, child, depth + 1, out);
    return;
  }
  pushText(out, evalValue(ctx, scope, node as CompiledValue, depth + 1));
};

// ── Preheader ─────────────────────────────────────────────────────────────────

const PREHEADER_STYLE: readonly (readonly [string, CompiledValue])[] = [
  ["display", "none"],
  ["overflow", "hidden"],
  ["lineHeight", "1px"],
  ["opacity", 0],
  ["maxHeight", 0],
  ["maxWidth", 0],
];

/** The hidden inbox-preview block: the text, then padding so the client cannot borrow body copy. */
const preheaderBlock = (ctx: Ctx, text: string): CNode => {
  const children: CompiledNode[] = [text];
  if (text.length < PREHEADER_TARGET_LENGTH) {
    children.push({
      el: "div",
      attrs: { "data-samva-preheader-padding": true },
      children: [
        PREHEADER_PADDING.repeat(
          Math.ceil((PREHEADER_TARGET_LENGTH - text.length) / PREHEADER_PADDING.length),
        ),
      ],
    });
  }
  const out: CNode[] = [];
  evalElement(
    ctx,
    new Map(),
    { el: "div", attrs: { "data-samva-preheader": text }, style: PREHEADER_STYLE, children },
    0,
    out,
  );
  return out[0] ?? { t: "text", v: "" };
};

/** Put the block first inside `<body>`, or return undefined when there is no body. */
const insertPreheader = (nodes: readonly CNode[], block: CNode): readonly CNode[] | undefined => {
  for (const [index, node] of nodes.entries()) {
    if (node.t !== "el") continue;
    if (node.tag === "body")
      return nodes.with(index, { ...node, children: [block, ...node.children] });
    const replaced = insertPreheader(node.children, block);
    if (replaced !== undefined) return nodes.with(index, { ...node, children: replaced });
  }
  return undefined;
};

// ── Serialization ─────────────────────────────────────────────────────────────

const serialize = (node: CNode): string => {
  switch (node.t) {
    case "text":
      return escapeText(node.v);
    case "raw":
      return node.html;
    case "el": {
      if (node.content === "raw") {
        const css = node.children.map((child) => (child.t === "text" ? child.v : "")).join("");
        return css === "" ? "" : `<${node.tag}${node.attrs}>${css}</${node.tag}>`;
      }
      if (node.content === "void") return `<${node.tag}${node.attrs} />`;
      return `<${node.tag}${node.attrs}>${node.children.map(serialize).join("")}</${node.tag}>`;
    }
  }
};

/** Serialize while recording where each element lands, for the same document `serialize` writes. */
const serializeWithPositions = (
  nodes: readonly CNode[],
  offset: number,
): { readonly html: string; readonly positions: readonly RenderedPosition[] } => {
  const positions: RenderedPosition[] = [];
  let written = offset;
  const write = (node: CNode): string => {
    switch (node.t) {
      case "text": {
        const out = escapeText(node.v);
        written += out.length;
        return out;
      }
      case "raw":
        written += node.html.length;
        return node.html;
      case "el": {
        const start = written;
        let out: string;
        if (node.content === "raw") {
          const css = node.children.map((child) => (child.t === "text" ? child.v : "")).join("");
          out = css === "" ? "" : `<${node.tag}${node.attrs}>${css}</${node.tag}>`;
          written += out.length;
        } else if (node.content === "void") {
          out = `<${node.tag}${node.attrs} />`;
          written += out.length;
        } else {
          const open = `<${node.tag}${node.attrs}>`;
          written += open.length;
          const inner = node.children.map(write).join("");
          const close = `</${node.tag}>`;
          written += close.length;
          out = `${open}${inner}${close}`;
        }
        positions.push({
          start,
          end: written,
          tag: node.tag,
          ...(node.src === undefined ? {} : { src: node.src }),
          ...(node.rows === undefined ? {} : { rows: node.rows }),
        });
        return out;
      }
    }
  };
  const html = nodes.map(write).join("");
  return { html, positions };
};

// ── Plain-text derivation (mirrors ./email/text) ──────────────────────────────

interface TextContext {
  readonly preformatted: boolean;
  readonly listDepth: number;
}

const PARAGRAPH = "\n\n";
const LINE = "\n";
const INVISIBLE = /​|‌|‍|‎|‏|⁠|﻿/g;
const TABLE_SECTIONS = new Set(["thead", "tbody", "tfoot"]);

const isLayoutTable = (props: ReadonlyMap<string, unknown>): boolean =>
  props.get("role") === "presentation" || props.get("role") === "none";

const wrap = (inner: string, separator: string): string => {
  const trimmed = inner.replace(/^\s+/, "").replace(/\s+$/, "");
  return trimmed === "" ? "" : `${separator}${trimmed}${separator}`;
};

const collect = (
  nodes: readonly CNode[],
  keep: (tag: string) => boolean,
  descend: (tag: string) => boolean,
): readonly CElement[] =>
  nodes.flatMap((child) => {
    if (child.t !== "el" || child.silent === true) return [];
    if (keep(child.tag)) return [child];
    return descend(child.tag) ? collect(child.children, keep, descend) : [];
  });

const childText = (node: CElement, context: TextContext): string =>
  node.children.map((child) => derive(child, context)).join("");

const isDecorativeCell = (cell: CElement, context: TextContext): boolean => {
  const images = collect(
    cell.children,
    (tag) => tag === "img",
    () => true,
  );
  return (
    images.length > 0 &&
    images.every((image) => image.props.get("alt") === "") &&
    childText(cell, context).trim() === ""
  );
};

const deriveList = (node: CElement, context: TextContext): string => {
  const indent = "  ".repeat(context.listDepth);
  const start = Number(node.props.get("start") ?? 1);
  const first = Number.isFinite(start) ? start : 1;
  const nested = { ...context, listDepth: context.listDepth + 1 };
  const items = collect(
    node.children,
    (tag) => tag === "li",
    () => false,
  );
  const lines = items.map((item, index) => {
    const marker = node.tag === "ol" ? `${first + index}.` : "-";
    const continuation = `${indent}${" ".repeat(marker.length + 1)}`;
    const [head = "", ...rest] = derive(item, nested)
      .replace(/^\s+/, "")
      .replace(/\s+$/, "")
      .replace(/\n{2,}/g, LINE)
      .split("\n");
    return [
      `${indent}${marker} ${head}`,
      ...rest.map((line) =>
        line.trim() === "" ? "" : /^\s/.test(line) ? line : `${continuation}${line}`,
      ),
    ].join(LINE);
  });
  return wrap(lines.join(LINE), PARAGRAPH);
};

const deriveTable = (node: CElement, context: TextContext): string => {
  if (isLayoutTable(node.props)) return childText(node, context);
  const rows = collect(
    node.children,
    (tag) => tag === "tr",
    (tag) => TABLE_SECTIONS.has(tag),
  ).map((row) =>
    collect(
      row.children,
      (tag) => tag === "td" || tag === "th",
      () => false,
    )
      .filter((cell) => !isDecorativeCell(cell, context))
      .map((cell) => childText(cell, context).replace(/\s+/g, " ").trim())
      .join(" | "),
  );
  return wrap(rows.join(LINE), PARAGRAPH);
};

const deriveElement = (node: CElement, context: TextContext): string => {
  if (node.silent === true) return "";
  switch (node.layout) {
    case "metadata":
      return "";
    case "document":
    case "inline":
    case "list-item":
      return childText(node, context);
    case "break":
      return LINE;
    case "rule":
      return `${PARAGRAPH}---${PARAGRAPH}`;
    case "image": {
      const alt = node.props.get("alt");
      const trimmed = typeof alt === "string" ? alt.trim() : "";
      return trimmed === "" ? "" : `[${trimmed}]`;
    }
    case "link": {
      const label = childText(node, context).replace(/\s+/g, " ").trim();
      const target = node.props.get("href");
      const href = typeof target === "string" ? target : "";
      if (href === "" || href === label) return label;
      return label === "" ? href : `${label} (${href})`;
    }
    case "list":
      return deriveList(node, context);
    case "table":
      return deriveTable(node, context);
    case "row":
      return wrap(
        collect(
          node.children,
          (tag) => tag === "td" || tag === "th",
          () => false,
        )
          .map((cell) => childText(cell, context).replace(/^\s+|\s+$/g, ""))
          .filter((cell) => cell !== "")
          .join(LINE),
        LINE,
      );
    case "table-section":
    case "cell":
      return wrap(childText(node, context), LINE);
    case "preformatted":
      return wrap(childText(node, { ...context, preformatted: true }), PARAGRAPH);
    case "block":
      return wrap(childText(node, context), PARAGRAPH);
  }
};

const derive = (node: CNode, context: TextContext): string => {
  switch (node.t) {
    case "text":
      return context.preformatted
        ? node.v
        : node.v.replace(INVISIBLE, "").replace(/[^\S\n]+/g, " ");
    case "raw":
      return node.text;
    case "el":
      return deriveElement(node, context);
  }
};

const normalize = (value: string): string =>
  value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, PARAGRAPH)
    .trim();

// ── Entry points ──────────────────────────────────────────────────────────────

/** Refuse a template this renderer would read differently from the compiler that wrote it. */
const checkVersion = (template: CompiledTemplate): void => {
  if (template.sml !== COMPILED_TEMPLATE_VERSION && template.sml !== EXTENDED_TEMPLATE_VERSION)
    fail(
      "unsupported-version",
      `The template was compiled as version ${String(template.sml)}; this renderer reads versions ${COMPILED_TEMPLATE_VERSION} and ${EXTENDED_TEMPLATE_VERSION}.`,
    );
  const requires: unknown = template.requires;
  if (
    template.sml === COMPILED_TEMPLATE_VERSION ? requires !== undefined : !Array.isArray(requires)
  )
    return fail("invalid-ir", "A template names the capabilities it requires in version 3 alone.");
  const named: readonly unknown[] = Array.isArray(requires) ? requires : [];
  if (template.sml === EXTENDED_TEMPLATE_VERSION && named.length === 0)
    fail("invalid-ir", "A version 3 template requires at least one capability.");
  const unknown = named.find(
    (name) => !(TEMPLATE_CAPABILITIES as readonly unknown[]).includes(name),
  );
  if (unknown !== undefined)
    fail(
      "unsupported-capability",
      `The template requires ${JSON.stringify(unknown)}, which this renderer does not have. Render it with a newer @samva/markup.`,
    );
  const undeclared = capabilitiesOf(template).find((name) => !named.includes(name));
  if (undeclared !== undefined)
    fail("invalid-ir", `The template uses ${undeclared} and does not require it.`);
};

/** The fields a preparation needs, the schema promises and the input leaves out or sends as null. */
const unmetNeeds = (ctx: Ctx, needs: readonly PrepareNeed[]): readonly string[] => {
  const unmet = new Set<string>();
  const visit = (
    value: unknown,
    path: readonly string[],
    [segment, ...rest]: readonly string[],
    defaulted: boolean,
  ): void => {
    if (segment === undefined || unmet.size >= MAX_UNMET) return;
    const rows = segment === "*" && Array.isArray(value) ? [...value.keys()] : undefined;
    for (const name of rows ?? [segment]) {
      const at = [...path, String(name)];
      const item = step(value, String(name));
      if (item !== undefined && item !== null) visit(item, at, rest, defaulted);
      // A field on the way to this one is a need of its own, unless a condition covers it.
      else if (
        (rest.length === 0 || rows !== undefined) &&
        !(defaulted && item === undefined) &&
        breaksPromise(ctx, at, item === undefined, false)
      )
        unmet.add(at.join("."));
    }
  };
  for (const { path, defaulted } of needs) visit(ctx.input, [], path, defaulted === true);
  return [...unmet];
};

/**
 * Compute the prepared view. An input without a field the preparation needs is refused by the name
 * of the field first, rather than by whichever operation met the gap, or by none.
 */
const prepareView = (
  ctx: Ctx,
  preparation: CompiledPreparation,
  template: CompiledTemplate,
  origins?: PrepareOrigins,
): Readonly<Record<string, unknown>> => {
  if (!Array.isArray(preparation.needs))
    return fail("invalid-ir", "A preparation names the fields of the input it needs.");
  const missing = unmetNeeds(ctx, preparation.needs);
  if (missing.length > 0)
    throw new RenderError({
      diagnostics: missing.map((path) => ({
        code: "missing-input",
        message: `The input has no ${path}, which this message needs.`,
        path,
      })),
    });
  try {
    return evaluatePreparation(preparation, ctx.input, {
      format: (name, args) => applyFormat(ctx, name, args),
      origins,
    });
  } catch (error) {
    if (!(error instanceof PrepareRefusal)) throw error;
    const { src } = error;
    const file = src === undefined ? undefined : template.sources?.[src[2] ?? 0];
    throw new RenderError({
      diagnostics: [
        {
          code: error.code,
          message:
            src === undefined || file === undefined
              ? error.message
              : `${error.message} (${file}:${src[0]}:${src[1]})`,
          ...(src === undefined ? {} : { src }),
        },
      ],
    });
  }
};

const emptyContext = (
  template: CompiledTemplate,
  input: unknown,
  options: RenderSettings,
  plain: boolean,
): Ctx => {
  checkVersion(template);
  const brandPlugin = options.brandPlugin ?? samvaBrandPlugin;
  return {
    root: new Map(),
    input,
    locale: options.locale ?? template.locale,
    timeZone: options.timeZone ?? template.timeZone,
    plain,
    brandPlugin,
    reservedAttributes: reservedBrandAttributes(brandPlugin),
    diagnostics: [],
    schema: template.schema,
    rows: [],
    iterations: 0,
    testing: false,
    fmt: undefined,
    preheader: undefined,
    markerUsed: false,
  };
};

const createContext = (
  template: CompiledTemplate,
  input: unknown,
  options: RenderSettings,
  plain: boolean,
): Ctx => {
  const ctx = emptyContext(template, input, options, plain);
  if (template.prepare === undefined) return ctx;
  const value = prepareView(ctx, template.prepare, template);
  return { ...ctx, root: new Map([[VIEW_VARIABLE, { value }]]) };
};

/** The values a preparation gives, with the input row each record of them came from. */
export const preparedView = (
  template: CompiledTemplate,
  input: unknown,
  options: RenderSettings,
  origins: PrepareOrigins,
): Readonly<Record<string, unknown>> | undefined =>
  template.prepare === undefined
    ? undefined
    : prepareView(
        emptyContext(template, input, options, true),
        template.prepare,
        template,
        origins,
      );

const settle = (ctx: Ctx): void => {
  if (ctx.diagnostics.length > 0) throw new RenderError({ diagnostics: ctx.diagnostics });
};

/**
 * Render the email channel against one validated input. `positions` also returns where each
 * element landed in the HTML, which compatibility findings and editor selections map back to source.
 */
const renderEmailBody = (
  template: CompiledTemplate,
  input: unknown,
  options: RenderSettings & { readonly positions?: boolean } = {},
): PositionedEmail => {
  const ctx = createContext(template, input, options, false);
  const email = template.email;
  if (email === undefined) return fail("missing-channel", "The template has no email channel.");
  const { root } = ctx;

  const subject = textOf(evalValue(ctx, root, email.subject, 0));
  if (/[\r\n\u0000]/.test(subject)) {
    fail("invalid-subject", "Invalid email subject: it must be one line of text.");
  }
  if (email.preheader !== undefined) {
    const value = evalValue(ctx, root, email.preheader, 0);
    if (value !== undefined && value !== null) ctx.preheader = textOf(value);
  }
  const preheader = ctx.preheader;

  let tree: readonly CNode[] = [];
  const nodes: CNode[] = [];
  validateEmailIr(email.body, email.presentation, (message, code) =>
    fail(code ?? "invalid-value", message),
  );
  const expanded = lowerEmailNodes(
    [email.body],
    email.presentation?.brandPlugin ?? ctx.brandPlugin,
    (diagnostic) => {
      if (diagnostic.severity === "error") report(ctx, diagnostic.code, diagnostic.message);
    },
  );
  const lowered =
    email.presentation === undefined
      ? expanded
      : applyEmailPresentation(expanded, email.presentation);
  for (const node of lowered) evalNode(ctx, root, node, 0, nodes);
  tree = nodes;
  if (preheader !== undefined && !ctx.markerUsed) {
    const block = preheaderBlock(ctx, preheader);
    tree = insertPreheader(tree, block) ?? [block, ...tree];
  }
  settle(ctx);

  const text = normalize(
    tree.map((node) => derive(node, { preformatted: false, listDepth: 0 })).join(""),
  );
  if (options.positions === true) {
    // The doctype is prepended after serialization, so every recorded offset moves with it.
    const probe = serializeWithPositions(tree, 0);
    const prefix = probe.html.startsWith("<html") ? EMAIL_DOCTYPE : "";
    const shifted = serializeWithPositions(tree, prefix.length);
    return {
      subject,
      preheader,
      html: `${prefix}${shifted.html}`,
      text,
      positions: shifted.positions,
    };
  }
  const serialized = tree.map(serialize).join("");
  const html = serialized.startsWith("<html") ? `${EMAIL_DOCTYPE}${serialized}` : serialized;
  return { subject, preheader, html, text };
};

/** Render malformed artifacts through the same typed boundary as unsafe bound values. */
export const renderEmail = (
  template: CompiledTemplate,
  input: unknown,
  options: RenderSettings & { readonly positions?: boolean } = {},
): PositionedEmail => {
  try {
    return renderEmailBody(template, input, options);
  } catch (error) {
    if (RenderError.is(error)) throw error;
    return fail("invalid-ir", "Malformed compiled email.");
  }
};

/** Serialize parsed CSS through the same declaration and URL boundary as bound element styles. */
const webCss = (
  ctx: Ctx,
  rules: readonly WebCssRule[],
  depth = 0,
  scope: Scope = ctx.root,
): string => {
  checkDepth(depth);
  if (!Array.isArray(rules)) invalid("Web CSS rules must be an array.");
  return rules
    .map((rule) => {
      if (!isRecord(rule) || (rule.selector === undefined) === (rule.at === undefined))
        invalid("A web CSS rule has one selector or at-rule.");
      const header = rule.selector ?? rule.at;
      if (
        typeof header !== "string" ||
        header === "" ||
        /[{};\u0000-\u001f\u007f]|<[/!]|\/\*|\*\//.test(header) ||
        /\\$/.test(header)
      )
        return invalid("Unsafe web CSS rule header.");
      if (rule.selector !== undefined && header.includes("@"))
        invalid("A CSS selector cannot contain an at-rule.");
      if (
        rule.at !== undefined &&
        !/^(?:layer [\w.,-]+|(?:media|supports|container) [^{};\\]+|font-face|(?:keyframes|counter-style) [\w-]+|page(?: [\w :(),-]+)?)$/.test(
          header,
        )
      )
        invalid("Unsupported web CSS at-rule.");
      const entries = rule.style ?? [];
      if (
        !Array.isArray(entries) ||
        entries.some(
          (entry) => !Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string",
        )
      )
        invalid("Web CSS declarations are property and value pairs.");
      const css = declarations(ctx, scope, entries, depth + 1);
      const children =
        rule.children === undefined ? "" : webCss(ctx, rule.children, depth + 1, scope);
      const prefix = rule.at === undefined ? header : `@${header}`;
      if (rule.at?.startsWith("layer ") && rule.children === undefined && rule.style === undefined)
        return `${prefix};`;
      return `${prefix}{${css}${css === "" || children === "" ? "" : ";"}${children}}`;
    })
    .join("");
};

const renderWeb = (
  template: CompiledTemplate,
  input: unknown,
  options: RenderSettings,
): RenderedPage => {
  try {
    const initial = createContext(template, input, options, false);
    const email = template.email;
    if (email === undefined)
      return fail("missing-channel", "The web target requires an email channel.");
    validateEmailIr(email.body, undefined, (message, code) =>
      fail(code ?? "invalid-value", message),
    );
    // Bound CSS structure before walking it, including malicious cycles and oversized lists.
    validateEmailIr({ lit: email.web }, undefined, (message, code) =>
      fail(code ?? "invalid-value", message),
    );
    if (email.web !== undefined && (!isRecord(email.web) || !Array.isArray(email.web.rules)))
      invalid("Invalid web presentation plan.");
    // The compiled plugin supplies the same footer marker and placeholder semantics on both targets.
    const plugin = options.brandPlugin ?? email.presentation?.brandPlugin ?? initial.brandPlugin;
    if (
      !isRecord(plugin) ||
      typeof plugin.specifier !== "string" ||
      ![plugin.footerAttribute, plugin.unsubscribeRowAttribute, plugin.noTrackAttribute].every(
        (name) => typeof name === "string" && /^data-[a-z0-9-]+$/.test(name),
      ) ||
      typeof plugin.unsubscribeUrlPlaceholder !== "string" ||
      CONTROL_CHARACTERS.test(plugin.unsubscribeUrlPlaceholder) ||
      (/^[a-z][a-z0-9+.-]*:/i.test(plugin.unsubscribeUrlPlaceholder) &&
        !isSafeUrl(plugin.unsubscribeUrlPlaceholder))
    )
      invalid("Invalid web brand plugin.");
    const lowered = lowerWebNodes([email.body], plugin, invalid, email.web);
    const web: NonNullable<Ctx["web"]> = {
      styles: new Map(),
      hints: lowered.headHints,
      stylesheets: lowered.stylesheets,
      gridTracks: lowered.gridTracks,
      authoredCss: [],
      hinted: false,
    };
    const webCtx: Ctx = {
      ...initial,
      web,
      brandPlugin: plugin,
      reservedAttributes: reservedBrandAttributes(plugin),
    };
    const nodes: CNode[] = [];
    for (const node of lowered.nodes) evalNode(webCtx, webCtx.root, node, 0, nodes);
    const title = web.title ?? textOf(evalValue(webCtx, webCtx.root, email.subject, 0));
    const componentLayer = email.web?.componentLayer;
    const specificity = email.web?.inlineSpecificity ?? 1;
    if (
      componentLayer !== undefined &&
      (!Number.isSafeInteger(componentLayer) || componentLayer < 0)
    )
      invalid("Invalid web component layer.");
    if (!Number.isInteger(specificity) || specificity < 1 || specificity > 100_000)
      invalid("Invalid web style specificity.");
    const projectRules = email.web?.rules ?? [];
    const componentRules = webBaseStyles(options.rootBackground ?? "template");
    const baseRules =
      componentLayer === undefined
        ? componentRules
        : componentRules.map((rule) => ({ ...rule, at: `layer sml-web-${componentLayer}` }));
    const css = webCss(webCtx, [
      ...projectRules.filter(
        (rule) =>
          rule.at?.startsWith("layer ") && rule.children === undefined && rule.style === undefined,
      ),
      ...baseRules,
      ...projectRules.filter(
        (rule) =>
          !(
            rule.at?.startsWith("layer ") &&
            rule.children === undefined &&
            rule.style === undefined
          ),
      ),
    ]);
    // :is gives the class branch inline-style precedence without changing !important semantics.
    const ids = "#sml-web-inline".repeat(specificity);
    const styles = `${css}${web.authoredCss.join("")}${[...web.styles].map(([style, name]) => `:is(${ids},.${name}){${style}}`).join("")}`;
    settle(webCtx);
    const serialized = serializeWithPositions(nodes, 0);
    return {
      html: serialized.html,
      positions: serialized.positions,
      headHints: {
        title,
        ...(web.lang === undefined ? {} : { lang: web.lang }),
        ...(web.dir === undefined ? {} : { dir: web.dir }),
        styles,
      },
    };
  } catch (error) {
    if (RenderError.is(error)) throw error;
    return fail("invalid-ir", "Malformed compiled web document.");
  }
};

const plainText = (ctx: Ctx, nodes: readonly CompiledNode[]): string => {
  const out: CNode[] = [];
  for (const node of asArray(nodes)) evalNode(ctx, ctx.root, node as CompiledNode, 0, out);
  return out
    .map((node) => (node.t === "text" ? node.v : node.t === "raw" ? node.text : ""))
    .join("");
};

const renderSms = (
  template: CompiledTemplate,
  input: unknown,
  options: RenderSettings,
): RenderedSms => {
  const ctx = createContext(template, input, options, true);
  const sms = template.sms;
  if (sms === undefined) return fail("missing-channel", "The template has no SMS channel.");
  const text = plainText(ctx, sms.body);
  settle(ctx);
  return { text, segments: smsSegmentInfo(text) };
};

const resolveButtons = (
  ctx: Ctx,
  nodes: readonly CompiledWhatsAppButtonNode[],
  out: RenderedWhatsAppButton[],
  depth: number,
): void => {
  checkDepth(depth);
  const scope = ctx.root;
  const value = (part: CompiledValue): string => textOf(evalValue(ctx, scope, part, 0));
  for (const node of asArray(nodes) as readonly CompiledWhatsAppButtonNode[]) {
    if ("if" in node) {
      const branch = evalPredicate(ctx, scope, node.if, depth + 1) ? node.then : (node.else ?? []);
      resolveButtons(ctx, branch, out, depth + 1);
      continue;
    }
    switch (node.type) {
      case "quick-reply":
        out.push({ type: "quick-reply", text: value(node.text) });
        break;
      case "url": {
        const url = value(node.url);
        if (!isSafeUrl(url) && !unsent(ctx, url))
          invalid("A button URL must be an absolute https URL.");
        out.push({ type: "url", text: value(node.text), url });
        break;
      }
      case "phone":
        out.push({ type: "phone", text: value(node.text), phone: value(node.phone) });
        break;
      case "copy-code":
        out.push({ type: "copy-code", code: value(node.code) });
        break;
      case "flow":
        out.push({
          type: "flow",
          text: value(node.text),
          flow: node.flow,
          action: node.action,
          ...(node.screen === undefined ? {} : { screen: node.screen }),
        });
        break;
      default:
        invalid("Unknown WhatsApp button.");
    }
  }
};

/** The WhatsApp channel with every text rendered and conditional buttons resolved. */
const renderWhatsApp = (
  template: CompiledTemplate,
  input: unknown,
  options: RenderSettings,
): RenderedWhatsApp => {
  const ctx = createContext(template, input, options, true);
  const whatsapp = template.whatsapp;
  if (whatsapp === undefined)
    return fail("missing-channel", "The template has no WhatsApp channel.");
  // What a preparation computes is known only here, so it is held to the rules of a send here too.
  const prepared = template.prepare === undefined ? undefined : messageOf(whatsapp);
  const message = prepared === undefined || "problem" in prepared ? whatsapp.message : prepared;
  if (message !== undefined) {
    const { message: read, ...rendered } = renderWhatsAppMessage(message, {
      text: (nodes) => plainText(ctx, nodes),
      value: (value) => evalValue(ctx, ctx.root, value, 0),
      refuse: (text, code) => report(ctx, code ?? "invalid-value", text),
      safeUrl: isSafeUrl,
      missing: (value) => unsent(ctx, value),
    });
    settle(ctx);
    return {
      ...rendered,
      ...(whatsapp.message === undefined ? {} : { message: read }),
      language: whatsapp.language,
      category: whatsapp.category,
    };
  }
  const header =
    whatsapp.header === undefined
      ? undefined
      : { type: whatsapp.header.type, text: plainText(ctx, whatsapp.header.content) };
  if (
    header !== undefined &&
    header.type !== "text" &&
    !(isSafeUrl(header.text) && URL_LITERAL.test(header.text)) &&
    !unsent(ctx, header.text)
  )
    invalid("A media header URL must be an absolute https URL.");
  const body = plainText(ctx, whatsapp.body);
  const footer = whatsapp.footer === undefined ? undefined : plainText(ctx, whatsapp.footer);
  const buttons: RenderedWhatsAppButton[] = [];
  resolveButtons(ctx, whatsapp.buttons ?? [], buttons, 0);
  settle(ctx);
  return {
    language: whatsapp.language,
    category: whatsapp.category,
    ...(header === undefined ? {} : { header }),
    body,
    ...(footer === undefined ? {} : { footer }),
    buttons,
  };
};

type TargetRenderers = {
  readonly [C in Target]: (
    template: CompiledTemplate,
    input: unknown,
    options: RenderSettings,
  ) => RenderedMessage[C];
};

const TARGET_RENDERERS: TargetRenderers = {
  email: (template, input, options) => renderEmail(template, input, options),
  web: renderWeb,
  sms: renderSms,
  whatsapp: renderWhatsApp,
};

/**
 * Render one target of a compiled template against one validated input. It throws only
 * `RenderError`: a template compiled by another version, a target the template does not support,
 * or input or markup the renderer refuses.
 */
export const render = <C extends Target>(
  template: CompiledTemplate,
  input: unknown,
  options: RenderSettings & { readonly target: C },
): RenderedMessage[C] => {
  if (!Object.hasOwn(TARGET_RENDERERS, options.target))
    return fail("unsupported-target", "Unknown render target.");
  return TARGET_RENDERERS[options.target](template, input, options);
};
