import { applySourceReplacements, type SourceRange, type SourceReplacement } from "../source-edit";
import { attributeOf, lineIndent, newlineOf } from "./edit";
import { blankNode, elementsOf, parseHtml, type HtmlElement } from "./parse";
import {
  arrangedCell,
  arrangedRow,
  cellClasses,
  classesOf,
  COLUMN_LIMITS,
  columnClasses,
  columnsIn,
  isMeasured,
  shownClasses,
  shownOn,
  STYLE_LIMITS,
  styledClasses,
  styleOf,
  type ColumnLayout,
  type DesignScope,
  type ShownOn,
  type StyleChange,
  type StyleField,
} from "./part-style";
import { insertBeside, moveBeside, reindented, sectionAround, wayTo, wholeLines } from "./section";
import { sourceChanges } from "./source-changes";
import {
  classAttribute,
  contentChanges,
  isCurrentTarget,
  messageEnd,
  readContent,
  type ContentChange,
  type DesignTarget,
} from "./structure";
import { sealedAround } from "./wrapper";

// A design is a list of changes that each say what they mean: move this part, put these two side by
// side, give this one less room on a phone. Planning turns the whole list into exact replacements
// of the source it was chosen from, or refuses all of it. Nothing is written here.

/** One change. It is plain JSON, and every target names the source the plan is made from. */
export type DesignOperation =
  | {
      readonly op: "style";
      readonly target: DesignTarget;
      readonly scope?: DesignScope | undefined;
      readonly set: StyleChange;
      /** The project's own CSS styles this part too, so the change has to outrank it. */
      readonly force?: true | undefined;
      /** Leave every field the part sets itself, so a preset never undoes what somebody chose. */
      readonly unset?: true | undefined;
    }
  | { readonly op: "show"; readonly target: DesignTarget; readonly on: ShownOn }
  | {
      readonly op: "move";
      readonly target: DesignTarget;
      readonly beside: DesignTarget;
      readonly side: "before" | "after";
    }
  | {
      readonly op: "insert";
      readonly file: string;
      readonly markup: string;
      /** Beside a part, or `message`: at the end of it, which is where an empty one starts. */
      readonly at: { readonly beside: DesignTarget; readonly side: "before" | "after" } | "message";
    }
  | { readonly op: "remove"; readonly target: DesignTarget }
  | { readonly op: "duplicate"; readonly target: DesignTarget }
  /** Put neighbouring parts in one box. */
  | {
      readonly op: "group";
      readonly targets: readonly DesignTarget[];
      readonly set?: StyleChange | undefined;
    }
  /** Put two parts side by side, the left one first. */
  | ({
      readonly op: "columns";
      readonly targets: readonly [DesignTarget, DesignTarget];
    } & Partial<ColumnLayout>)
  /** Change how two columns share the page. */
  | ({ readonly op: "arrange"; readonly target: DesignTarget } & Partial<ColumnLayout>)
  /** Take a box or two columns away and keep what they hold. */
  | { readonly op: "ungroup"; readonly target: DesignTarget }
  | {
      readonly op: "edit";
      readonly file: string;
      readonly replacements: readonly SourceReplacement[];
    };

export interface DesignEdit {
  readonly file: string;
  readonly replacements: readonly SourceReplacement[];
}
/** A part an operation changed, where it stands in the result. */
export interface DesignTouched extends SourceRange {
  readonly operation: number;
  readonly file: string;
  /** It shows once for each row of a list, and the change shows in all of them. */
  readonly repeats?: true | undefined;
}

export type DesignRefusal = {
  readonly ok: false;
  /**
   * `stale`: a target changed since it was chosen. `unsupported`: this part does not take the
   * change. `repeats`: the change would show in every row of a list, and the target does not say
   * that all of them are meant. `content`: it would change what a protected message says. `invalid`: the message would
   * not compile.
   */
  readonly kind: "stale" | "unsupported" | "repeats" | "content" | "invalid";
  /** The change that was refused, counted from 0. */
  readonly operation?: number | undefined;
  readonly target?: DesignTarget | undefined;
  readonly reason: string;
};

