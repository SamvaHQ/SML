import type {
  MessageSource,
  SelectedAction,
  SelectedContent,
  SelectedField,
  SelectedType,
  ThemeFontToken,
} from "@samva/editor/host";
import { authoredFields, type EmailElementSelection, type WhatsAppPart } from "@samva/markup/edit";

import type { EmailOutline } from "./email-outline";
import { placeInMessage, partName, type MessageOutline } from "./message-outline";
import { authoredElement, elementAt, sectionOf, type AuthoredElement } from "./message-parts";
import { attributeLabel } from "./message-values";
import { fontFamilyName } from "./theme-tokens";

// What a host is told about the part somebody selected: where it is written, its own words with
// their fields, and what may be done with it here. All of it comes from the source and the trace.

const classOf = ({ source, file, start }: AuthoredElement): ReadonlyArray<string> => {
  const written = elementAt(source, file, start)?.properties.find(
    ({ name }) => name === "className",
  );
  return written?.kind === "literal" ? written.value.split(/\s+/) : [];
};

const familyIn = (tag: string): string | undefined =>
  /(?:^|[;"\s])font-family:\s*([^;"]+)/i.exec(tag)?.[1]?.replaceAll("&quot;", '"').trim();

/** The families written on an element of the email, or on the nearest one around it. */
const renderedStack = (
  outline: EmailOutline,
  html: string,
  instancePath: string,
): string | undefined => {
  let at = outline.index.get(instancePath);
  while (at !== undefined) {
    const stack = familyIn(/^<[^>]*>/.exec(html.slice(at.start, at.end))?.[0] ?? "");
    if (stack !== undefined) return stack;
    at = at.parentPath === undefined ? undefined : outline.index.get(at.parentPath);
  }
  return undefined;
};

/** `font-[Georgia,'Times_New_Roman',serif]` → `Georgia, 'Times New Roman', serif`. */
export const fixedStack = (token: string): string | undefined =>
  /^font-\[(?:family-name:)?([^\d][^\]]*)\]!?$/
    .exec(token)?.[1]
    ?.replaceAll("_", " ")
    .split(",")
    .map((family) => family.trim())
    .join(", ");

/** The typeface a part shows, and whether the theme, the part or something around it decides it. */
export const selectedType = (input: {
  readonly classes: ReadonlyArray<string>;
  readonly fonts: ReadonlyArray<ThemeFontToken>;
  readonly rendered: string | undefined;
}): SelectedType | undefined => {
  const plain = input.classes.filter((token) => !token.includes(":") || token.includes("["));
  const fixed = plain.map(fixedStack).find((stack) => stack !== undefined);
  if (fixed !== undefined) return { family: fontFamilyName(fixed), stack: fixed, source: "fixed" };
  const role = input.fonts.find(
    ({ name }) => plain.includes(`font-${name}`) || plain.includes(`font-${name}!`),
  );
  if (role !== undefined)
    return {
      family: fontFamilyName(role.family),
      stack: role.family,
      source: "theme",
      token: `--font-${role.name}`,
    };
  return input.rendered === undefined
    ? undefined
    : { family: fontFamilyName(input.rendered), stack: input.rendered, source: "inherited" };
};

const CONTENT_ACTIONS: Readonly<Record<string, SelectedAction>> = {
  text: "text",
  href: "link",
  src: "image",
  alt: "image",
};

const othersReading = ({ readers, template }: MessageSource, file: string): ReadonlyArray<string> =>
  (readers[file] ?? []).filter((id) => id !== template);

const localeOf = (entry: string): string | undefined =>
  /\/[\w-]+\.([A-Za-z]{2,3}(?:-[\w-]+)?)\.(?:html|txt|md)$/.exec(entry)?.[1];

/** What the project lets a host's reader do, beyond changing the words. */
export interface SelectedAbilities {
  /** The message may be changed at all. */
  readonly editable: boolean;
  /** Sections may be kept for other messages. */
  readonly saves: boolean;
}

