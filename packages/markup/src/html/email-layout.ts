// oxlint-disable samva/no-hand-rolled-object-guard -- IR nodes are this package's own typed data, discriminated structurally; nothing here validates external input.
import type { CompiledElement, CompiledNode, CompiledSource } from "../compiled-template";
import type { DiagnosticCode } from "../diagnostic-codes";
import { DARK_CLASS_PREFIX } from "../email/cascade";
import type { CssRule, Stylesheet } from "../email/css";
import type { ImageSize } from "../email/image-size";
import { PRIMITIVE_CLASSES } from "../email/primitive-css";
import { mapEmailPresentation } from "../ir/email-presentation";
import { isValueNode, type EmailLayout, type EmailLayoutCell } from "../ir/nodes";
import { drawEmailLayout } from "../lower/email-layout";
import {
  firstStop,
  flexItem,
  gapsOf,
  percent,
  pixels,
  readDeclarations,
  tracksOf,
  type Declarations,
} from "./declarations";
import type { Adaptation } from "./trace";

// Decides how email shows what an author laid out with modern CSS. The author's styles are first
// resolved as a browser would, at the width of a desktop reading pane and of a phone; from those,
// each flex or grid container becomes a table, each padded link a button Outlook can draw, and
// each gradient gets a solid color behind it. A web page keeps the CSS as written. What no table
// can show, such as two things on top of each other, is reported where it is written.

type EmailAdaptation = Omit<Adaptation, "source"> & { readonly src: CompiledSource | undefined };

export interface LayoutPlanning {
  readonly body: CompiledNode;
  /** The body as email elements, each with its resolved style. */
  readonly styled: CompiledNode;
  readonly sheet: Stylesheet;
  /** The same elements, resolved against another stylesheet. */
  readonly resolve: (sheet: Stylesheet) => CompiledNode;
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

export interface PlannedLayout {
  readonly body: CompiledNode;
  readonly styled: CompiledNode;
  readonly adaptations: readonly EmailAdaptation[];
}

/** The widths the author's responsive rules are read at. */
const DESKTOP = 1024;
const PHONE = 375;

const CONTAINER =
  /^(?:display|flex-direction|flex-wrap|flex-flow|align-items|align-content|justify-content|justify-items|place-\w+|gap|row-gap|column-gap|grid(?:-.+)?)$/;
const ITEM =
  /^(?:flex|flex-grow|flex-shrink|flex-basis|align-self|justify-self|place-self|order|grid-(?:column|row|area)(?:-.+)?)$/;
/** Elements that can hold a table. */
const BOXES: ReadonlySet<string> = new Set([
  "div",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "center",
  "blockquote",
  "td",
  "th",
  "li",
]);
/** What stays in a line of text, so a cell cannot be put around it. */
const PHRASES: ReadonlySet<string> = new Set([
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "small",
  "code",
  "img",
  "a",
]);

/** Whether a media query on the width of the screen holds at one width; `undefined` for others. */
const holdsAt = (condition: string, width: number): boolean | undefined => {
  if (!/^@media\b/i.test(condition)) return undefined;
  const query = condition
    .replace(/^@media\s*/i, "")
    .replace(/\b(?:only\s+)?(?:screen|all)\b(?:\s+and\b)?/gi, "");
  if (query.includes(",") || /\bnot\b|\bor\b/i.test(query)) return undefined;
  const tests = query.match(/\([^()]*\)/g) ?? [];
  let holds = true;
  for (const test of tests) {
    const match =
      /^\(\s*(?:(min|max)-width\s*:|width\s*(>=|<=|>|<))\s*([\d.]+(?:px|rem|em))\s*\)$/i.exec(test);
    const length = pixels(match?.[3]?.replace(/(?<!r)em$/i, "rem"));
    if (match === null || length === undefined) return undefined;
    const bound = match[1]?.toLowerCase() ?? match[2]!;
    holds &&=
      bound === "min" || bound === ">="
        ? width >= length
        : bound === "max" || bound === "<="
          ? width <= length
          : bound === ">"
            ? width > length
            : width < length;
  }
  return tests.length === 0 ? undefined : holds;
};

const isLayoutRule = (rule: CssRule): boolean =>
  rule.declarations.some(
    ({ property }) =>
      CONTAINER.test(property) ||
      ITEM.test(property) ||
      property === "width" ||
      property === "position",
  );

/** The stylesheet as it applies on a screen of one width. */
const sheetAt = (sheet: Stylesheet, width: number): Stylesheet => ({
  ...sheet,
  rules: sheet.rules.flatMap((rule): CssRule[] => {
    if (rule.conditions.length === 0) return [rule];
    if (!rule.conditions.every((condition) => holdsAt(condition, width) === true)) return [];
    const opaque = rule.matcher?.parts.some((part) => part.compound.opaque) ?? true;
    return [{ ...rule, conditions: [], inlinable: !opaque }];
  }),
});

interface Styles {
  /** As inlined, before any media query. */
  readonly base: Declarations;
  readonly desktop: Declarations;
  readonly phone: Declarations;
}

interface Leaf {
  /** `undefined` for text between elements. */
  readonly element: CompiledElement | undefined;
  readonly text: boolean;
  /** It always shows, exactly once. */
  readonly certain: boolean;
  readonly looped: boolean;
}

interface Edit {
  readonly drop: Set<string>;
  readonly set: Map<string, string>;
  readonly attrs: Record<string, string | number>;
  /** Drop the classes that only lay out, whose media queries would lay the table out again. */
  unclass?: RegExp;
}

const leavesOf = (
  nodes: readonly CompiledNode[],
  certain = true,
  looped = false,
): readonly Leaf[] =>
  nodes.flatMap((node): Leaf[] => {
    if (isValueNode(node))
      return typeof node === "string" && node.trim() === ""
        ? []
        : [{ element: undefined, text: true, certain, looped }];
    if ("if" in node)
      return [...leavesOf(node.then, false, looped), ...leavesOf(node.else ?? [], false, looped)];
    if ("each" in node) return [...leavesOf(node.children, false, true)];
    return "el" in node ? [{ element: node, text: false, certain, looped }] : [];
  });

/** The words an element shows, or `undefined` when some of them come from the input. */
const staticText = (nodes: readonly CompiledNode[]): string | undefined => {
  let text = "";
  for (const node of nodes) {
    if (typeof node === "string") text += node;
    else if (isValueNode(node) || !("el" in node)) return undefined;
    else {
      const inner = staticText(node.children ?? []);
      if (inner === undefined) return undefined;
      text += inner;
    }
  }
  return text;
};

const isPhrase = (nodes: readonly CompiledNode[]): boolean =>
  nodes.every(
    (node) =>
      isValueNode(node) ||
      ("el" in node && PHRASES.has(node.el) && isPhrase(node.children ?? [])) ||
      ("if" in node && isPhrase(node.then) && isPhrase(node.else ?? [])),
  );

const classes = (element: CompiledElement): readonly string[] =>
  typeof element.attrs?.class === "string" ? element.attrs.class.split(" ") : [];

const isScreenReaderOnly = (style: Declarations): boolean =>
  (pixels(style.get("width")) ?? 9) <= 1 && style.get("overflow") === "hidden";

const VERTICAL: Readonly<Record<string, EmailLayoutCell["valign"]>> = {
  center: "middle",
  end: "bottom",
  "flex-end": "bottom",
  "self-end": "bottom",
  baseline: "top",
  start: "top",
  "flex-start": "top",
};

/** Properties a client may drop, leaving the message readable without them. */
const LOST: Readonly<Record<string, string>> = {
  transform: "Transforms are not drawn in most mail clients.",
  filter: "Filters are not drawn in most mail clients.",
  "backdrop-filter": "Backdrop filters are not drawn in most mail clients.",
  "mix-blend-mode": "Blend modes are not drawn in most mail clients.",
  "clip-path": "Clip paths are not drawn in most mail clients.",
  "mask-image": "Masks are not drawn in most mail clients.",
  animation: "Most mail clients show the first frame only.",
};

class Planner {
  readonly adaptations: EmailAdaptation[] = [];
  readonly layouts = new Map<CompiledElement, EmailLayout>();
  private readonly edits = new Map<CompiledElement, Edit>();
  private readonly styles = new Map<CompiledElement, Styles>();
  private readonly retained: ReadonlyMap<string, readonly CssRule[]>;

