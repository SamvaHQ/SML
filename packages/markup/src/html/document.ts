import { parse } from "css-tree";

import type { DiagnosticCode } from "../diagnostic-codes";
import { projectDirectory, resolveFromDirectory } from "../email/theme-imports";
import {
  blankNode,
  literalOf,
  pathOf,
  type HtmlAttribute,
  type HtmlDocument,
  type HtmlElement,
  type HtmlNode,
} from "./parse";

// Reads an email entry as the document it is: a whole page with `<html>`, `<head>` and `<body>`,
// or the message alone with its metadata on top. Either way the compiler writes the delivered
// document, so what the author's shell says is taken out of it here, and what no message can carry
// is refused where it is written.

/** Metadata an entry writes once, outside its content. */
export const METADATA_TAGS: ReadonlySet<string> = new Set(["title", "meta", "link"]);
/** The elements a whole document is made of. */
export const SHELL_TAGS: ReadonlySet<string> = new Set(["html", "head", "body"]);
/** Head elements that change how a page loads or runs. */
const ACTIVE_TAGS: ReadonlySet<string> = new Set(["base", "script", "noscript", "template"]);

/** A `<style>` element, as the stylesheet it is. */
export interface StyleBlock {
  /** The name the project's stylesheets know it by. It sits in the directory of its file. */
  readonly path: string;
  readonly css: string;
  readonly document: HtmlDocument;
  readonly element: HtmlElement;
}

export interface EmailMetadata {
  readonly title: HtmlElement | undefined;
  readonly preheader: HtmlAttribute | undefined;
  readonly inputSchema: HtmlAttribute | undefined;
  readonly lang: HtmlAttribute | undefined;
  readonly dir: HtmlAttribute | undefined;
  readonly body: HtmlElement | undefined;
  /** Project stylesheets and style blocks, in cascade order. */
  readonly stylesheets: readonly string[];
  readonly blocks: readonly StyleBlock[];
  readonly content: readonly HtmlNode[];
}

export type ReportAt = (
  document: HtmlDocument,
  range: { readonly start: number; readonly end: number },
  code: DiagnosticCode,
  message: string,
  fix: string,
  severity?: "warning",
) => void;

const opening = (element: HtmlElement) => ({ start: element.start, end: element.openEnd });

const attributeOf = (element: HtmlElement, name: string): HtmlAttribute | undefined =>
  element.attributes.find((item) => item.name === name);

const literal = (element: HtmlElement, name: string): string | undefined => {
  const found = attributeOf(element, name);
  return found === undefined ? undefined : literalOf(found);
};

/** Read one `<style>` element, reporting what its CSS cannot be read as. */
const styleBlock = (
  document: HtmlDocument,
  element: HtmlElement,
  index: number,
  report: ReportAt,
): StyleBlock => {
  for (const attribute of element.attributes)
    if (attribute.name === "media" ? literalOf(attribute) === undefined : attribute.name !== "type")
      report(
        document,
        attribute,
        "unsupported-attribute",
        `<style> does not take this \`${attribute.name}\`.`,
        'A <style> takes a literal media query, as in media="(max-width: 600px)".',
      );
  const type = literal(element, "type");
  if (type !== undefined && type.trim() !== "" && type.trim().toLowerCase() !== "text/css")
    report(
      document,
      attributeOf(element, "type")!,
      "unsupported-attribute",
      `<style> holds CSS, not ${type}.`,
      "Remove the type.",
    );
  const css = document.source.slice(element.openEnd, element.contentEnd ?? element.openEnd);
  const at = (start: number, end: number) => ({
    start: element.openEnd + start,
    end: element.openEnd + end,
  });
  for (const match of css.matchAll(/\{\{\s*[A-Za-z_][\w.-]*\s*\}\}/g))
    report(
      document,
      at(match.index, match.index + match[0].length),
      "binding-syntax",
      "CSS is fixed when the message is compiled, so it cannot read the input.",
      "Write the value literally, and use data-if to choose between two elements.",
    );
  const parsed = parse(css, {
    positions: true,
    onParseError: (error) => {
      // css-tree types this as an Error; the parser's own errors carry where they happened.
      const start = "offset" in error && typeof error.offset === "number" ? error.offset : 0;
      report(
        document,
        at(Math.min(start, css.length), Math.min(start + 1, css.length)),
        "css-parse-error",
        `This CSS cannot be read: ${error.message}.`,
        "Correct it here. A browser would silently drop the rule.",
      );
    },
  });
  if (parsed.type === "StyleSheet")
    for (const node of parsed.children)
      if (node.type === "Atrule" && node.name.toLowerCase() === "import" && node.loc)
        report(
          document,
          at(node.loc.start.offset, node.loc.end.offset),
          "css-import-unresolved",
          "A message loads no stylesheet, so @import brings in nothing.",
          'Name a stylesheet of the project with <link rel="stylesheet" href="./styles.css">.',
        );
  const media = literal(element, "media")?.trim();
  return {
    path: `${document.file}?style-${index}.css`,
    css:
      media === undefined || media === "" || media === "all"
        ? css.replace(/\r\n?/g, "\n")
        : `@media ${media} {\n${css}\n}`,
    document,
    element,
  };
};

