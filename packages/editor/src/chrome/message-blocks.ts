import type { MessageSource } from "@samva/editor/host";
import {
  readStructure,
  type DesignSection,
  type EmailElementSelection,
  type SectionRole,
  type ShownOn,
} from "@samva/markup/edit";

import { partName, type MessageNode, type MessageOutline } from "./message-outline";

// The blocks of a message: what its own entry is made of, in the order a reader meets it, with the
// shared header and footer around it. Two columns and a box are blocks that hold others, and a
// shared card that the message stands in is not on the list: what it holds is. Each is tied to the element the preview shows for it, so a row, the canvas and a change agree.

/** One row of Blocks. */
export interface MessageBlock {
  /** The rendered element it selects. */
  readonly instancePath: string;
  /** What choosing the block selects: a button itself rather than the line it stands on. */
  readonly picks: string;
  /** What it says, or what an image shows. */
  readonly label: string;
  /** What it is: Headline, Artwork, Two columns. */
  readonly kind: string;
  readonly role: SectionRole;
  /** The block as its author wrote it; undefined for a shared part and for what is in a block. */
  readonly section?: DesignSection | undefined;
  /** Where the shared card starts that it stands in; its neighbours there are its own. */
  readonly within?: number | undefined;
  readonly owner?: MessageNode["owner"];
  /** Where it shows, when that is not everywhere. */
  readonly show: ShownOn;
  readonly children: ReadonlyArray<MessageBlock>;
}

export interface MessageBlocks {
  readonly roots: ReadonlyArray<MessageBlock>;
  /** Every block the message writes itself, by where it starts in the entry. */
  readonly byStart: ReadonlyMap<number, MessageBlock>;
  /** The block a new one goes after when none is chosen; undefined for the message's end. */
  readonly last: MessageBlock | undefined;
}

const ROLE_NAMES: Readonly<Record<SectionRole, string>> = {
  headline: "Headline",
  heading: "Heading",
  text: "Paragraph",
  artwork: "Artwork",
  details: "Details",
  action: "Button",
  list: "List",
  divider: "Divider",
  group: "Group",
  columns: "Two columns",
  footer: "Footer",
  component: "Shared part",
  other: "Block",
};

export const roleName = (role: SectionRole): string => ROLE_NAMES[role];

const OWNER_TAGS = { shared: "Shared", row: undefined, computed: "Worked out" } as const;

/** What a row says under its words: what it is, whose it is and where it shows. */
export const blockNote = ({ kind, owner, show }: MessageBlock): string =>
  [
    kind,
    owner === undefined ? undefined : OWNER_TAGS[owner],
    show === "both" ? undefined : show === "phone" ? "Phone only" : "Desktop only",
  ]
    .filter((part) => part !== undefined)
    .join(" · ");

/** Where each line of a source starts. */
const lineStarts = (source: string): ReadonlyArray<number> => {
  const starts = [0];
  for (const match of source.matchAll(/\n/g)) starts.push(match.index + 1);
  return starts;
};

/** The places of the entry each rendered element comes from, innermost first. */
const placesIn = (
  entry: string,
  lines: ReadonlyArray<number>,
  { origins }: EmailElementSelection,
): ReadonlyArray<number> =>
  origins.flatMap(({ fileName, lineNumber, columnNumber }) => {
    const line = lines[lineNumber - 1];
    return fileName !== entry || line === undefined ? [] : [line + columnNumber - 1];
  });

const rolesOfParts: Readonly<Record<MessageNode["part"], SectionRole>> = {
  header: "component",
  footer: "footer",
  row: "other",
  heading: "heading",
  text: "text",
  button: "action",
  link: "action",
  image: "artwork",
  divider: "divider",
  layout: "other",
};

/** A rendered part that is no block of its own: a shared header, or a row of a list. */
const partBlock = (node: MessageNode): MessageBlock => {
  const children = node.children.map(partBlock);
  const frame = node.part === "header" || node.part === "footer";
  const said = children.map(({ label }) => label).join(" · ");
  return {
    instancePath: node.instancePath,
    picks: node.instancePath,
    // A header is known by what it says, like any other block.
    label: frame && said !== "" ? said : node.label,
    kind: partName(node.part),
    role: rolesOfParts[node.part],
    owner: frame && children.every(({ owner }) => owner === "shared") ? "shared" : node.owner,
    show: "both",
    children: children.length === 1 && frame ? [] : children,
  };
};