  constructor(private readonly input: LayoutPlanning) {
    const { sheet, styled } = input;
    const conditional = sheet.rules.filter((rule) => rule.conditions.length > 0);
    const retained = new Map<string, CssRule[]>();
    for (const rule of conditional)
      for (const name of rule.classes) {
        const list = retained.get(name);
        if (list === undefined) retained.set(name, [rule]);
        else list.push(rule);
      }
    this.retained = retained;
    const responsive = conditional.some(
      (rule) =>
        isLayoutRule(rule) &&
        rule.conditions.every((condition) => holdsAt(condition, DESKTOP) !== undefined),
    );
    const resolved = (width: number): readonly Declarations[] | undefined => {
      if (!responsive) return undefined;
      const list: Declarations[] = [];
      mapEmailPresentation([input.resolve(sheetAt(sheet, width))], (node, ordinal) => {
        list[ordinal] = readDeclarations((node as CompiledElement).style);
        return node;
      });
      return list;
    };
    const desktop = resolved(DESKTOP);
    const phone = resolved(PHONE);
    mapEmailPresentation([styled], (node, ordinal) => {
      const element = node as CompiledElement;
      const base = readDeclarations(element.style);
      this.styles.set(element, {
        base,
        desktop: desktop?.[ordinal] ?? base,
        phone: phone?.[ordinal] ?? base,
      });
      return node;
    });
  }

  private edit(element: CompiledElement): Edit {
    const found = this.edits.get(element);
    if (found !== undefined) return found;
    const edit: Edit = { drop: new Set(), set: new Map(), attrs: {} };
    this.edits.set(element, edit);
    return edit;
  }

  private note(
    element: CompiledElement,
    kind: EmailAdaptation["kind"],
    feature: string,
    message: string,
  ): void {
    this.adaptations.push({ kind, feature, message, src: element.src });
  }

  private refuse(element: CompiledElement, message: string, fix: string): void {
    this.input.refuse(element.src, "layout-unsupported", message, fix);
  }

  /** Read every element of the message, containers before what they hold. */
  visit(nodes: readonly CompiledNode[], direction: "ltr" | "rtl", parent?: CompiledElement): void {
    for (const node of nodes) {
      if (isValueNode(node)) continue;
      if ("if" in node) {
        this.visit(node.then, direction, parent);
        this.visit(node.else ?? [], direction, parent);
      } else if ("each" in node) this.visit(node.children, direction, parent);
      else if ("el" in node) {
        const written = node.attrs?.dir;
        const inner =
          written === "rtl" || (written !== "ltr" && direction === "rtl") ? "rtl" : "ltr";
        this.element(node, inner);
        this.visit(node.children ?? [], inner, node);
      }
    }
  }

