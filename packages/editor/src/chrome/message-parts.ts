import type { MessageSource } from "@samva/editor/host";
import {
  authoredFields,
  fallbacksOf,
  inspectSourceElement,
  sectionAround,
  type AuthoredField,
  type EmailElementSelection,
  type Fallback,
  type SourceElement,
  type SourceRange,
  type TraceSource,
} from "@samva/markup/edit";
import { Predicate } from "effect";

import type { MessageNode, MessageOutline } from "./message-outline";

// Which authored element a rendered one is, and which section of the message it belongs to. Every
// control that changes a part asks here, so they agree on what "this part" is.

/** An element where its author wrote it, and the texts and addresses it holds. */
export interface AuthoredElement extends SourceRange {
  readonly file: string;
  readonly source: string;
  readonly fields: ReadonlyArray<AuthoredField>;
}

/** The authored element that starts at a place of a file. */
export const elementAt = (source: string, file: string, start: number): SourceElement | null => {
  const before = source.slice(0, start);
  return inspectSourceElement(source, file, {
    fileName: file,
    lineNumber: before.split("\n").length,
    columnNumber: start - before.lastIndexOf("\n"),
  });
};

/** A field only a component's caller fills in says nothing of its own. */
const fromCaller = ({ text }: AuthoredField): boolean =>
  /^\{\{\s*props\.[\w.-]+\s*\}\}$/.test(text);

/**
 * The picture that writes its own address, which is the one a crop can also size. Undefined for an
 * address a message hands to a shared part: that part decides the size, so a crop would be stretched.
 */
export const pictureAt = (
  element: AuthoredElement | undefined,
  { file, start, end }: TraceSource,
): AuthoredElement | undefined =>
  element !== undefined &&
  element.file === file &&
  element.start <= start &&
  end <= element.end &&
  elementAt(element.source, file, element.start)?.tag === "img"
    ? element
    : undefined;

/**
 * The element that holds what a selected part says. A button's words are written where the message
 * uses the button, so an element of a component that only passes values on gives way to its caller.
 */
export const authoredElement = (
  { files }: Pick<MessageSource, "files">,
  { origins }: Pick<EmailElementSelection, "origins">,
): AuthoredElement | undefined => {
  let first: AuthoredElement | undefined;
  for (const origin of origins) {
    const { fileName: file } = origin;
    const source = files[file];
    const found = source === undefined ? null : inspectSourceElement(source, file, origin);
    if (source === undefined || found === null) continue;
    const { start, end } = found;
    const fields = authoredFields(source, file, found);
    const element = { file, source, start, end, fields };
    if (fields.some((field) => field.text !== "" && !fromCaller(field))) return element;
    first ??= element;
  }
  return first;
};

/** The section of the message itself that a selected part belongs to, however deep it was made. */
export const sectionOf = (
  { files, trace }: Pick<MessageSource, "files" | "trace">,
  { origins }: Pick<EmailElementSelection, "origins">,
): SourceRange | undefined => {
  const source = files[trace.entry];
  if (source === undefined) return undefined;
  for (const origin of origins) {
    if (origin.fileName !== trace.entry) continue;
    const found = inspectSourceElement(source, trace.entry, origin);
    const section = found === null ? undefined : sectionAround(source, trace.entry, found);
    if (section !== undefined) return section;
  }
  return undefined;
};

/** One section of the message and the first part a reader meets in it. */
export interface MessageSection extends SourceRange {
  readonly part: MessageNode;
}

/** The sections the message writes itself, in reading order. */
export const sectionsOf = (
  message: Pick<MessageSource, "files" | "trace">,
  outline: MessageOutline,
): ReadonlyArray<MessageSection> => {
  const found = new Map<number, MessageSection>();
  for (const { node } of outline.index.values()) {
    const section = sectionOf(message, node.selection);
    if (section !== undefined && !found.has(section.start))
      found.set(section.start, { ...section, part: node });
  }
  return [...found.values()];
};

/** The single values an example holds, by path. A list has no single value to show. */
const scalarPaths = (value: unknown, path = ""): ReadonlyArray<string> => {
  if (Predicate.isObject(value))
    return Object.entries(value).flatMap(([name, inner]) =>
      /^[A-Za-z_][\w-]*$/.test(name)
        ? scalarPaths(inner, path === "" ? name : `${path}.${name}`)
        : [],
    );
  return path === "" || Array.isArray(value) ? [] : [path];
};

const parsed = (source: string | undefined): unknown => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- JSON.parse reports a file somebody is halfway through editing by throwing; it names no fields then.
  try {
    return source === undefined ? undefined : JSON.parse(source);
  } catch {
    return undefined;
  }
};

const exampleFiles = ({ entry, files }: MessageSource["trace"]): ReadonlyArray<string> => {
  const folder = `${entry.slice(0, entry.lastIndexOf("/"))}/examples/`;
  return files.filter((file) => file.startsWith(folder) && file.endsWith(".json"));
};

/** The fields a message can show: what its examples hold and what it reads already. */
export const fieldPaths = ({
  files,
  trace,
}: Pick<MessageSource, "files" | "trace">): ReadonlyArray<string> => {
  const paths = new Set<string>();
  for (const file of exampleFiles(trace))
    for (const path of scalarPaths(parsed(files[file]))) paths.add(path);
  for (const { input, computed, attribute } of trace.values)
    if (input !== undefined && computed === undefined && attribute !== "data-each")
      if (!input.includes("*")) paths.add(input);
  return [...paths].toSorted((left, right) => left.localeCompare(right));
};

/** The lists a message can repeat a part over: what its examples hold and what it repeats already. */
export const listPaths = ({
  files,
  trace,
}: Pick<MessageSource, "files" | "trace">): ReadonlyArray<string> => {
  const paths = new Set<string>();
  const visit = (value: unknown, path: string): void => {
    if (Array.isArray(value) && path !== "") paths.add(path);
    else if (Predicate.isObject(value))
      for (const [name, inner] of Object.entries(value))
        visit(inner, path === "" ? name : `${path}.${name}`);
  };
  for (const file of exampleFiles(trace)) visit(parsed(files[file]), "");
  return [...paths].toSorted((left, right) => left.localeCompare(right));
};

/** One `{{ field }}` of a text, and the word it falls back to when that is written plainly. */
export interface TextField {
  /** As the text names it: `customer.firstName`, or `view.firstName` once it has a fallback. */
  readonly name: string;
  /** The input field behind it. */
  readonly path: string;
  readonly fallback?: Fallback | undefined;
}

/** The input fields a text reads, each once. Values the message works out are not among them. */
export const textFields = (
  message: Pick<MessageSource, "files" | "trace">,
  text: string,
): ReadonlyArray<TextField> => {
  const fallbacks = fallbacksOf(message);
  const names = new Set([...text.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((match) => match[1]!));
  return [...names].flatMap((name): ReadonlyArray<TextField> => {
    const fallback = fallbacks.find(({ view }) => view === name);
    if (fallback !== undefined) return [{ name, path: fallback.path, fallback }];
    return /^(?:view|props|strings)\./.test(name) ? [] : [{ name, path: name }];
  });
};
