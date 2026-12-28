import { readdir, readFile } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";

import type { EmailDiagnostic } from "@samva/markup/diagnostics";
import type { RenderedWhatsApp } from "@samva/markup/render";

import { finding, hasErrors } from "./compile";
import { digestOf } from "./internal/edit-journal";
import { isObject } from "./internal/guards";
import { exportFolder } from "./layout";
import {
  compareContent,
  emailContent,
  nameImages,
  smsContent,
  whatsAppContent,
  type AddressedImage,
  type MessageChange,
  type MessageContent,
} from "./message-diff";

// Two exports of a project, compared message by message, and the pictures of them someone took in
// a mail client. A picture is evidence of the bytes it shows and of nothing else, so one that names
// another digest than the export holds is refused rather than shown beside it.

export const CAPTURE_SCHEMA = "sml-client-capture/1";
export const CAPTURE_DIRECTORY = "captures";

/**
 * `client`: a mail or messaging client showed the message. `browser`: a browser showed the exported
 * page, which says nothing about an inbox. `synthetic`: made up, to show what a capture looks like.
 */
export type CaptureKind = "client" | "browser" | "synthetic";

/** One picture of one exported message, and everything needed to say what it proves. */
export interface ClientCapture {
  readonly schema: typeof CAPTURE_SCHEMA;
  readonly kind: CaptureKind;
  readonly client: { readonly name: string; readonly platform: string };
  readonly message: {
    readonly template: string;
    /** The entry the message is written in, and the revision of the files behind it. */
    readonly entry: string;
    readonly revision?: string | undefined;
    readonly example: string;
    readonly target: "email" | "sms" | "whatsapp";
    /** SHA-256 of the exported file the client was given. */
    readonly digest: string;
  };
  readonly viewport: { readonly width: number; readonly height: number };
  readonly theme: "light" | "dark";
  readonly images: "shown" | "blocked";
  /** An ISO time. */
  readonly capturedAt: string;
  /** The picture beside the record, by name. */
  readonly image: { readonly file: string; readonly sha256: string };
}

const KINDS: Readonly<Record<CaptureKind, string>> = {
  client: "client capture",
  browser: "browser render, not an inbox test",
  synthetic: "synthetic example, not evidence",
};

/** What a capture is worth and how it was taken, in one line. */
export const captureLabel = ({
  kind,
  client,
  viewport,
  theme,
  images,
}: Pick<ClientCapture, "kind" | "client" | "viewport" | "theme" | "images">): string =>
  `${KINDS[kind]}: ${client.name} on ${client.platform}, ${viewport.width}×${viewport.height}, ${theme}, images ${images}`;

/** The exported file of each target. */
const TARGETS = [
  ["email", "html"],
  ["sms", "sms"],
  ["whatsapp", "whatsapp"],
] as const;

type Target = (typeof TARGETS)[number][0];

interface ExportedMessage {
  readonly template: string;
  readonly entry: string;
  readonly revision?: string | undefined;
  readonly example: string;
  readonly target: Target;
  readonly file: string;
  readonly digest: string;
  /** The digest of the data it was given, when the export says. */
  readonly input?: string | undefined;
  readonly content: MessageContent;
}

export interface ReadExport {
  readonly messages: readonly ExportedMessage[];
  readonly images: readonly AddressedImage[];
  /** Where its pages look for their images. */
  readonly assetBase?: string | undefined;
  /** The errors the export was written with, and what is wrong with its files now. */
  readonly diagnostics: readonly EmailDiagnostic[];
  /** The entries whose messages may be missing because of those, or that any may be. */
  readonly incomplete: readonly string[] | "any";
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const json = (source: string | undefined): unknown => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- JSON.parse is the platform's JSON reader; a file that does not parse is reported by its caller.
  try {
    return source === undefined ? undefined : JSON.parse(source);
  } catch {
    return undefined;
  }
};

const read = (path: string): Promise<string | undefined> =>
  readFile(path, "utf8").catch(() => undefined);

/** An error an export was written with; what an older version wrote may lack a field. */
const savedError = (value: {
  readonly [key: PropertyKey]: unknown;
}): readonly EmailDiagnostic[] => {
  const { severity, code, message } = value;
  if (severity !== "error" || typeof code !== "string" || typeof message !== "string") return [];
  const origins = list(value["origins"]).flatMap(({ fileName, lineNumber, columnNumber }) =>
    typeof fileName === "string" &&
    typeof lineNumber === "number" &&
    typeof columnNumber === "number"
      ? [{ fileName, lineNumber, columnNumber }]
      : [],
  );
  const fixtures = Array.isArray(value["fixtures"])
    ? value["fixtures"].filter((item) => typeof item === "string")
    : [];
  const fix = text(value["fix"]);
  return [
    finding(code, "error", message, {
      origins,
      ...(fixtures.length === 0 ? {} : { fixtures }),
      ...(fix === undefined ? {} : { fix }),
    }),
  ];
};