  private element(element: CompiledElement, direction: "ltr" | "rtl"): void {
    const { base, desktop, phone } = this.styles.get(element)!;
    this.overlap(element, base, desktop, phone);
    const display = desktop.get("display") ?? "";
    if (/^(?:inline-)?flex$/.test(display)) this.flex(element, direction);
    else if (/^(?:inline-)?grid$/.test(display)) this.grid(element, direction);
    else if (/\b(?:flex|grid)$/.test(phone.get("display") ?? ""))
      this.refuse(
        element,
        "This is laid out with flex or grid on a phone only, and a table cannot change into blocks.",
        "Use the same layout at every width.",
      );
    this.paint(element, base);
    if (element.el === "a") this.button(element, base, desktop);
    if (element.el === "img") this.image(element, base, desktop);
    for (const [property, message] of Object.entries(LOST)) {
      const value = desktop.get(property);
      if (value !== undefined && value !== "none" && value !== "normal")
        this.note(element, "loss", property, message);
    }
  }

  /** Refuse what would put one thing on top of another. */
  private overlap(element: CompiledElement, ...views: readonly Declarations[]): void {
    for (const style of views) {
      if (isScreenReaderOnly(style)) return;
      const position = style.get("position");
      const offset = ["top", "right", "bottom", "left", "inset"].some(
        (side) =>
          style.get(side) !== undefined && !/^(?:0(?:px|rem)?|auto)$/.test(style.get(side)!),
      );
      if (
        position === "absolute" ||
        position === "fixed" ||
        position === "sticky" ||
        (position === "relative" && offset)
      ) {
        this.input.refuse(
          element.src,
          "layout-overlap",
          `\`position: ${position}\` takes this out of the flow, and mail clients put it back in, so it would cover or push what is around it.`,
          "Place it in the flow: give it its own row or column, or make what overlaps one image.",
        );
        return;
      }
      const negative = [...style].find(
        ([property, value]) => /^margin(?:-|$)/.test(property) && /(?:^|\s)-[\d.]/.test(value),
      );
      if (negative !== undefined) {
        this.input.refuse(
          element.src,
          "layout-overlap",
          `Several mail clients drop the negative \`${negative[0]}\`, so this sits where it would without it.`,
          "Use padding on the container instead, or leave the space out.",
          "warning",
        );
        return;
      }
    }
  }

  /** Give a gradient a solid color for the clients that do not draw it. */
  private paint(element: CompiledElement, base: Declarations): void {
    const image = [base.get("background-image"), base.get("background")].find(
      (value) => firstStop(value) !== undefined,
    );
    const color = firstStop(image);
    if (color === undefined) return;
    const edit = this.edit(element);
    if ([base.get("background-clip"), base.get("-webkit-background-clip")].includes("text")) {
      for (const property of [
        "background-image",
        "background",
        "background-clip",
        "-webkit-background-clip",
        "-webkit-text-fill-color",
      ])
        edit.drop.add(property);
      edit.set.set("color", color);
      this.note(
        element,
        "fallback",
        "gradient text",
        `Email shows this text in ${color}, the first color of its gradient.`,
      );
      return;
    }
    const solid = base.get("background-color");
    if (solid === undefined || solid === "transparent") edit.set.set("background-color", color);
    this.note(
      element,
      "fallback",
      "gradient",
      `A client that does not draw the gradient shows ${solid === undefined || solid === "transparent" ? color : solid}.`,
    );
  }

  /** Whether an element is written hidden, for a theme or a width to show. */
  private hides(element: CompiledElement): boolean {
    return this.styles.get(element)!.desktop.get("display") === "none";
  }

  /** Give a padded link the space Outlook leaves out. An ordinary link stays a link. */
  private button(element: CompiledElement, base: Declarations, desktop: Declarations): void {
    if (this.layouts.has(element) || !isPhrase(element.children ?? [])) return;
    if (leavesOf(element.children ?? []).some((leaf) => leaf.element?.el === "img")) return;
    if (!/^inline-(?:block|flex)$/.test(desktop.get("display") ?? "")) return;
    const filled =
      this.edits.get(element)?.set.get("background-color") ??
      base.get("background-color") ??
      base.get("background");
    if (filled === undefined || filled === "transparent" || filled === "none") return;
    const paddingX = pixels(base.get("padding-left"));
    const paddingY = pixels(base.get("padding-top"));
    if (paddingX === undefined || paddingY === undefined || paddingX + paddingY === 0) return;
    this.layouts.set(element, { kind: "button", paddingX, paddingY });
    this.note(
      element,
      "unknown",
      "button",
      "Outlook on Windows drops the padding of a link, so the compiler adds the space another way there. It has not been seen in a live client.",
    );
  }

  /** Write an image's size where Outlook reads it. */
  private image(element: CompiledElement, base: Declarations, desktop: Declarations): void {
    const { attrs } = this.edit(element);
    const url = element.attrs?.src;
    const natural = typeof url === "string" ? this.input.imageSize(url) : undefined;
    const ratio = natural === undefined ? undefined : natural.height / natural.width;
    let width = pixels(base.get("width")) ?? pixels(desktop.get("width"));
    let height = pixels(base.get("height")) ?? pixels(desktop.get("height"));
    const fluid = percent(desktop.get("width")) !== undefined;
    if (width === undefined && height === undefined) {
      if (element.attrs?.width !== undefined || fluid) return;
      if (natural !== undefined && natural.width > 600)
        this.note(
          element,
          "unknown",
          "image size",
          `Outlook on Windows shows this image at its own width of ${natural.width}px, whatever holds it. Give it a width.`,
        );
      return;
    }
    if (ratio !== undefined) {
      width ??= height === undefined ? undefined : Math.round(height / ratio);
      height ??= width === undefined ? undefined : Math.round(width * ratio);
    }
    if (width !== undefined && element.attrs?.width === undefined) attrs.width = Math.round(width);
    if (height !== undefined && element.attrs?.height === undefined)
      attrs.height = Math.round(height);
  }

