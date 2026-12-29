import { buildLineMap, lineColumn } from "../diagnostic-model";
import type { TraceSource } from "./trace";

// Reads the JSON files of a project, and says where a value in one is written.

export interface JsonFile {
  readonly file: string;
  readonly source: string;
}

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

const read = (file: string | Uint8Array): string =>
  typeof file === "string" ? file : decoder.decode(file);

/** The characters of a byte order mark at the start of a project file, which hold no content. */
export const markLength = (file: string | Uint8Array): number =>
  read(file).startsWith("\uFEFF") ? 1 : 0;

/**
 * The text of a project file. A byte order mark becomes a space, which HTML, JSON, CSS and
 * JavaScript ignore at their start, so a range in the text is the same range in the file.
 */
export const textOf = (file: string | Uint8Array): string => read(file).replace(/^\uFEFF/, " ");

export type JsonResult =
  | { readonly value: unknown }
  | { readonly problem: string; readonly start: number };

/** The value of a JSON text, or what is wrong with it and where. */
export const parseJson = (source: string): JsonResult => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- JSON.parse is the platform's only synchronous JSON reader; its refusal becomes a located finding.
  try {
    return { value: JSON.parse(source) as unknown };
  } catch (error) {
    const message = String(error).replace(/^SyntaxError: /, "");
    const position = /position (\d+)/.exec(message)?.[1];
    return {
      problem: message,
      start: position === undefined ? 0 : Math.min(Number(position), source.length),
    };
  }
};

const TOKEN = /\s*("(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+)/y;

/**
 * The range of the value at a path of keys and indexes, in a text that parses. A path that leaves
 * the document ends at the last value it reaches, and `found` is false.
 */
const jsonRange = (
  source: string,
  path: readonly (string | number)[],
): { readonly start: number; readonly end: number; readonly found: boolean } => {
  let at = 0;
  const token = (): { readonly text: string; readonly start: number } => {
    TOKEN.lastIndex = at;
    const text = TOKEN.exec(source)?.[1];
    if (text === undefined) return { text: "", start: source.length };
    const start = TOKEN.lastIndex - text.length;
    at = TOKEN.lastIndex;
    return { text, start };
  };
  /** Step over one value from its first token to its end. */
  const skip = (first: string): void => {
    let depth = first === "{" || first === "[" ? 1 : 0;
    while (depth > 0) {
      const { text } = token();
      if (text === "") return;
      if (text === "{" || text === "[") depth += 1;
      else if (text === "}" || text === "]") depth -= 1;
    }
  };
  const whole = (first: { readonly text: string; readonly start: number }) => {
    skip(first.text);
    return { start: first.start, end: at };
  };
  let value = token();
  let reached = true;
  for (const segment of path) {
    const outer = { value, at };
    const list = value.text === "[";
    let found = false;
    if (list || value.text === "{")
      for (let index = 0; ; index += 1) {
        const first = token();
        if (first.text === "]" || first.text === "}" || first.text === "") break;
        let name: string | number = index;
        let item = first;
        if (!list) {
          name = String(JSON.parse(first.text));
          token();
          item = token();
        }
        if (String(name) === String(segment)) {
          value = item;
          found = true;
          break;
        }
        skip(item.text);
        if (token().text !== ",") break;
      }
    if (!found) {
      ({ value, at } = outer);
      reached = false;
      break;
    }
  }
  return { ...whole(value), found: reached };
};

/** The range of the value at a path, or nothing when the document has none there. */
export const jsonValueRange = (
  source: string,
  path: readonly (string | number)[],
): { readonly start: number; readonly end: number } | undefined => {
  const { start, end, found } = jsonRange(source, path);
  return found ? { start, end } : undefined;
};

/** A place in a JSON file, as a trace states it. */
export const jsonSource = (
  { file, source }: JsonFile,
  path: readonly (string | number)[] = [],
): TraceSource => {
  const { start, end } = jsonRange(source, path);
  return { file, start, end, ...lineColumn(buildLineMap(source), start) };
};

const KEY_BEFORE = /("(?:[^"\\]|\\.)*")\s*:\s*$/;

/** The key a value of an object is under, for a problem with the name and not with the value. */
export const jsonKeySource = (json: JsonFile, path: readonly string[]): TraceSource => {
  const value = jsonSource(json, path);
  const found = KEY_BEFORE.exec(json.source.slice(0, value.start));
  if (found === null) return value;
  const [, key = ""] = found;
  return {
    file: json.file,
    start: found.index,
    end: found.index + key.length,
    ...lineColumn(buildLineMap(json.source), found.index),
  };
};

/** The key a JSON text gives one object twice, at its second place, in a text that parses. */
export const duplicateKey = ({
  file,
  source,
}: JsonFile): { readonly name: string; readonly where: TraceSource } | undefined => {
  /** The keys of each object still open; a list has none. */
  const open: (Set<string> | undefined)[] = [];
  let expected = false;
  TOKEN.lastIndex = 0;
  for (let token = TOKEN.exec(source); token !== null; token = TOKEN.exec(source)) {
    const text = token[1]!;
    const keys = open.at(-1);
    if (expected && keys !== undefined && text.startsWith('"')) {
      const name = String(JSON.parse(text));
      if (keys.has(name)) {
        const start = TOKEN.lastIndex - text.length;
        const place = lineColumn(buildLineMap(source), start);
        return { name, where: { file, start, end: TOKEN.lastIndex, ...place } };
      }
      keys.add(name);
    }
    if (text === "{" || text === "[") open.push(text === "{" ? new Set() : undefined);
    if (text === "}" || text === "]") open.pop();
    expected = text === "{" || text === ",";
  }
  return undefined;
};
