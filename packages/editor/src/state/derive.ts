import type {
  DocumentChange,
  EditorDocument,
  EmailRender,
  MessageSource,
} from "@samva/editor/host";
import type { TemplateDiagnostic } from "@samva/markup/diagnostics";
import type { EmailElementSelection, ProfileGuard } from "@samva/markup/edit";

import { emailOutline, type EmailOutline } from "../chrome/email-outline";
import { messageBlocks, type MessageBlocks } from "../chrome/message-blocks";
import { messageOutline, type MessageOutline } from "../chrome/message-outline";
import { DOCUMENT_SELECTION, type CheckItem, type EditorSelection } from "./types";

// ── Document derivation ──────────────────────────────────────────────────────
// Everything the editor computes FROM the document, in one pure pass. The store
// runs this inside the transitions that change the document (never in effects or
// render memos), so a single `set()` carries the doc and all its projections.

/** Every document-derived projection, produced together by {@link deriveDocumentState}. */
export interface DerivedDocument {
  /** The tree of the current render; null for a non-email document or an unbuilt entry. */
  readonly outline: EmailOutline | null;
  /** The parts a reader meets, for an email of an HTML project; null for any other. */
  readonly messageOutline: MessageOutline | null;
  /** The blocks that email is made of; null for any other, and while its source is damaged. */
  readonly messageBlocks: MessageBlocks | null;
  readonly sizeKb: number;
  /** Whether {@link sizeKb} measures the email as sent (host-reported) or the preview HTML. */
  readonly sizeSource: SizeSource;
  /** Host findings for the build, plus the checks the editor derives from the render. */
  readonly checks: ReadonlyArray<CheckItem>;
}

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

const kilobytes = (bytes: number): number => Math.max(1, Math.round(bytes / 1024));

/** What a size readout measured: the email as the host sends it, or the preview the editor holds. */
export type SizeSource = "sent" | "preview";

/** The bytes an email weighs: the host's sent size when it reports one, else the preview HTML. */
const emailBytes = (render: EmailRender): number => render.sentBytes ?? byteLength(render.html);

const sizeSourceOf = (document: EditorDocument): SizeSource =>
  document.channel === "email" && document.render?.sentBytes !== undefined ? "sent" : "preview";

/** Payload size in KB (min 1), from whichever body the channel carries. */
export const documentSizeKb = (document: EditorDocument): number => {
  if (document.render === null) return 0;
  if (document.channel === "email") return kilobytes(emailBytes(document.render));
  if (document.channel === "sms") return kilobytes(byteLength(document.render.text));
  return kilobytes(byteLength(JSON.stringify(document.render)));
};

/** Derive every document projection in one pass — outline, size, checks. */
export const deriveDocumentState = (
  document: EditorDocument,
  hostChecks: ReadonlyArray<CheckItem>,
): DerivedDocument => {
  const render = document.channel === "email" ? document.render : null;
  const outline = render === null ? null : emailOutline(render.selections);
  const parts =
    outline === null || render === null || document.message === undefined
      ? null
      : messageOutline(outline, document.message, render.html);
  return {
    outline,
    messageOutline: parts,
    messageBlocks:
      parts === null || render === null || document.message === undefined
        ? null
        : messageBlocks(document.message, parts, render.selections),
    sizeKb: documentSizeKb(document),
    sizeSource: sizeSourceOf(document),
    checks: documentChecks(document, hostChecks),
  };
};

// ── Selection reconciliation ─────────────────────────────────────────────────

const sameOrigins = (left: EmailElementSelection, right: EmailElementSelection): boolean =>
  left.origins.length === right.origins.length &&
  left.origins.every((origin, index) => {
    const other = right.origins[index];
    return (
      other !== undefined &&
      other.fileName === origin.fileName &&
      other.lineNumber === origin.lineNumber &&
      other.columnNumber === origin.columnNumber
    );
  });