const list = (value: unknown): readonly { readonly [key: PropertyKey]: unknown }[] =>
  Array.isArray(value) ? value.filter(isObject) : [];

/** The messages of a folder `exportProject` wrote; `undefined` when it holds no export. */
export const readExport = async (directory: string): Promise<ReadExport | undefined> => {
  const catalog = json(await read(join(directory, "catalog.json")));
  if (!isObject(catalog) || !Array.isArray(catalog["templates"])) return undefined;
  const diagnostics: EmailDiagnostic[] = list(catalog["diagnostics"]).flatMap(savedError);
  const named = catalog["incomplete"];
  const incomplete: string[] | undefined = Array.isArray(named)
    ? named.filter((item) => typeof item === "string")
    : hasErrors(diagnostics)
      ? undefined
      : [];
  const messages: ExportedMessage[] = [];
  // oxlint-disable no-await-in-loop -- A few small reads per message; in turn keeps the report in catalog order.
  for (const template of list(catalog["templates"])) {
    const id = text(template["id"]);
    const entry = text(template["entryPath"]);
    if (id === undefined || entry === undefined) continue;
    for (const fixture of list(template["fixtures"])) {
      const example = text(fixture["fixture"]);
      const digests = fixture["digests"];
      if (example === undefined) continue;
      /** One file of this example, when it is still the one the export wrote. */
      const written = async (file: string): Promise<string | undefined> => {
        const known = isObject(digests) ? text(digests[file]) : undefined;
        const inside = !isAbsolute(file) && !file.split(/[/\\]/).includes("..");
        const source = inside ? await read(join(directory, file)) : undefined;
        if (source !== undefined && known !== undefined && digestOf(source) === known)
          return source;
        diagnostics.push(
          finding(
            "export-altered",
            "error",
            known === undefined
              ? `${file} has no digest in catalog.json, so an older version wrote this export.`
              : `${file} is not the file this export wrote.`,
            { origins: [{ fileName: file, lineNumber: 1, columnNumber: 1 }] },
          ),
        );
        return undefined;
      };
      for (const [target, key] of TARGETS) {
        const file = text(fixture[key]);
        if (file === undefined) continue;
        const plainFile = target === "email" ? text(fixture["text"]) : undefined;
        const source = await written(file);
        const plain = plainFile === undefined ? "" : await written(plainFile);
        if (source === undefined || plain === undefined) {
          incomplete?.push(entry);
          continue;
        }
        messages.push({
          template: id,
          entry,
          revision: text(template["revision"]),
          example,
          target,
          file,
          digest: digestOf(source),
          input: text(fixture["input"]),
          content:
            target === "email"
              ? emailContent({
                  subject: text(fixture["subject"]) ?? "",
                  preheader: text(fixture["preheader"]),
                  html: source,
                  text: plain,
                })
              : target === "sms"
                ? smsContent(source)
                : whatsAppContent(JSON.parse(source) as RenderedWhatsApp),
        });
      }
    }
  }
  // oxlint-enable no-await-in-loop
  const { assets } = catalog;
  const images = (isObject(assets) ? list(assets["assets"]) : []).flatMap(({ path, url }) =>
    typeof path === "string" && typeof url === "string" ? [{ path, url }] : [],
  );
  const assetBase = isObject(assets) ? text(assets["base"]) : undefined;
  return { messages, images, assetBase, diagnostics, incomplete: incomplete ?? "any" };
};

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): value is T =>
  allowed.some((item) => item === value);

/** A record this version reads. */
const isCapture = (value: unknown): value is ClientCapture => {
  if (!isObject(value) || value["schema"] !== CAPTURE_SCHEMA) return false;
  const { client, message, viewport, image } = value;
  if (!isObject(client) || !isObject(message) || !isObject(viewport) || !isObject(image))
    return false;
  const strings = [
    client["name"],
    client["platform"],
    message["template"],
    message["entry"],
    message["example"],
    message["digest"],
    image["file"],
    image["sha256"],
    value["capturedAt"],
  ];
  return (
    strings.every((item) => typeof item === "string" && item !== "") &&
    oneOf(value["kind"], ["client", "browser", "synthetic"]) &&
    oneOf(message["target"], ["email", "sms", "whatsapp"]) &&
    oneOf(value["theme"], ["light", "dark"]) &&
    oneOf(value["images"], ["shown", "blocked"]) &&
    [viewport["width"], viewport["height"]].every(
      (size) => Number.isInteger(size) && Number(size) > 0,
    ) &&
    !Number.isNaN(Date.parse(String(value["capturedAt"])))
  );
};