/** The style blocks at the top level of a component file. They apply to the whole message. */
export const componentStyles = (document: HtmlDocument, report: ReportAt): readonly StyleBlock[] =>
  document.children
    .filter((node): node is HtmlElement => node.kind === "element" && node.tag === "style")
    .map((element, index) => styleBlock(document, element, index + 1, report));

interface Shell {
  readonly html: HtmlElement | undefined;
  readonly body: HtmlElement | undefined;
  /** What describes the message, in document order. */
  readonly metadata: readonly HtmlElement[];
  readonly content: readonly HtmlNode[];
}

const describes = (element: HtmlElement): boolean =>
  METADATA_TAGS.has(element.tag) || element.tag === "style" || ACTIVE_TAGS.has(element.tag);

/** Take the message and its metadata out of the document around them. */
const readShell = (document: HtmlDocument, report: ReportAt): Shell => {
  const misplaced = (node: HtmlNode, message: string, fix: string): void =>
    report(
      document,
      node.kind === "element" ? opening(node) : node,
      "html-structure",
      message,
      fix,
    );
  const elementOf = (nodes: readonly HtmlNode[], tag: string): HtmlElement | undefined => {
    const [first, ...more] = nodes.filter(
      (node): node is HtmlElement => node.kind === "element" && node.tag === tag,
    );
    for (const extra of more)
      misplaced(extra, `The document has two <${tag}> elements.`, "Keep one of them.");
    return first;
  };
  const html = elementOf(document.children, "html");
  if (html !== undefined)
    for (const node of document.children)
      if (node !== html && !blankNode(node) && !(node.kind === "element" && node.tag === "html"))
        misplaced(node, "This is outside the document's <html>.", "Move it inside <body>.");
  const inside = html === undefined ? document.children : html.children;
  const head = elementOf(inside, "head");
  const body = elementOf(inside, "body");
  const misplacedMode = head && attributeOf(head, "data-input-schema");
  if (misplacedMode)
    report(
      document,
      misplacedMode,
      "invalid-input-schema",
      "Only <html> sets the sender contract.",
      'Move data-input-schema="full" to <html>.',
    );
  const metadata: HtmlElement[] = [];
  for (const node of head?.children ?? []) {
    if (blankNode(node)) continue;
    if (node.kind === "element" && describes(node)) metadata.push(node);
    else misplaced(node, "<head> describes the message and shows nothing.", "Move it to <body>.");
  }
  const loose: HtmlNode[] = [];
  for (const node of inside) {
    if (node.kind === "element" && (node === head || node === body || SHELL_TAGS.has(node.tag)))
      continue;
    if (node.kind === "element" && describes(node)) metadata.push(node);
    else if (body !== undefined && !blankNode(node))
      misplaced(node, "This is outside the document's <body>.", "Move it inside <body>.");
    else loose.push(node);
  }
  const content = (body?.children ?? loose).filter((node) => {
    if (body === undefined || node.kind !== "element" || node.tag !== "style") return true;
    metadata.push(node);
    return false;
  });
  return { html, body, metadata, content };
};

