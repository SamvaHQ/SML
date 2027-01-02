import { attributeOf } from "./edit";
import { elementsOf, parseHtml, type HtmlElement } from "./parse";
import { classesOf } from "./part-style";
import { isComponentTag, wayTo } from "./section";

// Whether what a message puts in a shared component is the message's own to lay out. A card or a
// page frame draws a surface around its content and leaves it in place, so its parts are parts of
// the message. Anything else a component does with its content is known only to its own file.

const pathOf = (tag: string): string => `components/${tag}.html`;

/** Elements that stack whatever is put in them, as the message itself does. */
const STACKS: ReadonlySet<string> = new Set([
  "article",
  "blockquote",
  "body",
  "center",
  "div",
  "main",
  "section",
  "td",
]);
const ROW = /(?:^|:)(?:inline-)?(?:flex|grid)$/;

const IN_SOURCE = "Change what is inside it in Source.";

/**
 * Why the content of a component cannot be arranged part by part, with what to do about it.
 * Undefined when the component only wraps it. Its own file is read for this and never changed.
 */
export const sealedBy = (
  tag: string,
  files: Readonly<Record<string, string>>,
  within: readonly string[] = [],
): string | undefined => {
  const source = files[pathOf(tag)];
  if (source === undefined)
    return `${pathOf(tag)} is not among these files, so what <${tag}> does with its content is not known. ${IN_SOURCE}`;
  const { children, damage } = parseHtml(pathOf(tag), source);
  const slots = elementsOf(children).filter((element) => element.tag === "slot");
  if (damage.length > 0 || within.includes(tag))
    return `${pathOf(tag)} does not compile. Repair it first.`;
  const way = slots.length === 1 ? wayTo(children, slots[0]!.start)?.slice(0, -1) : undefined;
  if (way === undefined)
    return `<${tag}> shows no content of the message's own. It is changed in ${pathOf(tag)}.`;
  if (way.some((element) => attributeOf(element, "data-each") !== undefined))
    return `<${tag}> shows its content once for each row of a list. ${IN_SOURCE}`;
  if (way.some((element) => attributeOf(element, "data-if") !== undefined))
    return `<${tag}> only shows its content sometimes. ${IN_SOURCE}`;
  const inner = way
    .filter((element) => isComponentTag(element.tag))
    .map((element) => sealedBy(element.tag, files, [...within, tag]))
    .find((reason) => reason !== undefined);
  if (inner !== undefined) return inner;
  const holder = way.at(-1);
  const stacks =
    holder === undefined ||
    isComponentTag(holder.tag) ||
    (STACKS.has(holder.tag) && !(classesOf(holder) ?? ["flex"]).some((name) => ROW.test(name)));
  return stacks
    ? undefined
    : `<${tag}> puts its content inside a line, a list or a row of its own. ${IN_SOURCE}`;
};

/** Whether a call puts content around others: words of its own would be lost between its parts. */
export const holdsParts = (call: HtmlElement): boolean =>
  call.contentEnd !== null &&
  call.children.every((node) =>
    node.kind === "element"
      ? true
      : node.parts.every((part) => part.kind === "text" && part.text.trim() === ""),
  );

/** The first component around an element that keeps its content to itself, and why. */
export const sealedAround = (
  way: readonly HtmlElement[],
  files: Readonly<Record<string, string>>,
): string | undefined =>
  way
    .slice(0, -1)
    .filter(({ tag }) => isComponentTag(tag))
    .map(({ tag }) => sealedBy(tag, files))
    .find((reason) => reason !== undefined);