export interface ReadCaptures {
  readonly captures: readonly ClientCapture[];
  readonly diagnostics: readonly EmailDiagnostic[];
}

/** A source file can move while its template id or issue slug stays the same. */
const messageKey = (
  item: Pick<ExportedMessage, "entry" | "template" | "example" | "target">,
): string => [item.template, item.example, item.target, exportFolder(item.entry)].join("\n");

/** The captures kept with an export that show exactly the files it holds, and why others do not. */
export const readCaptures = async (
  directory: string,
  { messages }: Pick<ReadExport, "messages">,
): Promise<ReadCaptures> => {
  const folder = join(directory, CAPTURE_DIRECTORY);
  const names = (await readdir(folder).catch(() => []))
    .filter((name) => name.endsWith(".json"))
    .toSorted();
  const captures: ClientCapture[] = [];
  const diagnostics: EmailDiagnostic[] = [];
  const exported = new Map(messages.map((item) => [messageKey(item), item]));
  await Promise.all(
    names.map(async (name) => {
      const file = `${CAPTURE_DIRECTORY}/${name}`;
      const refuse = (code: string, message: string): void =>
        void diagnostics.push(
          finding(code, "error", message, {
            origins: [{ fileName: file, lineNumber: 1, columnNumber: 1 }],
          }),
        );
      const capture = json(await read(join(folder, name)));
      if (!isCapture(capture))
        return refuse("invalid-capture", `${file} is not a ${CAPTURE_SCHEMA} record.`);
      const { message, image } = capture;
      const shown = exported.get(messageKey(message));
      if (shown === undefined)
        return refuse(
          "unrelated-capture",
          `${file} shows ${message.template}, example ${message.example}, which this export does not hold.`,
        );
      if (shown.digest !== message.digest || shown.revision !== message.revision)
        return refuse(
          "stale-capture",
          `${file} shows another version of ${shown.file} than this export holds. Take it again.`,
        );
      const picture =
        basename(image.file) === image.file
          ? await readFile(join(folder, image.file)).catch(() => undefined)
          : undefined;
      if (picture === undefined || digestOf(picture) !== image.sha256)
        return refuse(
          "altered-capture",
          `${file} names ${image.file}, and that is not its picture.`,
        );
      captures.push(capture);
    }),
  );
  const order = (item: ClientCapture): string =>
    [messageKey(item.message), item.client.name, item.theme].join("\n");
  return {
    captures: captures.toSorted((left, right) => order(left).localeCompare(order(right))),
    diagnostics: diagnostics.toSorted((left, right) =>
      (left.origins[0]?.fileName ?? "").localeCompare(right.origins[0]?.fileName ?? ""),
    ),
  };
};

/** Two pictures of one message taken the same way, or the one there is. */
export interface CaptureComparison {
  readonly before?: ClientCapture | undefined;
  readonly after?: ClientCapture | undefined;
}

export interface ComparedMessage {
  readonly template: string;
  readonly entry: string;
  readonly example: string;
  readonly target: Target;
  /**
   * `changed` and `same` are about the exported bytes; a removed message is only in the first.
   * `failed`: an error kept it out of one export, so nothing is known about what changed.
   */
  readonly status: "added" | "removed" | "changed" | "same" | "failed";
  /**
   * Whether both exports gave the example the same data. When it `changed`, the differences are not
   * the message's alone. `unknown`: an older version wrote one of them. Absent without both sides.
   */
  readonly input?: "same" | "changed" | "unknown" | undefined;
  readonly revisions: { readonly before?: string | undefined; readonly after?: string | undefined };
  readonly files: { readonly before?: string | undefined; readonly after?: string | undefined };
  /** Words, links and images first; `appearance` alone when only the look differs. */
  readonly changes: readonly MessageChange[];
  readonly captures: readonly CaptureComparison[];
}

/** Something wrong with one of the two exports. */
export interface ExportFinding extends EmailDiagnostic {
  readonly export: "before" | "after";
}

export interface ExportComparison {
  readonly messages: readonly ComparedMessage[];
  readonly diagnostics: readonly ExportFinding[];
}