const sameAuthoring = (left: EmailElementSelection, right: EmailElementSelection): boolean =>
  left.tag === right.tag && left.authored === right.authored && sameOrigins(left, right);

/**
 * The same rendered element: same authoring, same tag, same iteration of it. A host that knows
 * which row of the input an element shows says so with `row`. The row's key then decides, because
 * a position names another row as soon as the input is reordered; a row without a key never matches.
 */
const sameElement = (left: EmailElementSelection, right: EmailElementSelection): boolean => {
  if (!sameAuthoring(left, right)) return false;
  if (left.row !== undefined || right.row !== undefined)
    return left.row?.key !== undefined && left.row.key === right.row?.key;
  return left.occurrence === right.occurrence && left.occurrences === right.occurrences;
};

/**
 * Rebind a selection to the document in front of it.
 *
 * A selection taken against the render it names stays as it is. One taken
 * against an earlier revision or another fixture is re-resolved only when the
 * same instance path still carries the same authoring, tag and iteration, or,
 * within one fixture, when the row it shows has moved and its key finds it.
 * Otherwise it is dropped to document scope rather than pointed at whatever now
 * occupies that path.
 */
export const resolveSelection = (
  selection: EditorSelection,
  document: EditorDocument | null,
  previous: EmailOutline | null,
): EditorSelection => {
  if (selection.kind !== "element") return selection;
  if (document === null || document.channel !== "email") return DOCUMENT_SELECTION;
  const { render, fixture } = document;
  if (render === null || fixture === null) return DOCUMENT_SELECTION;
  const at = render.selections.find(
    (candidate) => candidate.instancePath === selection.instancePath,
  );
  if (selection.revision === render.revision && selection.fixture === fixture)
    return at === undefined ? DOCUMENT_SELECTION : selection;
  const before = previous?.index.get(selection.instancePath);
  if (before === undefined) return DOCUMENT_SELECTION;
  const next =
    at !== undefined && sameElement(before, at)
      ? at
      : before.row !== undefined && selection.fixture === fixture
        ? only(render.selections.filter((candidate) => sameElement(before, candidate)))
        : undefined;
  if (next === undefined) return DOCUMENT_SELECTION;
  return {
    kind: "element",
    instancePath: next.instancePath,
    revision: render.revision,
    fixture,
  };
};

const only = <Item>(items: ReadonlyArray<Item>): Item | undefined =>
  items.length === 1 ? items[0] : undefined;

// ── Document merging ─────────────────────────────────────────────────────────

/** Replace source while preserving the channel's origin type. */
export const withAuthoredSource = (
  document: EditorDocument,
  authoredSource: string,
): EditorDocument =>
  document.channel === "email"
    ? { ...document, origin: { ...document.origin, authoredSource } }
    : { ...document, origin: { ...document.origin, authoredSource } };

/** What an edit of the open entry is checked against. */
export const entryGuard = (document: EditorDocument): ProfileGuard => ({
  entry: document.origin.file,
  files:
    (document.channel === "email" ? document.components : undefined) ??
    (document.message === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(document.message.files).filter(([path]) => path.startsWith("components/")),
        )),
});

/** Apply the host's build, preserving any newer unsaved source over an earlier acknowledgment. */
export const withDocumentChange = (
  document: EditorDocument,
  change: DocumentChange,
  pendingAuthoredSource: string | null,
): EditorDocument => {
  const authoredSource =
    change.authoredSource !== undefined &&
    (pendingAuthoredSource === null || pendingAuthoredSource === change.authoredSource)
      ? change.authoredSource
      : document.origin.authoredSource;
  const origin = { ...document.origin, authoredSource };
  if (change.channel !== document.channel) {
    // oxlint-disable-next-line samva/no-try-catch-or-throw, samva/no-error-constructor -- Host contract boundary (not Effect domain): a change for a different channel than the open document is a host defect that must fail loudly rather than half-apply.
    throw new Error(`Host sent a ${change.channel} change for a ${document.channel} document`);
  }
  return {
    ...document,
    rev: change.rev,
    origin,
    variables: change.variables ?? document.variables,
    fixtures: change.fixtures,
    fixture: change.fixture,
    generated: change.generated,
    preview: change.preview,
    render: change.render,
    diagnostics: change.diagnostics,
    message: change.message,
    ...(change.channel === "email"
      ? { incompatibilities: change.incompatibilities, components: change.components }
      : {}),
  } as EditorDocument;
};

