import type { MessageSource } from "@samva/editor/host";
import {
  elementValues,
  fieldValues,
  jsonReplacement,
  jsonScalar,
  textEdit,
  valueReplacement,
  type ElementValue,
  type EmailElementSelection,
  type SourceReplacement,
  type TraceField,
  type TraceSource,
} from "@samva/markup/edit";

import {
  fieldText,
  placeOf,
  writtenId,
  type ValueDraft,
  type ValueDrafts,
} from "../state/value-drafts";
import { followPlaces } from "../state/written-places";
import { humanizeName } from "./element-role";
import { authoredElement, type AuthoredElement } from "./message-parts";

// What the inspector says about each value an element shows: where it comes from in words an
// author knows, the text it can change, and the exact edit that change is. Pure, so the same
// answers reach the controls and the request copied for an agent.

/**
 * Where a value comes from.
 * - `written`: words in the message or a component.
 * - `translated`: a string of the message's language file.
 * - `sent`: a field of the input; the preview shows the example's.
 * - `each`: a field of every row, while no one row is selected.
 * - `computed`: `prepare.js` works it out.
 * - `rule`: a condition or loop, which shows no words of its own.
 */
export type MessageValueKind = "written" | "translated" | "sent" | "each" | "computed" | "rule";

/** A value that can be changed here: its text now, and the replacement new text makes. */
export interface EditableValue {
  readonly file: string;
  readonly text: string;
  readonly multiline: boolean;
  readonly replace: (next: string) => SourceReplacement | null;
  /** Why new text cannot be written, when it is more than that it cannot. */
  readonly refusal?: ((next: string) => string | undefined) | undefined;
  /** The whole text of an element, where a field is written as `{{ customer.firstName }}`. */
  readonly whole?: AuthoredElement | undefined;
}

export interface MessageValue {
  /** Names the text an edit changes, whichever element shows it, so a draft can wait for it. */
  readonly id: string;
  readonly kind: MessageValueKind;
  readonly label: string;
  /** What the preview shows, when it is known apart from the words around it. */
  readonly shown?: string | undefined;
  /** The input field, computed value or rule, as the author wrote it. */
  readonly name?: string | undefined;
  /** Where the author reads or writes it. */
  readonly place: TraceSource;
  /** The computation, when there is one, and the input it was worked out from. */
  readonly computation?: TraceSource | undefined;
  readonly from?: ReadonlyArray<string> | undefined;
  readonly edit?: EditableValue | undefined;
  /** The example an unkeyed row position belongs to. */
  readonly rowSource?: string | undefined;
  /** The image file it shows, by project path. */
  readonly image?: string | undefined;
  /** Show another image there: `place` with a new address. */
  readonly readdress?: ((address: string) => SourceReplacement | null) | undefined;
}

/** A value's label by its attribute, else by what kind of text the element is. */
export const attributeLabel: Readonly<Record<string, string>> = {
  href: "Link",
  src: "Image",
  alt: "Description",
  title: "Tooltip",
};

const FIELD_LABELS: Partial<Readonly<Record<TraceField, string>>> = {
  subject: "Subject",
  preheader: "Preview text",
};

const ORDER = ["href", "src", "alt", "title"];

const rank = (value: ElementValue): number =>
  value.field === "condition" || value.attribute === "data-each"
    ? ORDER.length + 1
    : value.attribute === undefined
      ? 0
      : ORDER.indexOf(value.attribute) + 1;

