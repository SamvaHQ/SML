import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";

import { COMPILER } from "./build";
import { changeText } from "./cli-edit";
import { misused, printed, problem, reported, type CommandInput } from "./cli-findings";
import { comparisonPage } from "./compare-page";
import {
  CAPTURE_DIRECTORY,
  CAPTURE_SCHEMA,
  captureConditions,
  captureLabel,
  compareExports,
  isWorthShowing,
  notes,
  readExport,
  summary,
  type ClientCapture,
  type ComparedMessage,
  type ExportComparison,
} from "./export-compare";
import { digestOf } from "./internal/edit-journal";
import { contentTypeOf, isOtherKind } from "./internal/file-kind";
import { exportFolder, toPosix } from "./layout";
import { exportProject } from "./project";

// `sml compare` and `sml capture`: what changed between two exports, and the pictures of them that
// someone took. The words, links and images come before any picture, because those can be exact.

const messageText = (message: ComparedMessage): string =>
  [
    `  ${message.status} ${exportFolder(message.entry) === "issues" ? "issue " : ""}${message.template}  ${message.example}  ${message.target}`,
    ...notes(message).map((note) => `      ${note}`),
    ...message.changes.map(changeText),
    ...message.captures.map(({ before, after }) => {
      const sides = [before && "before", after && "after"].filter((item) => item !== undefined);
      return `      ${captureLabel((after ?? before)!)}  ${sides.join(" and ")}`;
    }),
  ].join("\n");

const comparisonText = ({ messages }: ExportComparison): string =>
  [...messages.filter(isWorthShowing).map(messageText), ...summary(messages)].join("\n");

export const compare = async (input: CommandInput): Promise<number> => {
  const { root, names, values, io } = input;
  const misuse = (message: string, fix: string): number =>
    misused(
      { command: "compare", json: values.json, io },
      problem("invalid-arguments", message, fix),
      `${message} ${fix}`,
    );
  const [first, second] = names;
  if (first === undefined || names.length > 2)
    return misuse(
      "Name one or two folders that sml build wrote.",
      "Run sml build --out before, make the change, then run sml compare before.",
    );
  if (values.out !== undefined && second === undefined)
    return misuse(
      "A report links to the pages of two exports.",
      "Run sml build --out after, then sml compare before after --out report.html.",
    );
  const before = resolve(root, first);
  const temporary =
    second === undefined ? await mkdtemp(join(tmpdir(), "sml-compare-")) : undefined;
  const after = temporary ?? resolve(root, second ?? "");
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- the temporary export is removed however the comparison ends.
  try {
    // The same address for every image as the export compared with, or each would read as changed.
    if (temporary !== undefined)
      await exportProject({
        root,
        out: temporary,
        assetBase: (await readExport(before))?.assetBase,
      });
    const result = await compareExports(before, after);
    if ("missing" in result)
      return misuse(
        `${relative(root, result.missing) || result.missing} holds no export.`,
        "Write one with sml build --out <dir>.",
      );
    const findings = result.diagnostics.map((item) => ({ ...reported(item), export: item.export }));
    if (values.out !== undefined) {
      const out = resolve(root, values.out);
      await mkdir(dirname(out), { recursive: true });
      const link = (directory: string): string => toPosix(relative(dirname(out), directory)) || ".";
      await writeFile(out, comparisonPage(result, link(before), link(after)), "utf8");
    }
    const ok = findings.length === 0;
    if (values.json === true)
      io.out(
        JSON.stringify({ ok, compiler: COMPILER, findings, messages: result.messages }, null, 2),
      );
    else {
      io.out(comparisonText(result));
      for (const [side, name] of [
        ["before", first],
        ["after", second ?? "the project now"],
      ] as const) {
        const wrong = findings.filter((item) => item.export === side);
        if (wrong.length > 0) io.err([`In ${name}:`, ...wrong.map(printed)].join("\n"));
      }
    }
    return ok ? 0 : 1;
  } finally {
    if (temporary !== undefined) await rm(temporary, { recursive: true, force: true });
  }
};