// ── Checks ───────────────────────────────────────────────────────────────────

const GMAIL_CLIP_BYTES = 102 * 1024;

const severityOf = (diagnostic: TemplateDiagnostic): CheckItem["severity"] =>
  diagnostic.severity === "error" ? "error" : diagnostic.severity === "warning" ? "warn" : "info";

const diagnosticTitle = (code: string): string => {
  if (code === "caniemail/system-ui-ui-serif-ui-sans-serif-ui-rounded-ui-monospace")
    return "System fonts";
  if (code === "sender-input-changed") return "Senders must change what they supply";
  if (code === "caniemail/media") return "Media queries";
  if (code === "caniemail/color-scheme-meta-tag") return "Color scheme metadata";
  return code.startsWith("caniemail/")
    ? code
        .slice("caniemail/".length)
        .replace(/-property$/, "")
        .replace(/-attribute$/, " attribute")
        .replace(/-element$/, " element")
    : code.replaceAll("-", " ");
};

/** Keep distinct client limitations, but combine identical evidence across fixtures. */
const diagnosticChecks = (
  diagnostics: ReadonlyArray<TemplateDiagnostic>,
  group: string,
): ReadonlyArray<CheckItem> => {
  const groups = new Map<string, Map<string, TemplateDiagnostic>>();
  for (const diagnostic of diagnostics) {
    const variants = groups.get(diagnostic.code) ?? new Map<string, TemplateDiagnostic>();
    const key = JSON.stringify([
      diagnostic.severity,
      diagnostic.compatibility?.assessment,
      diagnostic.compatibility?.title,
      diagnostic.message,
      [...(diagnostic.clients ?? [])].sort(),
      diagnostic.notes,
      diagnostic.provenance,
    ]);
    const previous = variants.get(key);
    const occurrences = new Map<string, TemplateDiagnostic["origins"]>();
    for (const item of previous === undefined ? [diagnostic] : [previous, diagnostic]) {
      for (const origins of item.occurrences ?? [item.origins]) {
        if (origins.length > 0) occurrences.set(JSON.stringify(origins), origins);
      }
    }
    variants.set(key, {
      ...diagnostic,
      origins: previous?.origins ?? diagnostic.origins,
      fixtures: [
        ...new Set([...(previous?.fixtures ?? []), ...(diagnostic.fixtures ?? [])]),
      ].sort(),
      occurrences: [...occurrences.values()],
    });
    groups.set(diagnostic.code, variants);
  }
  return [...groups].map(([code, variants]) =>
    projectDiagnosticCheck(`${group}:${code}`, [...variants.values()]),
  );
};

/** Project nonempty evidence after grouping or filtering without retaining stale severity. */
export const projectDiagnosticCheck = (
  id: string,
  diagnostics: ReadonlyArray<TemplateDiagnostic>,
): CheckItem => {
  const assessmentRank = (item: TemplateDiagnostic) =>
    item.compatibility?.assessment === "unverified"
      ? 0
      : item.compatibility?.assessment === "degradation"
        ? 1
        : 2;
  const evidence = [...diagnostics].sort((a, b) => assessmentRank(a) - assessmentRank(b));
  const worst =
    evidence.find((item) => item.severity === "error") ??
    evidence.find((item) => item.severity === "warning") ??
    evidence[0]!;
  const fixtures = new Set(evidence.flatMap((item) => item.fixtures ?? []));
  const clients = new Set(evidence.flatMap((item) => item.clients ?? []));
  // One thing to do is said outright; what has to change is lost behind a heading.
  if (worst.code === "sender-input-changed" && evidence.length === 1)
    return {
      id,
      severity: severityOf(worst),
      label: worst.message,
      detail: "Sender input changed",
      diagnostics: evidence,
    };
  return {
    id,
    severity: severityOf(worst),
    label: worst.compatibility?.title ?? diagnosticTitle(worst.code),
    detail: [
      `${evidence.length} finding${evidence.length === 1 ? "" : "s"}`,
      ...(clients.size === 0 ? [] : [`${clients.size} client${clients.size === 1 ? "" : "s"}`]),
      ...(fixtures.size === 0 ? [] : [`${fixtures.size} fixture${fixtures.size === 1 ? "" : "s"}`]),
    ].join(" · "),
    diagnostics: evidence,
  };
};