  /** Take the container's own layout away; the table takes its place. */
  private release(element: CompiledElement, inline: boolean): void {
    const { base } = this.styles.get(element)!;
    const edit = this.edit(element);
    for (const property of base.keys())
      if (CONTAINER.test(property) && !(property === "display" && base.get("display") === "none"))
        edit.drop.add(property);
    if (inline && base.get("display") !== "none") edit.set.set("display", "inline-block");
    if (base.get("display") !== "none") edit.unclass = CONTAINER;
  }

  private releaseItem(element: CompiledElement, sized: boolean): void {
    const edit = this.edit(element);
    for (const property of this.styles.get(element)!.base.keys())
      if (ITEM.test(property) || (sized && property === "width")) edit.drop.add(property);
    // An image in a line of text leaves room below it for the letters it has no use for.
    const { base } = this.styles.get(element)!;
    if (element.el === "img" && base.get("display") === undefined) edit.set.set("display", "block");
    edit.unclass ??= sized
      ? /^(?:width|flex|flex-.+|align-self|justify-self|order|grid-.+)$/
      : ITEM;
  }

  /** Lay one line of text and small pieces out as text, which is all it needs. */
  private asText(element: CompiledElement, inline: boolean, leaves: readonly Leaf[]): void {
    const { desktop } = this.styles.get(element)!;
    const { column, row } = gapsOf(desktop);
    this.release(element, inline);
    const edit = this.edit(element);
    const justify = desktop.get("justify-content") ?? "";
    if (justify === "center") edit.set.set("text-align", "center");
    const middle = desktop.get("align-items") === "center";
    const height = pixels(desktop.get("height"));
    if (middle && height !== undefined && leaves.length === 1 && leaves[0]!.text)
      edit.set.set("line-height", `${height}px`);
    const wraps = /^wrap/.test(desktop.get("flex-wrap") ?? "");
    for (const [index, { element: piece }] of leaves.entries()) {
      if (piece === undefined) continue;
      this.releaseItem(piece, false);
      const own = this.edit(piece);
      if (leaves.length === 1 || this.hides(piece)) continue;
      own.set.set("display", "inline-block");
      own.set.set("vertical-align", middle ? "middle" : "top");
      const last = index === leaves.length - 1 && !leaves[index]!.looped && !wraps;
      const margin = this.styles.get(piece)!.base;
      if (column !== undefined && column > 0 && !last)
        own.set.set("margin-right", `${column + (pixels(margin.get("margin-right")) ?? 0)}px`);
      if (wraps && row !== undefined && row > 0) own.set.set("margin-bottom", `${row}px`);
    }
  }

  private flex(element: CompiledElement, direction: "ltr" | "rtl"): void {
    const { desktop, phone } = this.styles.get(element)!;
    const inline = desktop.get("display") === "inline-flex" || PHRASES.has(element.el);
    const flowOf = (style: Declarations): string =>
      style.get("flex-direction") ?? style.get("flex-flow")?.split(/\s+/)[0] ?? "row";
    const flow = flowOf(desktop);
    const wraps = /^wrap/.test(
      desktop.get("flex-wrap") ?? desktop.get("flex-flow")?.split(/\s+/)[1] ?? "nowrap",
    );
    const leaves = leavesOf(element.children ?? []);
    if (!this.placeable(leaves)) return;
    const gaps = gapsOf(desktop);
    if (gaps.row === undefined || gaps.column === undefined)
      return this.refuse(
        element,
        "This gap is not a length email can draw.",
        "Use a length in px or rem.",
      );
    const text = leaves.every(
      (leaf) =>
        leaf.text || (PHRASES.has(leaf.element!.el) && isPhrase(leaf.element!.children ?? [])),
    );
    const only = leaves.length === 1 && !leaves[0]!.looped ? leaves[0] : undefined;
    if (leaves.length === 0) return this.release(element, inline);
    if (
      !flow.startsWith("column") &&
      text &&
      (only?.text === true || inline || (wraps && !this.shares(leaves)))
    ) {
      if (leaves.length > 1)
        this.note(element, "fallback", "flex", "Email sets these pieces in a line of text.");
      return this.asText(element, inline, leaves);
    }
    if (!BOXES.has(element.el))
      return this.refuse(
        element,
        `Email draws this layout as a table, and <${element.el}> cannot hold one.`,
        `Put the layout on a <div>${element.el === "a" ? ", with the link inside it" : ""}.`,
      );
    if (flow === "column-reverse" || flow === "wrap-reverse")
      return this.refuse(
        element,
        "Email shows these in the order they are written.",
        "Write them in the order they should be read, and use flex-col.",
      );
    if (flow === "column") return this.column(element, leaves, gaps.row, direction);
    this.row(element, leaves, {
      direction,
      wraps,
      reverse: flow === "row-reverse",
      gap: gaps.column,
      rowGap: gaps.row,
      inline,
      phoneFlow: flowOf(phone),
    });
  }

  /** Whether the pieces of a wrapping row are given shares of it. */
  private shares(leaves: readonly Leaf[]): boolean {
    return leaves.some(
      ({ element }) => element !== undefined && this.sizeOf(element).share !== undefined,
    );
  }

