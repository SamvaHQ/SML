import { generate, ident, parse, walk, type CssNode } from "css-tree";

import { isAssetPath } from "../email/assets";
import { compileSelector, nestSelector } from "../email/css";
import { EmailNode } from "../email/jsx-runtime";
import { matchesSelector, type Ancestry, type EmailElementNode } from "../email/selectors";
import { importTarget, projectDirectory, resolveFromDirectory } from "../email/theme-imports";
import { checkTemplate, introducedErrors } from "../sml/check-template";
import type { SourceRange, SourceReplacement } from "../source-edit";
import { THEME_COLORS, THEME_TOKENS } from "../theme-css";
import { encodeAttribute, encodeText, lineIndent } from "./edit";
import { STRUCTURAL } from "./lower";
import { namedFiles, reachableComponents } from "./lower-entry";
import {
  elementsOf,
  isInputPath,
  literalOf,
  parseHtml,
  type HtmlAttribute,
  type HtmlElement,
  type HtmlNode,
  type ValuePart,
} from "./parse";
import { insertBeside, isBrandTag, isComponentTag, sectionElement, wayTo } from "./section";
import { EACH } from "./text";
import type { TemplateTrace } from "./trace";

// A section taken out of one message and put into another. What travels is the source its author
// wrote with a list of everything it leans on: the fields it reads, its components, its styles and
// its images. The destination is read afresh, so a stored section is treated as text from anyone.

/** A field a section reads, which the message it goes into has to supply. */
export interface SectionInput {
  /** As the section writes it: `order.number`, or `item.name` inside a row. */
  readonly path: string;
  readonly uses: readonly ("text" | "attribute" | "condition" | "list")[];
  /**
   * Where the value came from when it is no plain field of the input: the row around the section,
   * its message's preparation, or a language's strings. It means nothing elsewhere until it is mapped.
   */
  readonly scope?: "row" | "computed" | "translation" | undefined;
  /** The type the message declared for it. */
  readonly type?: string | undefined;
  /** What each row of a list has to hold. */
  readonly fields?: readonly string[] | undefined;
}

export interface PortableSection {
  readonly version: 1;
  /** The authored source, with no indentation of its own and images named from the project root. */
  readonly markup: string;
  readonly inputs: readonly SectionInput[];
  /** Every component it uses, with the ones those use. */
  readonly components: readonly { readonly path: string; readonly source: string }[];
  /** The project's own rules for the classes it uses. */
  readonly css: string;
  /** What it takes from the theme or variables beyond what every project has: `--color-mint`, `@utility card`. */
  readonly theme: readonly string[];
  /** Images by path, each with the identity its host gave the bytes. */
  readonly assets: readonly { readonly path: string; readonly digest: string }[];
}

/** What a project holds, as far as a section can lean on it. */
export interface SectionProject {
  /** Its text files. */
  readonly files: Readonly<Record<string, string>>;
  /** Its images by path, each with an identity that is equal exactly when the bytes are. */
  readonly assets: Readonly<Record<string, string>>;
  readonly trace: TemplateTrace;
  /** The theme of the brand the project uses, when its host supplies one. */
  readonly brandCss?: string | undefined;
}

export type SectionExtraction =
  | { readonly ok: true; readonly section: PortableSection }
  | { readonly ok: false; readonly reason: string };

/** Another field of the destination, or words in place of the field. */
export type SectionValue = { readonly path: string } | { readonly text: string };

export type SectionPlan =
  | {
      readonly ok: true;
      readonly file: string;
      readonly replacements: readonly SourceReplacement[];
      /** Component files to add in the same edit. */
      readonly adds: readonly { readonly file: string; readonly content: string }[];
      /** Images to add in the same edit: the section's path, and the path to give it here. */
      readonly assets: readonly { readonly from: string; readonly to: string }[];
      /** What the section takes from a theme that this project's does not define. */
      readonly missingTheme: readonly string[];
    }
  /** Fields that need a place to come from. Ask, and plan again with `inputs`. */
  | { readonly ok: false; readonly kind: "inputs"; readonly missing: readonly SectionInput[] }
  | { readonly ok: false; readonly kind: "refused"; readonly reason: string };

