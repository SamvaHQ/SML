/* oxlint-disable samva/no-hand-rolled-object-guard -- Target lowering discriminates validated JSON IR without evaluating its expressions. */
import type {
  CompiledEach,
  CompiledElement,
  CompiledNode,
  CompiledPredicate,
  CompiledValue,
  StyleDeclarations,
} from "../compiled-template";
import { PRIMITIVE_CLASSES } from "../email/primitive-css";
import {
  isValueNode,
  type EmailButtonLayout,
  type EmailColumnLayout,
  type EmailLayout,
  type EmailLayoutCell,
  type EmailLayoutFrame,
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

interface TableFrame {
  readonly width?: number | string | undefined;
  readonly align?: string | undefined;
  readonly dir?: string | undefined;
  /** On a phone the table is a plain box, so what it holds can take the width of the screen. */
  readonly stack?: boolean | undefined;
}

const stacks = (stack: boolean | undefined): Readonly<Record<string, string>> =>
  stack === true ? { class: PRIMITIVE_CLASSES.stack } : {};

const table = (
  rows: readonly CompiledNode[],
  { width, align, dir, stack }: TableFrame,
): CompiledElement =>
  element(
    "table",
    {
      ...stacks(stack),
      role: "presentation",
      border: 0,
      cellpadding: 0,
      cellspacing: 0,
      ...(align === undefined ? {} : { align }),
      ...(width === undefined ? {} : { width }),
      ...(dir === undefined ? {} : { dir }),
    },
    width === undefined ? "" : `width:${measure(width)}`,
    [element("tbody", stacks(stack), "", rows)],
  );

const tableRow = (cells: readonly CompiledNode[], stack = false): CompiledElement =>
  element("tr", stacks(stack), "", cells);

/** Hold a layout in one cell that is as tall as its container, or that puts it at a side. */
const framed = (
  layout: CompiledElement,
  frame: EmailLayoutFrame | undefined,
  align?: string,
): CompiledElement =>
  table(
    [
      tableRow([
        element(
          "td",
          {
            ...(align === undefined ? {} : { align }),
            ...(frame === undefined ? {} : { valign: frame.valign, height: frame.height }),
          },
          frame === undefined ? "" : `height:${frame.height}px`,
          [layout],
        ),
      ]),
    ],
    { width: "100%" },
  );

/** Stand what a cell holds in a box of its own, which the cell puts at a side. */
const boxed = (
  { box }: EmailLayoutCell,
  children: readonly CompiledNode[],
): readonly CompiledNode[] =>
  box === undefined
    ? children
    : [
        table(
          [
            tableRow([
              element("td", box.align === undefined ? {} : { align: box.align }, "", children),
            ]),
          ],
          { width: box.width },
        ),
      ];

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

const TINY = "font-size:1px;line-height:1px";

const spacerRow = (height: number | undefined): readonly CompiledNode[] =>
  height === undefined || height === 0
    ? []
    : [tableRow([element("td", { height }, `height:${height}px;${TINY}`, [EMPTY_CELL])])];

// A table hands out percentages before pixels, so a width in pixels is also the least a cell takes.
const gapCell = (layout: EmailRowLayout, filler = false): readonly CompiledNode[] => {
  const { gap = 0, stackGap = gap, stack } = layout;
  if (gap === 0 && (!stack || stackGap === 0)) return [];
  return [
    element(
      "td",
      { ...stacks(stack), width: gap },
      [
        `width:${gap}px`,
        ...(gap === 0 ? [] : [`min-width:${gap}px`]),
        ...(stack && !filler ? [`height:${stackGap}px`] : []),
        TINY,
      ].join(";"),
      [EMPTY_CELL],
    ),
  ];
};

// Cells without a width share what the others leave, and empty ones share it equally.
const freeCell = ({ stack }: EmailRowLayout): CompiledElement =>
  element("td", stacks(stack), stack ? "font-size:0;line-height:0" : TINY, [EMPTY_CELL]);

/** Text color stays with the text. Bound backgrounds and borders fill the entire cell. */
export const paintsCell = ([property]: StyleDeclarations[number]): boolean => property !== "color";

/** What a cell shows of the child it holds: the color and the border a whole cell can fill. */
export interface CellPaint {
  readonly style?: string;
  readonly styleBindings?: CompiledElement["styleBindings"];
  readonly styleSource?: CompiledElement["src"];
  readonly class?: string | undefined;
}
type Paint = (held: CompiledNode) => CellPaint | undefined;

const rowCell = (
  layout: EmailRowLayout,
  cell: EmailLayoutCell,
  children: readonly CompiledNode[],
  paint: CellPaint | undefined,
): CompiledElement => {
  // A cell that covers several columns covers the gaps between them.
  const covered = layout.apart === true ? 1 : (cell.span ?? 1);
  const span = gapCell(layout).length === 0 ? covered : covered * 2 - 1;
  const names = [
    ...(layout.stack ? [PRIMITIVE_CLASSES.stack] : []),
    ...(paint?.class?.split(" ") ?? []),
  ];
  const drawn = element(
    "td",
    {
      ...(names.length === 0 ? {} : { class: names.join(" ") }),
      ...(cell.align === undefined ? {} : { align: cell.align }),
      valign: cell.valign ?? "top",
      ...(cell.width === undefined ? {} : { width: cell.width }),
      ...(cell.height === undefined ? {} : { height: cell.height }),
      ...(span === 1 ? {} : { colspan: span }),
      // A row that runs against the text sets its direction back for what the cell holds.
      ...(layout.reverse === undefined ? {} : { dir: layout.reverse }),
    },
    [
      ...(cell.width === undefined ? [] : [`width:${measure(cell.width)}`]),
      ...(cell.rigid === true && cell.width !== undefined
        ? [`min-width:${measure(cell.width)}`]
        : []),
      ...(cell.height === undefined ? [] : [`height:${cell.height}px`]),
      ...(cell.nowrap === true ? ["white-space:nowrap"] : []),
      ...(paint?.style === undefined ? [] : [paint.style]),
    ].join(";"),
    boxed(cell, children),
  );
  return paint?.styleBindings === undefined
    ? drawn
    : {
        ...drawn,
        styleBindings: paint.styleBindings,
        ...(paint.styleSource === undefined ? {} : { styleSource: paint.styleSource }),
      };
};

/** One row, or rows of a fixed number of columns. */
const rowTable = (
  children: readonly CompiledNode[],
  layout: EmailRowLayout,
  paint: Paint,
): CompiledElement => {
  const { stack, tracks, apart } = layout;
  // A table aligned to a side floats, and what follows would move up beside it.
  const side = layout.align === "center" ? undefined : layout.align;
  const drawn = (rows: readonly CompiledNode[]): CompiledElement => {
    const line = table(rows, {
      stack,
      width: layout.width,
      align: side === undefined ? layout.align : undefined,
      ...(layout.reverse === undefined ? {} : { dir: layout.reverse === "rtl" ? "ltr" : "rtl" }),
    });
    return side === undefined && layout.frame === undefined
      ? line
      : framed(line, layout.frame, side);
  };
  const place = (nodes: readonly CompiledNode[], cells = layout.cells): readonly CompiledNode[] =>
    new Placement(cells, (held, cell, before) => [
      ...separated(before, [
        ...gapCell(layout),
        ...(layout.between === true ? [freeCell(layout)] : []),
      ]),
      ...(cell.free === true ? [freeCell(layout)] : []),
      rowCell(
        layout,
        cell,
        held,
        held.map(paint).find((found) => found !== undefined),
      ),
    ]).place(nodes);
  if (tracks === undefined)
    return drawn([
      tableRow([...place(children), ...(layout.trail === true ? [freeCell(layout)] : [])], stack),
    ]);
  // A row that is not full keeps the width of its columns.
  const rigid = layout.cells.some((cell) => cell.rigid === true);
  const filler = (column: number): readonly CompiledNode[] => {
    const width = tracks[column] ?? undefined;
    return [
      ...gapCell(layout, true),
      element(
        "td",
        { ...stacks(stack), ...(width === undefined ? {} : { width }) },
        [
          ...(width === undefined ? [] : [`width:${measure(width)}`]),
          ...(typeof width === "number" && rigid ? [`min-width:${width}px`] : []),
          TINY,
        ].join(";"),
        [EMPTY_CELL],
      ),
    ];
  };
  const shown = children.filter((child) => !isBlank(child));
  const [only] = shown;
  if (shown.length === 1 && only !== undefined && !isValueNode(only) && "each" in only) {
    const slice = `${only.as}__row`;
    const index = `${only.as}__line`;
    const rows: CompiledEach = {
      each: only.each,
      as: slice,
      index,
      chunk: tracks.length,
      slices: true,
      children: [
        ...separated([{ truthy: { bind: variable(index) } }], spacerRow(layout.rowGap)),
        tableRow(
          [
            ...place([{ ...only, each: { bind: variable(slice) } }]),
            ...tracks.slice(1).map((_, at): CompiledNode => ({
              if: { cmp: "le", args: [{ length: { bind: variable(slice) } }, at + 1] },
              then: filler(at + 1),
            })),
          ],
          stack,
        ),
      ],
    };
    return drawn([rows]);
  }
  const lines: { cells: EmailLayoutCell[]; held: CompiledNode[]; taken: number }[] = [];
  for (const [at, child] of shown.entries()) {
    const cell = layout.cells[at] ?? {};
    let line = lines.at(-1);
    if (cell.joined !== true) {
      const span = cell.span ?? 1;
      if (line === undefined || line.taken + span > tracks.length) {
        line = { cells: [], held: [], taken: 0 };
        lines.push(line);
      }
      line.taken += span;
    }
    line?.cells.push(cell);
    line?.held.push(child);
  }
  const rows = lines.map(({ cells, held, taken }) =>
    tableRow(
      [
        ...place(held, cells),
        ...tracks.slice(taken).flatMap((_, column) => filler(taken + column)),
      ],
      stack,
    ),
  );
  const spaced = (list: readonly CompiledNode[]): readonly CompiledNode[] =>
    list.flatMap((row, at) => [...(at === 0 ? [] : spacerRow(layout.rowGap)), row]);
  if (apart !== true) return drawn(spaced(rows));
  return table(spaced(rows.map((row) => tableRow([element("td", {}, "", [drawn([row])])]))), {
    width: "100%",
  });
};

const columnTable = (
  children: readonly CompiledNode[],
  layout: EmailColumnLayout,
): CompiledElement => {
  const rows = new Placement(layout.cells, (held, cell, before) => [
    ...separated(before, spacerRow(layout.gap)),
    tableRow([
      element("td", cell.align === undefined ? {} : { align: cell.align }, "", boxed(cell, held)),
    ]),
  ]).place(children);
  const column = table(rows, { width: layout.hugs === true ? undefined : "100%" });
  return layout.frame === undefined ? column : framed(column, layout.frame);
};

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

/**
 * Draw one element's layout around the children it already holds. `paint` says what a cell shows
 * for a child; a send reads that from the presentation the compiler saved.
 */
export const drawEmailLayout = (
  { children = [], ...node }: CompiledElement,
  layout: EmailLayout,
  paint: Paint = () => undefined,
): CompiledElement => {
  switch (layout.kind) {
    case "row":
      return { ...node, children: [rowTable(children, layout, paint)] };
    case "column":
      return { ...node, children: [columnTable(children, layout)] };
    case "button":
      return { ...node, children: buttonContent(children, layout) };
  }
};
