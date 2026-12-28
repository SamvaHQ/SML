import { assetUrl, type AssetEntry } from "@samva/markup/brand";
import type { RenderedWhatsApp } from "@samva/markup/render";

import {
  renderChannelFixture,
  renderEmailFixtures,
  type CompiledEntry,
  type TemplateChannel,
} from "./compile";
import { digestOf } from "./internal/edit-journal";
import { isObject } from "./internal/guards";

// What a reader would notice between two renders of one message. The words, links and images come
// first and are compared exactly; a render that differs in none of them differs in how it looks,
// which only a person or a picture can judge.

export interface MessageLink {
  readonly text: string;
  readonly href: string;
}

export interface MessageImage {
  readonly src: string;
  readonly alt: string;
}

/** The parts of one rendered message that can be compared without looking at it. */
export interface MessageContent {
  readonly subject?: string | undefined;
  readonly preheader?: string | undefined;
  readonly text: string;
  readonly links: readonly MessageLink[];
  readonly images: readonly MessageImage[];
  /** SHA-256 of the complete render: the HTML document, the SMS text or the WhatsApp message. */
  readonly digest: string;
}

export type MessagePart = "subject" | "preheader" | "text" | "link" | "image" | "appearance";

/** One difference. A side that is absent was added or removed. */
export interface MessageChange {
  readonly part: MessagePart;
  readonly before?: string | undefined;
  readonly after?: string | undefined;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  nbsp: "\u00A0",
};

const decode = (text: string): string =>
  text.replaceAll(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal, hex, name) => {
    if (decimal !== undefined) return String.fromCodePoint(Number(decimal));
    if (hex !== undefined) return String.fromCodePoint(Number.parseInt(hex, 16));
    return ENTITIES[String(name).toLowerCase()] ?? whole;
  });

const attribute = (tag: string, name: string): string =>
  decode(new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tag)?.[1] ?? "");

/**
 * Read the links and images of a document this package rendered. The serializer writes every
 * attribute in double quotes and escapes them, which is what makes reading it back this way sound.
 * Conditional comments repeat a button for Outlook, so they are left out.
 */
const htmlContent = (html: string): Pick<MessageContent, "links" | "images"> => {
  const visible = html.replaceAll(/<!--[\s\S]*?-->/g, "");
  return {
    links: [...visible.matchAll(/<a(\s[^>]*)>([\s\S]*?)<\/a>/gi)].map(([, tag, inside]) => ({
      text: decode(inside!.replaceAll(/<[^>]*>/g, " "))
        .replaceAll(/\s+/g, " ")
        .trim(),
      href: attribute(tag!, "href"),
    })),
    images: [...visible.matchAll(/<img(\s[^>]*)>/gi)].map(([, tag]) => ({
      src: attribute(tag!, "src"),
      alt: attribute(tag!, "alt"),
    })),
  };
};

export const emailContent = (rendered: {
  readonly subject: string;
  readonly preheader?: string | undefined;
  readonly html: string;
  readonly text: string;
}): MessageContent => ({
  subject: rendered.subject,
  preheader: rendered.preheader,
  text: rendered.text,
  ...htmlContent(rendered.html),
  digest: digestOf(rendered.html),
});

export const smsContent = (text: string): MessageContent => ({
  text,
  links: [],
  images: [],
  digest: digestOf(text),
});

/** Every string a form beyond body and buttons holds, such as the cards of a carousel. */
const strings = (value: unknown): readonly string[] =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.flatMap(strings)
      : isObject(value)
        ? Object.values(value).flatMap(strings)
        : [];

export const whatsAppContent = (message: RenderedWhatsApp): MessageContent => {
  // The media of a header is an address, and every other string of the message is read as text.
  const media = message.header !== undefined && message.header.type !== "text";
  return {
    text: (message.message === undefined
      ? [media ? undefined : message.header?.text, message.body, message.footer]
      : strings(message.message)
    )
      .filter((part) => part !== undefined)
      .join("\n"),
    links: message.buttons.map((button) => ({
      text: "text" in button ? button.text : button.type,
      href:
        button.type === "url"
          ? button.url
          : button.type === "phone"
            ? `tel:${button.phone}`
            : button.type === "copy-code"
              ? button.code
              : button.type,
    })),
    images: media ? [{ src: message.header!.text, alt: "" }] : [],
    digest: digestOf(JSON.stringify(message)),
  };
};