  private sizeOf(element: CompiledElement): {
    readonly grow: number;
    readonly px: number | undefined;
    readonly share: number | undefined;
    readonly fromZero: boolean;
  } {
    const { desktop } = this.styles.get(element)!;
    const { grow, basis } = flexItem(desktop);
    const fromZero = basis !== undefined && /^0(?:px|%|rem)?$/.test(basis);
    const written = fromZero ? undefined : (basis ?? desktop.get("width"));
    const attribute = element.el === "img" ? element.attrs?.width : undefined;
    return {
      grow,
      fromZero,
      px:
        pixels(written) ??
        (typeof attribute === "string" && /^\d+$/.test(attribute) ? Number(attribute) : undefined),
      share: percent(written),
    };
  }

  /** Refuse children a table cannot place. */
  private placeable(leaves: readonly Leaf[]): boolean {
    for (const { element: child } of leaves) {
      if (child === undefined) continue;
      const order = this.styles.get(child)!.desktop.get("order");
      if (order === undefined || order === "0") continue;
      this.refuse(
        child,
        "Email shows these in the order they are written, so `order` cannot move this.",
        "Write it where it should be read.",
      );
      return false;
    }
    return true;
  }

  /**
   * The children of a container by the cell they take. One that is hidden here, such as the mark a
   * dark theme swaps in, is no item of a flex row, so it shares the cell of its neighbour.
   */
  private cellsOf(leaves: readonly Leaf[]): {
    readonly placed: readonly Leaf[];
    readonly spread: <Value>(values: readonly Value[], joined: Value) => readonly Value[];
  } {
    const hidden = ({ element, certain }: Leaf): boolean =>
      certain && element !== undefined && this.hides(element);
    const groups: { readonly first: number; shown: number }[] = [];
    for (const [index, leaf] of leaves.entries()) {
      const group = groups.at(-1);
      const before = leaves[index - 1];
      if (group === undefined || before?.certain !== true || !leaf.certain) {
        groups.push({ first: index, shown: index });
        continue;
      }
      const empty = hidden(leaves[group.shown]!);
      if (!hidden(leaf) && !empty) groups.push({ first: index, shown: index });
      else if (empty) group.shown = index;
    }
    return {
      placed: groups.map(({ shown }) => leaves[shown]!),
      spread: (values, joined) =>
        leaves.map((_, index) => {
          const group = groups.findIndex(({ first }) => first === index);
          return group < 0 ? joined : values[group]!;
        }),
    };
  }

  private row(
    element: CompiledElement,
    children: readonly Leaf[],
    flow: {
      readonly direction: "ltr" | "rtl";
      readonly wraps: boolean;
      readonly reverse: boolean;
      readonly gap: number;
      readonly rowGap: number;
      readonly inline: boolean;
      readonly phoneFlow: string;
    },
  ): void {
    const { desktop, phone } = this.styles.get(element)!;
    const { placed: leaves, spread } = this.cellsOf(children);
    const end = flow.direction === "ltr" ? "right" : "left";
    const sizes = leaves.map((leaf) =>
      leaf.element === undefined
        ? { grow: 0, px: undefined, share: undefined, fromZero: false }
        : this.sizeOf(leaf.element),
    );
    const justify = desktop.get("justify-content") ?? "normal";
    const between = /^space-/.test(justify) && leaves.length > 1;
    if (flow.wraps && sizes.some((size) => size.share !== undefined)) {
      const [first] = sizes;
      const columns = Math.round(100 / (first?.share ?? 100));
      const total = sizes.reduce((sum, size) => sum + (size.share ?? 0), 0);
      const looped = leaves.some((leaf) => leaf.looped);
      const even =
        sizes.every((size) => size.share === first?.share) &&
        Math.abs(columns * (first?.share ?? 0) - 100) < 2;
      if (looped || total > 101) {
        if (
          !even ||
          (looped ? !this.repeats(element, leaves) : leaves.some((leaf) => !leaf.certain))
        )
          return this.refuse(
            element,
            "Email cannot tell where this row breaks.",
            "Use a grid with equal columns, such as grid grid-cols-2, holding one repeated element or fixed ones.",
          );
        return this.rows(element, children, {
          ...flow,
          columns,
          widths: children.map(() => `${first!.share!}%`),
          stack: percent(this.styles.get(leaves[0]!.element!)!.phone.get("width")) === 100,
        });
      }
    }
    const growing = sizes.filter((size) => size.grow > 0);
    const grown = growing.reduce((sum, size) => sum + size.grow, 0);
    const lastGrowing = sizes.findLastIndex((size) => size.grow > 0);
    const shared = sizes.some((size) => size.share !== undefined);
    const align = desktop.get("align-items") ?? "normal";
    const still = (leaf: Leaf): boolean => {
      const words = staticText(leaf.element === undefined ? [] : (leaf.element.children ?? []));
      return leaf.element !== undefined && words !== undefined && words.length <= 40;
    };
    // One growing cell takes what is left only where nothing beside it could be squeezed.
    const claims =
      growing.length === 1 &&
      leaves.every(
        (leaf, index) => sizes[index]!.grow > 0 || sizes[index]!.px !== undefined || still(leaf),
      );
    const cells = leaves.map((leaf, index): EmailLayoutCell => {
      const size = sizes[index]!;
      const own = leaf.element === undefined ? undefined : this.styles.get(leaf.element)!.desktop;
      const self = own?.get("align-self");
      const width =
        size.share !== undefined
          ? `${size.share}%`
          : size.grow > 0
            ? growing.length > 1
              ? `${Math.floor((size.grow / grown) * 10_000) / 100}%`
              : claims
                ? "100%"
                : undefined
            : size.px;
      const side = between
        ? index === 0
          ? undefined
          : index === leaves.length - 1
            ? end
            : "center"
        : lastGrowing >= 0 &&
            index > lastGrowing &&
            size.px === undefined &&
            size.share === undefined
          ? end
          : undefined;
      return {
        ...(width === undefined ? {} : { width }),
        ...(side === undefined ? {} : { align: side }),
        valign: VERTICAL[(self === undefined || self === "auto" ? align : self) ?? ""] ?? "top",
        ...(claims && size.grow === 0 && size.px === undefined ? { nowrap: true as const } : {}),
      };
    });
    const written = desktop.get("flex-wrap") ?? desktop.get("flex-flow") ?? "";
    const total =
      sizes.reduce((sum, size) => sum + (size.px ?? Number.NaN), 0) +
      flow.gap * (leaves.length - 1);
    // A small mark leaves the text beside it room enough on a phone.
    const mark =
      leaves.length === 2 &&
      sizes.filter((size) => size.px !== undefined && size.px <= 64).length === 1;
    const stack = flow.phoneFlow.startsWith("column")
      ? true
      : !(
          between ||
          growing.length > 0 ||
          shared ||
          flow.inline ||
          /\bnowrap\b/.test(written) ||
          total <= 280 ||
          mark ||
          leaves.length === 1
        );
    const phoneGap = gapsOf(phone).row;
    const full = between || shared || growing.length > 0;
    const alignment =
      full || justify === "normal" || /start$|^left$/.test(justify)
        ? undefined
        : /end$|^right$/.test(justify)
          ? end
          : "center";
    this.draw(
      element,
      flow.inline,
      children,
      spread(
        sizes.map((size) => size.share !== undefined || (size.grow > 0 && size.fromZero)),
        false,
      ),
      {
        kind: "row",
        cells: spread<EmailLayoutCell>(cells, { joined: true }),
        ...(flow.gap === 0 ? {} : { gap: flow.gap }),
        stack,
        ...(stack && phoneGap !== undefined && phoneGap !== flow.gap ? { stackGap: phoneGap } : {}),
        full,
        ...(alignment === undefined ? {} : { align: alignment }),
        ...(flow.reverse ? { reverse: flow.direction } : {}),
      },
    );
    this.note(
      element,
      "fallback",
      "flex",
      `Email draws this row as a table${stack ? ", which stacks on a phone" : ""}.`,
    );
  }

