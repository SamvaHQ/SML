import type { CompiledTemplate, RenderedPosition } from "./compiled-template";
import type { BrandPlugin } from "./email/brand-plugin";
import { escapeAttribute, escapeText } from "./email/html";
import type { TemplateTrace, TraceLoop, TraceSource } from "./html/trace";
import { isObject } from "./internal/guards";
import { mapSources } from "./ir/sources";
import type { PrepareOrigins } from "./prepare/evaluate";
import { VIEW_VARIABLE } from "./prepare/ir";
import { preparedView, render, renderEmail } from "./render-template";
import type { JsxSourceLocation } from "./source-locations";

// A rendered email is what a visual editor points at, and source is what it edits. These are the
// two ends of that mapping. The compiler records the source span of every node it lowers, the
// renderer reports where each element landed in the HTML, and this module joins the two: an
// instance path names one rendered element, and its origin is the authored element that produced
// it. Nothing runs to learn this; a node that did not render (an untaken branch) has no selection,
// and the fixture that takes the branch does.

/**
 * The attribute a preview stamps so a click in a rendered document resolves to exactly one
 * rendered element. A delivered message never carries it.
 */
export const INSTANCE_PATH_ATTRIBUTE = "data-samva-instance";

/** Where one element sits in the emitted document, with the authoring that produced it. */
export interface EmittedPosition {
  readonly start: number;
  readonly end: number;
  readonly origins: ReadonlyArray<JsxSourceLocation>;
  /**
   * Dot-separated element indices from the document root, assigned in document order. It is the
   * identity of one rendered instance.
   */
  readonly instancePath: string;
  readonly tag: string;
  /** False when a compiler primitive generated this element. */
  readonly authored: boolean;
  /** Index of the authored node in `TemplateTrace.nodes`. */
  readonly node?: number | undefined;
  /** The repeated row the element is in. */
  readonly row?: RowIdentity | undefined;
}

/** Which row of the input a repeated element shows. */
export interface RowIdentity {
  /**
   * The `data-key` values of the rows around the element, outermost first. Absent when a loop has
   * no key or two rows share one: the element's position is then all that tells rows apart, and a
   * position names another row as soon as the input is reordered.
   */
  readonly key?: string | undefined;
  /**
   * The input path of the innermost row, `order.items.3`. A row a preparation moved keeps the path
   * it has in the input, and one it made from several rows, such as a group, has none.
   */
  readonly input?: string | undefined;
}

/** One rendered element, and the authoring it came from. */
export interface EmailElementSelection {
  /**
   * Dot-separated element indices from the document root. It is the identity of one rendered
   * instance, which is what tells two iterations of the same authored element apart: their
   * origins are identical.
   */
  readonly instancePath: string;
  readonly tag: string;
  /**
   * The authored JSX element. Empty when the compiler generated this element with no authoring
   * behind it, the hidden preheader block for instance.
   */
  readonly origins: ReadonlyArray<JsxSourceLocation>;
  /**
   * False when a compiler primitive generated this element. `origins[0]` is then the authoring
   * element that asked for it rather than this element itself, so the wrapper selects the
   * primitive the author wrote.
   */
  readonly authored: boolean;
  /** 1-based position among the rendered elements sharing this origin and tag. */
  readonly occurrence: number;
  /**
   * How many rendered elements share that origin and tag. Above one, one piece of authoring
   * produced several rendered elements (a loop, or a primitive that generates a repeated cell),
   * so an edit there changes all of them.
   */
  readonly occurrences: number;
  /** Absent for the document root. */
  readonly parentPath?: string;
  /** Offset range in the rendered HTML this selection was taken from. */
  readonly start: number;
  readonly end: number;
  /** Index of the authored node in `TemplateTrace.nodes`, for a preview given a trace. */
  readonly node?: number;
  /** The repeated row the element is in, for a preview given a trace. */
  readonly row?: RowIdentity;
}

/** A render of one fixture for an editor: the delivered content plus the identity of every element. */
export interface EmailPreview {
  readonly subject: string;
  readonly preheader: string | undefined;
  /** Carries `INSTANCE_PATH_ATTRIBUTE` on every element. Preview-only. */
  readonly html: string;
  readonly text: string;
  /** Every rendered element in document order. */
  readonly selections: readonly EmailElementSelection[];
  /** The revision of the source every selection points into, for a preview given a trace. */
  readonly revision?: string;
}

const locationKey = (origin: JsxSourceLocation): string =>
  `${origin.fileName}:${origin.lineNumber}:${origin.columnNumber}`;