export type DesignPlan =
  | {
      readonly ok: true;
      readonly edits: readonly DesignEdit[];
      readonly touched: readonly DesignTouched[];
      /** Changes that were so already. */
      readonly skipped: readonly { readonly operation: number; readonly reason: string }[];
      /** What the message says now and did not before, or no longer does. */
      readonly content: readonly ContentChange[];
    }
  | DesignRefusal;

export interface DesignRequest {
  /** The project's text files. Without a component's file, a call of it cannot be checked. */
  readonly files: Readonly<Record<string, string>>;
  readonly entry: string;
  readonly operations: readonly DesignOperation[];
  /** Refuse a design that changes what the message says. */
  readonly protect?: boolean | undefined;
}

type Kind = DesignRefusal["kind"];
interface Refused {
  readonly refused: Kind;
  readonly reason: string;
  readonly target?: DesignTarget | undefined;
}
/** A piece of the file written anew. `carries` says which old elements its text holds again. */
interface Rewrite extends SourceRange {
  readonly after: string;
  readonly carries?: readonly {
    readonly from: SourceRange;
    readonly at: number;
    readonly text: string;
  }[];
}
interface Change {
  readonly rewrites: readonly Rewrite[];
  /** What the change is about, in the file as it was. */
  readonly about: SourceRange;
}
type Outcome = Change | Refused | { readonly same: string };

const refuse = (reason: string, target?: DesignTarget, refused: Kind = "unsupported"): Refused => ({
  refused,
  reason,
  target,
});

const SPACE = /\s/;
/**
 * Where an offset of an element lands once the element is indented anew. Only space between lines
 * changes, so the same characters that show come before it.
 */
const carried = (before: string, after: string, offset: number): number => {
  if (before === after) return offset;
  let seen = 0;
  for (let at = 0; at < offset; at += 1) if (!SPACE.test(before[at]!)) seen += 1;
  if (offset === before.length) return after.length;
  let at = 0;
  for (; at < after.length; at += 1) {
    if (SPACE.test(after[at]!)) continue;
    if (seen === 0) return at;
    seen -= 1;
  }
  return at;
};

/** One file while a list of changes goes through it, with every target carried along. */
class DesignFile {
  readonly original: string;
  text: string;
  private readonly places = new Map<string, { start: number; end: number }>();

  constructor(
    readonly file: string,
    source: string,
  ) {
    this.original = source;
    this.text = source;
  }

  private static key({ start, end }: SourceRange): string {
    return `${start}:${end}`;
  }

  follow(target: SourceRange, key = DesignFile.key(target)): void {
    this.places.set(key, { start: target.start, end: target.end });
  }

  /** Where the part an operation changed stands now. */
  changed(key: string): SourceRange {
    return this.places.get(key)!;
  }

  /** Where a range of the original stands now. */
  place(target: SourceRange): SourceRange {
    return this.places.get(DesignFile.key(target)) ?? target;
  }

  element(target: SourceRange): HtmlElement | undefined {
    const { start, end } = this.place(target);
    return elementsOf(parseHtml(this.file, this.text).children).find(
      (element) => element.start === start && element.end === end,
    );
  }

