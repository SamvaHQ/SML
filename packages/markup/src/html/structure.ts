import type { SourceRange } from "../source-edit";
import { attributeOf, encodeAttribute, isContent } from "./edit";
import { elementsOf, parseHtml, type HtmlElement, type HtmlNode, type ValuePart } from "./parse";
import {
  classesOf,
  columnsIn,
  shownOn,
  styleOf,
  type ColumnLayout,
  type PartStyle,
  type ShownOn,
} from "./part-style";
import { isComponentTag, sectionAround } from "./section";
import { holdsParts, sealedBy } from "./wrapper";

// What a message is made of, read from its own file: its sections in reading order, what each is
// for, and everything it says. A design decides from this what fits, and is compared by it.

/** One whole element as it stood when it was chosen. */
export interface DesignTarget extends SourceRange {
  readonly file: string;
  /** Equal exactly when the element's source is. It tells a changed element, and guards nothing. */
  readonly fingerprint: string;
  /**
   * Another element of the file was written exactly alike, so this one is only known by its place.
   * This is the fingerprint of the whole file: any change to it makes the target stale.
   */
  readonly alike?: string | undefined;
  /**
   * The element shows once for each row of a list, and whoever chose it was told that a change
   * shows in every row. Without it, such a change is refused.
   */
  readonly rows?: "all" | undefined;
}

/** Two 32-bit halves of one 53-bit hash, so a target stays a short string. */
const fingerprintOf = (text: string): string => {
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return `${text.length.toString(36)}-${(4294967296 * (2097151 & low) + (high >>> 0)).toString(36)}`;
};

const alikeIn = (
  source: string,
  elements: readonly SourceRange[],
  range: SourceRange,
): readonly SourceRange[] => {
  const text = source.slice(range.start, range.end);
  return elements.filter(
    ({ start, end }) => end - start === text.length && source.slice(start, end) === text,
  );
};

/** Name the element a range of a file holds. */
export const targetAt = (source: string, file: string, range: SourceRange): DesignTarget =>
  targetIn(source, file, elementsOf(parseHtml(file, source).children), range);

const targetIn = (
  source: string,
  file: string,
  elements: readonly SourceRange[],
  range: SourceRange,
): DesignTarget => ({
  file,
  start: range.start,
  end: range.end,
  fingerprint: fingerprintOf(source.slice(range.start, range.end)),
  ...(alikeIn(source, elements, range).length > 1 ? { alike: fingerprintOf(source) } : {}),
});

/** Whether the element is still what it was, where it was. */
export const isCurrentTarget = (source: string, target: DesignTarget): boolean =>
  target.end <= source.length &&
  (target.alike === undefined || target.alike === fingerprintOf(source)) &&
  fingerprintOf(source.slice(target.start, target.end)) === target.fingerprint;

/**
 * Find a target again after other parts of its file changed: the only element written as it was.
 * One that ever had an equal is not found, because the one that is left may be the other.
 */
export const locateTarget = (source: string, target: DesignTarget): DesignTarget | undefined => {
  if (target.alike !== undefined) return isCurrentTarget(source, target) ? target : undefined;
  const length = target.end - target.start;
  const same = elementsOf(parseHtml(target.file, source).children).filter(
    ({ start, end }) =>
      end - start === length && fingerprintOf(source.slice(start, end)) === target.fingerprint,
  );
  return same.length === 1 ? { ...target, start: same[0]!.start, end: same[0]!.end } : undefined;
};

export type SectionRole =
  | "headline"
  | "heading"
  | "text"
  | "artwork"
  | "details"
  | "action"
  | "list"
  | "divider"
  | "group"
  | "columns"
  | "footer"
  | "component"
  | "other";

export interface DesignSection {
  readonly target: DesignTarget;
  readonly tag: string;
  readonly role: SectionRole;
  /** Its first words, with a field as `{{ order.number }}`. */
  readonly excerpt: string;
  /** Why it is moved and styled as one piece. Nothing inside it is a section. */
  readonly opaque?: string | undefined;
  /**
   * A shared component, such as a card, that only stands around what the message puts in it. Its
   * look is its own file's. What is `inside` is the message's, and laid out like the rest of it.
   */
  readonly wrapper?: true;
  /** Its source shows once for each row of a list. */
  readonly repeats?: true;
  readonly columns?: (ColumnLayout & { readonly cells: readonly DesignTarget[] }) | undefined;
  /** The sections inside a box or its columns, in reading order. */
  readonly inside: readonly DesignSection[];
  readonly style: { readonly base: PartStyle; readonly phone: PartStyle };
  readonly show: ShownOn;
}

