import type { CompiledElement, CompiledNode, CompiledSource } from "../compiled-template";
import type { DiagnosticCode } from "../diagnostic-codes";
import { DARK_CLASS_PREFIX } from "../email/cascade";
import { CONDITIONAL_CLASS_PREFIX } from "../email/conditional";
import type { CssRule, Stylesheet } from "../email/css";
import type { ImageSize } from "../email/image-size";
import { paintsCell, type CellPaint } from "../lower/email-layout";
import { readDeclarations, type Declarations } from "./declarations";
import type { Adaptation } from "./trace";

export type EmailAdaptation = Omit<Adaptation, "source"> & {
  readonly src: CompiledSource | undefined;
};

export interface LayoutPlanning {
  /** Elements a component drew. They arrange themselves, and only what stands around them is planned. */
  readonly generated: ReadonlySet<CompiledElement>;
  readonly body: CompiledNode;
  /** The body as email elements, each with its resolved style. */
  readonly styled: CompiledNode;
  readonly sheet: Stylesheet;
  /** The same elements, resolved against another stylesheet. */
  readonly resolve: (sheet: Stylesheet) => CompiledNode;
  /** A generated conditional class without the properties a pattern names, if any is left. */
  readonly narrow: (className: string, without: RegExp) => string | undefined;
  /** The rules about an element's place among others that the client still has to apply. */
  readonly positional: ReadonlyMap<CompiledElement, readonly string[]>;
  /** The size of a project image, by the address it is served from. */
  readonly imageSize: (url: string) => ImageSize | undefined;
  readonly refuse: (
    src: CompiledSource | undefined,
    code: DiagnosticCode,
    message: string,
    fix: string,
    severity?: "warning",
  ) => void;
}

interface Edit {
  readonly drop: Set<string>;
  readonly set: Map<string, string>;
  readonly attrs: Record<string, string | number>;
  /** Classes of the compiler's own that it gets. */
  readonly added: string[];
  /** Properties its conditional classes lose, which would lay the table out again. */
  readonly without: RegExp[];
}

/** What fills a box, and what a table cell can fill in its place. */
const PAINT = /^(?:background(?:-.+)?|border(?!.*(?:radius|collapse|spacing))(?:-.+)?|box-shadow)$/;
const NOT_PAINT = /^(?!background|border|box-shadow)/;
const RADIUS = /^border-.*radius$/;

export const classesOf = (element: CompiledElement): readonly string[] =>
  typeof element.attrs?.class === "string" ? element.attrs.class.split(" ") : [];

/** Declarations as written, importance included. */
export const readRaw = (style: unknown): Declarations =>
  new Map(
    [...readDeclarations(style)].map(([property, value]) => [
      property,
      typeof style === "string" &&
      new RegExp(`(?:^|;)${property.replace(/[-]/g, "\\-")}:[^;]*!important`).test(style)
        ? `${value}!important`
        : value,
    ]),
  );

const styleText = (declarations: Iterable<readonly [string, string]>): string =>
  [...declarations].map(([property, value]) => `${property}:${value}`).join(";");

const withStyle = (
  { style: _style, attrs: _attrs, ...rest }: CompiledElement,
  attrs: NonNullable<CompiledElement["attrs"]>,
  style: string,
): CompiledElement => ({
  ...rest,
  ...(Object.keys(attrs).length === 0 ? {} : { attrs }),
  ...(style === "" ? {} : { style }),
});

/** Whether an element shows a color, a border or a shadow of its own. */
export const isPainted = (element: CompiledElement, ...views: readonly Declarations[]): boolean =>
  element.styleBindings?.some(paintsCell) === true ||
  views.some((style) =>
    [...style].some(
      ([property, value]) =>
        PAINT.test(property) &&
        !/^(?:none|0(?:px)?(?:\s.*)?|transparent|initial|unset|inherit)$/.test(value) &&
        // A border has to have a width and a style; Tailwind resets its style on everything.
        (!property.startsWith("border") ||
          /^border(?:-(?:top|right|bottom|left))?(?:-width)?$/.test(property)),
    ),
  );