/** Null where the message's source is damaged, so its blocks cannot be told apart. */
export const messageBlocks = (
  { files, trace }: Pick<MessageSource, "files" | "trace">,
  outline: MessageOutline,
  selections: ReadonlyArray<EmailElementSelection>,
): MessageBlocks | null => {
  const { entry } = trace;
  const source = files[entry];
  const structure = source === undefined ? undefined : readStructure(source, entry, files);
  if (source === undefined || structure === undefined) return null;
  const lines = lineStarts(source);
  /** The first element the preview shows for a place of the entry. */
  const shownAt = new Map<number, EmailElementSelection>();
  for (const selection of selections)
    for (const place of placesIn(entry, lines, selection))
      if (selection.authored && !shownAt.has(place)) shownAt.set(place, selection);

  const byStart = new Map<number, MessageBlock>();
  const listed = new Set<string>();
  const nodesIn = ({ target }: DesignSection): ReadonlyArray<MessageNode> =>
    outline.roots.flatMap(function inside(node: MessageNode): ReadonlyArray<MessageNode> {
      const places = placesIn(entry, lines, node.selection);
      return places.some((place) => place >= target.start && place < target.end)
        ? [node]
        : node.children.flatMap(inside);
    });

  const blockOf = (section: DesignSection, within?: number): MessageBlock | null => {
    const shown = shownAt.get(section.target.start);
    // A condition or an empty list can leave a block out of this example; it is not on show.
    if (shown === undefined) return null;
    const inside = section.inside.flatMap((child) => blockOf(child) ?? []);
    const nodes = nodesIn(section);
    for (const node of nodes) listed.add(node.instancePath);
    const alone = nodes.length === 1 ? nodes[0] : undefined;
    const parts =
      inside.length > 0 || (alone !== undefined && alone.children.length === 0)
        ? inside
        : (alone === undefined ? nodes : alone.children).map(partBlock);
    const said =
      section.role === "columns" || section.role === "group"
        ? inside.map(({ label }) => label).join(", ")
        : (alone?.label ?? nodes.map(({ label }) => label).join(" · "));
    const block: MessageBlock = {
      instancePath: shown.instancePath,
      picks:
        section.role === "action" && alone !== undefined ? alone.instancePath : shown.instancePath,
      label: said || section.excerpt || roleName(section.role),
      kind: roleName(section.role),
      role: section.role,
      section,
      within,
      // Its own words are the message's; only what a list or a calculation fills in is not.
      owner: alone?.owner === "shared" ? undefined : alone?.owner,
      show: section.show,
      children: parts,
    };
    byStart.set(section.target.start, block);
    return block;
  };
  const listedIn = (
    among: ReadonlyArray<DesignSection>,
    within?: number,
  ): ReadonlyArray<MessageBlock> => {
    const cards = among.filter(({ wrapper }) => wrapper === true);
    return among.flatMap((section) =>
      cards.length === 1 && section === cards[0]
        ? listedIn(section.inside, section.target.start)
        : (blockOf(section, within) ?? []),
    );
  };
  const own = listedIn(structure.sections);
  const last = structure.body.findLast(
    ({ role, target }) => role !== "footer" && byStart.has(target.start),
  );

  // What the frame around the message shows before and after it, each where the reader meets it.
  const order = new Map(selections.map(({ instancePath }, index) => [instancePath, index]));
  const holdsListed = ({ instancePath, children }: MessageNode): boolean =>
    listed.has(instancePath) || children.some(holdsListed);
  // A box of the frame that the message stands in is not on the list, and what else it holds is.
  const around = outline.roots.flatMap(function beside(node): ReadonlyArray<MessageBlock> {
    if (listed.has(node.instancePath)) return [];
    return holdsListed(node) ? node.children.flatMap(beside) : [partBlock(node)];
  });
  const roots = [...own, ...around].toSorted(
    (left, right) => (order.get(left.instancePath) ?? 0) - (order.get(right.instancePath) ?? 0),
  );
  return { roots, byStart, last: last === undefined ? undefined : byStart.get(last.target.start) };
};

/** A block the message writes itself, with where it starts. */
export interface WrittenBlock {
  readonly start: number;
  readonly block: MessageBlock;
}

/** Every block the message writes itself, those inside others too, as they stand in the file. */
export const blocksInOrder = ({ byStart }: MessageBlocks): ReadonlyArray<WrittenBlock> =>
  [...byStart]
    .map(([start, block]) => ({ start, block }))
    .toSorted((left, right) => left.start - right.start);

/** The blocks a rendered element stands in, innermost first. None for a shared part around them. */
export const blocksOf = (
  { files, trace }: Pick<MessageSource, "files" | "trace">,
  { byStart }: MessageBlocks,
  selection: EmailElementSelection,
): ReadonlyArray<MessageBlock> => {
  const source = files[trace.entry];
  if (source === undefined) return [];
  for (const place of placesIn(trace.entry, lineStarts(source), selection)) {
    const around = [...byStart.values()].filter(
      ({ section }) =>
        section !== undefined && section.target.start <= place && section.target.end > place,
    );
    if (around.length > 0)
      return around.toSorted(
        (left, right) => (right.section?.target.start ?? 0) - (left.section?.target.start ?? 0),
      );
  }
  return [];
};