/** What the compiler writes itself, so repeating it changes nothing. */
const writtenMeta = (key: string, content: string): boolean => {
  const value = content.toLowerCase().replace(/\s+/g, "");
  switch (key) {
    case "charset":
      return value === "utf-8" || value === "utf8";
    case "content-type":
      return /^text\/html;charset=utf-?8$/.test(value);
    case "viewport":
      return value.split(",").includes("width=device-width");
    case "color-scheme":
    case "supported-color-schemes":
      return value === "lightdark" || value === "light,dark";
    case "x-apple-disable-message-reformatting":
    case "x-ua-compatible":
      return true;
    default:
      return false;
  }
};

/** Metadata of a page rather than a message: dropping it loses nothing a reader sees. */
const PAGE_META = new Set([
  "author",
  "description",
  "format-detection",
  "generator",
  "keywords",
  "robots",
  "theme-color",
]);

const META_ATTRIBUTES = new Set(["name", "content", "charset", "http-equiv"]);

const readShellAttributes = (
  document: HtmlDocument,
  { html, body }: Shell,
  report: ReportAt,
): Pick<EmailMetadata, "lang" | "dir" | "inputSchema"> => {
  const check = (element: HtmlElement | undefined, allowed: readonly string[]): void => {
    for (const attribute of element?.attributes ?? []) {
      if (attribute.name.startsWith("xmlns")) continue;
      if (!allowed.includes(attribute.name))
        report(
          document,
          attribute,
          "unsupported-attribute",
          `<${element!.tag}> does not take \`${attribute.name}\` in a message.`,
          `Remove it. <${element!.tag}> takes ${allowed.join(", ")}.`,
        );
      else if (element === html && attribute.name === "lang" && pathOf(attribute) !== undefined) {
        if (body && attributeOf(body, "lang"))
          report(
            document,
            attribute,
            "invalid-locale",
            "A bound document language conflicts with lang on <body>.",
            "Keep lang on <html> alone.",
          );
      } else if (
        element === html &&
        attribute.name === "lang" &&
        literalOf(attribute) === undefined
      )
        report(
          document,
          attribute,
          "binding-syntax",
          "A document language binding takes one whole field.",
          'Write lang="{{ language }}" or a literal tag such as lang="en".',
        );
      else if (literalOf(attribute) === undefined)
        report(
          document,
          attribute,
          "binding-syntax",
          `\`${attribute.name}\` is fixed when the message is compiled, so it cannot read the input.`,
          "Write it literally.",
        );
    }
  };
  check(html, ["lang", "dir", "data-input-schema"]);
  check(body, ["class", "style", "bgcolor", "lang", "dir"]);
  const shell = (name: string): HtmlAttribute | undefined =>
    [body, html].flatMap((element) =>
      element === undefined ? [] : (attributeOf(element, name) ?? []),
    )[0];
  const dir = shell("dir");
  if (dir !== undefined && !/^(?:ltr|rtl)$/i.test(literalOf(dir) ?? "ltr"))
    report(
      document,
      dir,
      "html-structure",
      "A document reads `ltr` or `rtl`.",
      'Write dir="rtl" for a language such as Arabic or Hebrew.',
    );
  return { lang: shell("lang"), dir, inputSchema: html && attributeOf(html, "data-input-schema") };
};