const HEADING = /^h[1-6]$/;
const LIST = /^(?:ul|ol|dl)$/;

const words = (parts: readonly ValuePart[]): string =>
  parts.map((part) => (part.kind === "text" ? part.text : `{{ ${part.path} }}`)).join("");

const textIn = (node: HtmlNode): string =>
  node.kind === "text"
    ? words(node.parts)
    : node.tag === "style"
      ? ""
      : `${node.children.map(textIn).join("")} `;

const excerptOf = (element: HtmlElement): string => {
  const said = textIn(element).replace(/\s+/g, " ").trim();
  if (said !== "") return said.length > 80 ? `${said.slice(0, 79).trimEnd()}…` : said;
  const picture = elementsOf([element]).find(({ tag }) => tag === "img");
  const alt = picture === undefined ? undefined : attributeOf(picture, "alt");
  return alt === undefined ? "" : words(alt.parts);
};

const roleOf = (
  element: HtmlElement,
  inside: readonly DesignSection[],
  wrapper: boolean,
): SectionRole => {
  if (wrapper) return "group";
  const all = elementsOf([element]);
  const has = (test: (tag: string) => boolean): boolean => all.some(({ tag }) => test(tag));
  if (/^brand-footer$|(?:^|-)footer$/.test(element.tag)) return "footer";
  if (isComponentTag(element.tag))
    return /(?:^|-)(?:button|action)$/.test(element.tag) ? "action" : "component";
  if (inside.length > 1) return "group";
  if (has((tag) => tag === "h1")) return "headline";
  if (has((tag) => HEADING.test(tag))) return "heading";
  if (element.tag === "hr") return "divider";
  if (has((tag) => tag === "table")) return "details";
  if (LIST.test(element.tag)) return "list";
  const said = textIn(element).trim();
  if (said === "") return has((tag) => tag === "img") ? "artwork" : "other";
  const linked = all
    .filter(({ tag }) => tag === "a" || /-button$/.test(tag))
    .map((link) => textIn(link).trim())
    .join(" ");
  return linked !== "" && linked.replace(/\s/g, "") === said.replace(/\s/g, "") ? "action" : "text";
};

const opaqueReason = (
  element: HtmlElement,
  files: Readonly<Record<string, string>>,
): string | undefined => {
  if (attributeOf(element, "data-each") !== undefined)
    return "It repeats for each row of a list, so its parts stay together.";
  if (attributeOf(element, "data-if") !== undefined)
    return "It only shows when a field has a value, so its parts stay together.";
  if (!isComponentTag(element.tag)) return undefined;
  return (
    sealedBy(element.tag, files) ??
    (holdsParts(element)
      ? undefined
      : `<${element.tag}> holds words outside any paragraph. Put them in one to arrange what is inside.`)
  );
};

export interface MessageStructure {
  readonly file: string;
  /** Every section in reading order, with what a wrapper, a box or two columns hold inside it. */
  readonly sections: readonly DesignSection[];
  /**
   * The sections that make up the message itself: what its one wrapper holds, past a shared header
   * and footer beside it, or else all of them. A design lays these out.
   */
  readonly body: readonly DesignSection[];
}

const bodyOf = (sections: readonly DesignSection[]): readonly DesignSection[] => {
  const wrappers = sections.filter(({ wrapper }) => wrapper === true);
  return wrappers.length === 1 ? bodyOf(wrappers[0]!.inside) : sections;
};

/**
 * The sections of one HTML file of a project, or undefined for one too damaged to read whole.
 * `files` are the project's text files. A component whose file is not among them is one piece,
 * because nothing says where it puts its content.
 */
