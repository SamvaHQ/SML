import type { EmailDiagnostic, TemplateDiagnostic } from "@samva/markup/diagnostics";
import type {
  EmailElementSelection,
  SectionInput,
  SectionValue,
  SourceRange,
  SourceReplacement,
  TemplateTrace,
} from "@samva/markup/edit";
import type { RenderedWhatsAppMessage } from "@samva/markup/render";
import { Data } from "effect";

// The host contract is plain TypeScript over markup's own types, and the host an embedder
// implements is promises and callbacks. Nothing here decodes: a host hands the editor values it
// already holds. A host built on Effect implements `@samva/editor/host/effect` instead.

/**
 * Bumped whenever the shape below changes in a way a host must react to. Hosts
 * carry it on the {@link EditorHost} they construct; the editor reads it to fail
 * loudly on a contract mismatch instead of silently mis-rendering.
 */
export const contractVersion = "2026-12-29.1" as const;

export type TemplateChannel = "email" | "sms" | "whatsapp";

/**
 * Opaque revision token minted by the host on every successful save. The editor
 * echoes the last known token back as `baseRev`; the host compares and raises
 * {@link DocumentConflict} when they diverge. Conflict policy is the host's.
 */
export type RevisionToken = string;

/** Marketing treatment for a `locked` capability — a visible upsell, not a hidden feature. */
export interface Upsell {
  readonly reason: string;
  readonly cta: { readonly label: string; readonly href: string };
}

/**
 * A host capability the editor derives its UI from. `ready` renders the
 * affordance functionally; `locked` renders it with the upsell treatment; a
 * capability that is absent (the key omitted, or set to `undefined`) renders
 * nothing.
 */
export type Capability<TApi> =
  | { readonly status: "ready"; readonly api: TApi }
  | { readonly status: "locked"; readonly upsell: Upsell };

/** A template variable: name, an optional sample the preview renders, and whether a send requires it. */
export interface Variable {
  readonly name: string;
  readonly sample?: string | undefined;
  readonly required: boolean;
}

/** Default sender for the envelope card's From field. */
export interface FromDefault {
  readonly email: string;
  readonly name?: string | undefined;
}

/** Envelope defaults saved alongside the source but explicitly NOT versioned with it. */
export interface DocumentMetadata {
  readonly fromDefault?: FromDefault | undefined;
  readonly replyToDefault?: ReadonlyArray<string> | undefined;
}

/** The name of one input the template declares and can be rendered against. */
export type FixtureName = string;

/**
 * One render of the email from the template's IR: the delivered content plus the identity of every
 * rendered element.
 *
 * `html` carries `data-samva-instance` on each element, which is how a click in the canvas
 * resolves to exactly one entry in `selections`; each selection's origin is the span of the source
 * that produced the element, taken from the compiler's parse. It is preview-only; a delivered
 * message never has it. `revision` is the workspace revision this render was taken at, so a
 * selection taken here can be told apart from one taken against a later build.
 */
export interface EmailRender {
  /** Absent on a render from a host that predates web targets; read it through {@link isPageRender}. */
  readonly kind?: "email" | undefined;
  readonly revision: RevisionToken;
  readonly subject: string;
  readonly preheader?: string;
  readonly html: string;
  readonly text: string;
  /**
   * Bytes of the HTML a recipient receives, when the host knows it. A preview can differ from
   * the sent email (assets inlined for a sandboxed frame, editor-only attributes), so the size
   * readout and the clipping check use this when present and say they measure the preview when
   * it is not.
   */
  readonly sentBytes?: number | undefined;
  /** Every rendered element in document order, with the source span that produced it. */
  readonly selections: ReadonlyArray<EmailElementSelection>;
}

/** A surface the editor previews: the delivered email, or the web page the same content renders as. */
export type RenderTarget = "email" | "web";

/**
 * One render of the web page for an issue or email, with the same selection contract as
 * {@link EmailRender}: `html` carries `data-samva-instance` on each element and each selection's
 * origin is the authored span (HTML or Markdown) that produced it. It has no subject, preheader or
 * sent size, which exist only for email.
 */
export interface PageRender {
  readonly kind: "page";
  readonly revision: RevisionToken;
  /** A complete document the preview frame mounts, including the styles the page needs. */
  readonly html: string;
  readonly selections: ReadonlyArray<EmailElementSelection>;
}

/** Narrow a render the host produced to the web page. */
export const isPageRender = (render: EmailRender | PageRender): render is PageRender =>
  render.kind === "page";

/** Whether the preview represents the open source revision or the last build that rendered. */
export type EmailPreviewState =
  | { readonly status: "current" }
  | { readonly status: "stale"; readonly reason: string };

/**
 * One channel of a message in an HTML project: `email.html`, `whatsapp.html` or `sms.txt`. It is the
 * canonical value for that channel alone.
 */
export interface HtmlOrigin {
  readonly kind: "html";
  readonly file: string;
  readonly authoredSource: string;
}

