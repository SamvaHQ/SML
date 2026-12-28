/* oxlint-disable samva/no-hand-rolled-object-guard -- Target lowering discriminates validated JSON IR without evaluating its expressions. */
import type {
  CompiledEach,
  CompiledElement,
  CompiledNode,
  CompiledPredicate,
  CompiledValue,
} from "../compiled-template";
import { PRIMITIVE_CLASSES } from "../email/primitive-css";
import {
  isValueNode,
  type EmailButtonLayout,
  type EmailColumnLayout,
  type EmailLayout,
  type EmailLayoutCell,
  type EmailRowLayout,
} from "../ir/nodes";

// Draws the layout an author wrote with flex or grid as the presentation table every mail client
// agrees on. The compiler decides the layout once, from the resolved styles; this only builds it,
// the same way for the compiler's own cascade and for a send. The children keep their markup and
// their order, so what is read aloud, and what a stacked phone view shows, is the source order.

const EMPTY_CELL = "\u200b";

/** Whether anything precedes a cell: certainly, or when one of these conditions holds. */
type Before = true | readonly CompiledPredicate[];

const both = (left: Before, right: Before): Before =>
  left === true || right === true ? true : [...left, ...right];

const isBlank = (node: CompiledNode): boolean => typeof node === "string" && node.trim() === "";

const element = (
  el: string,
  attrs: Readonly<Record<string, CompiledValue>>,
  style: string,
  children: readonly CompiledNode[],
): CompiledElement => ({
  el,
  ...(Object.keys(attrs).length === 0 ? {} : { attrs }),
  ...(style === "" ? {} : { style }),
  children,
});

const table = (
  rows: readonly CompiledNode[],
  layout: { readonly full: boolean; readonly align?: string | undefined; readonly dir?: string },
): CompiledElement =>
  element(
    "table",
    {
      role: "presentation",
      border: 0,
      cellpadding: 0,
      cellspacing: 0,
      ...(layout.align === undefined ? {} : { align: layout.align }),
      ...(layout.full ? { width: "100%" } : {}),
      ...(layout.dir === undefined ? {} : { dir: layout.dir }),
    },
    layout.full ? "width:100%" : "",
    [element("tbody", {}, "", rows)],
  );

const measure = (width: number | string): string =>
  typeof width === "number" ? `${width}px` : width;

/** Place each child of a container, in order, wherever its conditions and loops put it. */
class Placement {
  private at = 0;
  before: Before = [];

  constructor(
    private readonly cells: readonly EmailLayoutCell[],
    private readonly draw: (
      held: readonly CompiledNode[],
      cell: EmailLayoutCell,
      before: Before,
    ) => readonly CompiledNode[],
  ) {}

  place(nodes: readonly CompiledNode[]): CompiledNode[] {
    const shown = nodes.filter((node) => !isBlank(node));
    return shown.flatMap((node, position): CompiledNode[] => {
      if (!isValueNode(node) && "if" in node) {
        const { before } = this;
        const then = this.place(node.then);
        const afterThen = this.added(before);
        this.before = before;
        const otherwise = node.else === undefined ? undefined : this.place(node.else);
        const afterElse = node.else === undefined ? [] : this.added(before);
        this.before =
          before === true || (afterThen === true && afterElse === true)
            ? true
            : [...before, ...when(node.if, afterThen), ...when({ not: node.if }, afterElse)];
        return [{ ...node, then, ...(otherwise === undefined ? {} : { else: otherwise }) }];
      }
      if (!isValueNode(node) && "each" in node) {
        const { before } = this;
        const index = node.index ?? `${node.as}__at`;
        this.before = both(before, [{ truthy: { bind: variable(index) } }]);
        const children = this.place(node.children);
        this.before = both(before, [{ truthy: lengthOf(node) }]);
        return [{ ...node, index, children }];
      }
      const cell = this.cells[Math.min(this.at++, this.cells.length - 1)] ?? {};
      if (cell.joined === true) return [];
      const beside = shown.slice(position + 1);
      const alone = beside.findIndex((_, next) => this.cells[this.at + next]?.joined !== true);
      const placed = this.draw(
        [node, ...beside.slice(0, alone < 0 ? beside.length : alone)],
        cell,
        this.before,
      );
      this.before = true;
      return [...placed];
    });
  }