export const readStructure = (
  source: string,
  file: string,
  files?: Readonly<Record<string, string>>,
): MessageStructure | undefined => {
  if (!file.endsWith(".html")) return undefined;
  const { children, damage } = parseHtml(file, source);
  if (damage.length > 0) return undefined;
  const elements = elementsOf(children);
  const sectionsIn = (nodes: readonly HtmlNode[]): readonly DesignSection[] =>
    nodes.flatMap((node): readonly DesignSection[] => {
      if (node.kind !== "element" || !isContent(node)) return [];
      const whole = sectionAround(source, file, node);
      const columns = columnsIn(node);
      const around =
        columns === undefined && (whole?.start !== node.start || whole.end !== node.end);
      // A frame that holds the whole message is no section, unless its file keeps what is in it.
      const sealed =
        around && files !== undefined && isComponentTag(node.tag)
          ? sealedBy(node.tag, files)
          : undefined;
      if (around && sealed === undefined) return sectionsIn(node.children);
      const opaque = sealed ?? opaqueReason(node, files ?? {});
      const wrapper = opaque === undefined && isComponentTag(node.tag);
      const inside =
        opaque === undefined
          ? columns === undefined
            ? sectionsIn(node.children)
            : columns.cells.flatMap((cell) => sectionsIn(cell.children))
          : [];
      // A box around one part is that part's own frame.
      const parts = columns === undefined && !wrapper && inside.length < 2 ? [] : inside;
      const classes = classesOf(node) ?? [];
      return [
        {
          target: targetIn(source, file, elements, node),
          tag: node.tag,
          role: columns === undefined ? roleOf(node, parts, wrapper) : "columns",
          excerpt: excerptOf(node),
          ...(opaque === undefined ? {} : { opaque }),
          ...(wrapper ? { wrapper: true as const } : {}),
          ...(attributeOf(node, "data-each") === undefined ? {} : { repeats: true as const }),
          ...(columns === undefined
            ? {}
            : {
                columns: {
                  ...columns.layout,
                  cells: columns.cells.map((cell) => targetIn(source, file, elements, cell)),
                },
              }),
          inside: parts,
          style: { base: styleOf(classes, "base"), phone: styleOf(classes, "phone") },
          show: shownOn(classes),
        },
      ];
    });
  const sections = sectionsIn(children);
  return { file, sections, body: bodyOf(sections) };
};

/** The style one element sets on itself, and its columns when it lays two out. */
export const readPartStyle = (
  source: string,
  file: string,
  element: Pick<SourceRange, "start">,
):
  | (Pick<DesignSection, "style" | "show" | "columns"> & { readonly readsInput: boolean })
  | undefined => {
  const found = elementsOf(parseHtml(file, source).children).find(
    ({ start }) => start === element.start,
  );
  if (found === undefined) return undefined;
  const classes = classesOf(found);
  const columns = columnsIn(found);
  return {
    style: { base: styleOf(classes ?? [], "base"), phone: styleOf(classes ?? [], "phone") },
    show: shownOn(classes ?? []),
    readsInput: classes === undefined,
    ...(columns === undefined
      ? {}
      : {
          columns: {
            ...columns.layout,
            cells: columns.cells.map((cell) => targetAt(source, file, cell)),
          },
        }),
  };
};

// ── What a message says ───────────────────────────────────────────────────────

/** One thing a message says or depends on. Where it stands and how it looks are not part of it. */
export interface ContentPart {
  readonly kind:
    | "text"
    | "field"
    | "link"
    | "image"
    | "condition"
    | "list"
    | "component"
    | "setting";
  readonly value: string;
  /** The line a mail client shows in a list. */
  readonly where?: "subject" | "preview" | undefined;
}
export interface ContentChange {
  readonly change: "added" | "removed";
  readonly part: ContentPart;
}

/** Attributes that only say how an element looks. */
const LOOKS =
  /^(?:class|style|width|height|align|valign|bgcolor|border|cellpadding|cellspacing|role)$|^data-bind-style-/;

