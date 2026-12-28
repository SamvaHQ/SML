import type { CompiledValue } from "../../compiled-template";
import type { DiagnosticCode } from "../../diagnostic-codes";
import type { HtmlFindings } from "../../html/findings";
import type { HtmlLowerer, Scope } from "../../html/lower";
import {
  isInputPath,
  literalOf,
  type HtmlAttribute,
  type HtmlDocument,
  type HtmlElement,
  type HtmlNode,
} from "../../html/parse";
import { joinPieces, oneLine } from "../../html/text";
import type { TraceField, TraceSource } from "../../html/trace";
import { isObject } from "../../internal/guards";
import type { CompiledWhatsAppText, WhatsAppParameterMode } from "../message";
import { characterCount, type WhatsAppValueRule } from "../rules";
import { WHATSAPP_ELEMENTS, isWhatsAppTag, type WhatsAppAttribute } from "./grammar";

// Reads the attributes, the text and the rows of `whatsapp.html`, and reports what cannot be read
// at the exact characters it is about. What the parts may say together is `./lower`'s.

export interface Range {
  readonly start: number;
  readonly end: number;
}
export type Attributes = ReadonlyMap<string, HtmlAttribute>;

/** What Meta accepts where an email would hold a link or an element. */
const FORMATTING: Readonly<Record<string, string>> = {
  b: "Write *bold* in the text.",
  strong: "Write *bold* in the text.",
  i: "Write _italic_ in the text.",
  em: "Write _italic_ in the text.",
  s: "Write ~struck~ in the text.",
  code: "Write ```code``` in the text.",
  br: "Break the line in the file; line breaks are kept.",
  a: "Use <wa-url> for a link, or write the address as text.",
};

const EACH = /^([A-Za-z_]\w*)\s+in\s+(\S+)$/;
const VARIABLE_NAME = /^[a-z0-9_]+$/;