/** A complete Markdown issue, including frontmatter, rendered by the host against an HTML layout. */
export interface MarkdownOrigin {
  readonly kind: "markdown";
  readonly file: string;
  readonly authoredSource: string;
  /** The layout is host-owned; source saves replace only the issue at `file`. */
  readonly layout: { readonly file: string };
}

/**
 * An input the host made from an example by changing one thing in it, such as leaving a field out.
 * It is never one of the message's `fixtures`: nothing on disk holds it, and it is not exported.
 */
export interface GeneratedCase {
  /** What {@link AsyncFixtureApi.view} takes. The same change of the same example has the same id. */
  readonly id: string;
  /** What changed, in a few words and without the example's own values. */
  readonly label: string;
  /** The example it was made from. */
  readonly example: FixtureName;
  /** `refused`: the message says it does not take it. `failed`: it takes it and cannot be shown. */
  readonly outcome: "rendered" | "refused" | "failed";
  /** Why a person should look at it. */
  readonly look?: string | undefined;
}

/** The generated input on show, with why the message does not show it. */
export interface ShownCase extends GeneratedCase {
  readonly findings: ReadonlyArray<TemplateDiagnostic>;
}

interface DocumentIdentity<TOrigin = HtmlOrigin> {
  readonly id: string | null;
  readonly name: string;
  readonly rev: RevisionToken;
  readonly origin: TOrigin;
  readonly variables: ReadonlyArray<Variable>;
  readonly metadata: DocumentMetadata;
}

/**
 * One build of the workspace entry, viewed through one of the fixtures the template declares.
 * The SMS and WhatsApp lanes read the same way: the editor reads the form from the authored source
 * and previews the render; it never compiles.
 */
interface ChannelContent<TRender> {
  readonly preview: EmailPreviewState;
  /** The fixture names the template declares. Empty when the entry did not build. */
  readonly fixtures: ReadonlyArray<FixtureName>;
  /** The declared fixture being viewed. Null when the template declares none. */
  readonly fixture: FixtureName | null;
  /**
   * The generated input on show, when it is one; `fixture` is then its id. `render` is null for one
   * the message refuses, while `diagnostics` stay those of the message and its own examples.
   */
  readonly generated?: ShownCase | undefined;
  /**
   * Null when the entry did not build, or the declared fixture did not render.
   * `diagnostics` says which, and why; this is a state the editor shows, not an
   * error it reports.
   */
  readonly render: TRender | null;
  /** Compile findings for this build. */
  readonly diagnostics: ReadonlyArray<TemplateDiagnostic>;
  /** Where the message's words come from, for a message of an HTML project. */
  readonly message?: MessageSource | undefined;
}

/**
 * The source behind one HTML message at the build its render was taken from. With it the editor
 * says who owns each value the message shows and which other messages share a file. A host that
 * keeps the last good render of a message that stopped compiling keeps this with it.
 */
export interface MessageSource {
  /** The message's id in its project, as `sml check` and `sml edit` name it. */
  readonly template: string;
  readonly trace: TemplateTrace;
  /** The text files it reads, by project-relative path. */
  readonly files: Readonly<Record<string, string>>;
  /**
   * A digest of each image it reads, by project-relative path. The editor asks before a picked
   * replacement overwrites an image that changed since; without digests, any change to the
   * message's files counts as one.
   */
  readonly images?: Readonly<Record<string, string>> | undefined;
  /** For every file it reads, the ids of the messages that read it, this one included. */
  readonly readers: Readonly<Record<string, ReadonlyArray<string>>>;
}

interface EmailContent extends ChannelContent<EmailRender> {
  readonly channel: "email";
  /** Target-client findings across the declared fixtures. */
  readonly incompatibilities: ReadonlyArray<EmailDiagnostic>;
  /**
   * The component files an HTML message uses at this build, by project-relative path. They say what
   * each component accepts, so an edit of a call is checked against them; without them, an edit
   * that depends on one is refused and left to Source.
   */
  readonly components?: Readonly<Record<string, string>> | undefined;
}

/**
 * One render of the SMS channel from the template's IR: the message text a recipient would read
 * for the viewed fixture.
 */
export interface SmsRender {
  readonly revision: RevisionToken;
  readonly text: string;
}

/** A rendered WhatsApp button; a conditional button that did not apply is absent. */
export type WhatsAppRenderedButton =
  | { readonly type: "quick-reply"; readonly text: string }
  | { readonly type: "url"; readonly text: string; readonly url: string }
  | { readonly type: "phone"; readonly text: string; readonly phone: string }
  | { readonly type: "copy-code"; readonly code: string }
  | {
      readonly type: "flow";
      readonly text: string;
      readonly flow: string;
      readonly action: "navigate" | "data_exchange";
      readonly screen?: string;
    };

/**
 * One render of the WhatsApp channel from the template's IR, mirroring what the renderer returns:
 * every text rendered and every conditional button resolved. For a media header `text` is the
 * media URL.
 */