  /** Whether a container holds one repeated element and nothing else. */
  private repeats(element: CompiledElement, leaves: readonly Leaf[]): boolean {
    const shown = (element.children ?? []).filter(
      (child) => !(typeof child === "string" && child.trim() === ""),
    );
    const [only] = shown;
    return (
      leaves.length === 1 &&
      shown.length === 1 &&
      only !== undefined &&
      !isValueNode(only) &&
      "each" in only &&
      only.children.length === 1 &&
      !isValueNode(only.children[0]!) &&
      "el" in only.children[0]!
    );
  }

  private rows(
    element: CompiledElement,
    leaves: readonly Leaf[],
    grid: {
      readonly columns: number;
      readonly widths: readonly (number | string | undefined)[];
      readonly spans?: readonly number[];
      readonly gap: number;
      readonly rowGap: number;
      readonly stack: boolean;
      readonly inline: boolean;
      readonly direction: "ltr" | "rtl";
    },
  ): void {
    const { desktop, phone } = this.styles.get(element)!;
    const align = desktop.get("align-items") ?? "";
    const horizontal = desktop.get("justify-items") ?? "";
    const end = grid.direction === "ltr" ? "right" : "left";
    const phoneGap = gapsOf(phone).row;
    const cells = leaves.map((leaf, index): EmailLayoutCell => {
      const self = leaf.element === undefined ? undefined : this.styles.get(leaf.element)!.desktop;
      const vertical = self?.get("align-self");
      const across = self?.get("justify-self") ?? horizontal;
      const width = grid.widths[index];
      const span = grid.spans?.[index] ?? 1;
      return {
        ...(width === undefined ? {} : { width }),
        ...(across === "center"
          ? { align: "center" as const }
          : /end$/.test(across)
            ? { align: end }
            : {}),
        valign:
          VERTICAL[(vertical === undefined || vertical === "auto" ? align : vertical) ?? ""] ??
          "top",
        ...(span === 1 ? {} : { span }),
      };
    });
    this.draw(
      element,
      grid.inline,
      leaves,
      leaves.map(() => true),
      {
        kind: "row",
        cells,
        columns: grid.columns,
        ...(grid.gap === 0 ? {} : { gap: grid.gap }),
        ...(grid.rowGap === 0 ? {} : { rowGap: grid.rowGap }),
        stack: grid.stack,
        ...(grid.stack && phoneGap !== undefined && phoneGap !== grid.gap
          ? { stackGap: phoneGap }
          : {}),
        full: true,
      },
    );
    this.note(
      element,
      "fallback",
      "grid",
      `Email draws this grid as a table of ${grid.columns} columns${grid.stack ? ", which stacks on a phone" : ""}.`,
    );
  }