/** Everything one file says, in reading order. */
export const readContent = (source: string, file: string): readonly ContentPart[] => {
  const { children } = parseHtml(file, source);
  const found: ContentPart[] = [];
  const visit = (node: HtmlNode, where: ContentPart["where"]): void => {
    const add = (kind: ContentPart["kind"], value: string): void =>
      void found.push({ kind, value, ...(where === undefined ? {} : { where }) });
    if (node.kind === "text") {
      const text = words(node.parts).replace(/\s+/g, " ").trim();
      if (text !== "") add("text", text);
      for (const part of node.parts) if (part.kind === "path") add("field", part.path);
      return;
    }
    if (node.tag === "style") return;
    const name = attributeOf(node, "name");
    const at =
      node.tag === "title"
        ? "subject"
        : node.tag === "meta" && name !== undefined && words(name.parts) === "preheader"
          ? "preview"
          : where;
    if (isComponentTag(node.tag)) add("component", node.tag);
    for (const attribute of node.attributes) {
      if (LOOKS.test(attribute.name)) continue;
      const value = words(attribute.parts);
      const plain = attribute.name.replace(/^data-bind-/, "");
      const bound = plain === attribute.name ? value : `{{ ${value} }}`;
      if (plain === "data-if") add("condition", value);
      else if (plain === "data-each") add("list", value);
      else if (plain === "href") add("link", bound);
      else if (plain === "src") add("image", bound);
      else if (at === "preview" && plain === "content")
        found.push({ kind: "text", value: bound, where: at });
      else if (at !== "preview") add("setting", `${node.tag} ${plain}=${bound}`);
      for (const part of attribute.parts)
        if (part.kind === "path")
          found.push({
            kind: "field",
            value: part.path,
            ...(at === undefined ? {} : { where: at }),
          });
    }
    for (const child of node.children) visit(child, at);
  };
  for (const node of children) visit(node, undefined);
  return found;
};

/** What one message says that another does not. Order is left to the eye: a moved part is no change. */
export const contentChanges = (
  before: readonly ContentPart[],
  after: readonly ContentPart[],
): readonly ContentChange[] => {
  const key = ({ kind, value, where }: ContentPart): string => `${kind}\0${where ?? ""}\0${value}`;
  const missing = (
    from: readonly ContentPart[],
    against: readonly ContentPart[],
    change: ContentChange["change"],
  ): readonly ContentChange[] => {
    const left = new Map<string, number>();
    for (const part of against) left.set(key(part), (left.get(key(part)) ?? 0) + 1);
    return from.flatMap((part) => {
      const count = left.get(key(part)) ?? 0;
      left.set(key(part), count - 1);
      return count > 0 ? [] : [{ change, part }];
    });
  };
  return [...missing(before, after, "removed"), ...missing(after, before, "added")];
};

/**
 * The place for a part after all others: at the end of the innermost element that holds the whole
 * message, or of the one wrapper that stands between its header and its footer.
 */
export const messageEnd = (
  source: string,
  file: string,
  files: Readonly<Record<string, string>>,
): { readonly at: number; readonly inside: HtmlElement | undefined } | undefined => {
  const { children, damage } = parseHtml(file, source);
  if (damage.length > 0 || !file.endsWith(".html")) return undefined;
  const content = (nodes: readonly HtmlNode[]): readonly HtmlNode[] =>
    nodes.filter((node) =>
      node.kind === "element"
        ? isContent(node)
        : node.parts.some((part) => part.kind === "path" || part.text.trim() !== ""),
    );
  let inside: HtmlElement | undefined;
  let held: readonly HtmlNode[] = children;
  for (;;) {
    // `<body>` and `<html>` hold the message without being a part of it.
    const shell = held.find(
      (node): node is HtmlElement =>
        node.kind === "element" && (node.tag === "html" || node.tag === "body"),
    );
    const only = content(held);
    const wraps = (node: HtmlNode): node is HtmlElement =>
      node.kind === "element" &&
      isComponentTag(node.tag) &&
      attributeOf(node, "data-if") === undefined &&
      attributeOf(node, "data-each") === undefined &&
      sealedBy(node.tag, files) === undefined;
    const wrappers = only.filter(wraps);
    const next =
      shell ??
      (only.length === 1 && only[0]!.kind === "element"
        ? only[0]
        : wrappers.length === 1
          ? wrappers[0]
          : undefined);
    const holds =
      next !== undefined &&
      next.contentEnd !== null &&
      (shell !== undefined ||
        next.tag === "div" ||
        next.tag === "section" ||
        next.tag === "center" ||
        wraps(next));
    if (!holds || next === undefined) break;
    inside = next;
    held = next.children;
  }
  return { at: inside?.contentEnd ?? source.length, inside };
};

export const classAttribute = (classes: readonly string[]): string =>
  ` class="${encodeAttribute(classes.join(" "), '"')}"`;