const COMPONENT_PATH = /^components\/([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\.html$/;
const componentPath = (tag: string): string => `components/${tag}.html`;

/** Query parameters that let whoever holds the address in, and an address that names a user. */
const PRIVATE_ADDRESS =
  /[?&](?:x-(?:amz|goog)-(?:signature|credential|security-token)|signature|sig|token|access_token|api_?key|auth|key-pair-id)=[^&\s]|^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i;

const FRAGMENT = "templates/section/email.html";

/** The class names an element writes. */
const classesIn = (elements: readonly HtmlElement[]): readonly string[] =>
  elements.flatMap((element) =>
    element.attributes
      .filter(({ name }) => name === "class")
      .flatMap((attribute) =>
        attribute.parts.flatMap((part) => (part.kind === "text" ? part.text.split(/\s+/) : [])),
      )
      .filter((name) => name !== ""),
  );

const loadsFiles = (css: string): boolean =>
  /@import|expression\s*\(/i.test(css) || loadsOutside(css, new Set());

/** Why markup cannot travel, whoever wrote it. */
const unsafe = (source: string, file: string): string | undefined => {
  const { children, damage, findings } = parseHtml(file, source);
  const broken = damage[0]?.finding ?? findings.find(({ severity }) => severity !== "warning");
  if (broken !== undefined) return `${broken.message} ${broken.fix}`;
  for (const { tag, attributes, openEnd, contentEnd } of elementsOf(children)) {
    // A component's own styles go with it as they are, so a file they name would be missing.
    if (tag === "style" && loadsFiles(source.slice(openEnd, contentEnd ?? openEnd)))
      return "Its styles load a file, which cannot go with it.";
    if (["script", "iframe", "object", "embed", "base", "form"].includes(tag))
      return `A section cannot hold <${tag}>.`;
    for (const attribute of attributes) {
      if (/^on/i.test(attribute.name)) return `A section cannot run \`${attribute.name}\`.`;
      const written = attribute.parts
        .map((part) => (part.kind === "text" ? part.text : ""))
        .join("");
      if (/^\s*(?:javascript|vbscript|data):/i.test(written))
        return `\`${attribute.name}\` holds an address a message cannot carry.`;
      if (PRIVATE_ADDRESS.test(written))
        return `\`${attribute.name}\` holds a private or signed address. Use a public one, or an image of the project.`;
    }
  }
  return undefined;
};

/** One place a path is read: the characters that name it, and what surrounds them. */
interface Read extends SourceRange {
  readonly path: string;
  readonly use: SectionInput["uses"][number];
  readonly write: (value: SectionValue) => string;
}

const readsOf = (source: string, top: readonly HtmlElement[]): readonly Read[] => {
  const found: Read[] = [];
  const placeholders = (
    parts: readonly ValuePart[],
    scope: ReadonlySet<string>,
    use: Read["use"],
    encode: (text: string) => string,
  ): void => {
    for (const part of parts)
      if (part.kind === "path" && !scope.has(part.path.split(".")[0]!))
        found.push({
          start: part.start,
          end: part.end,
          path: part.path,
          use,
          write: (value) => ("path" in value ? `{{ ${value.path} }}` : encode(value.text)),
        });
  };
  const written = (attribute: HtmlAttribute): string =>
    source.slice(attribute.valueStart, attribute.valueEnd);
  const visit = (element: HtmlElement, bound: ReadonlySet<string>): void => {
    const each = element.attributes.find(({ name }) => name === "data-each");
    const loop = each === undefined ? null : EACH.exec(written(each).trim());
    const inside = loop === null ? bound : new Set([...bound, loop[1]!]);
    for (const attribute of element.attributes) {
      const range = { start: attribute.start, end: attribute.end };
      const add = (
        path: string,
        scope: ReadonlySet<string>,
        use: Read["use"],
        write: Read["write"],
      ) => {
        if (!scope.has(path.split(".")[0]!)) found.push({ ...range, path, use, write });
      };
      if (attribute === each) {
        if (loop !== null)
          add(loop[2]!, bound, "list", (value) =>
            "path" in value ? `data-each="${loop[1]} in ${value.path}"` : "",
          );
      } else if (attribute.name === "data-if")
        add(written(attribute).trim(), inside, "condition", (value) =>
          "path" in value ? `data-if="${value.path}"` : "",
        );
      else if (attribute.name.startsWith("data-bind-"))
        add(written(attribute).trim(), inside, "attribute", (value) =>
          "path" in value
            ? `${attribute.name}="${value.path}"`
            : `${attribute.name.slice("data-bind-".length)}="${encodeAttribute(value.text, '"')}"`,
        );
      else if (!STRUCTURAL.has(attribute.name)) {
        const quote = source[attribute.valueStart - 1] === "'" ? "'" : '"';
        placeholders(attribute.parts, inside, "attribute", (text) => encodeAttribute(text, quote));
      }
    }
    for (const child of element.children)
      if (child.kind === "element") visit(child, inside);
      else placeholders(child.parts, inside, "text", encodeText);
  };
  for (const element of top) visit(element, new Set());
  return found;
};

/** What each row of every list of a section reads, by the path of the list. */
const rowFields = (
  source: string,
  elements: readonly HtmlElement[],
): ReadonlyMap<string, readonly string[]> => {
  const lists = new Map<string, readonly string[]>();
  for (const element of elements) {
    const each = element.attributes.find(({ name }) => name === "data-each");
    const loop =
      each === undefined ? null : EACH.exec(source.slice(each.valueStart, each.valueEnd).trim());
    if (loop === null) continue;
    const inside = source.slice(element.start, element.end);
    const fields = [...inside.matchAll(new RegExp(`\\b${loop[1]}\\.([A-Za-z_][\\w.-]*)`, "g"))].map(
      ([, field]) => field!,
    );
    lists.set(loop[2]!, [...new Set([...(lists.get(loop[2]!) ?? []), ...fields])].toSorted());
  }
  return lists;
};

const rowVariables = (source: string, file: string, range: SourceRange): ReadonlySet<string> =>
  new Set(
    elementsOf(parseHtml(file, source).children)
      .filter(({ start, end }) => start < range.start && range.end <= end)
      .flatMap(({ attributes }) =>
        attributes
          .filter(({ name }) => name === "data-each")
          .flatMap(
            (each) => EACH.exec(source.slice(each.valueStart, each.valueEnd).trim())?.[1] ?? [],
          ),
      ),
  );

const scopeOf = (path: string, rows: ReadonlySet<string>): SectionInput["scope"] => {
  const root = path.split(".")[0]!;
  if (rows.has(root)) return "row";
  return root === "view" ? "computed" : root === "strings" ? "translation" : undefined;
};

// ── Styles ────────────────────────────────────────────────────────────────────

/** The project's stylesheets the message loads. Another one says nothing about how it looks. */
const styleSheets = ({ files, trace }: SectionProject): readonly (readonly [string, string])[] =>
  Object.entries(files).filter(([path]) => path.endsWith(".css") && trace.files.includes(path));

/** The project stylesheet an `@import` brings in. */
const importedSheet = (
  node: CssNode,
  path: string,
  sheets: ReadonlyMap<string, string>,
): string | undefined => {
  if (node.type !== "Atrule" || node.name.toLowerCase() !== "import") return undefined;
  const { target } = importTarget(node);
  const found =
    target === undefined
      ? undefined
      : resolveFromDirectory(projectDirectory(path), target.replace(/[?#].*$/, ""));
  return found !== undefined && sheets.has(found) ? found : undefined;
};

/** The styles a file writes itself, each with the width or appearance it is for. */
const styleBlocks = (
  path: string,
  source: string,
  elements: readonly HtmlElement[],
): readonly (readonly [string, string])[] =>
  elements
    .filter(({ tag }) => tag === "style")
    .map((element) => {
      const css = source.slice(element.openEnd, element.contentEnd ?? element.openEnd);
      const media = element.attributes.find(({ name }) => name === "media");
      const query = media === undefined ? "" : (literalOf(media) ?? "");
      return [path, query === "" ? css : `@media ${query} { ${css} }`];
    });

/**
 * Every style the message loads, in the order they apply: the theme with each import where it is
 * written, then its components' own, then what the message links and writes itself. One that comes
 * twice counts where it comes last. A component in `apart` brings its styles along.
 */
const styleSources = (
  project: SectionProject,
  apart: ReadonlySet<string> = new Set(),
): readonly (readonly [string, string])[] => {
  const { files, trace } = project;
  const sheets = new Map(styleSheets(project));
  const ordered = new Map<string, readonly [string, string]>();
  const put = (key: string, path: string, css: string): void => {
    ordered.delete(key);
    ordered.set(key, [path, css]);
  };
  const parsed = new Map(
    [...sheets].map(([path, css]) => {
      const sheet = parse(css, { positions: true, parseValue: false, parseRulePrelude: false });
      const imports = (sheet.type === "StyleSheet" ? [...sheet.children] : []).flatMap((node) => {
        const target = importedSheet(node, path, sheets);
        return target === undefined || node.loc == null
          ? []
          : [{ target, start: node.loc.start.offset, end: node.loc.end.offset }];
      });
      return [path, { css, imports }] as const;
    }),
  );
  const expand = (path: string, above: readonly string[]): void => {
    const { css, imports } = parsed.get(path)!;
    let from = 0;
    for (const { target, start, end } of imports) {
      put(`${path}@${from}`, path, css.slice(from, start));
      if (target !== path && !above.includes(target)) expand(target, [...above, path]);
      from = end;
    }
    put(`${path}@${from}`, path, css.slice(from));
  };
  const imported = new Set(
    [...parsed.values()].flatMap(({ imports }) => imports.map((item) => item.target)),
  );
  for (const path of sheets.keys()) if (!imported.has(path)) expand(path, []);

  const source = files[trace.entry] ?? "";
  const document = parseHtml(trace.entry, source);
  for (const { file, source: text, children } of reachableComponents(document, files).values())
    if (!apart.has(file))
      for (const [index, [path, css]] of styleBlocks(file, text, elementsOf(children)).entries())
        put(`${path}?${index}`, path, css);
  for (const element of elementsOf(document.children)) {
    const href = element.attributes.find(({ name }) => name === "href");
    const linked =
      element.tag !== "link" || href === undefined
        ? undefined
        : resolveFromDirectory(projectDirectory(trace.entry), literalOf(href) ?? "");
    const css = linked === undefined ? undefined : sheets.get(linked);
    // Only the theme's imports are followed, and those are in place already.
    if (linked !== undefined && css !== undefined) {
      for (const key of [...ordered.keys()]) if (key.startsWith(`${linked}@`)) ordered.delete(key);
      put(`${linked}@0`, linked, css);
    }
    for (const [path, block] of styleBlocks(trace.entry, source, [element]))
      put(`${path}?${element.start}`, path, block);
  }
  return [...ordered.values()];
};

/** The parser leaves a rule inside a rule as it is written, unless it starts with `&`. */
const nestedIn = (node: CssNode): readonly CssNode[] | undefined => {
  const sheet = node.type === "Raw" && node.value.includes("{") ? parse(node.value) : undefined;
  const rules = (sheet?.type === "StyleSheet" ? [...sheet.children] : []).filter(
    ({ type }) => type === "Rule" || type === "Atrule",
  );
  return rules.length === 0 ? undefined : rules;
};

const selectorClasses = (node: CssNode): readonly string[] => {
  const names: string[] = [];
  walk(node, (part) => {
    if (part.type === "ClassSelector") names.push(ident.decode(part.name));
    else names.push(...(nestedIn(part) ?? []).flatMap(selectorClasses));
  });
  return names;
};

/** A selector's classes under other names, and what it names once they are. */
const renamedSelector = (
  selector: string,
  names: ReadonlyMap<string, string>,
): { readonly text: string; readonly classes: readonly string[] } => {
  const node = parse(selector, { context: "selector" });
  const classes = selectorClasses(node);
  walk(node, (part) => {
    if (part.type !== "ClassSelector") return;
    const name = ident.decode(part.name);
    part.name = ident.encode(names.get(name) ?? name);
  });
  return { text: generate(node), classes };
};

/** An element where it is drawn, with what follows it, which a position in a list asks about. */
interface Spot extends Ancestry {
  readonly parent: Spot | undefined;
  readonly following: readonly EmailElementNode[];
}

/** What stands around a place in a message once its components are drawn. */
type Surroundings = Omit<Spot, "element">;

/** What a section is made of, and where it stands, as far as a selector can ask. */
interface Standing {
  readonly used: ReadonlySet<string>;
  /** The tags it draws, or undefined when a part of it is drawn by the compiler. */
  readonly tags: ReadonlySet<string> | undefined;
  /** The ids it writes. */
  readonly ids: ReadonlySet<string>;
  /** The tags each class is on. */
  readonly tagged: ReadonlyMap<string, ReadonlySet<string>>;
  /** Its outermost element, or undefined when a component draws that. */
  readonly root: HtmlElement | undefined;
  /** Absent for rules that came with the section, which ask for nothing outside it. */
  readonly around?: Surroundings | undefined;
}

const HEAD_TAGS: ReadonlySet<string> = new Set(["title", "meta", "link", "style"]);

const drawn = (tag: string, element?: HtmlElement): EmailElementNode =>
  EmailNode.Element({
    tag,
    props: {
      ...Object.fromEntries(
        (element?.attributes ?? []).flatMap((attribute) => {
          const value = literalOf(attribute);
          return value === undefined ? [] : [[attribute.name, value]];
        }),
      ),
      ...(element === undefined ? {} : { class: classesIn([element]).join(" ") }),
    },
    children: [],
    origins: [],
    authored: true,
  });

/** Follow the way to an element, through the slot of each component on it. */
const surroundings = (
  nodes: readonly HtmlNode[],
  start: number,
  files: Readonly<Record<string, string>>,
  outside: Surroundings,
  above: readonly string[] = [],
): Surroundings => {
  let { parent, previous: before, following: after } = outside;
  let siblings = nodes;
  for (const element of wayTo(nodes, start) ?? []) {
    const beside = siblings.filter(
      (node): node is HtmlElement => node.kind === "element" && !HEAD_TAGS.has(node.tag),
    );
    const previous = [
      ...before,
      ...beside.filter((node) => node.start < element.start).map((node) => drawn(node.tag, node)),
    ];
    const following = [
      ...beside.filter((node) => node.start > element.start).map((node) => drawn(node.tag, node)),
      ...after,
    ];
    if (element.start === start) return { parent, previous, following };
    const path = componentPath(element.tag);
    const inside =
      files[path] === undefined || above.includes(path)
        ? []
        : parseHtml(path, files[path]).children;
    const slot = elementsOf(inside).find(({ tag }) => tag === "slot");
    if (slot === undefined) {
      parent = { element: drawn(element.tag, element), parent, previous, following };
      before = [];
      after = [];
    } else
      ({
        parent,
        previous: before,
        following: after,
      } = surroundings(inside, slot.start, files, { parent, previous, following }, [
        ...above,
        path,
      ]));
    siblings = element.children;
  }
  return { parent, previous: before, following: after };
};

/** What stands around an element of a file. A message has a body whether it writes one or not. */
const placeOf = (
  { files, trace }: SectionProject,
  file: string,
  element: HtmlElement,
): Surroundings => {
  const { children } = parseHtml(file, files[file] ?? "");
  const outermost = wayTo(children, element.start)?.[0]?.tag;
  const implied =
    file !== trace.entry || outermost === "html"
      ? []
      : outermost === "body"
        ? ["html"]
        : ["html", "body"];
  const parent = implied.reduce<Spot | undefined>(
    (outer, tag) => ({ element: drawn(tag), parent: outer, previous: [], following: [] }),
    undefined,
  );
  return surroundings(children, element.start, files, { parent, previous: [], following: [] });
};

/** A selector as its compounds, with what joins each to the next. */
const compoundsOf = (selector: CssNode): readonly [readonly CssNode[][], readonly string[]] => {
  const compounds: CssNode[][] = [[]];
  const joins: string[] = [];
  for (const part of selector.type === "Selector" ? selector.children : [])
    if (part.type === "Combinator") {
      joins.push(part.name.trim());
      compounds.push([]);
    } else compounds.at(-1)!.push(part);
  return [compounds, joins];
};

/** The selectors a pseudo-class such as `:not()` lists. */
const listed = (pseudo: CssNode): readonly CssNode[] =>
  pseudo.type === "PseudoClassSelector"
    ? [...(pseudo.children ?? [])].flatMap((item) =>
        item.type === "SelectorList" ? [...item.children] : [],
      )
    : [];

/** Whether the element at a position, from one, is one that `2n+1`, `odd` or `3` names. */
const isNth = (pseudo: CssNode, position: number): boolean => {
  const [nth] = pseudo.type === "PseudoClassSelector" ? [...(pseudo.children ?? [])] : [];
  if (nth?.type !== "Nth" || nth.selector != null) return false;
  const [step, first] =
    nth.nth.type === "AnPlusB"
      ? [Number(nth.nth.a ?? 0), Number(nth.nth.b ?? 0)]
      : [2, nth.nth.name === "odd" ? 1 : 0];
  const past = position - first;
  return step === 0 ? past === 0 : past % step === 0 && past / step >= 0;
};

/**
 * Whether a pseudo-class holds for an element of the message as it is sent. A state somebody has to
 * bring about, such as `:hover`, does not.
 */
const holds = (pseudo: CssNode, spot: Spot): boolean => {
  if (pseudo.type !== "PseudoClassSelector") return false;
  const { element, parent, previous, following } = spot;
  const ofType = (items: readonly EmailElementNode[]) =>
    items.filter(({ tag }) => tag === element.tag).length;
  switch (pseudo.name.toLowerCase()) {
    case "not":
      return !listed(pseudo).some((item) => matchesAt(...compoundsOf(item), spot));
    case "is":
    case "where":
      return listed(pseudo).some((item) => matchesAt(...compoundsOf(item), spot));
    case "root":
      return parent === undefined;
    case "first-child":
      return previous.length === 0;
    case "last-child":
      return following.length === 0;
    case "only-child":
      return previous.length + following.length === 0;
    case "nth-child":
      return isNth(pseudo, previous.length + 1);
    case "nth-last-child":
      return isNth(pseudo, following.length + 1);
    case "first-of-type":
      return ofType(previous) === 0;
    case "last-of-type":
      return ofType(following) === 0;
    case "only-of-type":
      return ofType(previous) + ofType(following) === 0;
    case "nth-of-type":
      return isNth(pseudo, ofType(previous) + 1);
    case "nth-last-of-type":
      return isNth(pseudo, ofType(following) + 1);
    default:
      return false;
  }
};

const isPseudo = ({ type }: CssNode): boolean =>
  type === "PseudoClassSelector" || type === "PseudoElementSelector";

/** Whether an element is what a selector's last compound names, among what the rest names. */
const matchesAt = (
  compounds: readonly (readonly CssNode[])[],
  joins: readonly string[],
  spot: Spot,
): boolean => {
  const last = compounds.at(-1)!;
  const plain = last.filter((part) => !isPseudo(part)).map((part) => generate(part));
  if (!matchesSelector(compileSelector(plain.length === 0 ? "*" : plain.join("")), spot))
    return false;
  if (!last.filter(isPseudo).every((part) => holds(part, spot))) return false;
  if (compounds.length === 1) return true;
  const { element, parent, previous, following } = spot;
  const outer = (other: Spot | undefined): boolean =>
    other !== undefined && matchesAt(compounds.slice(0, -1), joins.slice(0, -1), other);
  const sibling = (index: number): Spot | undefined =>
    previous[index] === undefined
      ? undefined
      : {
          element: previous[index],
          parent,
          previous: previous.slice(0, index),
          following: [...previous.slice(index + 1), element, ...following],
        };
  switch (joins.at(-1)) {
    case ">":
      return outer(parent);
    case "+":
      return outer(sibling(previous.length - 1));
    case "~":
      return previous.some((_, index) => outer(sibling(index)));
    default: {
      for (let above = parent; above !== undefined; above = above.parent)
        if (outer(above)) return true;
      return false;
    }
  }
};

/** Whether the elements around the section are what the start of a selector asks for. */
const standsIn = (
  outer: readonly (readonly CssNode[])[],
  joins: readonly string[],
  first: readonly CssNode[],
  { root, around }: Standing,
  names: ReadonlyMap<string, string>,
): boolean => {
  if (around === undefined) return false;
  // Anything below the section's outermost element is as far inside of what is around it. What is
  // kept of the selector still says its own pseudo-classes.
  const inner = joins.at(-1) === "" || root === undefined ? [] : first;
  const element = drawn(root?.tag ?? "*", root);
  const classes =
    root === undefined ? [] : classesIn([root]).map((name) => names.get(name) ?? name);
  return matchesAt([...outer, inner.filter((part) => !isPseudo(part))], joins, {
    ...around,
    element: { ...element, props: { ...element.props, class: classes.join(" ") } },
  });
};

/** What decides between two rules before their order does: ids, then classes, then tags. */
type Weight = readonly [ids: number, classes: number, tags: number];

const compareWeights = (left: Weight, right: Weight): number =>
  left[0] - right[0] || left[1] - right[1] || left[2] - right[2];

const sumOf = (weights: readonly Weight[]): Weight =>
  weights.reduce<Weight>(
    (sum, item) => [sum[0] + item[0], sum[1] + item[1], sum[2] + item[2]],
    [0, 0, 0],
  );

const weightOf = (part: CssNode): Weight => {
  switch (part.type) {
    case "Selector":
      return sumOf([...part.children].map(weightOf));
    case "IdSelector":
      return [1, 0, 0];
    case "ClassSelector":
    case "AttributeSelector":
      return [0, 1, 0];
    case "TypeSelector":
      return [0, 0, part.name === "*" ? 0 : 1];
    case "PseudoElementSelector":
      return [0, 0, 1];
    case "PseudoClassSelector": {
      const name = part.name.toLowerCase();
      if (name === "where") return [0, 0, 0];
      // These weigh as much as the heaviest selector they list.
      return ["is", "not", "has"].includes(name)
        ? (listed(part).map(weightOf).toSorted(compareWeights).at(-1) ?? [0, 0, 0])
        : [0, 1, 0];
    }
    default:
      return [0, 0, 0];
  }
};

/** The classes a part of a selector wants an element to have, not those it must be without. */
const classesAsked = (part: CssNode): readonly string[] =>
  part.type === "PseudoClassSelector" && part.name.toLowerCase() === "not"
    ? []
    : selectorClasses(part);

/** Whether a section can be what a part of a selector asks, by the classes it uses. */
const namesUsed = (part: CssNode, used: ReadonlySet<string>): boolean => {
  if (part.type === "ClassSelector") return used.has(ident.decode(part.name));
  if (part.type !== "PseudoClassSelector" || part.name.toLowerCase() === "not") return true;
  const choices = listed(part);
  return (
    choices.length === 0 ||
    choices.some((choice) => selectorClasses(choice).every((name) => used.has(name)))
  );
};

/**
 * A selector as it reads inside the section, once for each way it can hold there. What it asks of
 * the elements around the section is left behind when they are that. When they are not, the rule
 * never styled this section.
 *
 * What is left behind had weight. A class of the section is repeated for each class, and the tag it
 * is on stands for any tags. Nothing stands for an id. `weight` is what the whole selector had, so
 * that rules are put in that order, and a section where that is not enough is refused.
 */
const localSelectors = (
  selector: CssNode,
  standing: Standing,
  names: ReadonlyMap<string, string>,
): readonly { readonly text: string; readonly weight: Weight }[] => {
  if (selector.type !== "Selector") return [];
  const [compounds, joins] = compoundsOf(selector);
  const { used, tags, ids, tagged } = standing;
  const written = new Map([...names].map(([name, to]) => [to, name]));
  const inside = compounds.map(
    (compound) =>
      compound.every((part) =>
        part.type === "IdSelector" ? ids.has(part.name) : namesUsed(part, used),
      ) &&
      (tags === undefined ||
        compound.every(
          (part) =>
            part.type !== "TypeSelector" || part.name === "*" || tags.has(part.name.toLowerCase()),
        )),
  );
  if (!inside.at(-1)) return [];
  const found: { readonly text: string; readonly weight: Weight }[] = [];
  for (let from = inside.lastIndexOf(false) + 1; from < compounds.length; from += 1) {
    const kept = compounds.slice(from);
    // Without a class of its own, what the rule meant depends on what it was inside of.
    if (kept.flat().flatMap(classesAsked).length === 0) break;
    const outer = compounds.slice(0, from);
    if (from > 0 && !standsIn(outer, joins.slice(0, from), kept[0]!, standing, names)) continue;
    const weight = weightOf(selector);
    const [, classes, types] = sumOf(outer.flat().map(weightOf));
    const bearer = kept.findLastIndex((compound) =>
      compound.some(({ type }) => type === "ClassSelector"),
    );
    const [name] = (kept[bearer] ?? [])
      .filter(({ type }) => type === "ClassSelector")
      .flatMap(selectorClasses);
    const on = [...(tagged.get(written.get(name ?? "") ?? name ?? "") ?? [])];
    const plain = kept[bearer]?.some(({ type }) => type === "TypeSelector") === false;
    // A component's tag is not what it draws.
    const prefixes = types > 0 && plain && !on.some(isComponentTag) ? on : [""];
    for (const prefix of prefixes.length === 0 ? [""] : prefixes)
      found.push({
        text: kept
          .map((compound, index) => {
            const join = index === 0 ? "" : joins[from + index - 1]!;
            const own = compound.map((part) => generate(part)).join("");
            const more =
              index === bearer && name !== undefined
                ? `.${ident.encode(name)}`.repeat(classes)
                : "";
            return `${index === 0 ? "" : join === "" ? " " : ` ${join} `}${index === bearer ? prefix : ""}${own}${more}`;
          })
          .join(""),
        weight,
      });
  }
  return found;
};

interface CarriedRule {
  /** The classes its selectors name, as the section writes them. */
  readonly classes: readonly string[];
  readonly css: string;
  /** What it sets, which another rule after it can set again. */
  readonly properties: readonly string[];
  /** The cascade layer it is in, which decides over another layer before any order does. */
  readonly layer: string | undefined;
  /** What its selector weighs where it was read. */
  readonly weight: Weight;
  /** What it weighs as `css` writes it, which can be less than that. */
  readonly written: Weight;
  /** What it says. Two that share it are one authored rule, so neither has to win. */
  readonly says: readonly CssNode[];
}

/** The layers every project has, in Tailwind's order. Another one is known only where it is named. */
const LAYERS = ["theme", "base", "components", "utilities"];

/** What only the project's theme file can say, when a rule relies on it. */
const themeOnly = ({ css, layer }: CarriedRule): string | undefined => {
  if (layer !== undefined && !LAYERS.includes(layer)) return `@layer ${layer}`.trimEnd();
  return (
    /@(?:apply|variant)\b/.exec(css)?.[0] ??
    (/--(?:alpha|spacing)\(|\btheme\(/.test(css) ? "a theme function" : undefined)
  );
};

/** Whether two rules may set one thing, so which comes last matters: `margin` and `margin-top`. */
const overlap = (left: CarriedRule, right: CarriedRule): boolean =>
  left.layer === right.layer &&
  left.says !== right.says &&
  left.properties.some((one) =>
    right.properties.some(
      (other) => one === other || one.startsWith(`${other}-`) || other.startsWith(`${one}-`),
    ),
  );

/** What a section's classes and images are called where it goes. */
interface Renames {
  readonly classes: ReadonlyMap<string, string>;
  readonly images: ReadonlyMap<string, string>;
}
const NO_RENAMES: Renames = { classes: new Map(), images: new Map() };

/** At-rules that hold other rules and say when, or over what, those count. */
const GROUPS: ReadonlySet<string> = new Set(["media", "supports", "container", "layer"]);

const rulesFor = (
  sources: readonly (readonly [string, string])[],
  standing: Standing,
  { classes: names, images }: Renames = NO_RENAMES,
  /** The names the section's classes have already in these rules. */
  known: ReadonlyMap<string, string> = NO_RENAMES.classes,
): readonly CarriedRule[] => {
  const rules: CarriedRule[] = [];
  /** Where a block stands: its file, the conditions and layer around it, and whose block it is. */
  interface Within {
    readonly path: string;
    readonly wrap: (css: string) => string;
    readonly layer?: string | undefined;
    readonly selectors?: readonly string[] | undefined;
  }
  const read = (nodes: readonly CssNode[], within: Within): void => {
    const { path, wrap, layer, selectors } = within;
    const own: CssNode[] = [];
    const nested: (() => void)[] = [];
    for (const node of nodes.flatMap((item) => nestedIn(item) ?? [item])) {
      if (node.type === "Rule") {
        const asked =
          node.prelude.type === "SelectorList"
            ? [...node.prelude.children].map((item) => generate(item))
            : [];
        const { children } = node.block;
        const inside = selectors?.flatMap((outer) =>
          asked.map((item) => nestSelector(outer, item)),
        );
        nested.push(() => read([...children], { ...within, selectors: inside ?? asked }));
        continue;
      }
      const name = node.type === "Atrule" ? node.name.toLowerCase() : "";
      if (node.type !== "Atrule" || node.block === null || !GROUPS.has(name)) {
        own.push(node);
        continue;
      }
      const prelude = node.prelude === null ? "" : generate(node.prelude);
      const { children } = node.block;
      nested.push(() =>
        read([...children], {
          ...within,
          wrap: (css) => wrap(`@${name}${prelude === "" ? "" : ` ${prelude}`} { ${css} }`),
          layer: name === "layer" ? (layer === undefined ? prelude : `${layer}.${prelude}`) : layer,
        }),
      );
    }
    if (selectors !== undefined && own.length > 0) rule(selectors, own, path, wrap, layer);
    for (const visit of nested) visit();
  };
  const rule = (
    asked: readonly string[],
    parts: readonly CssNode[],
    path: string,
    wrap: (css: string) => string,
    layer: string | undefined,
  ): void => {
    const selectors = asked.flatMap((selector) =>
      localSelectors(parse(selector, { context: "selector" }), standing, known).map((item) => ({
        ...renamedSelector(item.text, names),
        weight: item.weight,
        written: weightOf(parse(item.text, { context: "selector" })),
      })),
    );
    if (selectors.length === 0) return;
    for (const node of parts)
      walk(node, (part) => {
        if (part.type !== "Url" || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(part.value)) return;
        const target = part.value.startsWith("/")
          ? part.value.slice(1)
          : resolveFromDirectory(projectDirectory(path), part.value);
        if (target !== undefined) part.value = `/${images.get(target) ?? target}`;
      });
    const body = parts.map((part) => generate(part).replace(/;$/, "")).join("; ");
    const properties = parts.flatMap((part) =>
      part.type === "Declaration" ? [part.property] : [],
    );
    // Each weight is a rule of its own, so that they can be put in order.
    const groups = Map.groupBy(selectors, ({ weight, written }) => [...weight, ...written].join());
    for (const group of groups.values())
      rules.push({
        classes: [...new Set(group.flatMap(({ classes }) => classes))],
        css: wrap(`${group.map(({ text }) => text).join(", ")} { ${body}; }`),
        properties,
        layer,
        weight: group[0]!.weight,
        written: group[0]!.written,
        says: parts,
      });
  };
  for (const [path, source] of sources) {
    const sheet = parse(source, { parseCustomProperty: false });
    if (sheet.type === "StyleSheet") read([...sheet.children], { path, wrap: (css) => css });
  }
  // The one that wins comes last, so it still does where only the order tells two apart.
  return rules.toSorted((left, right) => compareWeights(left.weight, right.weight));
};

const STANDARD_THEME: ReadonlySet<string> = new Set([
  ...THEME_COLORS.map((name) => `--color-${name}`),
  ...THEME_TOKENS,
]);

/** What a project's styles define for others to read: every `--variable`, and `@utility name`. */
const definitionsOf = (project: SectionProject): ReadonlySet<string> => {
  const names = new Set<string>();
  const read = (node: CssNode): void =>
    walk(node, (part) => {
      if (part.type === "Declaration" && part.property.startsWith("--")) names.add(part.property);
      else if (part.type === "Atrule" && part.name === "utility" && part.prelude !== null)
        names.add(`@utility ${generate(part.prelude)}`);
      else nestedIn(part)?.forEach(read);
    });
  for (const css of [...styleSources(project).map(([, source]) => source), project.brandCss ?? ""])
    read(parse(css, { parseCustomProperty: false }));
  return names;
};

/** What a section takes from the project's own theme and variables, given everything it writes. */
const themeReads = (
  project: SectionProject,
  classes: ReadonlySet<string>,
  written: string,
): readonly string[] =>
  [...definitionsOf(project)]
    .filter((name) => {
      const literal = name.replace(/[^\w-]/g, "\\$&");
      // One it sets itself comes along.
      if (STANDARD_THEME.has(name) || new RegExp(`(?<![\\w-])${literal}\\s*:`).test(written))
        return false;
      if (name.startsWith("@utility ")) {
        const utility = name.slice("@utility ".length);
        // A variant before it, or `!` after it, is still the same utility.
        const utilities = [...classes].map((item) =>
          item.replace(/^.*:/, "").replace(/^!|!$/g, ""),
        );
        return utility.endsWith("-*")
          ? utilities.some((item) => item.startsWith(utility.slice(0, -1)))
          : utilities.includes(utility);
      }
      const token = /^--(?:color|font|text|radius|shadow|leading|tracking)-(.+)$/.exec(name)?.[1];
      return (
        new RegExp(`(?<![\\w-])${literal}(?![\\w-])`).test(written) ||
        (token !== undefined &&
          [...classes].some((item) => item.replace(/\/\d+$/, "").endsWith(`-${token}`)))
      );
    })
    .toSorted();

// ── Images ────────────────────────────────────────────────────────────────────

/** Attributes whose whole value names an image of the project, with the path it names. */
const imagesIn = (
  elements: readonly HtmlElement[],
  directory: string,
): readonly { readonly attribute: HtmlAttribute; readonly path: string }[] =>
  elements.flatMap(({ attributes }) =>
    attributes.flatMap((attribute) => {
      const value = ["src", "background"].includes(attribute.name)
        ? literalOf(attribute)
        : undefined;
      if (value === undefined || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(value)) return [];
      const path = resolveFromDirectory(directory, value);
      return path === undefined || !isAssetPath(path) ? [] : [{ attribute, path }];
    }),
  );

const rewrite = (
  source: string,
  edits: readonly { readonly start: number; readonly end: number; readonly after: string }[],
): string =>
  edits
    .toSorted((left, right) => right.start - left.start)
    .reduce(
      (text, { start, end, after }) => text.slice(0, start) + after + text.slice(end),
      source,
    );

const relativePath = (from: string, to: string): string => {
  const [here, there] = [projectDirectory(from).split("/").filter(Boolean), to.split("/")];
  let shared = 0;
  while (shared < here.length && here[shared] === there[shared]) shared += 1;
  const up = "../".repeat(here.length - shared);
  return `${up === "" ? "./" : up}${there.slice(shared).join("/")}`;
};

const cssImages = (css: string): readonly string[] =>
  [...css.matchAll(/url\((["']?)\/([^"')]+)\1\)/g)].map(([, , path]) => path!);

// ── Taking a section out ──────────────────────────────────────────────────────

const readFragment = (
  source: string,
): { readonly elements: readonly HtmlElement[]; readonly top: readonly HtmlElement[] } => {
  const { children } = parseHtml(FRAGMENT, source);
  return {
    elements: elementsOf(children),
    top: children.filter((node): node is HtmlElement => node.kind === "element"),
  };
};

/** What a section draws, with the components it brings. */
const standingOf = (
  { elements, top }: ReturnType<typeof readFragment>,
  components: readonly { readonly path: string; readonly source: string }[],
  around?: Surroundings,
): Standing => {
  const all = [
    ...elements,
    ...components.flatMap(({ path, source }) => elementsOf(parseHtml(path, source).children)),
  ];
  const brought = new Set(components.map(({ path }) => path));
  const tagged = new Map<string, Set<string>>();
  for (const element of all)
    for (const name of classesIn([element]))
      tagged.set(name, (tagged.get(name) ?? new Set()).add(element.tag));
  const [root] = top;
  return {
    used: new Set(classesIn(all)),
    tags: all.some(({ tag }) => isComponentTag(tag) && !brought.has(componentPath(tag)))
      ? undefined
      : new Set(all.map(({ tag }) => tag)),
    ids: new Set(
      all.flatMap(({ attributes }) =>
        attributes.flatMap((attribute) =>
          attribute.name === "id" ? [literalOf(attribute) ?? ""] : [],
        ),
      ),
    ),
    tagged,
    root: root === undefined || isComponentTag(root.tag) ? undefined : root,
    around,
  };
};

/** The components a fragment uses, with the ones those use, or the tag that has no file. */
const componentsOf = (
  elements: readonly HtmlElement[],
  files: Readonly<Record<string, string>>,
): { readonly paths: readonly string[] } | { readonly missing: string } => {
  const paths = new Set<string>();
  const queue = [...elements];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (!isComponentTag(next.tag)) continue;
    const path = componentPath(next.tag);
    if (paths.has(path)) continue;
    const source = files[path];
    if (source === undefined) {
      if (isBrandTag(next.tag)) continue;
      return { missing: next.tag };
    }
    paths.add(path);
    queue.push(...elementsOf(parseHtml(path, source).children));
  }
  return { paths: [...paths].toSorted() };
};

/**
 * Take an authored section out of a message with everything it needs to stand in another. A project's
 * rule for a bare tag, such as `p` or `.content p`, is the look of the text around it and stays
 * there: the section takes the one of the message it goes into.
 */
export const extractSection = (
  project: SectionProject & { readonly file: string; readonly range: SourceRange },
): SectionExtraction => {
  const refuse = (reason: string): SectionExtraction => ({ ok: false, reason });
  const { files, assets, trace, file, range } = project;
  const source = files[file];
  const element = source === undefined ? undefined : sectionElement(source, file, range);
  if (source === undefined || element === undefined)
    return refuse("Select this section again. Its source changed.");
  // The spaces of preformatted text are its own, so a section that holds some keeps every one.
  const kept = elementsOf([element]).some(({ tag }) => tag === "pre");
  const indent = kept ? "" : lineIndent(source, element.start);
  const raw = source
    .slice(element.start, element.end)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line, index) => (index > 0 && line.startsWith(indent) ? line.slice(indent.length) : line))
    .join("\n");
  const problem = unsafe(raw, FRAGMENT);
  if (problem !== undefined) return refuse(problem);
  const own = readFragment(raw);
  if (own.elements.some(({ tag }) => tag === "slot"))
    return refuse("This is the layout around a message's content. Save a section inside it.");
  const used = componentsOf(own.elements, files);
  if ("missing" in used) return refuse(`<${used.missing}> has no file in components.`);
  const components = used.paths.map((path) => ({ path, source: files[path]! }));
  for (const component of components) {
    const found = unsafe(component.source, component.path);
    if (found !== undefined) return refuse(`${component.path}: ${found}`);
  }
  const reads = readsOf(raw, own.top);
  if (reads.some(({ path }) => path.split(".")[0] === "props"))
    return refuse(`This part shows what ${file} is given. Save it from the message that uses it.`);
  const rows = rowVariables(source, file, element);
  const lists = rowFields(raw, own.elements);
  const inputs = [...new Set(reads.map(({ path }) => path))]
    .toSorted()
    .map((path): SectionInput => {
      const scope = scopeOf(path, rows);
      const type = trace.declared?.fields.find((field) => field.path === path)?.type;
      const fields = lists.get(path);
      return {
        path,
        uses: [...new Set(reads.filter((read) => read.path === path).map(({ use }) => use))],
        ...(scope === undefined ? {} : { scope }),
        ...(type === undefined ? {} : { type }),
        ...(fields === undefined ? {} : { fields }),
      };
    });
  const standing = standingOf(own, components, placeOf(project, file, element));
  const rules = rulesFor(styleSources(project, new Set(used.paths)), standing);
  if (
    rules.some((rule, index) =>
      rules
        .slice(index + 1)
        .some((later) => overlap(rule, later) && compareWeights(rule.written, later.written) > 0),
    )
  )
    return refuse(
      "Two of its styles set the same thing, and only what is around the section says which wins. Give the one that should win a class of its own.",
    );
  const css = rules.map((rule) => rule.css).join("\n");
  const images = imagesIn(own.elements, projectDirectory(file));
  const named = [
    ...images.map(({ path }) => path),
    ...components.flatMap((item) =>
      imagesIn(elementsOf(parseHtml(item.path, item.source).children), "components").map(
        ({ path }) => path,
      ),
    ),
    ...cssImages(css),
  ];
  const lost = named.find((path) => !Object.hasOwn(assets, path));
  if (lost !== undefined) return refuse(`${lost} is not in the project.`);
  const behind = leavesBehind(raw, file, components);
  if (behind !== undefined) return refuse(behind);
  if (loadsOutside(css, new Set(named))) return refuse(LOADS_OUTSIDE);
  return {
    ok: true,
    section: {
      version: 1,
      markup: rewrite(
        raw,
        images.map(({ attribute, path }) => ({
          start: attribute.start,
          end: attribute.end,
          after: `${attribute.name}="/${encodeAttribute(path, '"')}"`,
        })),
      ),
      inputs,
      components,
      css,
      theme: themeReads(
        project,
        standing.used,
        [css, raw, ...components.map((item) => item.source)].join("\n"),
      ),
      assets: [...new Set(named)].toSorted().map((path) => ({ path, digest: assets[path]! })),
    },
  };
};

// ── Putting a section in ──────────────────────────────────────────────────────

/** The paths a message reads or declares, `*` for any row. */
const knownPaths = ({ values, declared }: TemplateTrace): ReadonlySet<string> => {
  const full = [
    ...values.flatMap(({ input, computed }) =>
      input === undefined || computed !== undefined ? [] : [input],
    ),
    ...(declared?.fields.map(({ path }) => path) ?? []),
  ];
  return new Set(
    full.flatMap((path) => [
      path,
      ...(path.includes(".*") ? [path.slice(0, path.indexOf(".*"))] : []),
    ]),
  );
};

const isSupplied = (input: SectionInput, known: ReadonlySet<string>): boolean =>
  input.scope === undefined &&
  known.has(input.path) &&
  (input.fields ?? []).every((field) => known.has(`${input.path}.*.${field}`));

/** The first name of the same shape that will do: `primary-button-2`. */
const nextName = (name: string, fits: (name: string) => boolean): string => {
  let index = 2;
  while (!fits(`${name}-${index}`)) index += 1;
  return `${name}-${index}`;
};

/** The classes of a style block that go by another name, where it writes them. */
const renamedIn = (css: string, offset: number, names: ReadonlyMap<string, string>) => {
  const edits: { readonly start: number; readonly end: number; readonly after: string }[] = [];
  walk(parse(css, { positions: true }), (part) => {
    const after = part.type === "ClassSelector" ? names.get(ident.decode(part.name)) : undefined;
    if (after !== undefined && part.loc != null)
      edits.push({
        start: offset + part.loc.start.offset + 1,
        end: offset + part.loc.end.offset,
        after: ident.encode(after),
      });
  });
  return edits;
};

const renameClasses = (source: string, file: string, names: ReadonlyMap<string, string>): string =>
  rewrite(
    source,
    elementsOf(parseHtml(file, source).children).flatMap(
      ({ tag, attributes, openEnd, contentEnd }) => {
        if (tag === "style")
          return renamedIn(source.slice(openEnd, contentEnd ?? openEnd), openEnd, names);
        return attributes
          .filter(({ name }) => name === "class")
          .flatMap(({ valueStart, valueEnd }) =>
            [...source.slice(valueStart, valueEnd).matchAll(/[^\s{}]+/g)].flatMap(
              ({ 0: word, index }) => {
                const after = names.get(word);
                const start = valueStart + index;
                return after === undefined ? [] : [{ start, end: start + word.length, after }];
              },
            ),
          );
      },
    ),
  );

const renameTags = (source: string, file: string, names: ReadonlyMap<string, string>): string =>
  rewrite(
    source,
    elementsOf(parseHtml(file, source).children).flatMap((element) => {
      const after = names.get(element.tag);
      if (after === undefined) return [];
      const { length } = element.tag;
      const places = [
        element.start + 1,
        ...(element.contentEnd === null ? [] : [element.contentEnd + 2]),
      ];
      return places.map((start) => ({ start, end: start + length, after }));
    }),
  );

const renameImages = (
  source: string,
  file: string,
  directory: string,
  name: (path: string) => string | undefined,
): string =>
  rewrite(
    source,
    imagesIn(elementsOf(parseHtml(file, source).children), directory).flatMap(
      ({ attribute, path }) => {
        const after = name(path);
        return after === undefined
          ? []
          : [
              {
                start: attribute.start,
                end: attribute.end,
                after: `${attribute.name}="${encodeAttribute(after, '"')}"`,
              },
            ];
      },
    ),
  );

/**
 * Why a file a section shows cannot go with it. Only an image whose whole path stands in one
 * attribute is copied and renamed. One that reaches its place through a component's prop, or in
 * parts, would be looked up in the other project, which can hold another file of that name.
 */
const leavesBehind = (
  markup: string,
  file: string,
  components: readonly { readonly path: string; readonly source: string }[],
): string | undefined => {
  let mark = "copied";
  while ([markup, ...components.map(({ source }) => source)].some((text) => text.includes(mark)))
    mark += "-";
  const marked = (source: string, from: string, directory: string): string =>
    renameImages(source, from, directory, (path) => `/${mark}/${path}`);
  const copied = new Set(
    [
      ...imagesIn(readFragment(markup).elements, projectDirectory(file)),
      ...components.flatMap(({ path, source }) =>
        imagesIn(elementsOf(parseHtml(path, source).children), "components"),
      ),
    ].map(({ path }) => `${mark}/${path}`),
  );
  const named = namedFiles(
    {
      [FRAGMENT]: marked(markup, FRAGMENT, projectDirectory(file)),
      ...Object.fromEntries(
        components.map(({ path, source }) => [path, marked(source, path, "components")]),
      ),
    },
    FRAGMENT,
  );
  const lost = [...named].find((path) => !copied.has(path));
  return lost === undefined
    ? undefined
    : `${lost.slice(lost.lastIndexOf("/") + 1)} cannot go with this section. Only an image whose whole path is written in a src attribute is copied. Write it that way, or use an https address.`;
};

/**
 * Where a message keeps its own styles: after what describes it, or at the end of its last block.
 * Those in layers get a block of their own, which puts the layers in the theme's order.
 */
const styleEdit = (
  source: string,
  file: string,
  css: string,
  layered: boolean,
): SourceReplacement => {
  const top = parseHtml(file, source).children.filter(
    (node): node is HtmlElement => node.kind === "element",
  );
  const html = top.find(({ tag }) => tag === "html");
  const inside =
    html?.children.filter((node): node is HtmlElement => node.kind === "element") ?? top;
  const head = inside.find(({ tag }) => tag === "head");
  const candidates =
    head?.children.filter((node): node is HtmlElement => node.kind === "element") ?? inside;
  // After everything the message loads: a block with a stylesheet after it is not the place.
  const block = candidates.findLast(({ tag }) => tag === "style" || tag === "link");
  if (
    !layered &&
    block?.tag === "style" &&
    block.attributes.length === 0 &&
    block.contentEnd != null
  ) {
    const at = block.contentEnd;
    return { start: at, end: at, before: "", after: `${css}\n` };
  }
  const order = layered ? `@layer ${LAYERS.join(", ")};\n` : "";
  const style = `<style>\n${order}${css}\n</style>`;
  const last = candidates.findLast(({ tag }) => ["title", "meta", "link", "style"].includes(tag));
  const at = last?.end ?? head?.openEnd ?? 0;
  return { start: at, end: at, before: "", after: at === 0 ? `${style}\n` : `\n${style}` };
};

/** Whether styles load anything but the project's own images, however the address is written. */
const loadsOutside = (css: string, known: ReadonlySet<string>): boolean => {
  let outside = false;
  walk(parse(css, { parseCustomProperty: true }), (node) => {
    if (node.type === "Url") outside ||= !known.has(node.value.replace(/^\//, ""));
    // These take an address as a plain string, and an escape can spell any of them.
    else if (node.type === "Function")
      outside ||= /\\|^(?:-webkit-)?image(?:-set)?$|^src$/i.test(node.name);
    // What the parser could not read, nobody checked.
    else if (node.type === "Raw") outside ||= /url|image|src|\\|\/\//i.test(node.value);
  });
  return outside;
};
const LOADS_OUTSIDE = "Its styles load something from outside the project.";

/** Why a section someone stored cannot be trusted to be one. */
const malformed = (section: PortableSection): string | undefined => {
  if (section.version !== 1) return "This section was saved by a version this one cannot read.";
  const component = section.components.find(({ path }) => !COMPONENT_PATH.test(path));
  if (component !== undefined) return `${component.path} is not a component.`;
  const asset = section.assets.find(
    ({ path }) =>
      !isAssetPath(path) || resolveFromDirectory("", path) !== path || /(?:^|\/)\./.test(path),
  );
  if (asset !== undefined) return `${asset.path} is not an image of a project.`;
  if (/<\/?style|@import|expression\s*\(/i.test(section.css))
    return "Its styles hold something a message cannot carry.";
  const known = new Set(section.assets.map(({ path }) => path));
  if (loadsOutside(section.css, known)) return LOADS_OUTSIDE;
  return [{ path: FRAGMENT, source: section.markup }, ...section.components]
    .map(({ path, source }) => unsafe(source, path))
    .find((reason) => reason !== undefined);
};

/**
 * Plan the exact edit that puts a section beside an element of a message. The project keeps every
 * file it has: a component, style or image that is already there is used, and one of the same name
 * that differs is added under another.
 */
export const planSection = (
  section: PortableSection,
  at: SectionProject & {
    readonly file: string;
    readonly beside: SourceRange;
    readonly side: "before" | "after";
    /** Where each field of the section comes from here, by its path in the section. */
    readonly inputs?: Readonly<Record<string, SectionValue>> | undefined;
  },
): SectionPlan => {
  const refuse = (reason: string): SectionPlan => ({ ok: false, kind: "refused", reason });
  const { files, assets, trace, file, beside, side } = at;
  const source = files[file];
  const neighbour = source === undefined ? undefined : sectionElement(source, file, beside);
  if (source === undefined || neighbour === undefined)
    return refuse("Select the place again. Its source changed.");
  const problem = malformed(section);
  if (problem !== undefined) return refuse(problem);

  // What the markup reads decides, not what a stored list claims.
  const own = readFragment(section.markup);
  const [only, ...others] = own.top;
  if (
    only === undefined ||
    others.length > 0 ||
    section.markup.trim() !== section.markup.slice(only.start, only.end)
  )
    return refuse("A section is one element.");
  const used = componentsOf(
    own.elements,
    Object.fromEntries(section.components.map((item) => [item.path, item.source])),
  );
  if ("missing" in used) return refuse(`The section came without its <${used.missing}>.`);
  const reads = readsOf(section.markup, own.top);
  const lists = rowFields(section.markup, own.elements);
  const known = knownPaths(trace);
  const needed = [...new Set(reads.map(({ path }) => path))].map((path): SectionInput => {
    const stated = section.inputs.find((input) => input.path === path);
    const scope = scopeOf(path, new Set()) ?? stated?.scope;
    const fields = lists.get(path);
    return {
      path,
      uses: [...new Set(reads.filter((read) => read.path === path).map(({ use }) => use))],
      ...(scope === undefined ? {} : { scope }),
      ...(stated?.type === undefined ? {} : { type: stated.type }),
      ...(fields === undefined ? {} : { fields }),
    };
  });
  const mapping = new Map(Object.entries(at.inputs ?? {}));
  const missing = needed.filter((input) => {
    const value = mapping.get(input.path);
    if (value === undefined) return !isSupplied(input, known);
    return "text" in value
      ? input.uses.some((use) => use === "condition" || use === "list")
      : !isInputPath(value.path);
  });
  if (missing.length > 0) return { ok: false, kind: "inputs", missing };
  let markup = rewrite(
    section.markup,
    reads.flatMap((read) => {
      const value = mapping.get(read.path);
      return value === undefined
        ? []
        : [{ start: read.start, end: read.end, after: read.write(value) }];
    }),
  );

  // Its images are the ones it came with, whatever a stored list or a value given here says.
  const stated = new Set(section.assets.map(({ path }) => path));
  const absent = [
    ...imagesIn(readFragment(markup).elements, projectDirectory(FRAGMENT)),
    ...section.components.flatMap(({ path, source: text }) =>
      imagesIn(elementsOf(parseHtml(path, text).children), "components"),
    ),
  ].find(({ path }) => !stated.has(path));
  if (absent !== undefined) return refuse(`The section came without ${absent.path}.`);
  const behind = leavesBehind(markup, FRAGMENT, section.components);
  if (behind !== undefined) return refuse(behind);

  // Images: the same bytes at the same path are there already.
  const imageNames = new Map<string, string>();
  const copies: { readonly from: string; readonly to: string }[] = [];
  for (const { path, digest } of section.assets) {
    const same =
      assets[path] === digest
        ? path
        : Object.entries(assets).find(([, other]) => other === digest)?.[0];
    const dot = path.lastIndexOf(".");
    const to =
      same ??
      (Object.hasOwn(assets, path)
        ? `${nextName(path.slice(0, dot), (name) => !Object.hasOwn(assets, name + path.slice(dot)) && !stated.has(name + path.slice(dot)))}${path.slice(dot)}`
        : path);
    if (to !== path) imageNames.set(path, to);
    if (same === undefined) copies.push({ from: path, to });
  }

  // Styles: a class that means the same here is used, and one that differs travels under a new name.
  const alone = standingOf(own, section.components);
  const carried = alone.used;
  const stands = placeOf(at, file, neighbour);
  const next = drawn(neighbour.tag, neighbour);
  const around: Surroundings =
    side === "before"
      ? { ...stands, following: [next, ...stands.following] }
      : { ...stands, previous: [...stands.previous, next] };
  const here = styleSources(at);
  const incoming = (classes: ReadonlyMap<string, string>) =>
    rulesFor([["/", section.css]], alone, { classes, images: imageNames });
  const written = section.components.flatMap((item) =>
    styleBlocks(item.path, item.source, elementsOf(parseHtml(item.path, item.source).children)),
  );
  /** Those, and what its components write themselves. */
  const brought = (classes: ReadonlyMap<string, string>) => [
    ...rulesFor(written, alone, { classes, images: imageNames }),
    ...incoming(classes),
  ];
  /** What this project's rules say of the section here, with its classes under these names. */
  const present = (names: ReadonlyMap<string, string>) =>
    rulesFor(
      here,
      { ...alone, used: new Set([...carried, ...names.values()]), around },
      NO_RENAMES,
      names,
    );
  const about = (rules: readonly CarriedRule[], name: string): string =>
    rules
      .filter(({ classes }) => classes.includes(name))
      .map(({ css }) => css)
      .toSorted()
      .join("\n");
  const everywhere = new Set(here.flatMap(([, css]) => selectorClasses(parse(css))));
  const isNew = ({ classes }: CarriedRule, names: ReadonlyMap<string, string>): boolean =>
    classes.some((name) => !everywhere.has(names.get(name) ?? name));
  const named = (mayReuse: (name: string, to: string) => boolean) => {
    const names = new Map<string, string>();
    for (const name of new Set(brought(names).flatMap(({ classes }) => classes))) {
      const fits = (to: string): boolean =>
        !everywhere.has(to) ||
        (mayReuse(name, to) &&
          about(brought(new Map([...names, [name, to]])), name) ===
            about(present(new Map([...names, [name, to]])), to));
      if (!fits(name))
        names.set(
          name,
          nextName(name, (to) => !carried.has(to) && fits(to)),
        );
    }
    return names;
  };
  /** Whether, of two rules that can set one thing, the one that won there wins here. */
  const inOrderHere = (names: ReadonlyMap<string, string>): boolean => {
    const lines = present(names);
    const from = new Map<string, number>();
    const placed = incoming(names).map((rule) => {
      if (isNew(rule, names)) return { rule, line: undefined };
      const line = lines.findIndex(
        ({ css }, index) => css === rule.css && index >= (from.get(rule.css) ?? 0),
      );
      from.set(rule.css, line + 1);
      return { rule, line };
    });
    type Placed = (typeof placed)[number];
    const winsOver = (later: Placed, earlier: Placed): boolean => {
      if (later.line !== undefined && earlier.line !== undefined)
        return earlier.line >= 0 && later.line > earlier.line;
      // What is new is written after everything that is there, so it wins when it weighs as much.
      if (later.line === undefined)
        return (
          earlier.line === undefined ||
          compareWeights(later.rule.weight, lines[earlier.line]?.weight ?? later.rule.weight) >= 0
        );
      const there = lines[later.line];
      return there !== undefined && compareWeights(there.weight, earlier.rule.weight) > 0;
    };
    return placed.every((rule, index) =>
      placed
        .slice(index + 1)
        .every((later) => !overlap(rule.rule, later.rule) || winsOver(later, rule)),
    );
  };
  // Classes that are each the same can still follow each other another way. Then the section uses
  // the copies an earlier one brought, else copies of its own.
  const classNames =
    [named(() => true), named((name, to) => to !== name)].find(inOrderHere) ?? named(() => false);

  // Components: the same source is there already once its own classes, images and components are
  // settled, so the ones a component uses come first.
  const settled = new Map(
    section.components.map(({ path, source: text }) => [
      COMPONENT_PATH.exec(path)![1]!,
      renameImages(renameClasses(text, path, classNames), path, "components", (image) => {
        const to = imageNames.get(image);
        return to === undefined ? undefined : relativePath(path, to);
      }),
    ]),
  );
  const inOrder = new Set<string>();
  const visit = (tag: string, above: readonly string[]): void => {
    const text = settled.get(tag);
    if (text === undefined || inOrder.has(tag) || above.includes(tag)) return;
    for (const inside of elementsOf(parseHtml(componentPath(tag), text).children))
      visit(inside.tag, [...above, tag]);
    inOrder.add(tag);
  };
  for (const tag of settled.keys()) visit(tag, []);
  const tagNames = new Map<string, string>();
  const adds: { readonly file: string; readonly content: string }[] = [];
  for (const tag of inOrder) {
    const content = renameTags(settled.get(tag)!, componentPath(tag), tagNames);
    const fits = (name: string): boolean => {
      const there = files[componentPath(name)];
      return there === undefined || there === content;
    };
    const chosen = new Set(tagNames.values());
    const name = fits(tag)
      ? tag
      : nextName(tag, (other) => fits(other) && !settled.has(other) && !chosen.has(other));
    if (name !== tag) tagNames.set(tag, name);
    const to = componentPath(name);
    if (!Object.hasOwn(files, to)) adds.push({ file: to, content });
  }

  markup = renameTags(renameClasses(markup, FRAGMENT, classNames), FRAGMENT, tagNames);
  markup = renameImages(markup, FRAGMENT, projectDirectory(FRAGMENT), (path) =>
    relativePath(file, imageNames.get(path) ?? path),
  );

  const added = incoming(classNames).filter((rule) => isNew(rule, classNames));
  const bound = added.flatMap((rule) => themeOnly(rule) ?? [])[0];
  if (bound !== undefined)
    return refuse(
      `Its styles use ${bound}, which only works in the theme they come from. Write them without it, then save the section again.`,
    );
  const css = added
    .map((rule) =>
      rule.css.replace(
        /url\((["']?)\/([^"')]+)\1\)/g,
        (_, quote: string, path: string) =>
          `url(${quote}${relativePath(trace.entry, path)}${quote})`,
      ),
    )
    .join("\n");
  if (css !== "" && file !== trace.entry)
    return refuse(
      "This section brings its own styles, so it goes into a message, not a component.",
    );

  const replacements = [
    ...(css === ""
      ? []
      : [
          styleEdit(
            source,
            file,
            css,
            added.some(({ layer }) => layer !== undefined),
          ),
        ]),
    ...insertBeside(source, beside, side, markup),
  ];
  const result = {
    ...files,
    ...Object.fromEntries(adds.map((item) => [item.file, item.content])),
    [file]: rewrite(source, replacements),
  };
  const [error] = [
    ...introducedErrors(
      checkTemplate(files, { entry: file }),
      checkTemplate(result, { entry: file }),
    ),
    ...adds.flatMap((item) =>
      checkTemplate(result, { entry: item.file }).filter(({ severity }) => severity === "error"),
    ),
  ];
  if (error !== undefined)
    return refuse(`${error.message}${error.fix === undefined ? "" : ` ${error.fix}`}`);
  const set = definitionsOf(at);
  return {
    ok: true,
    file,
    replacements,
    adds,
    assets: copies,
    missingTheme: section.theme.filter((name) => !set.has(name)),
  };
};