const clippingCheck = (render: EmailRender): CheckItem => {
  const bytes = emailBytes(render);
  const measured = render.sentBytes === undefined ? "The preview HTML is" : "The email as sent is";
  return bytes <= GMAIL_CLIP_BYTES
    ? {
        id: "size:gmail-clip",
        severity: "ok",
        label: "Gmail clipping",
        detail: `${measured} ${Math.ceil(bytes / 1024)} KB, under Gmail's 102 KB clipping threshold.`,
      }
    : {
        id: "size:gmail-clip",
        severity: "warn",
        label: "Gmail clipping risk",
        detail: `${measured} ${Math.ceil(bytes / 1024)} KB, above Gmail's 102 KB clipping threshold.`,
      };
};

/** An address kept for examples, which a message never means to send its readers to. */
const PLACEHOLDER =
  /^(?:#?$|https?:\/\/(?:[\w-]+\.)*(?:example\.(?:com|org|net)|example)(?:[:/?#]|$))/i;

const readable = (html: string): string =>
  html
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();

/** Links the message itself writes to an address nobody has filled in. An example's do not count. */
const placeholderLinks = (
  { files }: MessageSource,
  { html, selections }: EmailRender,
): ReadonlyArray<CheckItem> => {
  const written = Object.entries(files).flatMap(([file, source]) =>
    /\.(?:html|md)$/.test(file) ? [source] : [],
  );
  const places = selections.flatMap(({ tag, instancePath, start, end }) => {
    if (tag !== "a") return [];
    const shown = html.slice(start, end);
    const value = /^<a\b[^>]*?\shref="([^"]*)"/i.exec(shown)?.[1]?.replaceAll("&amp;", "&");
    return value === undefined ||
      !PLACEHOLDER.test(value) ||
      !written.some((source) => source.replaceAll("&amp;", "&").includes(`"${value}"`))
      ? []
      : [{ instancePath, label: readable(shown) || "Link", value }];
  });
  return places.length === 0
    ? []
    : [
        {
          id: "links:placeholder",
          severity: "warn",
          label: places.length === 1 ? "A link to fill in" : `${places.length} links to fill in`,
          detail: `${places.length === 1 ? "It opens" : "They open"} an example address, which readers cannot use.`,
          places,
        },
      ];
};

/** A build with no render and nothing to say about it is still a failure the editor must show. */
const UNBUILT: CheckItem = {
  id: "build:no-render",
  severity: "error",
  label: "No render",
  detail: "The template entry did not produce a render at this revision.",
};

/** Every check for one document: the build's findings, the render's own checks, then the host's. */
export const documentChecks = (
  document: EditorDocument,
  hostChecks: ReadonlyArray<CheckItem>,
): ReadonlyArray<CheckItem> => {
  const findings = [
    ...diagnosticChecks(document.diagnostics, "diagnostic"),
    ...(document.channel === "email" ? diagnosticChecks(document.incompatibilities, "compat") : []),
  ];
  if (document.render === null)
    // An input the message refuses has nothing to show, and that is no failure of the build.
    return [
      ...(findings.length === 0 && document.generated === undefined ? [UNBUILT] : findings),
      ...hostChecks,
    ];
  return document.channel === "email"
    ? [
        ...findings,
        ...(document.message === undefined
          ? []
          : placeholderLinks(document.message, document.render)),
        clippingCheck(document.render),
        ...hostChecks,
      ]
    : [...findings, ...hostChecks];
};