/** What one example of one channel says, or `undefined` when it does not render. */
export const exampleContent = (
  entry: CompiledEntry,
  channel: TemplateChannel,
  fixture: string,
): MessageContent | undefined => {
  if (channel === "email") {
    if (!Object.hasOwn(entry.fixtures, fixture)) return undefined;
    const [email] = renderEmailFixtures({
      ...entry,
      fixtures: { [fixture]: entry.fixtures[fixture] },
    });
    return email?.rendered === undefined ? undefined : emailContent(email.rendered);
  }
  const result = renderChannelFixture(entry, channel, fixture);
  if (!result.ok) return undefined;
  return result.channel === "sms" ? smsContent(result.text) : whatsAppContent(result.message);
};

/** The items only one side has, paired in order so a changed one reads as one change. */
const listChanges = (
  part: MessagePart,
  before: readonly string[],
  after: readonly string[],
): readonly MessageChange[] => {
  // Longest common subsequence; a message has tens of lines, not thousands.
  const lengths = Array.from({ length: before.length + 1 }, () =>
    Array.from({ length: after.length + 1 }, () => 0),
  );
  for (let left = before.length - 1; left >= 0; left -= 1)
    for (let right = after.length - 1; right >= 0; right -= 1)
      lengths[left]![right] =
        before[left] === after[right]
          ? lengths[left + 1]![right + 1]! + 1
          : Math.max(lengths[left + 1]![right]!, lengths[left]![right + 1]!);
  const changes: MessageChange[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = (): void => {
    for (let index = 0; index < Math.max(removed.length, added.length); index += 1)
      changes.push({
        part,
        ...(removed[index] === undefined ? {} : { before: removed[index] }),
        ...(added[index] === undefined ? {} : { after: added[index] }),
      });
    removed = [];
    added = [];
  };
  let left = 0;
  let right = 0;
  while (left < before.length || right < after.length) {
    if (left < before.length && right < after.length && before[left] === after[right]) {
      flush();
      left += 1;
      right += 1;
    } else if (
      right >= after.length ||
      (left < before.length && lengths[left + 1]![right]! >= lengths[left]![right + 1]!)
    ) {
      removed.push(before[left]!);
      left += 1;
    } else {
      added.push(after[right]!);
      right += 1;
    }
  }
  flush();
  return changes;
};

const lines = (text: string): readonly string[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** A link as the plain-text version of an email writes it. */
const linkLine = ({ text, href }: MessageLink): string => `${text} (${href})`;
const imageLine = ({ src, alt }: MessageImage): string => (alt === "" ? src : `${src} (${alt})`);

/** Every difference between two renders, words first. Empty when they are the same bytes. */
export const compareContent = (
  before: MessageContent,
  after: MessageContent,
): readonly MessageChange[] => {
  if (
    before.digest === after.digest &&
    before.subject === after.subject &&
    before.preheader === after.preheader
  )
    return [];
  const single = (part: "subject" | "preheader"): readonly MessageChange[] =>
    before[part] === after[part] ? [] : [{ part, before: before[part], after: after[part] }];
  const links = listChanges("link", before.links.map(linkLine), after.links.map(linkLine));
  const changes = [
    ...single("subject"),
    ...single("preheader"),
    // A button is a line of the text too; it is one change, so the link says it.
    ...listChanges("text", lines(before.text), lines(after.text)).filter(
      (text) => !links.some((link) => link.before === text.before && link.after === text.after),
    ),
    ...links,
    ...listChanges("image", before.images.map(imageLine), after.images.map(imageLine)),
  ];
  return changes.length > 0 ? changes : [{ part: "appearance" }];
};

/** A project's image, and the address a render gives it. */
export interface AddressedImage {
  readonly path: string;
  readonly url: string;
}

export const addressedImages = (
  assets: readonly AssetEntry[],
  base: string | undefined,
): readonly AddressedImage[] =>
  assets.map((asset) => ({ path: asset.path, url: assetUrl(asset, base ?? "") }));

/**
 * Name the project's own images by file. An address holds the digest of the bytes, so eight
 * characters of it stay behind the name: they are what tells a replaced file from the old one.
 */
export const nameImages = (
  changes: readonly MessageChange[],
  images: readonly AddressedImage[],
): readonly MessageChange[] => {
  const named = (line: string | undefined): string | undefined =>
    line === undefined
      ? undefined
      : images.reduce((text, { path, url }) => {
          const digest = url.slice(url.lastIndexOf("/") + 1).slice(0, 8);
          return text.replaceAll(url, `${path}#${digest}`);
        }, line);
  return changes.map((change) =>
    change.part === "image"
      ? {
          part: change.part,
          ...(change.before === undefined ? {} : { before: named(change.before) }),
          ...(change.after === undefined ? {} : { after: named(change.after) }),
        }
      : change,
  );
};