/** Whether an export that does not hold a message says that the project had none. */
const isWithout = ({ incomplete }: ReadExport, entry: string): boolean =>
  incomplete !== "any" && !incomplete.includes(entry);

const inputOf = (before: ExportedMessage, after: ExportedMessage): ComparedMessage["input"] =>
  before.input === undefined || after.input === undefined
    ? "unknown"
    : before.input === after.input
      ? "same"
      : "changed";

/** What a reader has to know before the differences of one message. */
export const notes = ({ status, input, files }: ComparedMessage): readonly string[] => [
  ...(status === "failed"
    ? [
        `Not in the ${files.before === undefined ? "first" : "second"} export because of an error there, so what changed is not known.`,
      ]
    : []),
  ...(input === "changed"
    ? ["The example data differs between the two, so not every difference is the message's own."]
    : []),
];

/** Whether a report about what changed has something to say about a message. */
export const isWorthShowing = ({ status, input, captures }: ComparedMessage): boolean =>
  status !== "same" || input === "changed" || captures.length > 0;

/** The whole comparison in a line, and what it could not tell. */
export const summary = (messages: readonly ComparedMessage[]): readonly string[] => {
  const count = (keep: (message: ComparedMessage) => boolean): number =>
    messages.filter(keep).length;
  const failed = count(({ status }) => status === "failed");
  const unknown = count(({ input }) => input === "unknown");
  return [
    `${count(({ status }) => status !== "same" && status !== "failed")} of ${messages.length} rendered examples differ.`,
    ...(failed === 0 ? [] : [`${failed} could not be compared.`]),
    ...(unknown === 0
      ? []
      : [
          `An older version wrote one of these exports, so whether ${unknown} of them had the same example data is not known.`,
        ]),
  ];
};

/** The conditions two captures must share before a difference between them means anything. */
export const captureConditions = (
  capture: Pick<ClientCapture, "kind" | "client" | "viewport" | "theme" | "images">,
): string =>
  JSON.stringify([
    capture.kind,
    capture.client.name,
    capture.client.platform,
    capture.viewport.width,
    capture.viewport.height,
    capture.theme,
    capture.images,
  ]);

/**
 * What changed between two folders `exportProject` wrote, with the captures kept beside each.
 * `undefined` for a folder that holds no export.
 */
export const compareExports = async (
  before: string,
  after: string,
): Promise<ExportComparison | { readonly missing: string }> => {
  const [left, right] = await Promise.all([readExport(before), readExport(after)]);
  if (left === undefined) return { missing: before };
  if (right === undefined) return { missing: after };
  const [old, now] = await Promise.all([readCaptures(before, left), readCaptures(after, right)]);
  const lefts = new Map(left.messages.map((item) => [messageKey(item), item]));
  const rights = new Map(right.messages.map((item) => [messageKey(item), item]));
  const messages = [...new Set([...lefts.keys(), ...rights.keys()])]
    .toSorted()
    .map((id): ComparedMessage => {
      const one = lefts.get(id);
      const two = rights.get(id);
      const { template, entry, example, target } = (two ?? one)!;
      const of = (captures: readonly ClientCapture[]) =>
        captures.filter((item) => messageKey(item.message) === id);
      const [olds, news] = [of(old.captures), of(now.captures)];
      const changes =
        one === undefined || two === undefined
          ? []
          : nameImages(compareContent(one.content, two.content), [...left.images, ...right.images]);
      return {
        template,
        entry,
        example,
        target,
        status:
          one === undefined
            ? isWithout(left, entry)
              ? "added"
              : "failed"
            : two === undefined
              ? isWithout(right, entry)
                ? "removed"
                : "failed"
              : changes.length > 0
                ? "changed"
                : "same",
        ...(one === undefined || two === undefined ? {} : { input: inputOf(one, two) }),
        revisions: { before: one?.revision, after: two?.revision },
        files: { before: one?.file, after: two?.file },
        changes,
        captures: [...new Set([...olds, ...news].map(captureConditions))].map((same) => ({
          before: olds.find((item) => captureConditions(item) === same),
          after: news.find((item) => captureConditions(item) === same),
        })),
      };
    });
  return {
    messages,
    diagnostics: [
      ...[...left.diagnostics, ...old.diagnostics].map((item): ExportFinding => ({
        ...item,
        export: "before",
      })),
      ...[...right.diagnostics, ...now.diagnostics].map((item): ExportFinding => ({
        ...item,
        export: "after",
      })),
    ],
  };
};
