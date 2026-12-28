import { versioned } from "../../src/capabilities";
import type { CompiledTemplate } from "../../src/compiled-template";
import { samvaBrandPlugin } from "../../src/email/samva-brand-plugin";
import { HtmlFindings } from "../../src/html/findings";
import { entryScope, HtmlLowerer } from "../../src/html/lower";
import { parseHtml } from "../../src/html/parse";
import { inferSchema } from "../../src/html/schema";
import { lowerWhatsApp } from "../../src/whatsapp/html/lower";
import type { WhatsAppRegistration } from "../../src/whatsapp/registration";

// Lowers one `whatsapp.html` with the project around it given as values, so a test states the
// review file and the assets a finding is about.

export const ENTRY = "templates/note/whatsapp.html";
export const REVIEW = "templates/note/whatsapp.review.json";

export interface WhatsAppProjectInput {
  /** The input of the one preview example. */
  readonly example?: Readonly<Record<string, unknown>>;
  /** What `whatsapp.review.json` holds: an object, or its exact text. */
  readonly review?: Readonly<Record<string, unknown>> | string | undefined;
  /** The other files of the project. */
  readonly files?: readonly string[];
  /** Compile the entry alone, as a structural check does. */
  readonly alone?: true;
}

export const lower = (source: string, project: WhatsAppProjectInput = {}) => {
  const findings = new HtmlFindings();
  const document = parseHtml(ENTRY, source);
  findings.document(document);
  const lowerer = new HtmlLowerer({
    components: new Map(),
    componentTags: [],
    findings,
    brandPlugin: samvaBrandPlugin,
    assetUrl: () => undefined,
  });
  const { review } = project;
  const lowered = lowerWhatsApp(
    { lowerer, findings, scope: entryScope(document) },
    document,
    project.alone
      ? undefined
      : {
          review: {
            path: REVIEW,
            text:
              review === undefined || typeof review === "string" ? review : JSON.stringify(review),
          },
          has: (path) => (project.files ?? []).includes(path),
        },
  );
  const schema = inferSchema({
    channel: "whatsapp",
    reads: lowerer.reads,
    examples: new Map(project.example === undefined ? [] : [["standard", project.example]]),
    findings,
  });
  const at = (text: string) => (span: { readonly start: number; readonly end: number }) =>
    text.slice(span.start, span.end);
  const reviewText = typeof review === "string" ? review : JSON.stringify(review ?? {});
  return {
    lowered,
    values: lowerer.values,
    diagnostics: findings.items,
    /** Each finding as its severity, its code and the exact characters it is about. */
    findings: findings.items.map((item) => [
      item.severity,
      item.code,
      at(item.origins[0]!.fileName === ENTRY ? source : reviewText)(item.span!),
    ]),
    template: (): CompiledTemplate =>
      versioned({ template: "note-whatsapp", whatsapp: lowered!.channel, schema }),
  };
};

/** Compile a source that must have no finding, not even a warning. */
export const compiled = (
  source: string,
  project: WhatsAppProjectInput = {},
): {
  readonly template: CompiledTemplate;
  readonly registration: WhatsAppRegistration;
  readonly strings: readonly string[];
  readonly files: readonly string[];
} => {
  const { lowered, findings, template } = lower(source, { review: project.example, ...project });
  if (findings.length > 0 || lowered === undefined) throw new Error(JSON.stringify(findings));
  return {
    template: template(),
    registration: lowered.registration!,
    strings: lowered.strings,
    files: lowered.files,
  };
};

export const template = (
  category: "utility" | "marketing",
  parts: string,
  attributes = "",
): string =>
  `<wa-template language="en_US" category="${category}"${attributes}>${parts}</wa-template>`;