export interface WhatsAppRender {
  readonly revision: RevisionToken;
  readonly language: string;
  readonly category: string;
  readonly header?: {
    readonly type: "text" | "image" | "video" | "document";
    readonly text: string;
  };
  readonly body: string;
  readonly footer?: string;
  readonly buttons: ReadonlyArray<WhatsAppRenderedButton>;
  /** The whole message, for a form the fields above cannot hold, such as a carousel. */
  readonly message?: RenderedWhatsAppMessage | undefined;
}

interface SmsContent extends ChannelContent<SmsRender> {
  readonly channel: "sms";
}

interface WhatsAppContent extends ChannelContent<WhatsAppRender> {
  readonly channel: "whatsapp";
}

interface EditableAccess {
  readonly access: { readonly kind: "editable" };
}

interface ReadonlyAccess {
  readonly access: { readonly kind: "readonly"; readonly reason: string };
}

export interface EditableEmailDocument
  extends DocumentIdentity<HtmlOrigin | MarkdownOrigin>, EmailContent, EditableAccess {}
export interface EditableSmsDocument extends DocumentIdentity, SmsContent, EditableAccess {}
export interface EditableWhatsAppDocument
  extends DocumentIdentity, WhatsAppContent, EditableAccess {}
export interface ReadonlyEmailDocument
  extends DocumentIdentity<HtmlOrigin | MarkdownOrigin>, EmailContent, ReadonlyAccess {}
export interface ReadonlySmsDocument extends DocumentIdentity, SmsContent, ReadonlyAccess {}
export interface ReadonlyWhatsAppDocument
  extends DocumentIdentity, WhatsAppContent, ReadonlyAccess {}

export type EditableEditorDocument =
  | EditableEmailDocument
  | EditableSmsDocument
  | EditableWhatsAppDocument;
export type ReadonlyEditorDocument =
  | ReadonlyEmailDocument
  | ReadonlySmsDocument
  | ReadonlyWhatsAppDocument;
export type EditorDocument = EditableEditorDocument | ReadonlyEditorDocument;

/** The email projection of a document, or null when this document is another channel. */
export const emailContentOf = (
  document: EditorDocument,
): EditableEmailDocument | ReadonlyEmailDocument | null =>
  document.channel === "email" ? document : null;

/**
 * A save unit. `authoredSource` replaces the open origin's file (HTML, text or Markdown) and carries
 * `baseRev` for conflict detection. `metadata` patches envelope
 * defaults and the name; it is unversioned, so it carries no `baseRev`.
 */
export type DocumentUpdate =
  | {
      readonly kind: "authoredSource";
      readonly baseRev: RevisionToken;
      readonly authoredSource: string;
    }
  | {
      readonly kind: "metadata";
      readonly patch: {
        readonly name?: string | undefined;
        readonly fromDefault?: FromDefault | null | undefined;
        readonly replyToDefault?: ReadonlyArray<string> | null | undefined;
      };
    };

interface ChangeFields {
  readonly rev: RevisionToken;
  /**
   * `origin` distinguishes the editor's own saves (`self`) from agent edits
   * (`agent`) and everything external (`external` — file watcher, another tab,
   * collaboration). A write the host makes for this session, such as its assistant's accepted
   * suggestion, is `self` too: with no save of the editor's own on the way, the next one is over
   * this revision, provided the session has not had it before. One it has is read as the late
   * render of an earlier write.
   */
  readonly origin: "self" | "agent" | "external";
  /** The open origin's authored source at this revision, when the host knows it. */
  readonly authoredSource?: string | undefined;
  /** The document's inputs at this revision. Without them the ones it was opened with stand. */
  readonly variables?: ReadonlyArray<Variable> | undefined;
}

/**
 * A change pushed by the host through the stream returned by
 * {@link DocumentReader.open}. Every change carries the complete channel content
 * at `rev`: the host owns render truth, so a build that failed arrives as a null
 * render with diagnostics rather than as a missing field. Metadata saves emit no
 * change at all (see {@link DocumentWriter.save}).
 */
export interface EmailDocumentChange extends ChangeFields, EmailContent {}
export interface SmsDocumentChange extends ChangeFields, SmsContent {}
export interface WhatsAppDocumentChange extends ChangeFields, WhatsAppContent {}
export type DocumentChange = EmailDocumentChange | SmsDocumentChange | WhatsAppDocumentChange;

/** The last known revision no longer matches the host's — the editor must adopt the host's revision before retrying. */
export class DocumentConflict extends Data.TaggedError("DocumentConflict")<{
  readonly expectedRev: RevisionToken;
  readonly actualRev: RevisionToken;
}> {}

/** The document cannot be loaded or saved at all (no store, transport down, permission). */
export class DocumentUnavailable extends Data.TaggedError("DocumentUnavailable")<{
  readonly reason: string;
}> {}