const originKey = (selection: {
  readonly origins: readonly JsxSourceLocation[];
  readonly tag: string;
}): string => `${selection.tag}\u0000${selection.origins.map(locationKey).join("\u0000")}`;

const parentOf = (instancePath: string): string | undefined => {
  const cut = instancePath.lastIndexOf(".");
  return cut === -1 ? undefined : instancePath.slice(0, cut);
};

/**
 * Turn one render's positions into selections, in document order. `occurrence` and `occurrences`
 * count the rendered elements that share an authored origin and tag.
 */
export const emailSelections = (
  positions: readonly EmittedPosition[],
): readonly EmailElementSelection[] => {
  const counts = new Map<string, number>();
  for (const position of positions) {
    const key = originKey(position);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  const ordered = [...positions].toSorted((left, right) =>
    left.start === right.start ? right.end - left.end : left.start - right.start,
  );
  return ordered.map((position) => {
    const key = originKey(position);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    const parentPath = parentOf(position.instancePath);
    return {
      instancePath: position.instancePath,
      tag: position.tag,
      origins: position.origins,
      authored: position.authored,
      occurrence,
      occurrences: counts.get(key) ?? 1,
      ...(parentPath === undefined ? {} : { parentPath }),
      start: position.start,
      end: position.end,
      ...(position.node === undefined ? {} : { node: position.node }),
      ...(position.row === undefined ? {} : { row: position.row }),
    };
  });
};

interface Placed {
  readonly start: number;
  readonly end: number;
  readonly tag: string;
  readonly src: string | undefined;
  readonly origins: readonly JsxSourceLocation[];
  readonly node: number | undefined;
  readonly row: RowIdentity | undefined;
  path: string;
  parent: Placed | undefined;
}

const locationOf = (source: TraceSource): JsxSourceLocation => ({
  fileName: source.file,
  lineNumber: source.line,
  columnNumber: source.column,
});

/** Read a compiled path, whose first segment may be a loop variable. */
const readPath = (path: string, input: unknown, rows: ReadonlyMap<string, unknown>): unknown => {
  const [first = "", ...rest] = path.split(".");
  const start = first.startsWith("$") ? rows.get(first) : getOwn(input, first);
  return rest.reduce(getOwn, start);
};

const getOwn = (value: unknown, name: string): unknown =>
  isObject(value) && Object.hasOwn(value, name) ? value[name] : undefined;

/** What names a row: the input, and for a prepared message its view and where that came from. */
interface RowSources {
  readonly input: unknown;
  readonly view: unknown;
  readonly origins: PrepareOrigins;
  /** How many rows of each list have each key, by the key's path in a row; see `rowsWithKey`. */
  readonly counts: Map<readonly unknown[], Map<string, ReadonlyMap<unknown, number>>>;
}

/** How many rows of a list share a key. It reads the list once, however many elements ask. */
const rowsWithKey = (
  counts: RowSources["counts"],
  list: readonly unknown[],
  path: readonly string[],
  key: unknown,
): number => {
  const byPath = counts.get(list) ?? new Map<string, ReadonlyMap<unknown, number>>();
  counts.set(list, byPath);
  const known = byPath.get(path.join("."));
  if (known !== undefined) return known.get(key) ?? 0;
  const found = new Map<unknown, number>();
  for (const row of list) {
    const other = path.reduce(getOwn, row);
    found.set(other, (found.get(other) ?? 0) + 1);
  }
  byPath.set(path.join("."), found);
  return found.get(key) ?? 0;
};

/** Name the rows around an element: by their keys, when the keys tell the rows apart, and by path. */
const rowIdentity = (
  loops: readonly TraceLoop[],
  indexes: readonly number[],
  { input, view, origins, counts }: RowSources,
): RowIdentity => {
  const rows = new Map<string, unknown>([[VIEW_VARIABLE, view]]);
  /** The rows whose list the template reads from the input itself, by the path of each. */
  const paths = new Map<string, string>();
  let keys: unknown[] | undefined = [];
  let path: string | undefined;
  for (const [depth, loop] of loops.entries()) {
    const list = readPath(loop.list, input, rows);
    if (!Array.isArray(list)) return {};
    const index = indexes[depth] ?? -1;
    const item: unknown = list[index];
    const [first = "", ...rest] = loop.list.split(".");
    const base = first.startsWith("$") ? paths.get(first) : first;
    if (base === undefined) {
      // A prepared list has a path of its own only when it is a list of the input. A row a
      // preparation moved or wrote is known by the row, whatever list it is now in.
      paths.delete(loop.variable);
      const from = origins.get(list);
      path = isObject(item) ? origins.get(item) : undefined;
      path ??= from === undefined ? undefined : `${from}.${index}`;
    } else {
      path = [base, ...rest, index].join(".");
      paths.set(loop.variable, path);
    }
    // A key is a field of the row, or the row itself, so it is read below the loop's variable.
    const field = loop.key?.split(".").slice(1);
    const key = field?.reduce(getOwn, item);
    if (
      field === undefined ||
      (typeof key !== "string" && typeof key !== "number") ||
      rowsWithKey(counts, list, field, key) !== 1
    )
      keys = undefined;
    keys?.push(key);
    rows.set(loop.variable, item);
  }
  return {
    ...(keys === undefined ? {} : { key: JSON.stringify(keys) }),
    ...(path === undefined ? {} : { input: path }),
  };
};

/** Point every source reference at its node in the trace, which lists them in the same order. */
const indexSources = (template: CompiledTemplate): CompiledTemplate => {
  if (template.email === undefined) return template;
  let next = 0;
  const body = mapSources(
    template.email.body,
    () => ({ src: [next++, 0] as const, inner: undefined }),
    undefined,
  );
  return { ...template, email: { ...template.email, body } };
};

/** How a preview renders one fixture. */
export interface PreviewOptions {
  readonly locale?: string | undefined;
  readonly timeZone?: string | undefined;
  readonly brandPlugin?: BrandPlugin | undefined;
  /**
   * The trace the compile returned beside this template. With it, each selection's origins run
   * from the authored element out through every component that placed it, and a repeated element
   * says which row it shows.
   */
  readonly trace?: TemplateTrace | undefined;
}

/**
 * Stamp an instance path on every element a render reported, and resolve each path to the source
 * that produced the element.
 */
const stampInstances = (
  rendered: { readonly html: string; readonly positions?: readonly RenderedPosition[] | undefined },
  template: CompiledTemplate,
  input: unknown,
  { trace, ...settings }: PreviewOptions,
): { readonly html: string; readonly selections: readonly EmailElementSelection[] } => {
  const sources = template.sources ?? [];
  const inputRows: PrepareOrigins = new WeakMap();
  const view = trace === undefined ? undefined : preparedView(template, input, settings, inputRows);
  const rows: RowSources = { input, view, origins: inputRows, counts: new Map() };
  const ordered = (rendered.positions ?? [])
    .map((position): Placed => {
      const src = position.src;
      const node = trace === undefined ? undefined : src?.[0];
      const traced = node === undefined ? undefined : trace?.nodes[node];
      const loops = traced?.loops ?? [];
      const origins: readonly JsxSourceLocation[] =
        traced !== undefined
          ? [traced.source, ...traced.callers].map(locationOf)
          : src === undefined
            ? []
            : [{ fileName: sources[src[2] ?? 0] ?? "", lineNumber: src[0], columnNumber: src[1] }];
      return {
        start: position.start,
        end: position.end,
        tag: position.tag,
        src: src === undefined ? undefined : src.join(":"),
        origins,
        node,
        row: loops.length === 0 ? undefined : rowIdentity(loops, position.rows ?? [], rows),
        path: "",
        parent: undefined,
      };
    })
    .toSorted((left, right) =>
      left.start === right.start ? right.end - left.end : left.start - right.start,
    );

  // Ranges nest properly, so a stack of open elements yields each element's parent and the index
  // it holds among its siblings.
  const open: Placed[] = [];
  const childCount = new Map<Placed | undefined, number>();
  for (const element of ordered) {
    while (open.length > 0 && open[open.length - 1]!.end <= element.start) open.pop();
    const parent = open[open.length - 1];
    const index = childCount.get(parent) ?? 0;
    childCount.set(parent, index + 1);
    element.parent = parent;
    element.path = parent === undefined ? String(index) : `${parent.path}.${index}`;
    open.push(element);
  }

  // Stamp the attribute after each opening tag name, then move every offset by what was inserted
  // before it.
  const inserts = ordered.map((element) => ({
    at: element.start + 1 + element.tag.length,
    text: ` ${INSTANCE_PATH_ATTRIBUTE}="${element.path}"`,
  }));
  inserts.sort((left, right) => left.at - right.at);
  let html = "";
  let cursor = 0;
  for (const insert of inserts) {
    html += rendered.html.slice(cursor, insert.at) + insert.text;
    cursor = insert.at;
  }
  html += rendered.html.slice(cursor);
  const shift = (offset: number): number => {
    let moved = 0;
    for (const insert of inserts) {
      if (insert.at > offset) break;
      moved += insert.text.length;
    }
    return offset + moved;
  };

  const positions = ordered.map((element): EmittedPosition => ({
    start: shift(element.start),
    end: shift(element.end),
    origins: element.origins,
    instancePath: element.path,
    tag: element.tag,
    node: element.node,
    row: element.row,
    // A primitive lowers to several elements that all carry the call site's span; the outermost
    // stands for what the author wrote and the ones inside it are generated.
    authored:
      element.src !== undefined &&
      (element.parent === undefined || element.parent.src !== element.src),
  }));
  return { html, selections: emailSelections(positions) };
};

/**
 * Render one fixture with an instance path stamped on every element, and the selection each path
 * resolves to. The selections come from the spans the compiler recorded, so a click on the canvas
 * lands on the exact node of the source that produced it.
 */
export const previewEmail = (
  template: CompiledTemplate,
  input: unknown,
  options: PreviewOptions = {},
): EmailPreview => {
  const { trace, ...settings } = options;
  const rendered = renderEmail(trace === undefined ? template : indexSources(template), input, {
    ...settings,
    positions: true,
  });
  return {
    subject: rendered.subject,
    preheader: rendered.preheader,
    text: rendered.text,
    ...stampInstances(rendered, template, input, options),
    ...(trace === undefined ? {} : { revision: trace.revision }),
  };
};

/** The web page of one fixture, as a complete document with the identity of every element. */
export interface PagePreview {
  readonly html: string;
  readonly selections: readonly EmailElementSelection[];
  /** The revision of the source every selection points into, for a preview given a trace. */
  readonly revision?: string;
}

/**
 * Render the web page of the same body `previewEmail` shows, stamped the same way. A path names an
 * element of its own render: the page has none of the tables an email adds, so the two are matched
 * by origin and row, not by path.
 */
export const previewPage = (
  template: CompiledTemplate,
  input: unknown,
  options: PreviewOptions = {},
): PagePreview => {
  const { trace, ...settings } = options;
  const page = render(trace === undefined ? template : indexSources(template), input, {
    ...settings,
    target: "web",
  });
  const stamped = stampInstances(page, template, input, options);
  const { lang = "en", dir, title = "", styles } = page.headHints;
  const head = `<!doctype html><html lang="${escapeAttribute(lang)}"${dir === undefined ? "" : ` dir="${dir}"`}><head><meta charset="utf-8"><title>${escapeText(title)}</title><style>${styles}</style></head><body>`;
  return {
    html: `${head}${stamped.html}</body></html>`,
    selections: stamped.selections.map((selection) => ({
      ...selection,
      start: selection.start + head.length,
      end: selection.end + head.length,
    })),
    ...(trace === undefined ? {} : { revision: trace.revision }),
  };
};

/** Look selections up by the instance path a rendered document carries. */
export const emailSelectionIndex = (
  selections: readonly EmailElementSelection[],
): ReadonlyMap<string, EmailElementSelection> =>
  new Map(selections.map((selection) => [selection.instancePath, selection]));

/**
 * The authoring element a selection edits. For an authored element that is the element itself; for
 * a generated wrapper it is the primitive that asked for it. Undefined only where the compiler
 * generated markup with no authoring behind it, which nothing can edit in place.
 */
export const emailAuthoringTarget = (
  selection: EmailElementSelection,
): JsxSourceLocation | undefined => selection.origins[0];

/** Root-first ancestry of a selection, itself last. */
export const emailSelectionAncestry = (
  index: ReadonlyMap<string, EmailElementSelection>,
  instancePath: string,
): readonly EmailElementSelection[] => {
  const chain: EmailElementSelection[] = [];
  let current = index.get(instancePath);
  while (current !== undefined) {
    chain.unshift(current);
    current = current.parentPath === undefined ? undefined : index.get(current.parentPath);
  }
  return chain;
};

/**
 * Every rendered instance produced by the same authored element, in document order. One entry
 * means it rendered once; several mean it repeated.
 */
export const emailSelectionSiblings = (
  selections: readonly EmailElementSelection[],
  selection: EmailElementSelection,
): readonly EmailElementSelection[] => {
  const key = originKey(selection);
  return selections.filter((candidate) => originKey(candidate) === key);
};

/**
 * Every rendered instance of the same authored element. A partial edited at its definition changes
 * all of these, which is the scope a control has to name before it applies.
 */
export const emailDefinitionInstances = (
  selections: readonly EmailElementSelection[],
  selection: EmailElementSelection,
): readonly EmailElementSelection[] => {
  const authoring = selection.origins[0];
  const key = `${selection.tag}\u0000${authoring === undefined ? "" : locationKey(authoring)}`;
  return selections.filter((candidate) => {
    const origin = candidate.origins[0];
    return `${candidate.tag}\u0000${origin === undefined ? "" : locationKey(origin)}` === key;
  });
};