  /** Write a change, and say where the part it is about stands then. */
  rewrite({ rewrites, about }: Change): SourceRange {
    const sorted = [...rewrites].toSorted((a, b) => a.start - b.start || a.end - b.end);
    const old = this.text;
    let next = "";
    let cursor = 0;
    const written = sorted.map((item) => {
      next += old.slice(cursor, item.start);
      const at = next.length;
      next += item.after;
      cursor = item.end;
      return at;
    });
    next += old.slice(cursor);
    const shifted = (offset: number, edge: "start" | "end"): number => {
      let by = 0;
      for (const item of sorted) {
        const past =
          item.start === item.end
            ? edge === "start"
              ? item.start <= offset
              : item.start < offset
            : item.end <= offset;
        if (past) by += item.after.length - (item.end - item.start);
      }
      return offset + by;
    };
    for (const [key, place] of this.places) {
      const found = sorted.flatMap((item, index) =>
        (item.carries ?? []).flatMap((carry) => {
          if (place.start < carry.from.start || place.end > carry.from.end) return [];
          const text = old.slice(carry.from.start, carry.from.end);
          const base = written[index]! + carry.at;
          return [
            {
              start: base + carried(text, carry.text, place.start - carry.from.start),
              end: base + carried(text, carry.text, place.end - carry.from.start),
            },
          ];
        }),
      )[0];
      this.places.set(
        key,
        found ?? { start: shifted(place.start, "start"), end: shifted(place.end, "end") },
      );
    }
    this.text = next;
    const whole = sorted.findIndex(({ start, end }) => start <= about.start && about.end <= end);
    if (whole < 0) return { start: shifted(about.start, "start"), end: shifted(about.end, "end") };
    const { after } = sorted[whole]!;
    const start = written[whole]! + (after.length - after.trimStart().length);
    return { start, end: Math.max(start, written[whole]! + after.trimEnd().length) };
  }
}

/** The loops and conditions an element stands in. What they name is only known inside them. */
const scopeOf = (file: DesignFile, range: SourceRange): string =>
  (wayTo(parseHtml(file.file, file.text).children, range.start) ?? [])
    .filter((element) => element.start < range.start)
    .filter(
      (element) =>
        attributeOf(element, "data-each") !== undefined ||
        attributeOf(element, "data-if") !== undefined,
    )
    .map(({ start }) => start)
    .join(",");

/** Whether an element's source shows once for each row of a list. */
const repeated = (file: DesignFile, range: SourceRange, whole = false): boolean =>
  (wayTo(parseHtml(file.file, file.text).children, range.start) ?? []).some(
    (element) =>
      attributeOf(element, "data-each") !== undefined &&
      // The list as a whole moves once, whatever it holds.
      !(whole && element.start === range.start),
  );

const OUTSIDE =
  "One of these repeats or only shows sometimes, and the other does not. What it reads means nothing outside.";

const isSection = (file: DesignFile, range: SourceRange): boolean => {
  const found = sectionAround(file.text, file.file, range);
  if (found?.start === range.start && found.end === range.end) return true;
  const element = file.element(range);
  return element !== undefined && columnsIn(element) !== undefined;
};

/** Replace, add or take away an element's class list. */
const withClasses = (
  file: DesignFile,
  element: HtmlElement,
  classes: readonly string[],
): readonly Rewrite[] => {
  const attribute = attributeOf(element, "class");
  const at = element.start + 1 + element.tag.length;
  if (attribute === undefined)
    return classes.length === 0 ? [] : [{ start: at, end: at, after: classAttribute(classes) }];
  if (classes.length === 0) {
    const lead = /\s*$/.exec(file.text.slice(0, attribute.start))![0].length;
    return [{ start: attribute.start - lead, end: attribute.end, after: "" }];
  }
  return [{ start: attribute.start, end: attribute.end, after: classAttribute(classes).trim() }];
};

const sameList = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((name, at) => name === right[at]);

/** Why a value cannot be set. */
const outOfRange = (set: StyleChange): string | undefined => {
  const field = (Object.keys(set) as StyleField[]).find((name) => {
    const value = set[name];
    if (!isMeasured(name) || value === null || value === undefined) return false;
    const { min, max } = STYLE_LIMITS[name];
    return typeof value !== "number" || !Number.isFinite(value) || value < min || value > max;
  });
  if (field === undefined || !isMeasured(field)) return undefined;
  const { min, max } = STYLE_LIMITS[field];
  return `\`${field}\` takes a number from ${min} to ${max}.`;
};

