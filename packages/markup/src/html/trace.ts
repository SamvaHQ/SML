import type { Channel } from "../compiled-template";

// The development trace: where every node and value of a compiled template came from. It is
// returned beside the compiled template and never inside it, so a published artifact carries no
// authoring paths beyond the ones its format already has, and an older reader sees nothing new.

/** An authored range. `start` and `end` are JavaScript string offsets into `file`. */
export interface TraceSource {
  /** Project-relative path of the file that holds the range. */
  readonly file: string;
  readonly start: number;
  readonly end: number;
  /** 1-based position of `start`. */
  readonly line: number;
  readonly column: number;
}

/** A loop around a node, as the compiled template reads it. */
export interface TraceLoop {
  /** The loop variable the compiled template binds, `$item`. */
  readonly variable: string;
  /**
   * The compiled path of the list: `order.items`, `$item.parts` inside another loop, or
   * `$view.shipments` for one a preparation returned.
   */
  readonly list: string;
  /** The compiled path of the field that identifies a row, when the author wrote `data-key`. */
  readonly key?: string | undefined;
}

/** One authored node of the compiled email body. */
export interface TraceNode {
  readonly kind: "document" | "element" | "condition" | "loop";
  readonly source: TraceSource;
  /** The component invocations the node was expanded through, innermost first. */
  readonly callers: readonly TraceSource[];
  /** The component invocations whose slot the content was written in, innermost first. */
  readonly slots?: readonly TraceSource[] | undefined;
  /** The loops the node repeats in, outermost first. */
  readonly loops?: readonly TraceLoop[] | undefined;
}

/** The part of the message a value belongs to. */
export type TraceField =
  | "subject"
  | "preheader"
  | "body"
  | "header"
  | "footer"
  | "button"
  | "condition";

/** One authored piece of a message: literal text, or a place where the input is read. */
export interface TraceValue {
  readonly field: TraceField;
  /** The attribute the value is written to; absent for text. */
  readonly attribute?: string | undefined;
  readonly source: TraceSource;
  readonly callers: readonly TraceSource[];
  /** The component invocations whose slot the content was written in, innermost first. */
  readonly slots?: readonly TraceSource[] | undefined;
  /** The literal text, when the value is literal. */
  readonly text?: string | undefined;
  /** The string of the locale file the text comes from: `strings.reset.title`. */
  readonly translation?: string | undefined;
  /** The locale file that supplied this string, including through a fallback. */
  readonly translationFile?: string | undefined;
  /** The input path the value reads, with `*` for any row: `order.items.*.price`. */
  readonly input?: string | undefined;
  /** The prepared value it reads, with `*` for any row: `view.shipments.*.more`. */
  readonly view?: string | undefined;
  /** How `prepare.js` came to the value, when it is not one field of the input. */
  readonly computed?: TraceComputed | undefined;
  /** The invocation attributes a prop was passed through, innermost first. */
  readonly through?: readonly TraceSource[] | undefined;
  /** `input` and the paths above it that a condition around the value already found present. */
  readonly guarded?: readonly string[] | undefined;
  /** An empty value leaves the static style alone. */
  readonly optional?: true;
  /**
   * The conditions an input value is shown under, innermost first, in whichever file each was
   * written. One that checks another path says nothing about whether this one is present.
   */
  readonly conditions?: readonly TraceCondition[] | undefined;
  /**
   * Which link or button of the message the value belongs to, counted from 0. A link's address and
   * its label share the number, wherever each was written.
   */
  readonly action?: number | undefined;
}

/** A condition around a value. */
export interface TraceCondition {
  readonly source: TraceSource;
  /** The path it checks, as `view.hasMeeting` or `order.note`; absent for a written value. */
  readonly reads?: string | undefined;
}

/** A value a preparation computed. */
export interface TraceComputed {
  /** The expression that computes it. */
  readonly source: TraceSource;
  /** The input paths it was computed from, with `*` for any row. */
  readonly from: readonly string[];
}

/** The `prepare.js` a message reads `view` from. */
export interface TracePreparation {
  readonly file: string;
  /** Every place it reads the input. */
  readonly reads: readonly {
    readonly input: string;
    readonly source: TraceSource;
    /** `input` and the paths above it that this read cannot do without. */
    readonly needs?: readonly string[] | undefined;
  }[];
}

/** One field `inputs.json` describes. */
export interface TraceDeclaration {
  /** The input path, with `*` for any row. */
  readonly path: string;
  /** What the file says of it. */
  readonly source: TraceSource;
  readonly type?: string | undefined;
  /** `true` promises that a sender may leave it out; `false` that every sender supplies it. */
  readonly optional?: boolean | undefined;
  readonly nullable?: boolean | undefined;
  /** Whether this message reads the field, or one inside it. */
  readonly read: boolean;
}

/** The file beside a message that says what its senders supply. */
export interface TraceDeclared {
  readonly file: string;
  /** `schema`: a whole `schema.json`. `inputs`: an `inputs.json` with facts about some fields. */
  readonly kind: "schema" | "inputs";
  /** The entry requests the complete schema here, including unread fields. */
  readonly full?: TraceSource;
  readonly fields: readonly TraceDeclaration[];
}

/** A place that cannot do without a field of the input. */
export interface InputUse {
  /** The placeholder, directive or expression, or the attribute that passed the field to a component. */
  readonly source: TraceSource;
  readonly callers: readonly TraceSource[];
  /** The conditions around it, innermost first. None of them checks the field. */
  readonly conditions: readonly TraceCondition[];
}

/** What email shows in place of something the author wrote. */
export interface Adaptation {
  /**
   * `fallback`: the message looks the same or close to it, drawn another way. `loss`: the message
   * shows without it. `unknown`: the compiler cannot say what a client does with it.
   */
  readonly kind: "fallback" | "loss" | "unknown";
  /** What was written, such as `flex` or `gradient`. */
  readonly feature: string;
  readonly message: string;
  readonly source: TraceSource;
}

export interface TemplateTrace {
  /**
   * SHA-256 of every project file this compile read, by path and content. Two hosts that hold the
   * same files compute the same revision; changing any of the files changes it.
   */
  readonly revision: string;
  readonly template: string;
  readonly channel: Channel;
  readonly entry: string;
  /** The language of the message, when the project names one. */
  readonly locale?: string | undefined;
  /** The project files the revision covers, sorted. */
  readonly files: readonly string[];
  /** The nodes of the compiled email body that carry a source, in document (preorder) order. */
  readonly nodes: readonly TraceNode[];
  readonly values: readonly TraceValue[];
  readonly preparation?: TracePreparation | undefined;
  readonly declared?: TraceDeclared | undefined;
}
