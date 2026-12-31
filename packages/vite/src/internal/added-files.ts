import { lstat, readdir, readFile } from "node:fs/promises";
import { join, posix } from "node:path";

import { isAssetPath } from "@samva/markup/brand";
import { isHtmlEntryPath } from "@samva/markup/compiler";

import type { CompiledProject } from "../compile";
import { refusal, type AddedFile, type Refusal } from "../edit-analysis";
import type { ProjectFiles } from "../project-files";
import { contentTypeOf, isOtherKind } from "./file-kind";
import type { ProjectWriter } from "./project-writer";

// The files an edit makes beside the one it changes: a section's components and images, a cropped
// image, or the preparation that gives a field its fallback. An edit never overwrites one, and leaves none behind when it cannot be made.

/** The names the compiler reads as components. */
const COMPONENT = /^components\/([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\.html$/;

const PREPARATION = /(?:^|\/)prepare\.js$/;

/**
 * Whether an edit may make a file at this project-relative path. Of the preparations, an edit may
 * make only its own message's, which `plannedAdds` checks.
 */
export const isAddedPath = (path: string): boolean =>
  !path.includes("\\") &&
  !path.includes("\0") &&
  path
    .split("/")
    .every(
      (part) => part !== "" && !part.startsWith(".") && part.toLowerCase() !== "node_modules",
    ) &&
  (COMPONENT.test(path) || PREPARATION.test(path) || (isAssetPath(path) && !isHtmlEntryPath(path)));

/** An added file's content as a compile reads it. */
export const projectContent = (file: string, content: Uint8Array): string | Uint8Array =>
  isAssetPath(file) ? content : Buffer.from(content).toString("utf8");

/**
 * What stands where a file would be made: nothing, a file with these bytes, or something else,
 * which may be the file or a folder on the way under a name that differs in case or is a link.
 */
export const placeOf = async (
  root: string,
  file: string,
  content: string | Uint8Array,
): Promise<"free" | "same" | { readonly taken: string }> => {
  const parts = file.split("/");
  // oxlint-disable no-await-in-loop -- each folder is looked up in the one before it.
  for (const [index, part] of parts.entries()) {
    const names = await readdir(join(root, ...parts.slice(0, index))).catch((): string[] => []);
    const name = names.includes(part)
      ? part
      : names.find((other) => other.toLowerCase() === part.toLowerCase());
    if (name === undefined) return "free";
    const taken = [...parts.slice(0, index), name].join("/");
    const found = await lstat(join(root, taken));
    const last = index === parts.length - 1;
    if (name !== part || !(last ? found.isFile() : found.isDirectory())) return { taken };
  }
  // oxlint-enable no-await-in-loop
  return Buffer.from(content).equals(await readFile(join(root, file))) ? "same" : { taken: file };
};

/**
 * Check the files an edit of `edited`, made through the message at `entry`, adds: which have to be
 * made, and which are there already with the same bytes.
 */
export const plannedAdds = async (
  root: string,
  edited: string,
  entry: string,
  adds: readonly AddedFile[],
): Promise<
  { readonly made: readonly AddedFile[]; readonly there: readonly string[] } | Refusal
> => {
  const preparation = posix.join(posix.dirname(entry), "prepare.js");
  // Names that differ in case alone are one file, or one folder, on many disks.
  const files = new Set([edited.toLowerCase()]);
  const folders = new Map<string, string>();
  for (const { file, content } of adds) {
    if (!isAddedPath(file) || (PREPARATION.test(file) && file !== preparation))
      return refusal(
        undefined,
        "refused",
        `${JSON.stringify(file)} cannot be added. An edit adds a component, such as components/order-card.html, an image or font inside the project, or ${preparation}.`,
      );
    if (COMPONENT.test(file) || PREPARATION.test(file)) {
      if (typeof content !== "string")
        return refusal(file, "refused", `${file} is source. Add it as text.`);
    } else if (typeof content === "string")
      return refusal(file, "refused", `${file} is not text. Add its bytes.`);
    else if (isOtherKind(file, content))
      return refusal(
        file,
        "refused",
        `The new file is not ${contentTypeOf(file)}, which its name says it is. Convert it, or add it under another name.`,
      );
    if (files.has(file.toLowerCase()))
      return refusal(file, "refused", `This edit writes ${file} more than once.`);
    files.add(file.toLowerCase());
    const parts = file.split("/");
    for (let length = 1; length < parts.length; length += 1) {
      const folder = parts.slice(0, length).join("/");
      if ((folders.get(folder.toLowerCase()) ?? folder) !== folder)
        return refusal(file, "refused", `This edit spells the folder ${folder} two ways.`);
      folders.set(folder.toLowerCase(), folder);
    }
  }
  const places = await Promise.all(
    adds.map(async (add) => ({ add, place: await placeOf(root, add.file, add.content) })),
  );
  for (const { place } of places)
    if (typeof place !== "string")
      return refusal(
        place.taken,
        "refused",
        `${place.taken} is there already. Add the file under another name.`,
      );
  return {
    made: places.flatMap(({ add, place }) => (place === "free" ? [add] : [])),
    there: places.flatMap(({ add, place }) => (place === "same" ? [add.file] : [])),
  };
};

/**
 * Make the added files and then run `write`. When any of them fails, the files made here are taken
 * away again while they still hold what was written, and the answer is `false`.
 */
export const writeWithAdded = async (
  writer: ProjectWriter,
  root: string,
  added: readonly AddedFile[],
  write: () => Promise<boolean>,
): Promise<boolean> => {
  const failed = (): boolean => false;
  const made: AddedFile[] = [];
  let done = true;
  // oxlint-disable no-await-in-loop -- nothing more is made once one file cannot be.
  for (const add of added) {
    done = await writer.create(join(root, add.file), add.content).catch(failed);
    if (!done) break;
    made.push(add);
  }
  // oxlint-enable no-await-in-loop
  if (done) done = await write().catch(failed);
  if (!done)
    await Promise.all(
      made.map((add) => writer.remove(join(root, add.file), add.content).catch(failed)),
    );
  return done;
};

/** Whether a text uses a component's tag, or names a file. It errs towards saying so. */
const refersTo = (text: string, file: string): boolean => {
  const tag = COMPONENT.exec(file)?.[1];
  if (tag !== undefined) return new RegExp(`<${tag}(?=[\\s/>])`, "i").test(text);
  const name = file.slice(file.lastIndexOf("/") + 1);
  return text
    .split(name)
    .slice(0, -1)
    .some((before) => !/[\w.-]$/.test(before));
};

/**
 * The added files nothing reads any more, given the project an undo leaves with all of them still
 * in it. A file read only by others of them goes with them. The sources are searched too, for a
 * message that does not compile, an issue's layout and a component no message uses. A preparation
 * is read by the messages beside it that use `view`.
 */
export const unreadAdds = <Added extends { readonly file: string }>(
  added: readonly Added[],
  files: ProjectFiles,
  { templates, issues, failures }: CompiledProject,
): readonly Added[] => {
  const compiled = new Set([
    ...templates.flatMap(({ trace }) => trace?.files ?? []),
    ...[...templates, ...issues].flatMap(({ assets }) => assets.map(({ path }) => path)),
  ]);
  const unread = new Set(added.map(({ file }) => file).filter((file) => !compiled.has(file)));
  let size: number;
  do {
    size = unread.size;
    const texts = Object.entries(files).flatMap(([path, content]) =>
      typeof content === "string" && !unread.has(path) ? [content] : [],
    );
    for (const file of unread) {
      const readers = PREPARATION.test(file)
        ? failures.some(
            ({ entryPath }) =>
              posix.dirname(entryPath) === posix.dirname(file) &&
              /\bview\./.test(String(files[entryPath])),
          )
        : texts.some((text) => refersTo(text, file));
      if (readers) unread.delete(file);
    }
  } while (unread.size < size);
  return added.filter(({ file }) => unread.has(file));
};