const classesFor = (element: HtmlElement, target: DesignTarget): readonly string[] | Refused => {
  if (element.tag.includes("-"))
    return refuse(
      `<${element.tag}> is a component, so its styles are written in components/${element.tag}.html.`,
      target,
    );
  return (
    classesOf(element) ??
    refuse("This part's class list reads the input, so it is changed in Source.", target)
  );
};

const isRefused = (value: readonly string[] | Refused): value is Refused => "refused" in value;

const layoutProblem = (layout: Partial<ColumnLayout>): string | undefined => {
  const { ratio, gap } = COLUMN_LIMITS;
  if (layout.ratio !== undefined && !(layout.ratio >= ratio.min && layout.ratio <= ratio.max))
    return `The left column takes ${ratio.min} to ${ratio.max} percent.`;
  return layout.gap !== undefined && !(layout.gap >= gap.min && layout.gap <= gap.max)
    ? `The space between columns is ${gap.min} to ${gap.max} pixels.`
    : undefined;
};

/** Builds one replacement out of new markup and elements that stay as they are. */
class Markup {
  text = "";
  readonly carries: { from: SourceRange; at: number; text: string }[] = [];

  constructor(
    private readonly file: DesignFile,
    private readonly indent: string,
  ) {}

  write(text: string): this {
    this.text += text;
    return this;
  }

  line(depth: number): this {
    return this.write(`${newlineOf(this.file.text)}${this.indent}${"  ".repeat(depth)}`);
  }

  carry(from: SourceRange, depth: number): this {
    const source = this.file.text;
    const text = reindented(
      source.slice(from.start, from.end),
      lineIndent(source, from.start),
      `${this.indent}${"  ".repeat(depth)}`,
      newlineOf(source),
    );
    this.carries.push({ from, at: this.text.length, text });
    return this.write(text);
  }
}

/** A move or an insertion that names the element it puts back. */
const moved = (
  source: string,
  from: SourceRange,
  edits: readonly SourceReplacement[],
): readonly Rewrite[] =>
  edits.map((edit) => {
    if (edit.after === "") return edit;
    const at = edit.after.search(/\S/);
    return { ...edit, carries: [{ from, at, text: edit.after.slice(at).trimEnd() }] };
  });

const DEFAULT_COLUMNS: ColumnLayout = { ratio: 50, phone: "stack", gap: 24 };

/** The shares of two columns in the order they are written. A reversed row is read right to left. */
const shares = ({ ratio, phone }: ColumnLayout): readonly [number, number] =>
  phone === "reverse" ? [100 - ratio, ratio] : [ratio, 100 - ratio];

const columns = (
  file: DesignFile,
  operation: Extract<DesignOperation, { op: "columns" }>,
): Outcome => {
  const problem = layoutProblem(operation);
  if (problem !== undefined) return refuse(problem);
  const layout: ColumnLayout = {
    ratio: operation.ratio ?? DEFAULT_COLUMNS.ratio,
    phone: operation.phone ?? DEFAULT_COLUMNS.phone,
    gap: operation.gap ?? DEFAULT_COLUMNS.gap,
  };
  const [left, right] = operation.targets;
  const [leftNow, rightNow] = [file.place(left), file.place(right)];
  if (leftNow.start < rightNow.end && rightNow.start < leftNow.end)
    return refuse("Two columns need two different parts.", right);
  if (scopeOf(file, leftNow) !== scopeOf(file, rightNow)) return refuse(OUTSIDE, right);
  for (const target of operation.targets)
    if (attributeOf(file.element(target)!, "data-each") !== undefined)
      return refuse("A part that repeats cannot be one column of two.", target);
  const source = file.text;
  const first = leftNow.start < rightNow.start ? leftNow : rightNow;
  const other = first === leftNow ? rightNow : leftNow;
  const written = layout.phone === "reverse" ? [rightNow, leftNow] : [leftNow, rightNow];
  const built = new Markup(file, lineIndent(source, first.start));
  built.write(`<div${classAttribute(["my-6", ...columnClasses(layout)])}>`);
  for (const [at, held] of written.entries())
    built
      .line(1)
      .write(`<div${classAttribute(cellClasses(shares(layout)[at]!, layout))}>`)
      .line(2)
      .carry(held, 2)
      .line(1)
      .write("</div>");
  built.line(0).write("</div>");
  return {
    rewrites: [
      { ...first, after: built.text, carries: built.carries },
      { ...wholeLines(source, other), after: "" },
    ],
    about: first,
  };
};