/** `../assets/mark.png` read from `components/brand-email.html` is `assets/mark.png`. */
export const resolveProjectPath = (from: string, reference: string): string | undefined => {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#|\/)/i.test(reference)) return undefined;
  const path = from.split("/").slice(0, -1);
  for (const segment of reference.split(/[?#]/)[0]!.split("/")) {
    if (segment === "..") {
      if (path.pop() === undefined) return undefined;
    } else if (segment !== "." && segment !== "") path.push(segment);
  }
  return path.join("/");
};

/** The file of the example on screen, among the files the message reads. */
export const exampleFile = (message: MessageSource, example: string | null): string | undefined =>
  example === null
    ? undefined
    : message.trace.files.find((file) => file.endsWith(`/examples/${example}.json`));

/** An edit of one value of a JSON file the message reads. */
const jsonEdit = (
  { files }: MessageSource,
  file: string | undefined,
  path: string,
): EditableValue | undefined => {
  const source = file === undefined ? undefined : files[file];
  const now = source === undefined ? undefined : jsonScalar(source, path);
  if (file === undefined || source === undefined || now === undefined) return undefined;
  return {
    file,
    text: now.text,
    multiline: now.text.length > 60,
    replace: (next) => jsonReplacement(source, path, next),
  };
};

/**
 * Words between the whitespace HTML folds into one space. A no-break space is not such whitespace:
 * it is a character the author wrote, and it stays with the words.
 */
const WRITTEN = /^([ \t\n\f\r]*)([\s\S]*?)([ \t\n\f\r]*)$/;

const OPENS = /[([{“‘"']$/;
const CLOSES = /^[)\]}.,;:!?…”’]/;

/** Written words as an author edits them: without the space around them, on one line. */
const wordsOf = ({ text = "", attribute }: Pick<ElementValue, "text" | "attribute">): string =>
  attribute === "href" || attribute === "src" ? text : (WRITTEN.exec(text)?.[2] ?? "");
const foldSpace = (words: string): string => words.replaceAll(/[ \t\n\f\r]+/g, " ");

/**
 * Edit written words without the space that separates them from what stands beside them, which an
 * author would otherwise have to notice and keep. New words that begin with closing punctuation or
 * end with an opening mark sit against their neighbor.
 */
const writtenEdit = (message: MessageSource, value: ElementValue): EditableValue | undefined => {
  const { file } = value.source;
  const source = message.files[file];
  if (source === undefined || value.text === undefined) return undefined;
  const [, lead = "", , trail = ""] = WRITTEN.exec(value.text) ?? [];
  const words = wordsOf(value);
  const edit: EditableValue = {
    file,
    text: foldSpace(words),
    multiline: value.attribute === undefined && words.length > 60,
    replace: (next) => {
      const spaced =
        words === value.text
          ? next
          : `${CLOSES.test(next) ? "" : lead}${next}${OPENS.test(next) ? "" : trail}`;
      return valueReplacement(source, value, spaced);
    },
  };
  return edit.replace(`${edit.text} `) === null ? undefined : edit;
};

const slice = (message: MessageSource, { file, start, end }: TraceSource): string =>
  (message.files[file]?.slice(start, end) ?? "").replaceAll(/\s+/g, " ").trim();

/** `{{ order.number | date }}` and `order.items` alike, without their braces. */
const unbraced = (expression: string): string =>
  expression
    .replace(/^\{\{\s*/, "")
    .replace(/\s*\}\}$/, "")
    .trim();

const messageValue = (
  message: MessageSource,
  example: string | null,
  value: ElementValue,
  id: string,
  textLabel: string,
): MessageValue | undefined => {
  const { source: place } = value;
  if (value.field === "condition" || value.attribute === "data-each") {
    const loop = value.attribute === "data-each";
    return {
      id,
      kind: "rule",
      label: loop ? "Repeats for each" : "Shown when",
      name: value.path ?? value.input ?? value.view ?? unbraced(slice(message, place)),
      place,
      ...(value.computed === undefined ? {} : { computation: value.computed.source }),
    };
  }
  const label =
    value.attribute === undefined ? textLabel : (attributeLabel[value.attribute] ?? textLabel);
  const at = { id, label, place };
  if (value.computed !== undefined)
    return {
      ...at,
      kind: "computed",
      name: unbraced(value.view ?? slice(message, place)),
      computation: value.computed.source,
      from: value.computed.from,
    };
  if (value.translation !== undefined) {
    // The name is also where the string is in its file, which holds `strings` beside the rest.
    const edit = jsonEdit(message, value.translationFile, value.translation);
    const shown = edit?.text ?? value.text;
    return { ...at, kind: "translated", name: value.translation, shown, edit };
  }
  if (value.text !== undefined) {
    // Space between two values is layout, not something to edit.
    if (value.text.trim() === "" && value.attribute === undefined) return undefined;
    const image =
      value.attribute === "src" ? resolveProjectPath(place.file, value.text) : undefined;
    return {
      ...at,
      kind: "written",
      shown: value.text,
      ...(image !== undefined && message.trace.files.includes(image)
        ? {
            image,
            readdress: (address: string) =>
              valueReplacement(message.files[place.file] ?? "", value, address),
          }
        : { edit: writtenEdit(message, value) }),
    };
  }
  if (value.path !== undefined) {
    const edit = jsonEdit(message, exampleFile(message, example), value.path);
    return {
      ...at,
      kind: "sent",
      name: value.path,
      shown: edit?.text,
      edit,
    };
  }
  return {
    ...at,
    kind: value.input === undefined ? "computed" : "each",
    name: value.input ?? value.view ?? unbraced(slice(message, place)),
  };
};

/**
 * A value that can be edited is named by what the edit changes: a place in the source, a string of
 * a language or a field of an example. A field of a keyed row is named by the key, not the position.
 */
const editId = ({ id, kind, edit, name, place }: MessageValue, row: string | undefined): string => {
  if (edit === undefined) return id;
  if (kind === "written") return writtenId(place.file, place.start);
  return `${edit.file}|${row === undefined ? name : `${name?.replaceAll(/\.\d+(?=\.|$)/g, ".*")}|${row}`}`;
};

const toValues = (
  message: MessageSource,
  example: string | null,
  values: ReadonlyArray<ElementValue>,
  key: string,
  textLabel: string,
  row?: string,
): ReadonlyArray<MessageValue> =>
  values
    .toSorted((left, right) => rank(left) - rank(right))
    .flatMap((value, index) => {
      const described = messageValue(message, example, value, `${key}#${index}`, textLabel);
      if (described === undefined) return [];
      const positional =
        row === undefined && value.path !== undefined && /\.\d+(?:\.|$)/.test(value.path);
      return [
        {
          ...described,
          id: editId(described, row),
          ...(positional && described.edit
            ? { rowSource: message.files[described.edit.file] }
            : {}),
        },
      ];
    })
    // A string with placeholders shows in pieces, and it is edited as the one string it is.
    .filter(
      ({ kind, id }, index, all) =>
        kind !== "translated" || all.findIndex((other) => other.id === id) === index,
    );

const wholeEdit = (element: AuthoredElement, text: string): EditableValue => {
  const written = (next: string) => textEdit(element.source, element.file, element, next);
  return {
    file: element.file,
    text,
    multiline: text.length > 60 || text.includes("{{"),
    whole: element,
    replace: (next) => {
      const edit = written(next);
      return edit.ok ? (edit.edits[0] ?? null) : null;
    },
    refusal: (next) => {
      const edit = written(next);
      return edit.ok ? undefined : edit.reason;
    },
  };
};

/**
 * The text of an element as one, where its pieces are words and fields. Undefined for one whose
 * words are laid out by elements of their own, or come from a language file.
 */
const wholeText = (
  element: AuthoredElement | undefined,
  values: ReadonlyArray<MessageValue>,
): { readonly edit: EditableValue; readonly pieces: ReadonlyArray<MessageValue> } | undefined => {
  const field = element?.fields.find(({ id }) => id === "text");
  if (element === undefined || field === undefined || field.refused !== undefined) return undefined;
  const pieces = values.filter(
    ({ kind, place, image }) =>
      kind !== "rule" &&
      image === undefined &&
      place.file === element.file &&
      // A piece at either end keeps the line break and the indent around the text.
      place.start < field.end &&
      place.end > field.start,
  );
  return pieces.length === 0 || pieces.some(({ kind }) => kind === "translated")
    ? undefined
    : { edit: wholeEdit(element, field.text), pieces };
};

/**
 * What a selected element shows, in reading order, with its rules last. Words with fields among
 * them are one text; the example's value of each field follows on its own.
 */
export const selectedValues = (
  message: MessageSource,
  selection: EmailElementSelection,
  example: string | null,
  textLabel: string,
): ReadonlyArray<MessageValue> => {
  const values = toValues(
    message,
    example,
    elementValues(message.trace, selection, message.files),
    `${selection.instancePath}|${selection.row?.key ?? ""}`,
    textLabel,
    selection.row?.key,
  );
  const text = wholeText(authoredElement(message, selection), values);
  if (text === undefined) return values;
  const { edit, pieces } = text;
  const written = pieces.find(({ kind }) => kind === "written");
  if (written !== undefined && pieces.length === 1)
    return values.map((value) => (value === written ? { ...value, edit } : value));
  const { place } = written ?? pieces[0]!;
  const whole: MessageValue = {
    id: writtenId(place.file, place.start),
    kind: "written",
    label: textLabel,
    place,
    edit,
  };
  const others = values.flatMap((value): ReadonlyArray<MessageValue> => {
    if (!pieces.includes(value)) return [value];
    if (value.kind === "written") return [];
    return [{ ...value, label: humanizeName(value.name?.split(".").at(-1) ?? value.label) }];
  });
  // A text that is only a field reads best by what it shows, and then by how it is written.
  return written === undefined
    ? [...others.slice(0, pieces.length), whole, ...others.slice(pieces.length)]
    : [whole, ...others];
};

/** The pieces of the subject or the preview text. */
export const envelopeValues = (
  message: MessageSource,
  field: "subject" | "preheader",
  example: string | null,
): ReadonlyArray<MessageValue> =>
  toValues(message, example, fieldValues(message.trace, field), field, FIELD_LABELS[field] ?? "");

/** A message as it is on screen: what drafts are read against. */
export interface ShownMessage {
  readonly message: MessageSource;
  readonly example: string | null;
  readonly selections: ReadonlyArray<EmailElementSelection>;
}

/** What the element around a place says as a whole, when it holds fields among its words. */
const wholeAt = ({ message, selections }: ShownMessage, file: string, start: number) => {
  for (const selection of selections) {
    const element = authoredElement(message, selection);
    const field = element?.fields.find(({ id }) => id === "text");
    if (element?.file === file && field && field.start <= start && start < field.end)
      return field.text;
  }
  return undefined;
};

/** The words written in one file, by their place. */
const writtenIn = ({ trace }: MessageSource, file: string): ReadonlyMap<number, string> => {
  const places = new Map<number, string>();
  for (const value of trace.values)
    if (value.source.file === file && value.text !== undefined && value.translation === undefined)
      places.set(value.source.start, foldSpace(wordsOf(value)));
  return places;
};

/**
 * Whether someone else made the change a draft is waiting to make. Only certain when the draft's
 * own value is known in both messages; a value that may be another one says nothing.
 */
const isApplied = (
  id: string,
  { text }: ValueDraft,
  before: ShownMessage,
  after: ShownMessage,
): boolean => {
  const file = /^file:(.+)$/.exec(id)?.[1];
  if (file !== undefined) {
    const now = after.message.files[file];
    return now !== undefined && fieldText(now) === fieldText(text);
  }
  const place = placeOf(id);
  if (place !== undefined) {
    // The words have to be new to the file, or they may belong to a neighbor that took its turn.
    const now = followPlaces(place.file, before.message, after.message).get(place.start);
    if (now?.sure !== true) return false;
    if (text.includes("{{"))
      return (
        wholeAt(after, place.file, now.start) === text &&
        wholeAt(before, place.file, place.start) !== text
      );
    const [were, are] = [before, after].map(({ message }) => writtenIn(message, place.file));
    const count = (places: ReadonlyMap<number, string>): number =>
      [...places.values()].filter((words) => words === text).length;
    return are!.get(now.start) === text && count(are!) > count(were!);
  }
  const [json, name, row] = id.split("|");
  if (json === undefined || name === undefined) return false;
  if (row !== undefined)
    return after.selections
      .filter((selection) => selection.row?.key === row)
      .some((selection) =>
        selectedValues(after.message, selection, after.example, "").some(
          (value) => value.id === id && value.edit?.text === text,
        ),
      );
  // A row without a key is known only by its position, which can hold another row by now.
  if (/\.\d+(?:\.|$)/.test(name)) return false;
  const source = after.message.files[json];
  return source !== undefined && jsonScalar(source, name)?.text === text;
};

/** The drafts still to be saved: all but those whose exact change is in the files already. */
export const withoutApplied = (
  drafts: ValueDrafts,
  before: ShownMessage,
  after: ShownMessage,
): ValueDrafts =>
  new Map([...drafts].filter(([id, draft]) => !isApplied(id, draft, before, after)));

const CHANNEL_NAMES: Readonly<Record<string, string>> = {
  email: "email",
  sms: "text message",
  whatsapp: "WhatsApp message",
};

/** `shipped-email-fr` in words: `Shipped email (fr)`. An id the project pinned reads as it is. */
export const messageName = (id: string): string => {
  const [, message, channel, locale] = /^(.+)-(email|sms|whatsapp)(?:-(.+))?$/.exec(id) ?? [];
  if (message === undefined || channel === undefined) return humanizeName(id);
  return `${humanizeName(message)} ${CHANNEL_NAMES[channel]}${locale === undefined ? "" : ` (${locale})`}`;
};

const listed = (names: ReadonlyArray<string>, most = 3): string =>
  names.length <= most
    ? new Intl.ListFormat("en").format(names)
    : `${names.slice(0, most).join(", ")} and ${names.length - most} more`;

/** Who else reads a file, said before anything in it changes. */
export const scopeOf = (message: MessageSource, file: string, kind: MessageValueKind): string => {
  const readers = message.readers[file] ?? [message.template];
  const others = readers.filter((id) => id !== message.template);
  if (kind === "sent") return "This changes the example. A real message shows what your app sends.";
  return others.length === 0
    ? "Only this message uses it."
    : `Shared by ${readers.length} messages: ${listed(readers.map(messageName))}.`;
};

/** What someone else needs to make the change: which message, where, and what is meant. */
export const agentRequest = (input: {
  readonly message: MessageSource;
  readonly example: string | null;
  readonly target: string;
  readonly device: string;
  readonly element: string;
  readonly values: ReadonlyArray<MessageValue>;
  readonly drafts: ReadonlyMap<string, string>;
}): string => {
  const { message, values, drafts } = input;
  const lines = values.map((value) => {
    const name = value.name === undefined ? "" : ` \`${value.name}\``;
    const shown = value.shown === undefined ? "" : ` shows ${JSON.stringify(value.shown.trim())}`;
    const place = `${value.place.file}:${value.place.line}:${value.place.column}`;
    const from =
      value.computation === undefined
        ? ""
        : `, worked out at ${value.computation.file}:${value.computation.line}`;
    const file =
      value.edit === undefined || value.edit.file === value.place.file
        ? ""
        : `, value in ${value.edit.file}`;
    return `- ${value.label} (${value.kind})${name}${shown} — ${place}${from}${file}`;
  });
  const wanted = values.flatMap((value) => {
    const draft = drafts.get(value.id);
    return draft === undefined || draft === value.edit?.text
      ? []
      : [`Change ${value.label.toLowerCase()} to ${JSON.stringify(draft)}.`];
  });
  return [
    `Change: ${wanted.length === 0 ? "(say what should change)" : wanted.join(" ")}`,
    "",
    `Message: ${message.template}`,
    `Element: ${input.element}`,
    `Example: ${input.example ?? "none"}`,
    `Target: ${input.target}, ${input.device} width`,
    `Revision: ${message.trace.revision}`,
    "",
    "What it shows and where that is written:",
    ...(lines.length === 0 ? ["- nothing of its own; it lays out what is inside it"] : lines),
    "",
    "Check before editing, then make the change against that revision:",
    `  sml inspect ${message.template} --json`,
    "  sml edit --patch - --dry-run    # says what the edit would change; drop --dry-run to make it",
    `  sml check ${message.template}`,
    "",
  ].join("\n");
};