/** The folder of the export a page is in: the nearest one above it with a catalog. */
const exportAround = async (path: string): Promise<string | undefined> => {
  let directory = dirname(path);
  // oxlint-disable no-await-in-loop -- Each folder is looked at only when the one below holds no export.
  for (;;) {
    if ((await stat(join(directory, "catalog.json")).catch(() => undefined)) !== undefined)
      return directory;
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
  // oxlint-enable no-await-in-loop
};

/** For a reader of the folder; the digest behind it is what tells two clients apart. */
const slug = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z\d]+/g, "-")
    .replaceAll(/^-|-$/g, "");

export const capture = async (input: CommandInput): Promise<number> => {
  const { root, names, values, io } = input;
  const misuse = (message: string): number =>
    misused(
      { command: "capture", json: values.json, io },
      problem(
        "invalid-arguments",
        message,
        `Run sml capture <exported file> --image <picture> --client "Apple Mail 18" --platform "macOS 27" --viewport 600x900 --kind client|browser|synthetic [--theme dark] [--images blocked].`,
      ),
    );
  const [page] = names;
  const { client, platform, theme = "light", images = "shown", kind } = values;
  const [, width, height] = /^([1-9]\d{0,4})x([1-9]\d{0,4})$/.exec(values.viewport ?? "") ?? [];
  if (page === undefined || names.length > 1)
    return misuse("Name the exported file the picture shows.");
  if (values.image === undefined || client === undefined || platform === undefined)
    return misuse("A capture needs --image, --client and --platform.");
  if (width === undefined || height === undefined)
    return misuse("--viewport is the visible width and height, such as 600x900.");
  if (theme !== "light" && theme !== "dark") return misuse("--theme is light or dark.");
  if (images !== "shown" && images !== "blocked") return misuse("--images is shown or blocked.");
  if (kind !== "client" && kind !== "browser" && kind !== "synthetic")
    return misuse(
      "Say what the picture is with --kind: client for a real mail or messaging client, browser for the exported page in a browser, or synthetic for a made-up example.",
    );
  const path = resolve(root, page);
  const directory = await exportAround(path);
  const found = directory === undefined ? undefined : await readExport(directory);
  const message = found?.messages.find((item) => join(directory!, item.file) === path);
  if (directory === undefined || message === undefined)
    return misuse(`${page} is not a file an export wrote, or it changed since.`);
  const picture = resolve(root, values.image);
  const [bytes, taken] = await Promise.all([
    readFile(picture).catch(() => undefined),
    stat(picture).catch(() => undefined),
  ]);
  if (bytes === undefined || taken === undefined)
    return misuse(`There is no picture at ${values.image}.`);
  if (contentTypeOf(picture)?.startsWith("image/") !== true || isOtherKind(picture, bytes))
    return misuse(`${values.image} is not a PNG, JPEG, GIF or WebP picture.`);
  const taking = {
    kind,
    client: { name: client, platform },
    viewport: { width: Number(width), height: Number(height) },
    theme,
    images,
  } as const;
  const name = [
    // An underscore cannot occur in a template id.
    exportFolder(message.entry) === "issues" ? `issue_${message.template}` : message.template,
    message.example,
    message.target,
    slug(client),
    slug(platform),
    `${width}x${height}`,
    theme,
    ...(images === "blocked" ? ["no-images"] : []),
    ...(kind === "client" ? [] : [kind]),
    digestOf(captureConditions(taking)).slice(0, 8),
  ].join(".");
  const image = `${name}${extname(picture).toLowerCase()}`;
  const record: ClientCapture = {
    schema: CAPTURE_SCHEMA,
    ...taking,
    message: {
      template: message.template,
      entry: message.entry,
      ...(message.revision === undefined ? {} : { revision: message.revision }),
      example: message.example,
      target: message.target,
      digest: message.digest,
    },
    capturedAt: taken.mtime.toISOString(),
    image: { file: image, sha256: digestOf(bytes) },
  };
  const folder = join(directory, CAPTURE_DIRECTORY);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, image), bytes);
  await writeFile(join(folder, `${name}.json`), `${JSON.stringify(record, null, 2)}\n`, "utf8");
  if (values.json === true)
    io.out(
      JSON.stringify({ ok: true, compiler: COMPILER, findings: [], capture: record }, null, 2),
    );
  else
    io.out(
      `Kept ${toPosix(relative(root, join(folder, `${name}.json`)))}\n  ${captureLabel(record)}`,
    );
  return 0;
};