  private grid(element: CompiledElement, direction: "ltr" | "rtl"): void {
    const { desktop, phone } = this.styles.get(element)!;
    const inline = desktop.get("display") === "inline-grid";
    const leaves = leavesOf(element.children ?? []);
    if (leaves.length === 0) return this.release(element, inline);
    if (!this.placeable(leaves)) return;
    const stop = (reason: string, fix: string): void =>
      this.refuse(element, `Email cannot draw this grid: ${reason}.`, fix);
    if (!BOXES.has(element.el))
      return stop(`<${element.el}> cannot hold a table`, "Put the grid on a <div>.");
    if (
      desktop.has("grid-template-areas") ||
      desktop.has("grid-template-rows") ||
      desktop.has("grid-template") ||
      desktop.has("grid") ||
      /column/.test(desktop.get("grid-auto-flow") ?? "")
    )
      return stop(
        "it places its cells by rows or by name",
        "Use grid-template-columns alone, and write the cells in the order they are read.",
      );
    const tracks = tracksOf(desktop.get("grid-template-columns"));
    if (typeof tracks === "string")
      return stop(tracks, "Name a number of columns, such as grid-cols-2.");
    const gaps = gapsOf(desktop);
    if (gaps.row === undefined || gaps.column === undefined)
      return stop("its gap is not a length", "Use a length in px or rem.");
    if (tracks.length <= 1) return this.column(element, leaves, gaps.row, direction);
    const spans: number[] = [];
    for (const { element: child } of leaves) {
      const style = child === undefined ? undefined : this.styles.get(child)!.desktop;
      const written = style?.get("grid-column") ?? style?.get("grid-column-start");
      const span = /^span (\d+)(?:\s*\/\s*span \1)?$/.exec(written ?? "")?.[1];
      const placed =
        [...(style?.keys() ?? [])].some((name) => /^grid-(?:row|area)/.test(name)) ||
        style?.has("grid-column-end") === true ||
        (written !== undefined && written !== "auto" && span === undefined && written !== "1 / -1");
      if (placed)
        return this.refuse(
          child!,
          "This is placed at a line of its grid, where it could cover another cell.",
          "Write the cells in the order they are read; a cell may span columns with col-span-2.",
        );
      spans.push(Math.min(written === "1 / -1" ? tracks.length : Number(span ?? 1), tracks.length));
    }
    const looped = leaves.some((leaf) => leaf.looped);
    const even = tracks.every((track) => JSON.stringify(track) === JSON.stringify(tracks[0]));
    if (
      looped
        ? !this.repeats(element, leaves) || !even || spans[0] !== 1
        : leaves.some((leaf) => !leaf.certain)
    )
      return stop(
        "where its cells land depends on the input",
        "Give a repeated element a grid of its own, with equal columns, and keep data-if inside a cell.",
      );
    const fractions = tracks.reduce(
      (sum, track) => sum + (typeof track === "object" && "fr" in track ? track.fr : 0),
      0,
    );
    const widthAt = (column: number): number | string | undefined => {
      const track = tracks[column % tracks.length]!;
      return track === "auto"
        ? undefined
        : "px" in track
          ? track.px
          : `${Math.floor((track.fr / fractions) * 10_000) / 100}%`;
    };
    let column = 0;
    const widths = spans.map((span) => {
      if (column + span > tracks.length) column = 0;
      const at = column;
      column = (column + span) % tracks.length;
      return span === 1 ? widthAt(at) : undefined;
    });
    const phoneTracks = tracksOf(phone.get("grid-template-columns"));
    const stack = typeof phoneTracks !== "string" && phoneTracks.length <= 1;
    this.rows(element, leaves, {
      columns: tracks.length,
      widths,
      spans,
      gap: gaps.column,
      rowGap: gaps.row,
      stack,
      inline,
      direction,
    });
  }

  private column(
    element: CompiledElement,
    leaves: readonly Leaf[],
    gap: number,
    direction: "ltr" | "rtl",
  ): void {
    const { desktop } = this.styles.get(element)!;
    const horizontal = desktop.get(
      desktop.get("display")?.endsWith("grid") === true ? "justify-items" : "align-items",
    );
    const end = direction === "ltr" ? "right" : "left";
    const { placed, spread } = this.cellsOf(leaves);
    const cells = placed.map((leaf): EmailLayoutCell => {
      const own =
        leaf.element === undefined
          ? undefined
          : this.styles.get(leaf.element)!.desktop.get("align-self");
      const align = (own === undefined || own === "auto" ? horizontal : own) ?? "";
      return align === "center" ? { align: "center" } : /end$/.test(align) ? { align: end } : {};
    });
    const inline = /^inline/.test(desktop.get("display") ?? "");
    if (gap === 0 && cells.every((cell) => cell.align === undefined)) {
      this.release(element, inline);
      for (const { element: child } of leaves)
        if (child !== undefined) {
          this.releaseItem(child, false);
          // A flex item is a block, whatever element it is.
          if (PHRASES.has(child.el) && leaves.length > 1 && !this.hides(child))
            this.edit(child).set.set("display", "block");
        }
      return;
    }
    this.draw(
      element,
      inline,
      leaves,
      leaves.map(() => false),
      {
        kind: "column",
        cells: spread<EmailLayoutCell>(cells, { joined: true }),
        ...(gap === 0 ? {} : { gap }),
      },
    );
    this.note(
      element,
      "fallback",
      "flex",
      "Email draws this column as a table, with a row for each gap.",
    );
  }

  private draw(
    element: CompiledElement,
    inline: boolean,
    leaves: readonly Leaf[],
    sized: readonly boolean[],
    layout: EmailLayout,
  ): void {
    this.release(element, inline);
    for (const [index, { element: child }] of leaves.entries())
      if (child !== undefined) this.releaseItem(child, sized[index] === true);
    this.layouts.set(element, layout);
  }