const arrange = (
  file: DesignFile,
  operation: Extract<DesignOperation, { op: "arrange" }>,
): Outcome => {
  const problem = layoutProblem(operation);
  if (problem !== undefined) return refuse(problem, operation.target);
  const row = file.element(operation.target)!;
  const found = columnsIn(row);
  const rowClasses = classesOf(row);
  if (found === undefined || rowClasses === undefined)
    return refuse(
      "These are not two columns this can arrange. Change them in Source.",
      operation.target,
    );
  const layout: ColumnLayout = {
    ratio: operation.ratio ?? found.layout.ratio,
    phone: operation.phone ?? found.layout.phone,
    gap: operation.gap ?? found.layout.gap,
  };
  const turned = (layout.phone === "reverse") !== (found.layout.phone === "reverse");
  const [first, second] = found.cells as [HtmlElement, HtmlElement];
  const source = file.text;
  // What a phone shows first is written first, so a screen reader meets it in the same order.
  const written = turned ? [second, first] : [first, second];
  const rewrites = [
    ...withClasses(file, row, arrangedRow(rowClasses, layout)),
    ...[first, second].map((slot, at): Rewrite => {
      const held = written[at]!;
      const open = source.slice(held.start, held.openEnd);
      const attribute = attributeOf(held, "class")!;
      const head = `${open.slice(0, attribute.start - held.start)}${classAttribute(
        arrangedCell(classesOf(held) ?? [], shares(layout)[at]!, layout),
      ).trim()}${open.slice(attribute.end - held.start)}`;
      return {
        start: slot.start,
        end: slot.end,
        after: `${head}${source.slice(held.openEnd, held.end)}`,
        carries: [
          {
            from: { start: held.openEnd, end: held.end },
            at: head.length,
            text: source.slice(held.openEnd, held.end),
          },
        ],
      };
    }),
  ];
  const same = rewrites.every(({ start, end, after }) => source.slice(start, end) === after);
  return same ? { same: "The columns are arranged this way already." } : { rewrites, about: row };
};

const group = (file: DesignFile, operation: Extract<DesignOperation, { op: "group" }>): Outcome => {
  const problem = operation.set === undefined ? undefined : outOfRange(operation.set);
  if (problem !== undefined) return refuse(problem);
  const held = operation.targets.map((target) => file.place(target));
  const [first] = held;
  const last = held.at(-1);
  if (first === undefined || last === undefined) return refuse("A box needs a part to hold.");
  const source = file.text;
  const apart = held.findIndex(
    (range, at) =>
      at > 0 &&
      (held[at - 1]!.end > range.start ||
        source.slice(held[at - 1]!.end, range.start).trim() !== ""),
  );
  if (apart > 0)
    return refuse("Only parts that follow each other go in one box.", operation.targets[apart]);
  const built = new Markup(file, lineIndent(source, first.start));
  built.write(`<div${classAttribute(styledClasses(["my-6"], "base", operation.set ?? {}))}>`);
  for (const range of held) built.line(1).carry(range, 1);
  built.line(0).write("</div>");
  const whole = { start: first.start, end: last.end };
  return { rewrites: [{ ...whole, after: built.text, carries: built.carries }], about: whole };
};