export type DocumentError = DocumentConflict | DocumentUnavailable;

export interface ProjectCommit {
  readonly commit: string;
  readonly tree: string;
  readonly parentCommit: string | null;
  readonly message: string;
  readonly committedAt: Date;
  readonly isHead: boolean;
  readonly isPublished: boolean;
}

export interface ProjectFile {
  readonly path: string;
  readonly binary?: boolean;
  readonly status: "clean" | "added" | "modified" | "deleted" | "conflicted";
  readonly content: string | null;
}

export interface ProjectConflict {
  readonly path: string;
  readonly base: string | null;
  readonly draft: string | null;
  readonly main: string | null;
}

export interface ProjectLifecycleState {
  readonly rev: RevisionToken;
  readonly baseCommit: string;
  readonly remoteHead: string;
  readonly dirty: boolean;
  readonly files: ReadonlyArray<ProjectFile>;
  readonly conflicts: ReadonlyArray<ProjectConflict>;
  readonly commits: ReadonlyArray<ProjectCommit>;
}

export interface PublishedProjectCommit {
  readonly publicationId: string;
  readonly commit: string;
  readonly publishedAt: Date;
}

/** A persisted-template lifecycle operation could not be completed. */
export class LifecycleUnavailable extends Data.TaggedError("LifecycleUnavailable")<{
  readonly reason: string;
}> {}

/** An add named a path the project already holds. Replacing that file may succeed. */
export class ProjectFileExists extends Data.TaggedError("ProjectFileExists")<{
  readonly path: string;
  readonly reason: string;
}> {}

/** Binary image payload for {@link AssetApi.uploadImage}. */
export interface UploadImageInput {
  readonly name: string;
  readonly contentType: string;
  readonly data: Uint8Array;
}

export interface UploadedImage {
  readonly url: string;
}

export interface FontEntry {
  readonly family: string;
  readonly fallback: string;
}

export interface EditorEvent {
  readonly name: string;
  readonly data?: { readonly [key: string]: unknown } | undefined;
}

/** Handle returned by {@link AsyncDocumentReader.open}: the initial document and a teardown for the subscription. */
export interface OpenedDocument<TDocument extends EditorDocument = EditorDocument> {
  readonly initial: TDocument;
  readonly close: () => void;
}

export interface AsyncDocumentReader<TDocument extends EditorDocument = EditorDocument> {
  /**
   * Attach to the document. Resolves only after the change subscription is live,
   * so a change published immediately after the returned promise settles is
   * delivered to `onChange` rather than lost. `close` tears the subscription down
   * and synchronously stops all callbacks — none fires after it returns.
   *
   * `onComplete` fires if the host's change stream ENDS on its own (document
   * deleted, session over) — a signal for a "session ended" UI. It is NOT called
   * by `close()`.
   */
  open(
    onChange: (change: DocumentChange) => void,
    onError?: (error: DocumentError) => void,
    onComplete?: () => void,
  ): Promise<OpenedDocument<TDocument>>;
}

export interface AsyncDocumentWriter {
  save(update: DocumentUpdate): Promise<{ readonly rev: RevisionToken }>;
}

export interface AsyncAssetApi {
  uploadImage(input: UploadImageInput): Promise<UploadedImage>;
  fonts: {
    catalog(): Promise<ReadonlyArray<FontEntry>>;
  };
}

/** The generated inputs of a message at one revision. */
export interface GeneratedCases {
  readonly rev: RevisionToken;
  readonly cases: ReadonlyArray<GeneratedCase>;
}

export interface AsyncFixtureApi {
  view(fixture: string): Promise<void>;
  /**
   * Inputs that no example holds, for the author to look at. The editor asks once the message has
   * settled, never for each keystroke, and shows only its examples for a host that leaves it out.
   */
  readonly cases?: (() => Promise<GeneratedCases>) | undefined;
}

export interface AsyncLifecycleApi {
  inspect(): Promise<ProjectLifecycleState>;
  /** Omit when the document has saved versions but no publication step. */
  readonly publish?: (input: {
    readonly baseRev: RevisionToken;
    readonly commit: string;
  }) => Promise<PublishedProjectCommit>;
  restore(input: { readonly commit: string; readonly baseRev: RevisionToken }): Promise<{
    readonly rev: RevisionToken;
    readonly authoredSource: string;
  }>;
  resolveConflict(input: {
    readonly path: string;
    readonly baseRev: RevisionToken;
    readonly resolution: "draft" | "main" | { readonly content: string | null };
  }): Promise<ProjectLifecycleState>;
  updateFile(input: {
    readonly path: string;
    readonly baseRev: RevisionToken;
    readonly content: string | null;
  }): Promise<ProjectLifecycleState>;
  putAsset(input: {
    readonly path: string;
    readonly baseRev: RevisionToken;
    readonly bytes: Uint8Array;
    readonly replace: boolean;
  }): Promise<ProjectLifecycleState>;
}

