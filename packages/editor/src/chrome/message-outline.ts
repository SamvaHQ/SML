import {
  elementValues,
  type ElementValue,
  type EmailElementSelection,
  type TraceSource,
} from "@samva/markup/edit";

import type { MessageSource } from "../host/types";
import { humanizeName } from "./element-role";
import type { EmailOutline } from "./email-outline";

// The outline of an HTML message names what a reader meets: its header, each heading and paragraph
// by its words, each row by what it lists, the button by its label. The tables that lay an email
// out are left out here and stay one switch away. Where the words come from is said beside them,
// because it decides what an edit changes.

export type MessagePart =
  | "header"
  | "footer"
  | "row"
  | "heading"
  | "text"
  | "button"
  | "link"
  | "image"
  | "divider"
  | "layout";

/**
 * Whose words a part shows: a shared component's, this row's of the input, or a value the message
 * works out. The rest are this message's own.
 */
export type MessageOwner = "shared" | "row" | "computed";

export interface MessageNode {
  readonly instancePath: string;
  readonly selection: EmailElementSelection;
  readonly part: MessagePart;
  readonly label: string;
  readonly owner?: MessageOwner | undefined;
  readonly children: ReadonlyArray<MessageNode>;
}

export interface MessageOutline {
  readonly roots: ReadonlyArray<MessageNode>;
  /** Every listed part, with the parts around it, outermost first. */
  readonly index: ReadonlyMap<
    string,
    { readonly node: MessageNode; readonly around: ReadonlyArray<MessageNode> }
  >;
}

const PART_NAMES: Readonly<Record<MessagePart, string>> = {
  header: "Header",
  footer: "Footer",
  row: "Row",
  heading: "Heading",
  text: "Text",
  button: "Button",
  link: "Link",
  image: "Image",
  divider: "Divider",
  layout: "Layout",
};

export const partName = (part: MessagePart): string => PART_NAMES[part];

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  nbsp: " ",
};

const plain = (html: string): string =>
  html
    .replaceAll(/<!--[\s\S]*?-->/g, "")
    .replaceAll(/<style\b[\s\S]*?<\/style>/gi, "")
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal, hex, name) =>
      decimal === undefined && hex === undefined
        ? (ENTITIES[String(name).toLowerCase()] ?? whole)
        : String.fromCodePoint(Number.parseInt(decimal ?? hex, decimal === undefined ? 16 : 10)),
    )
    .replaceAll(/\u200b|\u00ad|\u034f|\u200c|\u200d|\ufeff/g, "")
    .replaceAll(/\s+/g, " ")
    .replaceAll(/ ([.,;:!?])/g, "$1")
    .trim();

const attribute = (tag: string, name: string): string | undefined =>
  new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tag)?.[1];

const openingTag = (selection: EmailElementSelection, html: string): string =>
  /^<[^>]*>/.exec(html.slice(selection.start, selection.end))?.[0] ?? "";

/** The name of an image a reader is not told about: what its file is called. */
const imageName = (tag: string, values: ReadonlyArray<ElementValue>): string => {
  const alt = attribute(tag, "alt");
  if (alt !== undefined && alt !== "") return plain(alt);
  const written = values.find((value) => value.attribute === "src")?.text;
  const file = written
    ?.split("/")
    .at(-1)
    ?.replace(/\.\w+$/, "");
  return file === undefined || file === "" ? "Image" : humanizeName(file);
};

/** An element's text without what the elements inside it say. */
const ownWords = (outline: EmailOutline, html: string, path: string): string => {
  const node = outline.nodes.get(path);
  if (node === undefined) return "";
  let text = "";
  let cursor = node.selection.start;
  for (const child of node.children) {
    text += html.slice(cursor, child.selection.start);
    cursor = Math.max(cursor, child.selection.end);
  }
  return plain(text + html.slice(cursor, node.selection.end));
};

const LANDMARKS: ReadonlyArray<readonly [MessagePart, RegExp]> = [
  ["header", /^(?:header|masthead|topbar)$/],
  ["footer", /^(?:footer|colophon)$/],
];

/** Block tags that hold other parts; their own words, if any, make them one. */
const CONTAINERS = new Set([
  "html",
  "body",
  "div",
  "main",
  "section",
  "article",
  "header",
  "footer",
  "center",
  "table",
  "tbody",
  "thead",
  "tfoot",
  "tr",
  "td",
  "th",
  "ul",
  "ol",
  "li",
  "figure",
]);

/** Words inside a paragraph are part of it; only what a reader can act on is listed apart. */
const LISTED_INSIDE_TEXT = new Set(["a", "img"]);

/**
 * The part a table cell or other block plays when its author named it: by tag, by an
 * `aria-label`, or by the one class everybody gives a header or footer.
 */
const landmark = (
  selection: EmailElementSelection,
  tag: string,
): readonly [MessagePart, string] | undefined => {
  if (!CONTAINERS.has(selection.tag)) return undefined;
  const written = attribute(tag, "aria-label");
  const label = written === undefined ? undefined : plain(written);
  const names = [selection.tag, ...(attribute(tag, "class")?.split(/\s+/) ?? [])];
  const found = LANDMARKS.find(([, pattern]) => names.some((name) => pattern.test(name)));
  if (found !== undefined) return [found[0], label ?? PART_NAMES[found[0]]];
  return label === undefined ? undefined : ["layout", label];
};

const ownerOf = (values: ReadonlyArray<ElementValue>, entry: string): MessageOwner | undefined => {
  const words = values.filter(
    (value) => value.attribute === undefined || value.attribute === "src",
  );
  if (words.some((value) => value.computed !== undefined)) return "computed";
  const literal = words.filter((value) => (value.text ?? "").trim() !== "");
  return literal.length > 0 &&
    literal.length === words.length &&
    literal.every((value) => value.source.file !== entry && value.translation === undefined)
    ? "shared"
    : undefined;
};