const ungroup = (file: DesignFile, target: DesignTarget): Outcome => {
  const box = file.element(target)!;
  const cells = columnsIn(box)?.cells;
  if (
    box.tag !== "div" ||
    attributeOf(box, "data-each") !== undefined ||
    attributeOf(box, "data-if") !== undefined
  )
    return refuse("This is no box that can be taken away.", target);
  const nodes = (cells ?? [box]).flatMap(({ children }) => children);
  const held = nodes.filter((node): node is HtmlElement => node.kind === "element");
  const loose = nodes.some(
    (node) => node.kind === "text" && file.text.slice(node.start, node.end).trim() !== "",
  );
  if (loose || held.length === 0)
    return refuse("This box holds words of its own, which would be left without it.", target);
  const built = new Markup(file, lineIndent(file.text, box.start));
  for (const [at, element] of held.entries()) {
    if (at > 0) built.line(0);
    built.carry(element, 0);
  }
  return {
    rewrites: [{ start: box.start, end: box.end, after: built.text, carries: built.carries }],
    about: box,
  };
};

const style = (
  file: DesignFile,
  { target, scope = "base", set, force, unset }: Extract<DesignOperation, { op: "style" }>,
): Outcome => {
  const problem = outOfRange(set);
  if (problem !== undefined) return refuse(problem, target);
  const element = file.element(target)!;
  const classes = classesFor(element, target);
  if (isRefused(classes)) return classes;
  if (
    set.surface === "solid" &&
    elementsOf(element.children).some((inner) => classesOf(inner)?.includes("bg-primary"))
  )
    return refuse("It holds a button of the same color, which would not show on it.", target);
  const now = styleOf(classes, scope);
  const wanted = Object.fromEntries(
    (Object.keys(set) as StyleField[])
      .filter((field) => unset !== true || now[field] === undefined)
      .filter((field) => force === true || set[field] === null || set[field] !== now[field])
      .map((field) => [field, set[field]]),
  );
  const next = styledClasses(classes, scope, wanted, force);
  return sameList(classes, next)
    ? { same: "It looks this way already." }
    : { rewrites: withClasses(file, element, next), about: element };
};

/** A row whose other column holds nothing any more is no row: what is left takes the whole page. */
const closeColumns = (file: DesignFile): void => {
  for (;;) {
    const row = elementsOf(parseHtml(file.file, file.text).children).find((element) => {
      const cells = columnsIn(element)?.cells ?? [];
      return cells.filter(({ children }) => children.every(blankNode)).length === 1;
    });
    if (row === undefined) return;
    const cell = columnsIn(row)!.cells.find(({ children }) => !children.every(blankNode))!;
    const built = new Markup(file, lineIndent(file.text, row.start));
    const held = cell.children.filter((node) => node.kind === "element");
    for (const [at, element] of held.entries()) {
      if (at > 0) built.line(0);
      built.carry(element, 0);
    }
    const whole = { start: row.start, end: row.end };
    file.rewrite({
      rewrites: [{ ...whole, after: built.text, carries: built.carries }],
      about: whole,
    });
  }
};