/** The selected part of an email. Undefined where the source holds nothing it was made from. */
export const selectedElement = (input: {
  readonly message: MessageSource;
  readonly selection: EmailElementSelection;
  readonly outline: EmailOutline;
  readonly parts: MessageOutline;
  readonly html: string;
  readonly example: string;
  readonly fonts: ReadonlyArray<ThemeFontToken>;
  readonly can: SelectedAbilities;
}): SelectedContent => {
  const { message, selection, outline, parts, html, can } = input;
  const at = placeInMessage(outline, parts, html, selection);
  const element = authoredElement(message, selection);
  const section = sectionOf(message, selection);
  const name = partName(at.part);
  const fields = (element?.fields ?? []).map((field): SelectedField => ({
    id: field.id,
    label: field.id === "text" ? `${name} text` : (attributeLabel[field.id] ?? field.id),
    text: field.text,
    file: element!.file,
    start: field.start,
    end: field.end,
    source: element!.source.slice(field.start, field.end),
    editable: can.editable && field.refused === undefined,
    ...(field.refused === undefined ? {} : { reason: field.refused }),
  }));
  const changes = fields.filter(({ editable }) => editable);
  const actions = new Set<SelectedAction>();
  for (const { id } of changes) {
    actions.add(CONTENT_ACTIONS[id] ?? "text");
    if (id === "text") actions.add("field");
  }
  if (can.editable && element !== undefined) actions.add("appearance");
  if (can.editable && section !== undefined)
    for (const action of ["condition", "move", "duplicate", "remove", "insert"] as const)
      actions.add(action);
  if (can.saves && section !== undefined) actions.add("save");
  const locale = localeOf(message.trace.entry);
  const type = selectedType({
    classes: element === undefined ? [] : classOf(element),
    fonts: input.fonts,
    rendered: renderedStack(outline, html, selection.instancePath),
  });
  return {
    template: message.template,
    entry: message.trace.entry,
    revision: message.trace.revision,
    example: input.example,
    ...(locale === undefined ? {} : { locale }),
    target: { kind: "element", instancePath: selection.instancePath },
    part: at.part,
    label: name,
    excerpt: at.label,
    ...(element === undefined
      ? {}
      : {
          source: {
            file: element.file,
            start: element.start,
            end: element.end,
            text: element.source.slice(element.start, element.end),
          },
        }),
    ...(section === undefined ? {} : { section: { file: message.trace.entry, ...section } }),
    fields,
    actions: [...actions],
    ...(type === undefined || at.part === "image" || at.part === "divider" ? {} : { type }),
    sharedBy: element === undefined ? [] : othersReading(message, element.file),
  };
};

/** The parts of a WhatsApp message a person edits. */
export type SelectedMessagePart = WhatsAppPart | "buttons";

const PART_LABELS: Readonly<Record<SelectedMessagePart, string>> = {
  header: "Header",
  body: "Body",
  footer: "Footer",
  buttons: "Buttons",
};

const TAGS: Readonly<Record<SelectedMessagePart, RegExp>> = {
  header: /<wa-header(?=[\s>])/g,
  body: /<wa-body(?=[\s>])/g,
  footer: /<wa-footer(?=[\s>])/g,
  buttons: /<wa-(?:quick-reply|url|phone|copy-code)(?=[\s>])/g,
};

/** The texts and addresses of one part. Each button has its own, counted from the first. */
const partFields = (
  source: string,
  file: string,
  part: SelectedMessagePart,
  editable: boolean,
): ReadonlyArray<SelectedField> =>
  [...source.matchAll(TAGS[part])].flatMap(({ index: start }, at) =>
    authoredFields(source, file, { start }).map((field) => {
      const button = part === "buttons" ? `Button ${at + 1}` : undefined;
      const kind = field.id === "text" ? undefined : (attributeLabel[field.id] ?? field.id);
      return {
        id: button === undefined ? field.id : `${field.id}.${at + 1}`,
        label:
          button === undefined
            ? (kind ?? PART_LABELS[part])
            : `${button}${kind === undefined ? "" : ` ${kind.toLowerCase()}`}`,
        text: field.text,
        file,
        start: field.start,
        end: field.end,
        source: source.slice(field.start, field.end),
        editable: editable && field.refused === undefined,
        ...(field.refused === undefined ? {} : { reason: field.refused }),
      };
    }),
  );

/** The part of a WhatsApp message whose words somebody is on. */
export const selectedWhatsApp = (input: {
  readonly message: MessageSource;
  readonly part: SelectedMessagePart;
  readonly example: string;
  readonly excerpt: string;
  readonly can: SelectedAbilities;
}): SelectedContent | null => {
  const { message, part } = input;
  const file = message.trace.entry;
  const source = message.files[file];
  if (source === undefined) return null;
  const locale = localeOf(file);
  const fields = partFields(source, file, part, input.can.editable);
  const changes = fields.filter(({ editable }) => editable);
  return {
    template: message.template,
    entry: file,
    revision: message.trace.revision,
    example: input.example,
    ...(locale === undefined ? {} : { locale }),
    target: { kind: "whatsapp", part },
    part,
    label: PART_LABELS[part],
    excerpt: input.excerpt,
    fields,
    actions: [
      ...(changes.some(({ id }) => id.startsWith("text")) ? (["text", "field"] as const) : []),
      ...(changes.some(({ id }) => id.startsWith("href")) ? (["link"] as const) : []),
    ],
    sharedBy: othersReading(message, file),
  };
};