/** How the editor describes a version it asks the host to save. */
export interface VersionSaveOptions {
  readonly message?: string | undefined;
}

/** A saved version of the draft: the revision that names it, and its number when the host counts them. */
export interface SavedVersion {
  readonly revision: RevisionToken;
  /** The version's ordinal in the template's history ("Saved as version 13"), when the host has one. */
  readonly number?: number | undefined;
}

/**
 * Save the draft as a version (a Git commit) and read whether the open revision already is one.
 * A host offers it apart from `lifecycle`, because a draft can be saved where nothing is published.
 */
export interface AsyncVersionsApi {
  /**
   * Commit the draft at `revision` and resolve the version that now names the saved head.
   * `message` names the version when the editor knows what it holds; without one the host names
   * it.
   */
  save(revision: RevisionToken, options?: VersionSaveOptions): Promise<SavedVersion>;
  /** The saved version when the open revision equals the saved head, or null while the draft differs. */
  savedRevision(): Promise<SavedVersion | null>;
}

/**
 * Where a theme token's value comes from. `brand` is the organization brand the theme imports
 * (`samva:brand`), which only the host can resolve; `stylesheet` is another project stylesheet the
 * theme imports (the starter); `project` is the theme file's own `@theme`, this template's
 * overrides; `default` is the theme every project compiles with beneath its own
 * (`DEFAULT_THEME` from `@samva/markup/brand`).
 */
export type ThemeTokenSource =
  | { readonly kind: "brand"; readonly name: string }
  | { readonly kind: "stylesheet"; readonly path: string }
  | { readonly kind: "project" }
  | { readonly kind: "default" };

/** One `--color-*` token, resolved through the theme's imports and the brand. */
export interface ThemeColorToken {
  /** The token without its prefix: `card-foreground` for `--color-card-foreground`. */
  readonly name: string;
  /** A CSS color the browser can paint (`#17181c`, `oklch(…)`), as the theme resolves it. */
  readonly value: string;
  /** The value under the dark scheme, when the theme sets one. */
  readonly dark?: string | undefined;
  readonly source: ThemeTokenSource;
  /** What the theme calls the token; without one the editor names it from `name`. */
  readonly label?: string | undefined;
}

/** One `--font-*` role (`heading`, `sans`, `mono`), resolved like a color. */
export interface ThemeFontToken {
  /** The role without its prefix: `heading` for `--font-heading`. */
  readonly name: string;
  /** The font stack as written: `"Barlow Semi Condensed", ui-sans-serif, sans-serif`. */
  readonly family: string;
  readonly source: ThemeTokenSource;
}

/** The resolved theme of the open template, in the order its stylesheets declare it. */
export interface ThemeTokens {
  readonly colors: ReadonlyArray<ThemeColorToken>;
  readonly fonts: ReadonlyArray<ThemeFontToken>;
}

/**
 * The theme as the host resolves it, brand included. The editor reads it to name and paint the
 * colors and fonts the inspector offers; without it the editor resolves the project's own
 * stylesheets through `lifecycle` and cannot see the brand.
 */
export interface AsyncThemeApi {
  /** The theme at the open revision. Called again when the revision moves. */
  tokens(): Promise<ThemeTokens>;
}

/**
 * A new file an edit brings with it, by project-relative path: an image, a component of a section,
 * or the `prepare.js` beside a message. One that is there already with the same content is left as it
 * is, and one that differs refuses the whole edit.
 */
export interface AddedFile {
  readonly file: string;
  readonly content: string | Uint8Array;
}

/** An edit of one file of an HTML project, bound to the revision of the message it was read from. */
export type ProjectEdit = {
  /** {@link MessageSource.template} and its trace's revision. */
  readonly template: string;
  readonly revision: RevisionToken;
  /** A file that message reads. */
  readonly file: string;
} & (
  | {
      readonly replacements: ReadonlyArray<SourceReplacement>;
      /** Files the change needs that are not there yet. Only for a host with `addsFiles`. */
      readonly adds?: ReadonlyArray<AddedFile> | undefined;
    }
  /** New bytes for an image or font. */
  | { readonly content: Uint8Array }
);

/** A generated input to keep: which case of which message, and the name of the example it becomes. */
export interface NewExample {
  /** {@link MessageSource.template} and its trace's revision. */
  readonly template: string;
  readonly revision: RevisionToken;
  readonly case: GeneratedCase["id"];
  readonly name: FixtureName;
}

/** One difference a reader would meet. A side that is absent was added or removed. */
export interface MessageChange {
  readonly part: "subject" | "preheader" | "text" | "link" | "image" | "appearance";
  readonly before?: string | undefined;
  readonly after?: string | undefined;
}

/** A message whose files an edit changes, with the examples that come out differently. */
export interface EditedMessage {
  readonly id: string;
  readonly channel: TemplateChannel;
  readonly examples: ReadonlyArray<{
    readonly name: string;
    readonly changes: ReadonlyArray<MessageChange>;
  }>;
}

