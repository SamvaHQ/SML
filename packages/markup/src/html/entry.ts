import type { Channel } from "../compiled-template";
import { TEMPLATE_NAME_PATTERN } from "../template";

// A message family is a directory, and each file in it is one channel of the message. The file
// names carry the meaning a TSX template declares in code, so every host reads a project the same
// way from its paths alone.

const ENTRY_FILE = /^(?:(email|whatsapp)(?:\.([^.]+))?\.html|(sms)(?:\.([^.]+))?\.txt)$/;
const CHANNELS: Readonly<Record<string, Channel>> = {
  email: "email",
  whatsapp: "whatsapp",
  sms: "sms",
};
/** A language, with a script and a region where they matter: `hi`, `pt-BR`, `zh-Hant-TW`. */
const LOCALE = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/;

/** Where message families live unless a host says otherwise. */
export const DEFAULT_FAMILIES_DIRECTORY = "templates";

export interface HtmlEntry {
  readonly path: string;
  /** The directory under the families directory: `shipped`, or `orders/shipped`. */
  readonly family: string;
  readonly channel: Channel;
  /** The locale the file names: `hi` for `email.hi.html`. */
  readonly locale?: string | undefined;
  /** The id the path implies: `orders-shipped-email`, or `orders-shipped-email-hi`. */
  readonly id: string;
}

const parts = (path: string): readonly [directory: string, file: string] => {
  const cut = path.lastIndexOf("/");
  return cut < 0 ? ["", path] : [path.slice(0, cut), path.slice(cut + 1)];
};

const channelFile = (
  file: string,
): { readonly channel: Channel; readonly locale: string | undefined } | undefined => {
  const match = ENTRY_FILE.exec(file);
  const channel = CHANNELS[match?.[1] ?? match?.[3] ?? ""];
  const locale = match?.[2] ?? match?.[4];
  return channel === undefined || (locale !== undefined && !LOCALE.test(locale))
    ? undefined
    : { channel, locale };
};

/** Whether a compile reads this path as an HTML or text entry rather than as a TSX one. */
export const isHtmlEntryPath = (path: string): boolean => channelFile(parts(path)[1]) !== undefined;

/** What an entry's path says about it, or `undefined` for any other file. */
export const readHtmlEntry = (
  path: string,
  directory: string = DEFAULT_FAMILIES_DIRECTORY,
): HtmlEntry | undefined => {
  const [parent, file] = parts(path);
  const named = channelFile(file);
  if (named === undefined) return undefined;
  const { channel, locale } = named;
  const base = directory === "" ? "" : `${directory}/`;
  const family = parent.startsWith(base) ? parent.slice(base.length) : parent;
  const id = `${family === "" ? "" : `${family.replaceAll("/", "-")}-`}${channel}${
    locale === undefined ? "" : `-${locale.toLowerCase()}`
  }`;
  return { path, family, channel, ...(locale === undefined ? {} : { locale }), id };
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
