import type { Channel } from "../compiled-template";
import { TEMPLATE_NAME_PATTERN } from "../template";

// A message family is a directory, and each file in it is one channel of the message. The file
// names carry the meaning a TSX template declares in code, so every host reads a project the same
// way from its paths alone.

const ENTRY_FILES: Readonly<Record<string, Channel>> = {
  "email.html": "email",
  "whatsapp.html": "whatsapp",
  "sms.txt": "sms",
};

/** Where message families live unless a host says otherwise. */
export const DEFAULT_FAMILIES_DIRECTORY = "templates";

export interface HtmlEntry {
  readonly path: string;
  /** The directory under the families directory: `shipped`, or `orders/shipped`. */
  readonly family: string;
  readonly channel: Channel;
  /** The id the path implies: `orders-shipped-email`. */
  readonly id: string;
}

const parts = (path: string): readonly [directory: string, file: string] => {
  const cut = path.lastIndexOf("/");
  return cut < 0 ? ["", path] : [path.slice(0, cut), path.slice(cut + 1)];
};

/** Whether a compile reads this path as an HTML or text entry rather than as a TSX one. */
export const isHtmlEntryPath = (path: string): boolean =>
  Object.hasOwn(ENTRY_FILES, parts(path)[1]);

/** What an entry's path says about it, or `undefined` for any other file. */
export const readHtmlEntry = (
  path: string,
  directory: string = DEFAULT_FAMILIES_DIRECTORY,
): HtmlEntry | undefined => {
  const [parent, file] = parts(path);
  const channel = Object.hasOwn(ENTRY_FILES, file) ? ENTRY_FILES[file] : undefined;
  if (channel === undefined) return undefined;
  const base = directory === "" ? "" : `${directory}/`;
  const family = parent.startsWith(base) ? parent.slice(base.length) : parent;
  const id = `${family === "" ? "" : `${family.replaceAll("/", "-")}-`}${channel}`;
  return { path, family, channel, id };
};

/** The example an editor opens first and a new project starts with. */
const FIRST_EXAMPLE = "standard";

/** The example files beside an entry, by name: `standard` first, then the rest in order. */
export const examplePaths = (
  entry: string,
  paths: Iterable<string>,
): { readonly examples: ReadonlyMap<string, string>; readonly misnamed: readonly string[] } => {
  const [parent] = parts(entry);
  const prefix = `${parent === "" ? "" : `${parent}/`}examples/`;
  const examples = new Map<string, string>();
  const misnamed: string[] = [];
  for (const path of [...paths].toSorted()) {
    if (!path.startsWith(prefix) || !path.endsWith(".json")) continue;
    const name = path.slice(prefix.length, -".json".length);
    if (TEMPLATE_NAME_PATTERN.test(name)) examples.set(name, path);
    else if (!name.includes("/")) misnamed.push(path);
  }
  const first = examples.get(FIRST_EXAMPLE);
  return {
    examples: first === undefined ? examples : new Map([[FIRST_EXAMPLE, first], ...examples]),
    misnamed,
  };
};

/** The preparation of an entry's family: `prepare.js` beside it. */
export const preparationPath = (entry: string): string => {
  const [parent] = parts(entry);
  return `${parent === "" ? "" : `${parent}/`}prepare.js`;
};