/** What the code that sends a message has to change before it can send the new version. */
export interface SenderWarning extends TemplateDiagnostic {
  /** The message's id, which a warning about a shared file does not show otherwise. */
  readonly template: string;
  readonly entryPath: string;
  /** The input field it is about. */
  readonly path: string;
}

export type ProjectEditResult =
  | {
      readonly ok: true;
      /** The file it changes. */
      readonly file: string;
      /** The text of the file it adds, for a new example. */
      readonly content?: string | undefined;
      readonly templates: ReadonlyArray<EditedMessage>;
      /**
       * What the code that sends these messages has to change, for an edit that asks more of it. The
       * edit can still be made. A host that does not compare what senders must supply leaves it out.
       */
      readonly warnings?: ReadonlyArray<SenderWarning> | undefined;
      /** The open document's revision once it is made; the current one for a plan. */
      readonly rev: RevisionToken;
    }
  | {
      readonly ok: false;
      /** `stale`: the files moved on. `refused`: it would break a message or name nothing. */
      readonly kind: "stale" | "refused";
      readonly diagnostics: ReadonlyArray<EmailDiagnostic>;
    };

/** One edit the project can step back over or make again. */
export interface ProjectHistoryStep {
  /** Names this step, so undo takes back the one the author was shown and no other. */
  readonly id: string;
  readonly file: string;
  /** When it was made, as an ISO time. */
  readonly at: string;
}

export interface ProjectHistory {
  readonly undo?: ProjectHistoryStep | undefined;
  readonly redo?: ProjectHistoryStep | undefined;
}

/** An earlier state of the open message the host still holds. */
export interface EarlierMessage {
  readonly revision: RevisionToken;
  /** When it last became the current one, as an ISO time. */
  readonly at: string;
  /** The message as it stood when it was opened. At most one is. */
  readonly opened: boolean;
}

/** What the open message asks of its sender that the earlier one did not. */
export type SenderChanges =
  | { readonly status: "compared"; readonly warnings: ReadonlyArray<SenderWarning> }
  /** One of the two does not compile, which is not the same as nothing having changed. */
  | { readonly status: "unknown"; readonly reason: string };

/** An earlier message and the open one, both given the example on screen. */
export interface MessageComparison {
  /** Null when the earlier message cannot take this example. */
  readonly before: EmailRender | SmsRender | WhatsAppRender | null;
  /**
   * Empty when a reader would notice nothing. Null when either message cannot show this example or
   * the open source does not compile, which says nothing about what changed.
   */
  readonly changes: ReadonlyArray<MessageChange> | null;
  /** Absent for a host that does not compare what senders must supply. */
  readonly sender?: SenderChanges | undefined;
}

/**
 * Edits of the HTML project a message belongs to, in whichever file owns the change. A host that
 * offers it keeps the one edit history, so undo covers every file, survives a reload and refuses to
 * step over a newer change. The document that follows an edit arrives on the change stream as `self`.
 */
export interface AsyncProjectApi {
  /**
   * An edit may bring new files, and they stand or fall with it: one check, one write and one step
   * to undo. Without this the editor offers nothing that needs a file, such as cropping.
   */
  readonly addsFiles?: true | undefined;
  /** Check an edit and say what it would change, without making it. */
  plan(edit: ProjectEdit): Promise<ProjectEditResult>;
  /**
   * Check an edit and make it. `typing` marks one of a run of quick saves of text the author is
   * still typing, which a host keeps as one step to undo.
   */
  apply(
    edit: ProjectEdit,
    options?: { readonly typing?: boolean | undefined },
  ): Promise<ProjectEditResult>;
  /**
   * Keep a generated input as an example of the message, in a file of its own. `plan` says what the
   * file would hold without writing it. A name that is taken is refused.
   */
  readonly keep?:
    | ((
        example: NewExample,
        options?: { readonly plan?: boolean | undefined },
      ) => Promise<ProjectEditResult>)
    | undefined;
  /** Take back one step, or refuse as `stale` when another has taken its place. */
  undo(step: string): Promise<ProjectEditResult>;
  redo(step: string): Promise<ProjectEditResult>;
  history(): Promise<ProjectHistory>;
  /** The earlier states of the open message, each once, the one last current first. */
  earlier(): Promise<ReadonlyArray<EarlierMessage>>;
  compare(input: {
    readonly revision: RevisionToken;
    readonly fixture: FixtureName;
  }): Promise<MessageComparison>;
}

/** A section somebody kept, as a picker lists it. */
export interface SavedSection {
  readonly id: string;
  readonly name: string;
  /** Where it was taken from, in words: `Renewal reminder`. */
  readonly from?: string | undefined;
  /** Its first words, with fields as `{{ customer.firstName }}`. */
  readonly excerpt?: string | undefined;
  readonly inputs: ReadonlyArray<SectionInput>;
}