  /** What was placed since `before`. */
  private added(before: Before): Before {
    return this.before === true ? true : this.before.slice(before === true ? 0 : before.length);
  }
}

const when = (test: CompiledPredicate, placed: Before): readonly CompiledPredicate[] =>
  placed === true ? [test] : placed.length === 0 ? [] : [{ and: [test, anyOf(placed)] }];

const anyOf = (tests: readonly CompiledPredicate[]): CompiledPredicate =>
  tests.length === 1 ? tests[0]! : { or: tests };

/** A loop's own name as a path reads it. */
const variable = (name: string): string => (name.startsWith("$") ? name : `$${name}`);

const lengthOf = (node: CompiledEach): CompiledValue =>
  node.where === undefined
    ? { length: node.each }
    : { count: node.each, as: node.as, where: node.where };

/** Nodes that only separate two others: they show when something came before. */
const separated = (before: Before, gap: readonly CompiledNode[]): readonly CompiledNode[] =>
  before === true
    ? gap
    : before.length === 0 || gap.length === 0
      ? []
      : [{ if: anyOf(before), then: gap }];

const spacerRow = (height: number | undefined): readonly CompiledNode[] =>
  height === undefined || height === 0
    ? []
    : [
        element("tr", {}, "", [
          element("td", { height }, `height:${height}px;font-size:1px;line-height:1px`, [
            EMPTY_CELL,
          ]),
        ]),
      ];

const gapCell = (layout: EmailRowLayout, filler = false): readonly CompiledNode[] => {
  const { gap = 0, stackGap = gap, stack } = layout;
  if (gap === 0 && (!stack || stackGap === 0)) return [];
  return [
    element(
      "td",
      { ...(stack ? { class: PRIMITIVE_CLASSES.stack } : {}), width: gap },
      `width:${gap}px;${stack && !filler ? `height:${stackGap}px;` : ""}font-size:1px;line-height:1px`,
      [EMPTY_CELL],
    ),
  ];
};

const rowCell = (
  layout: EmailRowLayout,
  cell: EmailLayoutCell,
  children: readonly CompiledNode[],
): CompiledElement => {
  const columns = (cell.span ?? 1) * (layout.gap === undefined || layout.gap === 0 ? 1 : 2);
  const span = layout.gap === undefined || layout.gap === 0 ? columns : columns - 1;
  return element(
    "td",
    {
      ...(layout.stack ? { class: PRIMITIVE_CLASSES.stack } : {}),
      ...(cell.align === undefined ? {} : { align: cell.align }),
      valign: cell.valign ?? "top",
      ...(cell.width === undefined ? {} : { width: cell.width }),
      ...(span === 1 ? {} : { colspan: span }),
      // A row that runs against the text sets its direction back for what the cell holds.
      ...(layout.reverse === undefined ? {} : { dir: layout.reverse }),
    },
    [
      ...(cell.width === undefined ? [] : [`width:${measure(cell.width)}`]),
      ...(cell.nowrap === true ? ["white-space:nowrap"] : []),
    ].join(";"),
    children,
  );
};