const isButton = (selection: EmailElementSelection, entryFile: string): boolean =>
  selection.origins.some(
    ({ fileName }) =>
      fileName !== entryFile && /(?:^|[-_./])(?:button|action|cta)(?=$|[-_.])/i.test(fileName),
  );

export const messageOutline = (
  outline: EmailOutline,
  message: MessageSource,
  html: string,
): MessageOutline => {
  const index = new Map<
    string,
    { readonly node: MessageNode; readonly around: ReadonlyArray<MessageNode> }
  >();
  const { trace, files } = message;

  const ownText = (path: string): string => ownWords(outline, html, path);
  const allText = ({ start, end }: EmailElementSelection): string => plain(html.slice(start, end));

  /** Whether this is the element a row of a list starts at, rather than something inside it. */
  const startsRow = (selection: EmailElementSelection): boolean => {
    if (selection.row === undefined) return false;
    // Layout the compiler added inside a row carries no row of its own.
    let path = selection.parentPath;
    while (path !== undefined && outline.index.get(path)?.authored === false)
      path = outline.index.get(path)?.parentPath;
    const around = path === undefined ? undefined : outline.index.get(path)?.row;
    return (
      around === undefined ||
      around.input !== selection.row.input ||
      around.key !== selection.row.key
    );
  };

  const visit = (path: string): MessageNode[] => {
    const at = outline.nodes.get(path);
    if (at === undefined) return [];
    const { selection } = at;
    const inside = (): MessageNode[] => at.children.flatMap((child) => visit(child.instancePath));
    if (!selection.authored) return inside();
    const tag = openingTag(selection, html);
    const values = (): ReadonlyArray<ElementValue> => elementValues(trace, selection, files);
    const listed = (
      part: MessagePart,
      label: string,
      children: ReadonlyArray<MessageNode>,
      /** Null for a part with no words of its own. */
      owner: MessageOwner | null | undefined = ownerOf(values(), trace.entry),
    ): MessageNode[] => [
      {
        instancePath: path,
        selection,
        part,
        label,
        children,
        ...(owner == null ? {} : { owner }),
      },
    ];

    if (selection.tag === "img") return listed("image", imageName(tag, values()), []);
    if (selection.tag === "hr") return listed("divider", PART_NAMES.divider, [], null);
    if (selection.tag === "a") {
      const text = allText(selection);
      const images = inside();
      if (text === "" && images.length > 0) return images;
      return listed(
        isButton(selection, trace.entry) ? "button" : "link",
        text === "" ? "Link" : text,
        [],
      );
    }
    const named = landmark(selection, tag);
    if (named !== undefined) {
      const children = inside();
      // A cell inside the header that says "header" again adds nothing.
      const only = children.length === 1 ? children[0] : undefined;
      if (only?.part === named[0]) return children;
      return children.length === 0 && allText(selection) !== ""
        ? listed(named[0], allText(selection), [])
        : listed(named[0], named[1], children, null);
    }
    if (startsRow(selection)) {
      const children = inside();
      const text = ownText(path);
      const label = text === "" ? firstLabel(children) : text;
      // A row that only says its few words is one part; one with rows, links or images of its own opens.
      const opens = children.some(
        (child) => child.children.length > 0 || !["text", "heading"].includes(child.part),
      );
      return listed("row", label ?? PART_NAMES.row, opens ? children : [], "row");
    }
    if (/^h[1-6]$/.test(selection.tag)) return listed("heading", allText(selection), []);
    if (!CONTAINERS.has(selection.tag) || ownText(path) !== "") {
      const text = allText(selection);
      const children = inside().filter((child) => LISTED_INSIDE_TEXT.has(child.selection.tag));
      const only = children.length === 1 ? children[0] : undefined;
      return text === "" || only?.label === text ? children : listed("text", text, children);
    }
    return inside();
  };

  const roots = outline.roots.flatMap((root) => visit(root.instancePath));
  const remember = (node: MessageNode, around: ReadonlyArray<MessageNode>): void => {
    index.set(node.instancePath, { node, around });
    for (const child of node.children) remember(child, [...around, node]);
  };
  for (const root of roots) remember(root, []);
  return { roots, index };
};

const firstLabel = (nodes: ReadonlyArray<MessageNode>): string | undefined =>
  nodes.find((node) => node.part !== "image" && node.part !== "divider")?.label;

/**
 * What a selected element is called and what it sits in. One the outline leaves out is named by
 * its own words, or as layout when it has none, and placed in the nearest part around it.
 */
export const placeInMessage = (
  outline: EmailOutline,
  message: MessageOutline,
  html: string,
  selection: EmailElementSelection,
): {
  readonly part: MessagePart;
  readonly label: string;
  readonly around: ReadonlyArray<MessageNode>;
} => {
  const found = message.index.get(selection.instancePath);
  if (found !== undefined)
    return { part: found.node.part, label: found.node.label, around: found.around };
  const words = ownWords(outline, html, selection.instancePath);
  const named =
    words === ""
      ? ({ part: "layout", label: PART_NAMES.layout } as const)
      : ({ part: "text", label: words } as const);
  let path = selection.parentPath;
  while (path !== undefined) {
    const parent = message.index.get(path);
    if (parent !== undefined) return { ...named, around: [...parent.around, parent.node] };
    path = outline.index.get(path)?.parentPath;
  }
  return { ...named, around: [] };
};

/** `email.html:12`, the short form of a place a value is written. */
export const shortPlace = ({ file, line }: Pick<TraceSource, "file" | "line">): string =>
  `${file.split("/").at(-1)}:${line}`;