/** `customer.firstName` as a variable Meta accepts: `customer_first_name`. */
const variableName = (path: string): string =>
  path
    .replace(/^\$\w+\./, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .toLowerCase();

export interface TextPart {
  readonly text: CompiledWhatsAppText;
  /** The placeholder the part starts or ends with, if it does. */
  readonly edge: Range | undefined;
  readonly variables: number;
}

export class WhatsAppReader {
  /** Set before the first text part is read. */
  mode: WhatsAppParameterMode = "positional";
  /** Input paths whose value must be text, because a number loses its leading zeros. */
  readonly strings = new Set<string>();
  /** Where each value was written, by the value. */
  private readonly written = new Map<unknown, Range>();
  /** The value behind each name of a named template, by the name. */
  private readonly names = new Map<string, string>();

  constructor(
    readonly lowerer: HtmlLowerer,
    private readonly findings: HtmlFindings,
    readonly document: HtmlDocument,
  ) {}

  // ── Findings ───────────────────────────────────────────────────────────────

  error(range: Range, code: DiagnosticCode, message: string, fix: string): undefined {
    this.findings.add(this.document.at(range), code, message, fix);
  }

  warn(range: Range, code: DiagnosticCode, message: string, fix: string): void {
    this.findings.add(this.document.at(range), code, message, fix, { severity: "warning" });
  }

  opening(element: HtmlElement): Range {
    return { start: element.start, end: element.openEnd };
  }

  inside(element: HtmlElement): Range {
    return { start: element.openEnd, end: element.contentEnd ?? element.openEnd };
  }

  /** Say where a value was written, when it is a piece of something larger. */
  locate(value: unknown, range: Range): void {
    this.written.set(value, range);
  }

  source(value: unknown): TraceSource | undefined {
    const range = this.written.get(value);
    return range === undefined ? undefined : this.document.at(range);
  }

  // ── Structure ──────────────────────────────────────────────────────────────

  /** The elements among some nodes; text between them is reported. */
  elements(nodes: readonly HtmlNode[], where: string, fix: string): readonly HtmlElement[] {
    return nodes.flatMap((node) => {
      if (node.kind === "element") return [node];
      if (node.parts.some((part) => part.kind === "path" || part.text.trim() !== ""))
        this.error(node, "whatsapp-structure", `Text cannot sit directly ${where}.`, fix);
      return [];
    });
  }

  /** Report anything inside an element that holds nothing. */
  empty(element: HtmlElement): void {
    const [first] = element.children.filter(
      (node) =>
        node.kind === "element" ||
        node.parts.some((part) => part.kind === "path" || part.text.trim() !== ""),
    );
    if (first !== undefined)
      this.error(
        first,
        "whatsapp-structure",
        `<${element.tag}> holds nothing.`,
        "Remove this, or move it to <wa-body>.",
      );
  }

  // ── Attributes ─────────────────────────────────────────────────────────────

  /** The attributes of an element, after reporting the ones it lacks and the ones it does not take. */
  attributes(element: HtmlElement): Attributes {
    const { tag } = element;
    const spec: Readonly<Record<string, WhatsAppAttribute>> = isWhatsAppTag(tag)
      ? WHATSAPP_ELEMENTS[tag].attributes
      : {};
    const known = new Map<string, HtmlAttribute>();
    const reported = new Set<string>();
    for (const attribute of element.attributes) {
      const { name } = attribute;
      const bound = name.startsWith("data-bind-") ? name.slice("data-bind-".length) : undefined;
      if (Object.hasOwn(spec, name)) known.set(name, attribute);
      else if (name === "data-if" || name === "data-each")
        this.error(
          attribute,
          "whatsapp-conditional",
          `<${tag}> cannot use \`${name}\`: Meta registers the template once, with everything in it.`,
          "Choose the wording in the input, or write a separate family.",
        );
      else if (name === "name" && (tag === "wa-template" || tag === "wa-authentication"))
        this.error(
          attribute,
          "whatsapp-template-name",
          "Meta's name for a WhatsApp template comes from the template's handle, not from this file.",
          "Remove `name`.",
        );
      else if (bound !== undefined && Object.hasOwn(spec, bound)) {
        reported.add(bound);
        if (bound === "href")
          this.error(
            attribute,
            "whatsapp-url-variable",
            "Meta registers the site of a button URL, so the whole URL cannot come from the input.",
            this.example(spec, bound),
          );
        else
          this.error(
            attribute,
            "unknown-attribute",
            `<${tag}> reads the input with a placeholder, not \`${name}\`.`,
            this.example(spec, bound),
          );
      } else
        this.error(
          attribute,
          "unknown-attribute",
          `\`${name}\` is not an attribute of <${tag}>.`,
          Object.keys(spec).length === 0
            ? "Remove it."
            : `The attributes are ${Object.keys(spec)
                .map((item) => `\`${item}\``)
                .join(", ")}.`,
        );
    }
    for (const [name, { required }] of Object.entries(spec))
      if (required && !known.has(name) && !reported.has(name))
        this.error(
          this.opening(element),
          "missing-attribute",
          `<${tag}> needs \`${name}\`.`,
          this.example(spec, name),
        );
    return known;
  }

  private example(spec: Readonly<Record<string, WhatsAppAttribute>>, name: string): string {
    return `Write ${spec[name]!.example}.`;
  }

  /** A setting fixed when the template is registered; `undefined` when it is absent or wrong. */
  fixed(
    attribute: HtmlAttribute | undefined,
    valid: (value: string) => boolean,
    expected: string,
  ): string | undefined {
    if (attribute === undefined) return undefined;
    const value = literalOf(attribute);
    if (value !== undefined && valid(value)) return value;
    return this.error(
      attribute,
      "invalid-attribute",
      value === undefined
        ? `\`${attribute.name}\` is fixed when Meta registers the template, so it cannot read the input.`
        : `\`${attribute.name}\` cannot be "${value}".`,
      expected,
    );
  }

  /** A whole number between two limits. */
  integer(
    attribute: HtmlAttribute | undefined,
    [min, max]: readonly [number, number],
    others: readonly number[] = [],
  ): number | undefined {
    const value = this.fixed(
      attribute,
      (text) => {
        const number = Number(text);
        return (
          /^-?\d+$/.test(text) && ((number >= min && number <= max) || others.includes(number))
        );
      },
      `Write a whole number from ${min} to ${max}${others.map((item) => `, or ${item}`).join("")}.`,
    );
    return value === undefined ? undefined : Number(value);
  }

  flag(attribute: HtmlAttribute | undefined): boolean {
    if (attribute === undefined) return false;
    const value = this.fixed(
      attribute,
      (text) => ["", "true", "false", attribute.name].includes(text),
      `Write \`${attribute.name}\` alone, or leave it out.`,
    );
    return value !== undefined && value !== "false";
  }

  /** An attribute a send fills. `exact` values are ids and codes, which must arrive as text. */
  value(
    scope: Scope,
    attribute: HtmlAttribute | undefined,
    field: TraceField,
    exact = false,
    rule?: WhatsAppValueRule,
  ): CompiledValue | undefined {
    if (attribute === undefined) return undefined;
    if (this.document.source.slice(attribute.valueStart, attribute.valueEnd).trim() === "")
      return this.error(
        attribute,
        "invalid-attribute",
        `\`${attribute.name}\` is empty.`,
        "Write its value, or remove it.",
      );
    const value = this.exactly(exact, () =>
      this.lowerer.value(scope, attribute.parts, { field, attribute: attribute.name }),
    );
    this.written.set(value, attribute);
    if (typeof value === "string" && rule?.accepts(value) === false)
      return this.error(
        attribute,
        "invalid-attribute",
        `\`${attribute.name}\` must be ${rule.requires}, and every send would be refused.`,
        `Write ${rule.requires}, or a placeholder the input fills.`,
      );
    return value === "" ? undefined : value;
  }

  /** Lower something whose every read must be text. */
  private exactly<Result>(exact: boolean, lower: () => Result): Result {
    const before = this.lowerer.values.length;
    const result = lower();
    if (exact)
      for (const { input } of this.lowerer.values.slice(before))
        if (input !== undefined) this.strings.add(input);
    return result;
  }

  // ── Text ───────────────────────────────────────────────────────────────────

  /** The text and placeholders inside an element, with the name a <wa-var> gives one. */
  private pieces(
    scope: Scope,
    element: HtmlElement,
    field: TraceField,
    skipped: ReadonlySet<string> = new Set(),
  ): readonly { readonly value: CompiledValue; readonly name?: string | undefined }[] {
    return element.children.flatMap((node) => {
      if (node.kind === "text")
        return node.parts.flatMap((part) =>
          this.lowerer.parts(scope, [part], { field }).map((value) => {
            if (part.kind === "path") this.written.set(value, part);
            return { value };
          }),
        );
      if (skipped.has(node.tag)) return [];
      if (node.tag === "wa-var") return this.variable(scope, node, field);
      this.error(
        this.opening(node),
        "whatsapp-structure",
        `<${element.tag}> holds text and placeholders, not <${node.tag}>.`,
        FORMATTING[node.tag] ?? "Write its text here instead.",
      );
      return [];
    });
  }

  private variable(
    scope: Scope,
    element: HtmlElement,
    field: TraceField,
  ): readonly { readonly value: CompiledValue; readonly name?: string | undefined }[] {
    const written = this.attributes(element).get("name");
    const name = this.fixed(
      written,
      (value) => VARIABLE_NAME.test(value),
      "Use lowercase letters and underscores.",
    );
    const inner = this.pieces(scope, element, field).filter(
      ({ value }) => typeof value !== "string" || value.trim() !== "",
    );
    const [only] = inner;
    if (inner.length !== 1 || only === undefined || typeof only.value === "string") {
      this.error(
        element,
        "whatsapp-variable-name",
        "<wa-var> names exactly one placeholder.",
        'Write <wa-var name="first_name">{{ customer.firstName }}</wa-var>.',
      );
      return [];
    }
    if (written !== undefined && this.mode === "positional")
      this.error(
        written,
        "whatsapp-variable-name",
        "This template numbers its variables, so none of them has a name.",
        'Remove the <wa-var>, or write parameters="named" on <wa-template>.',
      );
    return [{ value: only.value, name }];
  }

  /** A text part, with its variables named the way the template registers them. */
  text(
    scope: Scope,
    element: HtmlElement,
    field: TraceField,
    shape: (values: readonly CompiledValue[]) => CompiledValue[],
  ): TextPart {
    const pieces = this.pieces(scope, element, field);
    const given = new Map(pieces.map(({ value, name }) => [value, name]));
    const values = shape(pieces.map(({ value }) => value));
    const keys: string[] = [];
    const text = values.map((value, index): CompiledWhatsAppText[number] => {
      if (typeof value === "string") {
        this.braces(element, value, values[index - 1], values[index + 1]);
        return value;
      }
      const key = JSON.stringify(value);
      if (this.mode === "named")
        return { variable: this.named(value, key, given.get(value)), value };
      if (!keys.includes(key)) keys.push(key);
      return { variable: String(keys.indexOf(key) + 1), value };
    });
    const range = (value: CompiledValue | undefined): Range | undefined =>
      value === undefined || typeof value === "string" ? undefined : this.written.get(value);
    return {
      text,
      edge: range(values[0]) ?? range(values.at(-1)),
      variables: new Set(text.flatMap((item) => (typeof item === "string" ? [] : [item.variable])))
        .size,
    };
  }

  /** Meta reads the registered text for `{{`, so a literal one would become a variable. */
  private braces(
    element: HtmlElement,
    text: string,
    before: CompiledValue | undefined,
    after: CompiledValue | undefined,
  ): void {
    const beside = (value: CompiledValue | undefined): boolean =>
      value !== undefined && typeof value !== "string";
    if (
      /\{\{|\}\}/.test(text) ||
      (text.endsWith("{") && beside(after)) ||
      (text.startsWith("}") && beside(before))
    )
      this.warn(
        this.inside(element),
        "binding-syntax",
        "Meta reads literal double braces, or a brace against a placeholder, as part of a variable.",
        "Remove the literal braces.",
      );
  }

  /** The name a value registers under in a named template. */
  private named(value: CompiledValue, key: string, given: string | undefined): string {
    const path = isObject(value) && "bind" in value ? value.bind : "value";
    const name = given ?? variableName(path);
    const range = this.written.get(value) ?? { start: 0, end: 0 };
    const owner = this.names.get(name);
    if (owner !== undefined && owner !== key)
      this.error(
        range,
        "whatsapp-variable-name",
        `Two placeholders register as {{${name}}} and read different fields.`,
        'Give one its own name: <wa-var name="…">{{ … }}</wa-var>.',
      );
    if (owner === undefined) {
      this.names.set(name, key);
      if (/\d/.test(name))
        this.warn(
          range,
          "whatsapp-unverified",
          `This registers as {{${name}}}, and Meta documents only letters and underscores in a variable's name.`,
          'Name it without the digit: <wa-var name="…">{{ … }}</wa-var>.',
        );
    }
    return name;
  }

  /** The fixed text of a button or an offer. */
  label(scope: Scope, element: HtmlElement, skipped?: ReadonlySet<string>): string | undefined {
    const pieces = this.pieces(scope, element, "button", skipped);
    const variable = pieces.find(({ value }) => typeof value !== "string");
    if (variable !== undefined)
      return this.error(
        this.written.get(variable.value) ?? element,
        "whatsapp-button-variable",
        `The text of <${element.tag}> is fixed when Meta registers it; a send has no place for this value.`,
        "Write the words, and move the placeholder to <wa-body>.",
      );
    const text = oneLine(pieces.map(({ value }) => value)).join("");
    return text === "" ? undefined : text;
  }

  /** Text whose placeholders a send fills as one value: a coupon code. */
  whole(scope: Scope, element: HtmlElement, field: TraceField): CompiledValue | undefined {
    const pieces = this.exactly(true, () => this.pieces(scope, element, field));
    const values = oneLine(pieces.map(({ value }) => value));
    if (values.length === 0) return undefined;
    const value = joinPieces(values);
    this.written.set(value, this.inside(element));
    return value;
  }

  /** Warn when a part's own words already pass what Meta allows. */
  measured(element: HtmlElement, what: string, text: CompiledWhatsAppText, limit: number): void {
    const length = characterCount(text.filter((piece) => typeof piece === "string").join(""));
    if (length > limit)
      this.error(
        this.inside(element),
        "whatsapp-length",
        `The ${what} is at least ${length} characters, and Meta allows ${limit}.`,
        `Shorten the ${what}.`,
      );
  }

  // ── Rows ───────────────────────────────────────────────────────────────────

  /** The list an element repeats for, and the scope its content reads a row in. */
  rows(
    scope: Scope,
    attribute: HtmlAttribute | undefined,
  ): { readonly scope: Scope; readonly each?: CompiledValue; readonly as?: string } | undefined {
    if (attribute === undefined) return { scope };
    const [, name = "", list = ""] = EACH.exec(literalOf(attribute)?.trim() ?? "") ?? [];
    if (name === "" || !isInputPath(list) || scope.variables.has(name))
      return this.error(
        attribute,
        "invalid-directive",
        "`data-each` names one row and the list it comes from.",
        'Write data-each="item in cart.items", with a name no row around it has.',
      );
    const [value] = this.lowerer.parts(
      scope,
      [{ kind: "path", path: list, start: attribute.start, end: attribute.end }],
      { field: "button", attribute: "data-each" },
    );
    // The lowerer reads a placeholder as a value to show; this one is a list of rows.
    const read = value === undefined ? undefined : this.lowerer.reads.pop();
    if (read === undefined || value === undefined) return undefined;
    this.lowerer.reads.push({ ...read, use: "list" });
    const row = { path: `$${name}`, input: [...read.input, "*"] };
    return {
      scope: { ...scope, variables: new Map(scope.variables).set(name, row) },
      each: value,
      as: name,
    };
  }
}
