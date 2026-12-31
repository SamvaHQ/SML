import { preparationPath, readHtmlEntry } from "../html/entry";
import { isInputPath } from "../html/parse";
import type { TemplateTrace } from "../html/trace";
import {
  child,
  children,
  keyName,
  parseSource,
  SourceSyntaxError,
  text,
  unwrap,
  type Node,
} from "../sml/ast";
import type { SourceRange } from "../source-edit";

// The word a message shows when a field is missing: `customer?.firstName || "there"` in the
// preparation beside it. Only a value that is one plain default is read here, and only the word is
// ever changed. A preparation is added when there is none, and never otherwise rewritten.

/** The word a prepared value falls back to, and where it is written. */
export interface Fallback extends SourceRange {
  /** The prepared value: `view.firstName`. */
  readonly view: string;
  /** The field it shows when that has a value. */
  readonly path: string;
  readonly word: string;
  readonly file: string;
}

/** The dotted path a chain of plain reads names. */
const chain = (node: Node | undefined): readonly string[] | undefined => {
  if (node === undefined) return undefined;
  const at = unwrap(node);
  if (at.type === "Identifier") return [text(at, "name") ?? ""];
  if (at.type !== "MemberExpression" && at.type !== "OptionalMemberExpression") return undefined;
  const name = at["computed"] === true ? undefined : keyName(child(at, "property"));
  const object = chain(child(at, "object"));
  return name === undefined || object === undefined ? undefined : [...object, name];
};

/** What a parameter calls each part of the input: nothing for `input`, `customer` for `{ customer }`. */
const inputNames = (parameter: Node | undefined): ReadonlyMap<string, string> | undefined => {
  if (parameter?.type === "Identifier") return new Map([[text(parameter, "name") ?? "", ""]]);
  if (parameter?.type !== "ObjectPattern") return undefined;
  const names = children(parameter, "properties").map((property) => {
    const local = child(property, "value");
    return property.type === "ObjectProperty" && local?.type === "Identifier"
      ? ([text(local, "name") ?? "", keyName(child(property, "key")) ?? ""] as const)
      : undefined;
  });
  return names.every((name) => name !== undefined) ? new Map(names) : undefined;
};

const defaultsIn = (file: string, source: string): readonly Fallback[] => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- The parser reports a syntax error by throwing; a file it cannot read states no defaults.
  try {
    const [statement, ...others] = children(
      parseSource(file, source, "javascript").program,
      "body",
    );
    const made = statement === undefined ? undefined : child(statement, "declaration");
    if (made?.type !== "FunctionDeclaration" || others.length > 0) return [];
    const names = inputNames(children(made, "params")[0]);
    const [only, ...more] = children(child(made, "body") ?? made, "body");
    const returned = only?.type === "ReturnStatement" ? child(only, "argument") : undefined;
    const object = returned === undefined ? undefined : unwrap(returned);
    if (names === undefined || more.length > 0 || object?.type !== "ObjectExpression") return [];
    return children(object, "properties").flatMap((property): readonly Fallback[] => {
      const name = keyName(child(property, "key"));
      const value = child(property, "value");
      if (name === undefined || value?.type !== "LogicalExpression") return [];
      const [root = "", ...rest] = chain(child(value, "left")) ?? [];
      const word = child(value, "right");
      const from = names.get(root);
      if (from === undefined || word?.type !== "StringLiteral" || value["operator"] === "&&")
        return [];
      const path = [...(from === "" ? [] : [from]), ...rest].join(".");
      const { start, end } = word;
      return [{ view: `view.${name}`, path, word: text(word, "value") ?? "", file, start, end }];
    });
  } catch (error) {
    if (!(error instanceof SourceSyntaxError)) throw error; // oxlint-disable-line samva/no-try-catch-or-throw -- Not a statement about the file.
    return [];
  }
};

type Message = {
  readonly files: Readonly<Record<string, string>>;
  readonly trace: Pick<TemplateTrace, "entry" | "values" | "declared">;
};

/** The plain defaults the preparation beside a message states, in order. */
export const fallbacksOf = ({ files, trace }: Message): readonly Fallback[] => {
  const file = preparationPath(trace.entry);
  const source = files[file];
  return source === undefined ? [] : defaultsIn(file, source);
};

/** A change of the word itself, for every message that shows this prepared value. */
export const fallbackWordEdit = (source: string, fallback: Fallback, word: string) => ({
  start: fallback.start,
  end: fallback.end,
  before: source.slice(fallback.start, fallback.end),
  after: JSON.stringify(word),
});

export type FallbackResult =
  | {
      readonly ok: true;
      /** Write `{{ view }}` in place of the field. */
      readonly view: string;
      /** The word it falls back to: the one that is written already, or the one asked for. */
      readonly word: string;
      /** The preparation to add in the same edit, when the message has none. */
      readonly adds: readonly { readonly file: string; readonly content: string }[];
    }
  | { readonly ok: false; readonly reason: string };

const PLAIN_NAME = /^[A-Za-z_]\w*$/;
/** Names a message already gives a meaning of its own. */
const TAKEN = new Set(["view", "props", "strings"]);

/**
 * A prepared value that shows a field, or a word when the field is left out, null or empty. Zero and
 * false read as missing too, so a field declared as a number or a yes or no is refused. A message without a preparation gets one that says only this. One whose preparation already gives
 * this field a word uses it. Any other preparation is left as its author wrote it.
 */
export const withFallback = ({
  files,
  trace,
  path,
  word,
}: Message & { readonly path: string; readonly word: string }): FallbackResult => {
  const refuse = (reason: string): FallbackResult => ({ ok: false, reason });
  const channel = readHtmlEntry(trace.entry)?.channel;
  if (channel === "whatsapp")
    return refuse(
      "WhatsApp fills a placeholder with one field, so it has no word to fall back to.",
    );
  const segments = path.split(".");
  if (!isInputPath(path) || !segments.every((segment) => PLAIN_NAME.test(segment)))
    return refuse(`${path} does not name a field a fallback can read.`);
  if (
    TAKEN.has(segments[0]!) ||
    !trace.values.some(({ input, computed }) => input === path && computed === undefined)
  )
    return refuse(`${path} is not one field of the input here. Set its fallback in Source.`);
  const known = fallbacksOf({ files, trace }).find((fallback) => fallback.path === path);
  if (known !== undefined) return { ok: true, view: known.view, word: known.word, adds: [] };
  const type = trace.declared?.fields.find((field) => field.path === path)?.type;
  if (type !== undefined && ["number", "integer", "boolean"].includes(type))
    return refuse(
      `${path} is no text, and the word would replace a zero too. Prepare it in Source.`,
    );
  const file = preparationPath(trace.entry);
  if (Object.hasOwn(files, file))
    return refuse(`${file} already prepares this message. Add the fallback there.`);
  if (word.trim() === "") return refuse("Write the word to show.");
  const name = segments.at(-1)!;
  const [root, ...rest] = segments;
  const read = [`input.${root}`, ...rest].join("?.");
  return {
    ok: true,
    view: `view.${name}`,
    word,
    adds: [
      {
        file,
        content: `export function prepare(input) {\n  return { ${name}: ${read} || ${JSON.stringify(word)} };\n}\n`,
      },
    ],
  };
};