/** Checks partitioned by tier for the badge (error + warn) and the panel groups. */
export interface ChecksSummary {
  /** Error + warn, in that priority — the badge-counted, "needs attention" set. */
  readonly actionable: ReadonlyArray<CheckItem>;
  /** Graceful-degradation notes, shown muted under their own panel group. */
  readonly info: ReadonlyArray<CheckItem>;
  /** Passing notes (e.g. under the Gmail clip threshold). */
  readonly ok: ReadonlyArray<CheckItem>;
  readonly errorCount: number;
  readonly warnCount: number;
  /** What the statusbar badge shows: error + warn only, never info/ok. */
  readonly badgeCount: number;
}

/**
 * Partition checks for display. `error` sorts ahead of `warn` in `actionable` so
 * the panel leads with the most severe; `info` and `ok` are split off and never
 * counted toward the badge.
 */
export const summarizeChecks = (checks: ReadonlyArray<CheckItem>): ChecksSummary => {
  const errors: CheckItem[] = [];
  const warns: CheckItem[] = [];
  const info: CheckItem[] = [];
  const ok: CheckItem[] = [];
  for (const check of checks) {
    if (check.severity === "error") errors.push(check);
    else if (check.severity === "warn") warns.push(check);
    else if (check.severity === "info") info.push(check);
    else ok.push(check);
  }
  return {
    actionable: [...errors, ...warns],
    info,
    ok,
    errorCount: errors.length,
    warnCount: warns.length,
    badgeCount: errors.length + warns.length,
  };
};

/** One severity's share of the status line: "3 warnings". */
export interface ChecksStatusPart {
  readonly severity: "error" | "warn" | "info";
  readonly text: string;
}

/** The checks as the status bar words them, split by severity. */
export interface ChecksStatus {
  /** Errors, then warnings, then tips; only the severities present. */
  readonly parts: ReadonlyArray<ChecksStatusPart>;
  /** The whole line: "3 warnings · 22 tips", or the reason there is nothing to count. */
  readonly text: string;
  /** The most severe tier present; drives the status dot. */
  readonly tone: "error" | "warning" | "neutral";
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The tips among `checks`: `info` checks holding a finding no client has verified. The status bar
 * and the Checks panel count the same set.
 */
export const tipChecks = (checks: ReadonlyArray<CheckItem>): ReadonlyArray<CheckItem> =>
  summarizeChecks(checks).info.filter((check) =>
    check.diagnostics?.some((item) => item.compatibility?.assessment === "unverified"),
  );

/**
 * Word the checks by severity for the status bar. A tip is a note that still needs a look: an
 * `info` check holding a finding no client has verified. Measurements such as the size are not.
 */
export const describeChecks = (checks: ReadonlyArray<CheckItem>): ChecksStatus => {
  const { errorCount, warnCount } = summarizeChecks(checks);
  const tips = tipChecks(checks);
  const parts: ChecksStatusPart[] = [];
  if (errorCount > 0)
    parts.push({ severity: "error", text: plural(errorCount, "error", "errors") });
  if (warnCount > 0)
    parts.push({ severity: "warn", text: plural(warnCount, "warning", "warnings") });
  if (tips.length > 0) parts.push({ severity: "info", text: plural(tips.length, "tip", "tips") });
  let text = parts.map((part) => part.text).join(" · ");
  if (parts.length === 0) text = checks.length === 0 ? "No checks yet" : "No issues found";
  return {
    parts,
    text,
    tone: errorCount > 0 ? "error" : warnCount > 0 ? "warning" : "neutral",
  };
};

/** "just now", "2 min ago", "3 h ago": how long ago `then` was, at `now` (epoch ms). */
export const relativeAgo = (now: number, then: number): string => {
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
};
