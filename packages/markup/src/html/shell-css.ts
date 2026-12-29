import { generate, parse, type CssNode } from "css-tree";

import { compileSelector, type CssRule, type Stylesheet } from "../email/css";
import { PRIMITIVE_CLASSES } from "../email/primitive-css";

// An author styles the document they wrote: `body { … }`. The delivered email paints its content
// in a cell, because mail clients drop what is set on <body>, and a web page has neither element.
// Each rule about the author's document becomes one about the element that stands for it.

const CONTENT = `.${PRIMITIVE_CLASSES.email}`;
/** The same element on a web page, as weak as the element selector it replaces. */
const WEB_CONTENT = `main:where(${CONTENT})`;

const isShell = (node: CssNode, tag: "html" | "body"): boolean =>
  node.type === "TypeSelector" && node.name.toLowerCase() === tag;

const mapped = (rule: CssRule): CssRule => {
  if (!/\b(?:html|body)\b/i.test(rule.selector) || rule.matcher === undefined) return rule;
  const compounds = (selector: CssNode): CssNode[][] => {
    const list: CssNode[][] = [[]];
    if (selector.type === "Selector")
      for (const node of selector.children)
        if (node.type === "Combinator") list.push([node], []);
        else list.at(-1)!.push(node);
    return list;
  };
  const print = (list: readonly (readonly CssNode[])[]): string =>
    list.flatMap((part) => part.map((node) => generate(node))).join("");
  const source = compounds(parse(rule.selector, { context: "selector", positions: false }));
  const names = (tag: "html" | "body") => (part: readonly CssNode[]) =>
    part.some((node) => isShell(node, tag));
  if (!source.some((part) => names("html")(part) || names("body")(part))) return rule;
  const replace = (part: readonly CssNode[], tags: readonly ("html" | "body")[], by: string) => {
    const kept = part.filter((node) => !tags.some((tag) => isShell(node, tag)));
    if (kept.length === part.length) return part;
    const added = parse(by, { context: "selector", positions: false });
    return [...(added.type === "Selector" ? added.children : []), ...kept];
  };
  const last = source.length - 1;
  // The email has both elements, so only what the rule styles moves to the cell.
  const email = print(
    source.map((part, index) =>
      replace(part, index === last ? ["html", "body"] : ["body"], CONTENT),
    ),
  );
  // The page has one element for both, so `html body` is that element.
  const start = names("html")(source[0]!) && source.slice(1).some(names("body")) ? 2 : 0;
  const web = print(
    source.slice(start).map((part) => replace(part, ["html", "body"], WEB_CONTENT)),
  );
  return { ...rule, selector: email, webSelector: web, matcher: compileSelector(email) };
};

/** A project stylesheet, with its rules about `html` and `body` pointed at the message. */
export const documentStylesheet = (sheet: Stylesheet): Stylesheet => ({
  ...sheet,
  rules: sheet.rules.map(mapped),
});