/** Where a saved section goes, and where each field it reads comes from there. */
export interface SectionPlacement {
  readonly id: string;
  /** {@link MessageSource.template} and its trace's revision. */
  readonly template: string;
  readonly revision: RevisionToken;
  readonly file: string;
  readonly beside: SourceRange;
  readonly side: "before" | "after";
  readonly inputs?: Readonly<Record<string, SectionValue>> | undefined;
}

export type SectionResult =
  | ProjectEditResult
  /** Fields this message does not supply under the same name. The editor asks, and tries again. */
  | {
      readonly ok: false;
      readonly kind: "inputs";
      readonly missing: ReadonlyArray<SectionInput>;
    };

/**
 * Sections kept for other messages. The host owns where they live and who sees them. It takes one
 * out with `extractSection` and puts one in with `planSection`, both in `@samva/markup/edit`, and
 * writes the result as one step of the project's history.
 */
export interface AsyncSectionsApi {
  list(): Promise<ReadonlyArray<SavedSection>>;
  readonly save?:
    | ((section: {
        readonly template: string;
        readonly revision: RevisionToken;
        readonly file: string;
        readonly range: SourceRange;
        readonly name: string;
      }) => Promise<SavedSection>)
    | undefined;
  readonly remove?: ((section: { readonly id: string }) => Promise<void>) | undefined;
  /** Say what `insert` would do, without doing it. */
  plan(placement: SectionPlacement): Promise<SectionResult>;
  insert(placement: SectionPlacement): Promise<SectionResult>;
}

/** How roomy an alternative is. Each is a fixed choice, so trying one asks no model. */
export type DesignDensity = "airy" | "compact" | "bold";

/** Which message alternatives are for, and what of it they have to leave alone. */
export interface DesignRequest {
  /** {@link MessageSource.template} and its trace's revision. */
  readonly template: string;
  readonly revision: RevisionToken;
  readonly fixture: FixtureName;
  /**
   * `style`: its colours and type. `artwork`: the pictures it has, wherever a layout puts them; the
   * editor starts with it on for a message that has one.
   */
  readonly keep: { readonly style: boolean; readonly artwork: boolean };
  readonly density?: DesignDensity | undefined;
}

/** One alternative layout of the message, made and not applied. */
export interface DesignChoice {
  readonly id: string;
  /** The version of the layout it was made with. */
  readonly version: string;
  readonly name: string;
  readonly summary?: string | undefined;
  /** Names the exact changes it makes, such as `designDigest` of `@samva/markup/edit` answers. */
  readonly digest: string;
  /** The revision it was made for. */
  readonly revision: RevisionToken;
  /** What it changes, a few words each. */
  readonly changes: ReadonlyArray<string>;
}

/** An alternative by name and exact content, so what is applied is what was looked at. */
export type DesignChoiceRef = Pick<DesignChoice, "id" | "version" | "digest">;

interface DesignRefused {
  readonly ok: false;
  /** `stale`: the message moved on. `refused`: nothing fits, or the changes would break it. */
  readonly kind: "stale" | "refused";
  readonly reason: string;
}

export type DesignList =
  | { readonly ok: true; readonly choices: ReadonlyArray<DesignChoice> }
  | DesignRefused;

export type DesignRender =
  | {
      readonly ok: true;
      /** What it was rendered from. The editor shows no other alternative's render in its place. */
      readonly digest: string;
      readonly revision: RevisionToken;
      readonly fixture: FixtureName;
      readonly email: EmailRender;
    }
  | DesignRefused;

/**
 * Alternative layouts of the open message. The editor owns the surface that compares them; the host
 * supplies the choices. Nothing here writes until `apply`.
 */
export interface AsyncDesignsApi {
  /**
   * The alternatives that fit, best first. At most three are shown. Called when the surface opens
   * and when a setting changes, so it must cost nothing: no model, no write.
   */
  list(request: DesignRequest): Promise<DesignList>;
  /** Alternatives made from the author's own words, on a press of its own button only. */
  readonly refine?:
    | {
        /** Who makes them: `Samva assistant`. Said before the author can press anything. */
        readonly actor: string;
        /** What one may cost, in a sentence. */
        readonly usage?: string | undefined;
        run(
          request: DesignRequest & {
            /** The alternative it starts from. */
            readonly from?: string | undefined;
            readonly direction: string;
          },
          options: { readonly signal: AbortSignal },
        ): Promise<DesignList>;
      }
    | undefined;
  /** One alternative as it would look. `signal` aborts once nobody is waiting to see it. */
  render(
    request: DesignRequest & { readonly choice: DesignChoiceRef },
    options: { readonly signal: AbortSignal },
  ): Promise<DesignRender>;
  /**
   * Make the changes of exactly this alternative, as one step of the project's history. Refuse as
   * `stale` when its digest is no longer what it would make.
   */
  apply(request: DesignRequest & { readonly choice: DesignChoiceRef }): Promise<ProjectEditResult>;
}