/** One row, or rows of a fixed number of columns. */
const rowTable = (children: readonly CompiledNode[], layout: EmailRowLayout): CompiledElement => {
  const frame = {
    full: layout.full,
    align: layout.align,
    ...(layout.reverse === undefined ? {} : { dir: layout.reverse === "rtl" ? "ltr" : "rtl" }),
  };
  const row = (nodes: readonly CompiledNode[]) => element("tr", {}, "", nodes);
  const cellsOf = (cells: readonly EmailLayoutCell[]) =>
    new Placement(cells, (held, cell, before) => [
      ...separated(before, gapCell(layout)),
      rowCell(layout, cell, held),
    ]);
  const { columns } = layout;
  if (columns === undefined) {
    const side = layout.align === "center" ? undefined : layout.align;
    const line = table([row(cellsOf(layout.cells).place(children))], {
      ...frame,
      ...(side === undefined ? {} : { align: undefined }),
    });
    // A table aligned to a side floats, and what follows would move up beside it.
    return side === undefined
      ? line
      : table([row([element("td", { align: side }, "", [line])])], { full: true });
  }
  const shown = children.filter((child) => !isBlank(child));
  const [only] = shown;
  if (shown.length === 1 && only !== undefined && !isValueNode(only) && "each" in only) {
    const slice = `${only.as}__row`;
    const index = `${only.as}__line`;
    // A last row that is not full keeps the width of its columns.
    const fillers = Array.from({ length: columns - 1 }, (_, at): CompiledNode => ({
      if: { cmp: "le", args: [{ length: { bind: variable(slice) } }, at + 1] },
      then: [...gapCell(layout, true), rowCell(layout, layout.cells[0] ?? {}, [EMPTY_CELL])],
    }));
    const rows: CompiledEach = {
      each: only.each,
      as: slice,
      index,
      chunk: columns,
      slices: true,
      children: [
        ...separated([{ truthy: { bind: variable(index) } }], spacerRow(layout.rowGap)),
        row([
          ...cellsOf(layout.cells).place([{ ...only, each: { bind: variable(slice) } }]),
          ...fillers,
        ]),
      ],
    };
    return table([rows], frame);
  }
  const rows: CompiledNode[] = [];
  let line: { readonly child: CompiledNode; readonly cell: EmailLayoutCell }[] = [];
  let taken = 0;
  const finish = (): void => {
    if (line.length === 0) return;
    if (rows.length > 0) rows.push(...spacerRow(layout.rowGap));
    const placed = line.flatMap(({ child, cell }, at) => [
      ...(at === 0 ? [] : gapCell(layout)),
      rowCell(layout, cell, [child]),
    ]);
    for (; taken < columns; taken++)
      placed.push(
        ...gapCell(layout, true),
        rowCell(layout, layout.cells[taken] ?? {}, [EMPTY_CELL]),
      );
    rows.push(row(placed));
    line = [];
    taken = 0;
  };
  for (const [at, child] of shown.entries()) {
    const cell = layout.cells[at] ?? {};
    if (taken + (cell.span ?? 1) > columns) finish();
    line.push({ child, cell });
    taken += cell.span ?? 1;
  }
  finish();
  return table(rows, frame);
};

const columnTable = (
  children: readonly CompiledNode[],
  layout: EmailColumnLayout,
): CompiledElement =>
  table(
    new Placement(layout.cells, (held, cell, before) => [
      ...separated(before, spacerRow(layout.gap)),
      element("tr", {}, "", [
        element("td", cell.align === undefined ? {} : { align: cell.align }, "", held),
      ]),
    ]).place(children),
    { full: true },
  );

/** Outlook drops the padding of a link, so it draws the same space with letters it can size. */
const buttonContent = (
  children: readonly CompiledNode[],
  { paddingX, paddingY }: EmailButtonLayout,
): readonly CompiledNode[] => {
  const wide = Math.round((paddingX / 16) * 100);
  const raise = Math.round(paddingY * 0.75 * 100) / 100;
  return [
    {
      raw: [
        `<!--[if mso]><i style="mso-font-width:${wide}%;mso-text-raise:${raise * 2}pt" hidden>&emsp;</i><![endif]-->`,
      ],
      text: "",
    },
    element("span", {}, `mso-text-raise:${raise}pt`, children),
    {
      raw: [`<!--[if mso]><i style="mso-font-width:${wide}%" hidden>&emsp;&#8203;</i><![endif]-->`],
      text: "",
    },
  ];
};

/** Draw one element's layout around the children it already holds. */
export const drawEmailLayout = (
  { children = [], ...node }: CompiledElement,
  layout: EmailLayout,
): CompiledElement => {
  switch (layout.kind) {
    case "row":
      return { ...node, children: [rowTable(children, layout)] };
    case "column":
      return { ...node, children: [columnTable(children, layout)] };
    case "button":
      return { ...node, children: buttonContent(children, layout) };
  }
};