/** Separate what describes an email from what it shows. */
export const readEmailDocument = (
  document: HtmlDocument,
  isStylesheet: ((path: string) => boolean) | undefined,
  reportAt: ReportAt,
  /** `named` when the message has its subject from elsewhere, as an issue has. */
  { named = false }: { readonly named?: boolean } = {},
): EmailMetadata => {
  let title: HtmlElement | undefined;
  let preheader: HtmlAttribute | undefined;
  const stylesheets: string[] = [];
  const blocks: StyleBlock[] = [];
  const shell = readShell(document, reportAt);
  const report = (
    range: { readonly start: number; readonly end: number },
    code: DiagnosticCode,
    message: string,
    fix: string,
    severity?: "warning",
  ): void => reportAt(document, range, code, message, fix, severity);
  const allow = (element: HtmlElement, allowed: ReadonlySet<string>): void => {
    for (const item of element.attributes)
      if (!allowed.has(item.name))
        report(
          item,
          "unsupported-attribute",
          `<${element.tag}> does not take \`${item.name}\` here.`,
          "Remove it.",
        );
  };
  const meta = (element: HtmlElement): void => {
    const name = literal(element, "name")?.trim().toLowerCase();
    if (name === "preheader") {
      if (preheader !== undefined)
        report(
          element,
          "misplaced-metadata",
          "The email has two preheaders.",
          'Keep one <meta name="preheader">.',
        );
      else preheader = attributeOf(element, "content");
      if (preheader === undefined)
        report(
          element,
          "missing-attribute",
          "The preheader has no text.",
          'Write <meta name="preheader" content="…">.',
        );
      return;
    }
    const charset = literal(element, "charset");
    const equivalent = literal(element, "http-equiv")?.trim().toLowerCase();
    const key = charset === undefined ? (equivalent ?? name ?? "") : "charset";
    if (writtenMeta(key, charset ?? literal(element, "content") ?? "")) return;
    if (PAGE_META.has(key))
      report(
        element,
        "unsupported-head",
        `The message does not carry \`${key}\` metadata, which describes a web page.`,
        "Remove it.",
        "warning",
      );
    else
      report(
        element,
        "unsupported-head",
        key === "charset" || key === "content-type"
          ? "A message is always sent as UTF-8."
          : key === "color-scheme" || key === "supported-color-schemes"
            ? "Every message declares `light dark`; one mode cannot be turned off."
            : key === "viewport"
              ? "Every message declares `width=device-width, initial-scale=1`."
              : key === "refresh" || key.startsWith("content-security")
                ? `A message cannot carry \`http-equiv="${key}"\`; mail clients do not load or navigate it like a page.`
                : `The compiler writes the document's metadata, and it has no \`${key || "unnamed"}\` entry.`,
        key === "color-scheme" || key === "supported-color-schemes"
          ? "Remove it, and set the dark colors in theme.css under @media (prefers-color-scheme: dark)."
          : 'Remove it. An entry sets <title>, <meta name="preheader">, <link rel="stylesheet"> and <style>.',
      );
  };
  const link = (element: HtmlElement): void => {
    allow(element, new Set(["rel", "href", "type"]));
    const href = attributeOf(element, "href");
    const reference = literal(element, "href");
    const rel = literal(element, "rel")?.trim().toLowerCase();
    if (rel !== "stylesheet" || href === undefined || reference === undefined) {
      report(
        element,
        "misplaced-metadata",
        "A <link> names one of the project's stylesheets.",
        'Write <link rel="stylesheet" href="./styles.css">.',
      );
      return;
    }
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(reference)) {
      report(
        href,
        "unsupported-head",
        "Mail clients do not load a stylesheet or a font service from the web.",
        "Add the file to the project. A font is an @font-face in theme.css with a .woff2 beside it.",
      );
      return;
    }
    const path = resolveFromDirectory(projectDirectory(document.file), reference);
    if (path?.endsWith(".css") === true && isStylesheet?.(path) !== false) stylesheets.push(path);
    else
      report(
        href,
        "unresolved-asset",
        `\`${reference}\` is not a stylesheet in the project.`,
        "Name a .css file by its path from this file.",
      );
  };
  const take = (element: HtmlElement): void => {
    switch (element.tag) {
      case "title":
        allow(element, new Set());
        if (title === undefined) title = element;
        else
          report(element, "misplaced-metadata", "The email has two subjects.", "Keep one <title>.");
        return;
      case "meta":
        allow(element, META_ATTRIBUTES);
        meta(element);
        return;
      case "link":
        link(element);
        return;
      case "style": {
        const block = styleBlock(document, element, blocks.length + 1, reportAt);
        blocks.push(block);
        stylesheets.push(block.path);
        return;
      }
      default:
        report(
          opening(element),
          "unsupported-head",
          element.tag === "base"
            ? "Every address in a message is written whole, so <base> has nothing to change."
            : `A message cannot carry <${element.tag}>; mail clients run no scripts.`,
          "Remove it.",
        );
    }
  };
  for (const element of shell.metadata.toSorted((left, right) => left.start - right.start))
    take(element);
  if (title === undefined && !named)
    report(
      { start: 0, end: 0 },
      "missing-subject",
      "The email has no subject.",
      `Add <title>Order {{ order.number }} has shipped</title> ${shell.html === undefined ? "at the top" : "to <head>"}.`,
    );
  return {
    title,
    preheader,
    ...readShellAttributes(document, shell, reportAt),
    body: shell.body,
    stylesheets,
    blocks,
    content: shell.content,
  };
};