const perform = (
  file: DesignFile,
  operation: DesignOperation,
  files: DesignRequest["files"],
): Outcome => {
  const source = file.text;
  switch (operation.op) {
    case "style":
      return style(file, operation);
    case "show": {
      const element = file.element(operation.target)!;
      const classes = classesFor(element, operation.target);
      if (isRefused(classes)) return classes;
      if (shownOn(classes) === operation.on) return { same: "It shows there already." };
      const next = shownClasses(classes, element.tag, operation.on);
      return { rewrites: withClasses(file, element, next), about: element };
    }
    case "move": {
      const from = file.place(operation.target);
      const beside = file.place(operation.beside);
      if (scopeOf(file, from) !== scopeOf(file, beside)) return refuse(OUTSIDE, operation.target);
      const edits = moveBeside(source, from, beside, operation.side);
      if (edits === null) return refuse("A part cannot go inside itself.", operation.target);
      return edits.length === 0
        ? { same: "It stands there already." }
        : { rewrites: moved(source, from, edits), about: from };
    }
    case "insert": {
      const markup = operation.markup.trim();
      if (markup === "") return refuse("There is nothing to add.");
      if (operation.at !== "message") {
        const beside = file.place(operation.at.beside);
        const [edit] = insertBeside(source, beside, operation.at.side, markup);
        return { rewrites: [edit!], about: { start: edit!.start, end: edit!.start } };
      }
      const end = messageEnd(source, operation.file, files);
      if (end === undefined) return refuse("This file is changed in Source until it is repaired.");
      const line = newlineOf(source);
      const indent = end.inside === undefined ? "" : lineIndent(source, end.inside.start);
      const deeper =
        end.inside === undefined || /^(?:html|body)$/.test(end.inside.tag) ? indent : `${indent}  `;
      const text = reindented(markup, "", deeper, line);
      const tail = /[ \t]*$/.exec(source.slice(0, end.at))![0].length;
      const at = end.inside === undefined ? end.at : end.at - tail;
      const fresh = at === 0 || source[at - 1] === "\n";
      const after = `${fresh ? "" : line}${deeper}${text}${line}${end.inside === undefined ? "" : indent}`;
      return { rewrites: [{ start: at, end: end.at, after }], about: { start: at, end: at } };
    }
    case "remove": {
      const range = file.place(operation.target);
      return { rewrites: [{ ...wholeLines(source, range), after: "" }], about: range };
    }
    case "duplicate": {
      const range = file.place(operation.target);
      const [edit] = insertBeside(
        source,
        range,
        "after",
        reindented(
          source.slice(range.start, range.end),
          lineIndent(source, range.start),
          "",
          newlineOf(source),
        ),
      );
      return { rewrites: [edit!], about: { start: range.end, end: range.end } };
    }
    case "group":
      return group(file, operation);
    case "columns":
      return columns(file, operation);
    case "arrange":
      return arrange(file, operation);
    case "ungroup":
      return ungroup(file, operation.target);
    case "edit":
      return operation.replacements.length === 0
        ? { same: "There is nothing to change." }
        : {
            rewrites: operation.replacements.map(({ start, end, after }) => ({
              start,
              end,
              after,
            })),
            about: {
              start: Math.min(...operation.replacements.map(({ start }) => start)),
              end: Math.max(...operation.replacements.map(({ end }) => end)),
            },
          };
  }
};

const targetsOf = (operation: DesignOperation): readonly DesignTarget[] => {
  switch (operation.op) {
    case "group":
    case "columns":
      return operation.targets;
    case "move":
      return [operation.target, operation.beside];
    case "insert":
      return operation.at === "message" ? [] : [operation.at.beside];
    case "edit":
      return [];
    default:
      return [operation.target];
  }
};

const fileOf = (operation: DesignOperation): string =>
  operation.op === "insert" || operation.op === "edit"
    ? operation.file
    : targetsOf(operation)[0]!.file;

/** Operations that take a whole part of the message rather than any element. */
const WHOLE: ReadonlySet<DesignOperation["op"]> = new Set([
  "move",
  "remove",
  "duplicate",
  "group",
  "columns",
]);

const CHANGED = "This part changed since it was chosen.";