/** The changes a layout makes to the elements it holds, and what it has to tell the author. */
export class LayoutEdits {
  readonly adaptations: EmailAdaptation[] = [];
  private readonly edits = new Map<CompiledElement, Edit>();
  private readonly retained = new Map<string, CssRule[]>();

  constructor(private readonly input: LayoutPlanning) {
    for (const rule of input.sheet.rules)
      if (rule.conditions.length > 0)
        for (const name of rule.classes) {
          const list = this.retained.get(name);
          if (list === undefined) this.retained.set(name, [rule]);
          else list.push(rule);
        }
  }

  of(element: CompiledElement): Edit {
    const found = this.edits.get(element);
    if (found !== undefined) return found;
    const edit: Edit = { drop: new Set(), set: new Map(), attrs: {}, added: [], without: [] };
    this.edits.set(element, edit);
    return edit;
  }

  /** The value an element ends up with, among those decided here. */
  planned(element: CompiledElement, property: string): string | undefined {
    return this.edits.get(element)?.set.get(property);
  }

  note(
    element: CompiledElement,
    kind: EmailAdaptation["kind"],
    feature: string,
    message: string,
  ): void {
    this.adaptations.push({ kind, feature, message, src: element.src });
  }

  refuse(
    element: CompiledElement,
    message: string,
    fix: string,
    code: DiagnosticCode = "layout-unsupported",
    severity?: "warning",
  ): void {
    this.input.refuse(element.src, code, message, fix, severity);
  }

  /** The element with its edits written, before its layout is drawn. */
  finished(element: CompiledElement): CompiledElement {
    const edit = this.edits.get(element);
    if (edit === undefined) return element;
    const style = styleText([
      ...[...readRaw(element.style)].filter(
        ([property]) => !edit.drop.has(property) && !edit.set.has(property),
      ),
      ...edit.set,
    ]);
    const kept = [
      ...classesOf(element).flatMap((name) => this.kept(name, edit.without)),
      ...edit.added,
    ];
    const { class: _class, ...attrs } = element.attrs ?? {};
    void _class;
    return withStyle(
      element,
      { ...attrs, ...edit.attrs, ...(kept.length === 0 ? {} : { class: kept.join(" ") }) },
      style,
    );
  }

  /** What is left of a class once the table does what its declarations did. */
  private kept(name: string, without: readonly RegExp[]): readonly string[] {
    if (name.startsWith(CONDITIONAL_CLASS_PREFIX)) {
      const left = without.reduce<string | undefined>(
        (kept, pattern) => (kept === undefined ? undefined : this.input.narrow(kept, pattern)),
        name,
      );
      return left === undefined ? [] : [left];
    }
    const rules = this.retained.get(name);
    return without.length > 0 &&
      rules?.every((rule) =>
        rule.declarations.every(({ property }) =>
          without.some((pattern) => pattern.test(property)),
        ),
      ) === true
      ? []
      : [name];
  }

  /** Hand what fills an element to the cell around it, so that it ends where the row ends. */
  handOver(element: CompiledElement): {
    readonly element: CompiledElement;
    readonly paint: CellPaint;
  } {
    const style = [...readRaw(element.style)];
    const names = classesOf(element);
    const own = names.filter(
      (name) => name.startsWith(DARK_CLASS_PREFIX) || name.startsWith(CONDITIONAL_CLASS_PREFIX),
    );
    const { class: _class, ...attrs } = element.attrs ?? {};
    void _class;
    const left = names.flatMap((name) => this.input.narrow(name, PAINT) ?? []);
    const cell = own.flatMap((name) => this.input.narrow(name, NOT_PAINT) ?? []);
    return {
      element: withStyle(
        element,
        { ...attrs, ...(left.length === 0 ? {} : { class: left.join(" ") }) },
        styleText(style.filter(([property]) => !PAINT.test(property))),
      ),
      paint: {
        style: styleText([
          ...style.filter(([property]) => PAINT.test(property) || RADIUS.test(property)),
          ["box-sizing", "border-box"],
        ]),
        ...(cell.length === 0 ? {} : { class: cell.join(" ") }),
      },
    };
  }
}