  /** The element with its edits written, before its layout is drawn. */
  finished(element: CompiledElement): CompiledElement {
    const edit = this.edits.get(element);
    if (edit === undefined) return element;
    const style = [
      ...[...readRaw(element.style)].filter(
        ([property]) => !edit.drop.has(property) && !edit.set.has(property),
      ),
      ...edit.set,
    ]
      .map(([property, value]) => `${property}:${value}`)
      .join(";");
    const kept =
      edit.unclass === undefined
        ? classes(element)
        : classes(element).filter((name) => {
            const rules = this.retained.get(name);
            return (
              rules === undefined ||
              !rules.every((rule) =>
                rule.declarations.every(({ property }) => edit.unclass!.test(property)),
              )
            );
          });
    const { class: _class, ...attrs } = element.attrs ?? {};
    void _class;
    const next = {
      ...attrs,
      ...edit.attrs,
      ...(kept.length === 0 ? {} : { class: kept.join(" ") }),
    };
    const { style: _style, attrs: _attrs, ...rest } = element;
    void _style;
    void _attrs;
    return {
      ...rest,
      ...(Object.keys(next).length === 0 ? {} : { attrs: next }),
      ...(style === "" ? {} : { style }),
    };
  }
}

/** Declarations as written, importance included. */
const readRaw = (style: unknown): Declarations =>
  new Map(
    [...readDeclarations(style)].map(([property, value]) => [
      property,
      typeof style === "string" &&
      new RegExp(`(?:^|;)${property.replace(/[-]/g, "\\-")}:[^;]*!important`).test(style)
        ? `${value}!important`
        : value,
    ]),
  );

const isContentCell = (element: CompiledElement): boolean =>
  element.el === "td" && classes(element).includes(PRIMITIVE_CLASSES.email);

const contentCell = (nodes: readonly CompiledNode[]): CompiledElement | undefined => {
  for (const node of nodes) {
    if (isValueNode(node) || !("el" in node)) continue;
    const found = isContentCell(node) ? node : contentCell(node.children ?? []);
    if (found !== undefined) return found;
  }
  return undefined;
};

/** Give the page around the content cell the background the content cell came out with. */
const paintPage = (root: CompiledNode, cell: CompiledElement): CompiledNode => {
  const style = readDeclarations(cell.style);
  const plain = style.get("background");
  const color =
    style.get("background-color") ??
    (plain !== undefined && /^(?:[^\s(]+|(?:rgb|hsl)a?\([^()]*\))$/.test(plain)
      ? plain
      : undefined);
  if (color === undefined) return root;
  const dark = classes(cell).filter((name) => name.startsWith(DARK_CLASS_PREFIX));
  let inside = false;
  return mapEmailPresentation([root], (node) => {
    const element = node as CompiledElement;
    if (inside || (element.el !== "body" && element.el !== "table")) return node;
    inside = element.el === "table";
    const kept = [
      ...classes(element).filter((name) => !name.startsWith(DARK_CLASS_PREFIX)),
      ...dark,
    ];
    const { class: _class, ...attrs } = element.attrs ?? {};
    void _class;
    return {
      ...element,
      attrs: {
        ...attrs,
        ...(attrs.bgcolor === undefined ? {} : { bgcolor: color }),
        ...(kept.length === 0 ? {} : { class: kept.join(" ") }),
      },
      style: [...readRaw(element.style).entries()]
        .map(
          ([property, value]) => `${property}:${property === "background-color" ? color : value}`,
        )
        .join(";"),
    };
  })[0]!;
};

/** Plan every layout of a message, and write the plan into its body and its email elements. */
export const planEmailLayout = (input: LayoutPlanning): PlannedLayout => {
  const cell = contentCell([input.styled]);
  if (cell === undefined) return { body: input.body, styled: input.styled, adaptations: [] };
  const planner = new Planner(input);
  const { styled } = input;
  const written = !isValueNode(styled) && "el" in styled ? styled.attrs?.dir : undefined;
  const direction = written === "rtl" ? "rtl" : "ltr";
  if (/\b(?:flex|grid)$/.test(readDeclarations(cell.style).get("display") ?? ""))
    input.refuse(
      cell.src,
      "layout-unsupported",
      "The page itself cannot be laid out with flex or grid in email.",
      "Move the layout to a <div> inside <body>.",
    );
  planner.visit(cell.children ?? [], direction);
  // The content cell holds the message and nothing the compiler generated, so the semantic
  // elements and the email elements follow each other one to one.
  const order: CompiledElement[] = [];
  mapEmailPresentation(cell.children ?? [], (node) => {
    order.push(node as CompiledElement);
    return node;
  });
  let at = 0;
  const semantic = (nodes: readonly CompiledNode[]): CompiledNode[] =>
    nodes.map((node): CompiledNode => {
      if (isValueNode(node)) return node;
      if ("if" in node)
        return {
          ...node,
          then: semantic(node.then),
          ...(node.else === undefined ? {} : { else: semantic(node.else) }),
        };
      if ("each" in node) return { ...node, children: semantic(node.children) };
      if (!("type" in node)) return node;
      const children = (list: readonly CompiledNode[] | undefined) =>
        list === undefined ? {} : { children: semantic(list) };
      if (node.type === "component") return { ...node, ...children(node.children) };
      const layout = planner.layouts.get(order[at++]!);
      return {
        ...node,
        ...children(node.children),
        ...(layout === undefined ? {} : { emailLayout: layout }),
      };
    });
  const draw = (nodes: readonly CompiledNode[]): CompiledNode[] =>
    nodes.map((node): CompiledNode => {
      if (isValueNode(node)) return node;
      if ("if" in node)
        return {
          ...node,
          then: draw(node.then),
          ...(node.else === undefined ? {} : { else: draw(node.else) }),
        };
      if ("each" in node) return { ...node, children: draw(node.children) };
      if (!("el" in node)) return node;
      const element = {
        ...planner.finished(node),
        ...(node.children === undefined ? {} : { children: draw(node.children) }),
      };
      const layout = planner.layouts.get(node);
      return layout === undefined ? element : drawEmailLayout(element, layout);
    });
  const [body] = semantic([input.body]);
  const [drawn] = draw([input.styled]);
  return {
    body: body!,
    styled: paintPage(drawn!, contentCell([drawn!])!),
    adaptations: planner.adaptations,
  };
};
