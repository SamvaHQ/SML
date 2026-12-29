// Structured reads and exact source edits for the SMS and WhatsApp files of a message family. A form
// model is read from the source, and each form change comes back as source replacements, so the text
// outside the edited span keeps its formatting. Text between the placeholders of a body is editable;
// a placeholder or an element stays where it is, untouched, as a locked segment.
import { editHtmlWhatsApp, editTextSms, readHtmlWhatsApp, readTextSms } from "./html/edit";
import type { SourceReplacement } from "./source-edit";

export type { WhatsAppCategory } from "./channel-specs";

/** A run of body text between two locked segments. It is empty when nothing sits between them. */
export interface TextSegment {
  readonly kind: "text";
  readonly text: string;
  /** The source range the text is written back over. */
  readonly start: number;
  readonly end: number;
}

/** A placeholder, element or comment the form does not edit, kept as authored. */
export interface LockedSegment {
  readonly kind: "locked";
  /** The authored source, shortened for display. */
  readonly summary: string;
  readonly start: number;
  readonly end: number;
}

export type ChannelSegment = TextSegment | LockedSegment;

/** How an attribute appears on an element. Only a literal is editable. */
export type AttributeState =
  | { readonly kind: "absent" }
  | { readonly kind: "literal"; readonly value: string }
  | { readonly kind: "expression"; readonly source: string };

export interface SmsChannelForm {
  readonly segments: readonly ChannelSegment[];
  /** The input fields the body reads, as dotted paths. */
  readonly variables: readonly string[];
}

export type WhatsAppButtonKind = "quick-reply" | "url" | "phone" | "copy-code";

export type WhatsAppButtonRow =
  | {
      readonly kind: "editable";
      readonly type: WhatsAppButtonKind;
      /** The label, or the copied code for a copy-code button. */
      readonly text: string;
      readonly url: AttributeState;
      readonly phone: AttributeState;
    }
  | {
      /** A conditional button, or one the form does not describe. */
      readonly kind: "locked";
      readonly summary: string;
    };

export interface WhatsAppChannelForm {
  readonly language: AttributeState;
  readonly category: AttributeState;
  /** Undefined when the template has no header. */
  readonly header: readonly ChannelSegment[] | undefined;
  readonly body: readonly ChannelSegment[];
  /** Undefined when the template has no footer. */
  readonly footer: readonly ChannelSegment[] | undefined;
  readonly buttons: readonly WhatsAppButtonRow[];
  readonly variables: readonly string[];
}

export type ChannelEditResult =
  | { readonly ok: true; readonly edits: readonly SourceReplacement[] }
  | { readonly ok: false; readonly reason: string };

export interface SmsEdit {
  readonly kind: "text";
  readonly segment: number;
  readonly text: string;
}

export type WhatsAppPart = "header" | "body" | "footer";

export type WhatsAppEdit =
  | {
      readonly kind: "attribute";
      readonly name: "language" | "category";
      readonly value: string;
    }
  | {
      readonly kind: "text";
      readonly part: WhatsAppPart;
      readonly segment: number;
      readonly text: string;
    }
  | { readonly kind: "buttonText"; readonly button: number; readonly text: string }
  | {
      readonly kind: "buttonAttribute";
      readonly button: number;
      readonly name: "url" | "phone";
      readonly value: string;
    }
  | { readonly kind: "buttonType"; readonly button: number; readonly type: WhatsAppButtonKind }
  | { readonly kind: "buttonAdd"; readonly type: WhatsAppButtonKind }
  | { readonly kind: "buttonRemove"; readonly button: number };

/** The form model of an `sms.txt`. */
export const readSmsChannel = (source: string): SmsChannelForm => readTextSms(source);

/** The source replacements that apply one form change to an `sms.txt`. */
export const editSmsChannel = (source: string, edit: SmsEdit): ChannelEditResult =>
  editTextSms(source, edit);

/**
 * The form model of a `whatsapp.html`, or undefined when its message has a form this model does not
 * describe. `file` names the source's path.
 */
export const readWhatsAppChannel = (
  source: string,
  file: string,
): WhatsAppChannelForm | undefined => readHtmlWhatsApp(source, file);

/** The source replacements that apply one form change to a `whatsapp.html`. */
export const editWhatsAppChannel = (
  source: string,
  edit: WhatsAppEdit,
  file: string,
): ChannelEditResult => editHtmlWhatsApp(source, edit, file);