/** What may be done to a selected part where it stands. */
export type SelectedAction =
  | "text"
  | "field"
  | "link"
  | "image"
  | "appearance"
  | "condition"
  | "move"
  | "duplicate"
  | "remove"
  | "save"
  | "insert";

/** One text or address of a selected part, in the file that holds it. */
export interface SelectedField {
  /** `text`, `href`, `src` or `alt`. */
  readonly id: string;
  readonly label: string;
  /** What it says, with fields as `{{ customer.firstName }}`. For reading: the file may write it differently. */
  readonly text: string;
  readonly file: string;
  /** Its range in `file`: the words of a text, and the whole attribute of an address or description. */
  readonly start: number;
  readonly end: number;
  /** The characters in that range, for the `before` of a replacement. `after` is markup too. */
  readonly source: string;
  readonly editable: boolean;
  /** Why it is not editable here. */
  readonly reason?: string | undefined;
}

/** The typeface a selected part shows, and who decides it. */
export interface SelectedType {
  readonly family: string;
  /** The families a mail client tries, in order. */
  readonly stack: string;
  /** `theme`: a role of the theme, so it follows the brand. `fixed`: written on this part. */
  readonly source: "theme" | "fixed" | "inherited";
  /** The theme variable, for `theme`. */
  readonly token?: string | undefined;
}

/**
 * The part of a message somebody selected, in terms of its source. An edit of it names `template`,
 * `revision` and a field's file, so one made over anything newer is refused as `stale`.
 */
export interface SelectedContent {
  readonly template: string;
  readonly entry: string;
  readonly revision: RevisionToken;
  /** The example on show. */
  readonly example: string;
  readonly locale?: string | undefined;
  readonly target:
    | { readonly kind: "element"; readonly instancePath: string }
    | { readonly kind: "whatsapp"; readonly part: "header" | "body" | "footer" | "buttons" };
  /** What it is: `heading`, `text`, `button`, `image`, or the WhatsApp part. */
  readonly part: string;
  readonly label: string;
  /** What the example shows there. For reading only: it is a rendered value, not source. */
  readonly excerpt: string;
  /** The authored element. */
  readonly source?: (SourceRange & { readonly file: string; readonly text: string }) | undefined;
  /** The whole section it belongs to, which can move, be copied or be kept. */
  readonly section?: (SourceRange & { readonly file: string }) | undefined;
  readonly fields: ReadonlyArray<SelectedField>;
  readonly actions: ReadonlyArray<SelectedAction>;
  readonly type?: SelectedType | undefined;
  /** Other messages that read the file it is written in. */
  readonly sharedBy: ReadonlyArray<string>;
}

interface AsyncEditorHostCapabilities {
  readonly contractVersion: typeof contractVersion;
  readonly sourceAccess: "editable" | "readonly";
  /** A host that saves source but has no metadata writer declares that limitation. */
  readonly metadataAccess?: "editable" | "readonly" | undefined;
  readonly assets?: Capability<AsyncAssetApi> | undefined;
  readonly fixtures?: Capability<AsyncFixtureApi> | undefined;
  readonly lifecycle?: Capability<AsyncLifecycleApi> | undefined;
  readonly versions?: Capability<AsyncVersionsApi> | undefined;
  readonly theme?: Capability<AsyncThemeApi> | undefined;
  readonly project?: Capability<AsyncProjectApi> | undefined;
  /** Sections kept for other messages. It needs `project`, whose history holds what it inserts. */
  readonly sections?: Capability<AsyncSectionsApi> | undefined;
  /** Alternative layouts to compare. It needs `project`, whose history holds the one applied. */
  readonly designs?: Capability<AsyncDesignsApi> | undefined;
  readonly telemetry?: ((event: EditorEvent) => void) | undefined;
  /**
   * Render the open document for one target. A host that renders the web page offers it; the
   * editor then shows the Email | Web toggle. Null when the entry did not build or the fixture
   * did not render. The email render the document already carries stays the source of truth for
   * `target: "email"`.
   */
  readonly render?:
    | ((
        entry: string,
        fixture: FixtureName,
        target: RenderTarget,
      ) => Promise<EmailRender | PageRender | null>)
    | undefined;
}

export interface AsyncEditableEditorHost extends AsyncEditorHostCapabilities {
  readonly access: "editable";
  readonly document: AsyncDocumentReader<EditableEditorDocument>;
  readonly writer: AsyncDocumentWriter;
}

export interface AsyncReadonlyEditorHost extends AsyncEditorHostCapabilities {
  readonly access: "readonly";
  readonly document: AsyncDocumentReader<ReadonlyEditorDocument>;
  readonly writer?: never | undefined;
}

export type AsyncEditorHost = AsyncEditableEditorHost | AsyncReadonlyEditorHost;
export { themeTokensFromStylesheets, type ThemeStylesheets } from "./theme";