/** Turn a list of changes into exact replacements of the files it was chosen from, or refuse it. */
export const planDesign = ({ files, entry, operations, protect }: DesignRequest): DesignPlan => {
  const open = new Map<string, DesignFile>();
  const reject = ({ refused, reason, target }: Refused, operation?: number): DesignRefusal => ({
    ok: false,
    kind: refused,
    operation,
    target,
    reason,
  });
  // Every target is checked against the same source before anything moves.
  for (const [at, operation] of operations.entries()) {
    const targets = targetsOf(operation);
    if ((operation.op === "group" || operation.op === "columns") && targets.length === 0)
      return reject(refuse("It names no part."), at);
    const path = fileOf(operation);
    const source = files[path];
    if (source === undefined || !path.endsWith(".html"))
      return reject(refuse(`${path} is not an HTML file of this message.`), at);
    if (targets.some(({ file }) => file !== path))
      return reject(refuse("These parts are written in different files."), at);
    const file = open.get(path) ?? new DesignFile(path, source);
    open.set(path, file);
    if (parseHtml(path, source).damage.length > 0)
      return reject(refuse(`${path} is changed in Source until it is repaired.`), at);
    for (const target of targets) {
      if (!isCurrentTarget(source, target) || file.element(target) === undefined)
        return reject(refuse(CHANGED, target, "stale"), at);
      const sealed = sealedAround(
        wayTo(parseHtml(path, source).children, target.start) ?? [],
        files,
      );
      if (sealed !== undefined) return reject(refuse(sealed, target), at);
      if (WHOLE.has(operation.op) && !isSection(file, target))
        return reject(
          refuse("This is a piece of a larger part, which moves as a whole.", target),
          at,
        );
      if (target.rows !== "all" && repeated(file, target, WHOLE.has(operation.op)))
        return reject(
          refuse(
            "This part shows once for each row of a list, so the change would show in every row.",
            target,
            "repeats",
          ),
          at,
        );
      file.follow(target);
    }
    if (operation.op === "edit")
      for (const edit of operation.replacements) {
        if (source.slice(edit.start, edit.end) !== edit.before)
          return reject({ refused: "stale", reason: CHANGED }, at);
        file.follow(edit);
      }
  }

  const skipped: { operation: number; reason: string }[] = [];
  const changed: { operation: number; file: DesignFile; key: string }[] = [];
  for (const [at, operation] of operations.entries()) {
    const file = open.get(fileOf(operation))!;
    const missing = targetsOf(operation).find((target) => file.element(target) === undefined);
    if (missing !== undefined)
      return reject(refuse("An earlier change of this design took this part away.", missing), at);
    const given: DesignOperation =
      operation.op === "edit"
        ? {
            ...operation,
            replacements: operation.replacements.map((edit) => ({ ...edit, ...file.place(edit) })),
          }
        : operation;
    const outcome = perform(file, given, files);
    if ("refused" in outcome) return reject(outcome, at);
    if ("same" in outcome) {
      skipped.push({ operation: at, reason: outcome.same });
      continue;
    }
    const now = file.rewrite(outcome);
    const key = `change ${at}`;
    file.follow(operation.op === "move" ? file.place(operation.target) : now, key);
    changed.push({ operation: at, file, key });
    if (WHOLE.has(operation.op)) closeColumns(file);
  }

  const results = new Map([...open].map(([path, file]) => [path, file.text]));
  const next = { ...files, ...Object.fromEntries(results) };
  const edits: DesignEdit[] = [];
  for (const [path, file] of open) {
    if (file.text === file.original) continue;
    const replacements = sourceChanges(file.original, file.text);
    const checked = applySourceReplacements(file.original, replacements, {
      profile: { entry, file: path, files: next },
    });
    if (!checked.ok) return reject({ refused: "invalid", reason: checked.reason });
    edits.push({ file: path, replacements });
  }
  const content = [...open].flatMap(([path, file]) =>
    contentChanges(readContent(file.original, path), readContent(file.text, path)),
  );
  if (protect === true && content.length > 0) {
    const { change, part } = content[0]!;
    return reject({
      refused: "content",
      reason: `This changes what the message says: “${part.value}” would be ${change}.`,
    });
  }
  return {
    ok: true,
    edits,
    touched: changed.map(({ operation, file, key }) => {
      const range = file.changed(key);
      return {
        operation,
        file: file.file,
        ...range,
        ...(repeated(file, range) ? { repeats: true as const } : {}),
      };
    }),
    skipped,
    content,
  };
};
