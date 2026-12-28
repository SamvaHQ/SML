import {
  DocumentUnavailable,
  contractVersion,
  type AsyncEditableEditorHost,
  type AsyncProjectApi,
  type EditableEditorDocument,
  type EmailRender,
  type MessageSource,
  type ProjectEdit,
  type ProjectEditResult,
} from "@samva/editor/host";
import { compileTemplate } from "@samva/markup/compiler";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";
import { previewEmail } from "@samva/markup/edit";

/**
 * A controlled host for an HTML project of two emails that share a frame and a button. It holds
 * the files, compiles each message with the real compiler and keeps the one history of edits, as
 * the local editor does, so component tests meet real traces and real refusals.
 */

export const PARCEL = "templates/parcel/email.html";
export const NOTICE = "templates/notice/email.html";
export const FRAME = "components/brand-frame.html";
export const BUTTON = "components/primary-button.html";
export const USUAL = "templates/parcel/examples/usual.json";

const BASE: Readonly<Record<string, string>> = {
  [FRAME]: `<div class="header"><p>Fieldwork</p></div><slot></slot><div class="footer"><p>Reply to this email.</p></div>\n`,
  [BUTTON]: `<p><a data-bind-href="props.href"><slot></slot></a></p>\n`,
  [PARCEL]: `<title>Order {{ order.number }} is ready</title>
<meta name="preheader" content="Bring this email" />

<brand-frame>
  <h1>Your parcel is ready</h1>
  <p data-if="customer">Thanks, {{ customer }}.</p>
  <table>
    <tbody>
      <tr data-each="item in order.items" data-key="item.id">
        <td>{{ item.name }}</td>
        <td>{{ item.price }}</td>
      </tr>
    </tbody>
  </table>
  <primary-button href="https://example.com/p">Open parcel</primary-button>
</brand-frame>
`,
  [USUAL]: `{
  "customer": "Mina",
  "order": {
    "number": "P-1",
    "items": [
      { "id": "small", "name": "Strap", "price": "$8.00" },
      { "id": "large", "name": "Strap", "price": "$9.00" }
    ]
  }
}
`,
  [NOTICE]: `<title>We moved</title>

<brand-frame>
  <h1>We moved</h1>
  <primary-button href="https://example.com/n">Read more</primary-button>
</brand-frame>
`,
  "templates/notice/examples/standard.json": "{}\n",
};

const IDS: Readonly<Record<string, string>> = {
  [PARCEL]: "parcel-email",
  [NOTICE]: "notice-email",
};

/** What the host publishes for the open message. */
interface Content {
  readonly rev: string;
  readonly authoredSource: string;
  readonly preview:
    | { readonly status: "current" }
    | { readonly status: "stale"; readonly reason: string };
  readonly fixtures: ReadonlyArray<string>;
  readonly fixture: string;
  readonly message: MessageSource;
  readonly render: EmailRender;
  readonly diagnostics: ReadonlyArray<EmailDiagnostic>;
  readonly incompatibilities: readonly [];
}

export interface HtmlProjectEditor {
  readonly host: AsyncEditableEditorHost;
  readonly files: Record<string, string>;
  /** Every edit the editor asked the project to make, in order. */
  readonly applied: ProjectEdit[];
  /** Those of them it said were being typed. */
  readonly typed: ProjectEdit[];
  /** What only the examples show wrong, which the source alone does not say. */
  readonly rules: { refuses: (text: string) => string | undefined };
  /** Change a file from outside the editor and tell it. */
  readonly change: (file: string, text: string) => Promise<void>;
  /** Edit another message with the project's tools, which this message has no reason to hear of. */
  readonly editElsewhere: () => void;
  /** Whether a save of the source reaches the files. */
  readonly storage: { available: boolean };
}

const builtFrom = async (files: Readonly<Record<string, string>>, entry: string) => {
  const compiled = await compileTemplate({ files, entry, assetBase: "https://assets.example" });
  const { template, trace } = compiled;
  if (template === undefined || trace === undefined) return { compiled };
  const examples = Object.entries(compiled.fixtures).map(([name, input]) => ({
    name,
    email: previewEmail(template, input, { trace }),
  }));
  return { compiled, trace, examples };
};

const outlineText = (html: string): string => html.replaceAll(/<[^>]*>/g, " ");

export const htmlProjectEditor = async (
  options: { readonly project?: boolean } = {},
): Promise<HtmlProjectEditor> => {
  const files: Record<string, string> = { ...BASE };
  const applied: ProjectEdit[] = [];
  const typed: ProjectEdit[] = [];
  const rules: HtmlProjectEditor["rules"] = { refuses: () => undefined };
  const undo: Array<{ id: string; file: string; before: string; after: string }> = [];
  let steps = 0;
  const redo: typeof undo = [];
  const seen: Array<{ revision: string; files: Readonly<Record<string, string>> }> = [];
  let publish: ((change: never) => void) | null = null;
  let last: Content | undefined;
  let showing = "usual";
  let opened: string | undefined;
  const storage = { available: true };

  const read = async () => {
    const { compiled, trace, examples } = await builtFrom(files, PARCEL);
    if (trace === undefined || examples === undefined) return { compiled };
    const notice = await builtFrom(files, NOTICE);
    const readers: Record<string, string[]> = {};
    for (const [entry, reads] of [
      [PARCEL, trace.files],
      [NOTICE, notice.trace?.files ?? []],
    ] as const)
      for (const file of reads) (readers[file] ??= []).push(IDS[entry]!);
    const message: MessageSource = {
      template: IDS[PARCEL]!,
      trace,
      files: Object.fromEntries(trace.files.map((file) => [file, files[file]!])),
      readers,
    };
    return { compiled, message, examples };
  };

  const content = async (): Promise<Content> => {
    const { compiled, message, examples } = await read();
    const shown = examples?.find(({ name }) => name === showing);
    if (message === undefined || shown === undefined) {
      return {
        ...last!,
        rev: `broken-${files[PARCEL]!.length}`,
        authoredSource: files[PARCEL]!,
        preview: { status: "stale" as const, reason: "The message does not compile." },
        diagnostics: compiled.diagnostics,
      };
    }
    const rev = message.trace.revision;
    opened ??= rev;
    const others = seen.filter(({ revision }) => revision !== rev);
    seen.splice(0, seen.length, { revision: rev, files: { ...files } }, ...others);
    return {
      rev,
      authoredSource: files[PARCEL]!,
      preview: { status: "current" as const },
      fixtures: examples!.map(({ name }) => name),
      fixture: showing,
      message,
      render: { ...shown.email, preheader: shown.email.preheader ?? "", revision: rev },
      diagnostics: compiled.diagnostics,
      incompatibilities: [],
    };
  };

  const announce = async (origin: "self" | "external"): Promise<string> => {
    last = await content();
    // oxlint-disable-next-line samva/no-unsafe-type-assertion -- The double stands in for the host's change stream, which the test feeds a partial change.
    publish?.({ origin, channel: "email", ...last } as never);
    return last.rev;
  };

  const refusal = (
    kind: "stale" | "refused",
    message: string,
  ): Extract<ProjectEditResult, { ok: false }> => ({
    ok: false,
    kind,
    diagnostics: [{ code: "edit-refused", severity: "error", message, origins: [] }],
  });

  /** What each message shows before and after a file changes, or why it cannot. */
  const outcome = async (file: string, after: string): Promise<ProjectEditResult> => {
    const { message } = await read();
    const refused = rules.refuses(after);
    if (refused !== undefined) return refusal("refused", refused);
    const next = { ...files, [file]: after };
    const templates = [];
    for (const id of message?.readers[file] ?? []) {
      const entry = id === IDS[PARCEL] ? PARCEL : NOTICE;
      const [was, now] = await Promise.all([builtFrom(files, entry), builtFrom(next, entry)]);
      if (now.examples === undefined)
        return refusal("refused", now.compiled.diagnostics[0]?.message ?? "It would not compile.");
      templates.push({
        id,
        channel: "email" as const,
        examples: now.examples.flatMap(({ name, email }) => {
          const before = outlineText(
            was.examples?.find((example) => example.name === name)?.email.html ?? "",
          );
          return before === outlineText(email.html)
            ? []
            : [{ name, changes: [{ part: "text" as const, before: "before", after: "after" }] }];
        }),
      });
    }
    return { ok: true, file, templates, rev: message?.trace.revision ?? "" };
  };

  const edited = async (edit: ProjectEdit): Promise<string | ProjectEditResult> => {
    const { message } = await read();
    if (message?.trace.revision !== edit.revision)
      return refusal("stale", "The files changed since this was read.");
    if (!("replacements" in edit)) return refusal("refused", "This project holds no images.");
    let text = files[edit.file] ?? "";
    for (const { start, end, before, after } of edit.replacements.toReversed()) {
      if (text.slice(start, end) !== before) return refusal("stale", "The text moved.");
      text = text.slice(0, start) + after + text.slice(end);
    }
    return text;
  };

  const step = async (
    from: typeof undo,
    to: typeof undo,
    direction: "before" | "after",
    wanted: string,
  ): Promise<ProjectEditResult> => {
    const entry = from.at(-1);
    if (entry === undefined) return refusal("refused", "There is nothing to undo.");
    if (entry.id !== wanted) return refusal("stale", "Another edit was made since.");
    if (files[entry.file] !== entry[direction === "before" ? "after" : "before"])
      return refusal("stale", `${entry.file} changed since. Your newer change is kept.`);
    const result = await outcome(entry.file, entry[direction]);
    if (!result.ok) return result;
    from.pop();
    to.push(entry);
    files[entry.file] = entry[direction];
    return { ...result, rev: await announce("self") };
  };

  const project: AsyncProjectApi = {
    plan: async (edit) => {
      const text = await edited(edit);
      return typeof text === "string" ? outcome(edit.file, text) : text;
    },
    apply: async (edit, given) => {
      applied.push(edit);
      if (given?.typing === true) typed.push(edit);
      const text = await edited(edit);
      if (typeof text !== "string") return text;
      const result = await outcome(edit.file, text);
      if (!result.ok) return result;
      steps += 1;
      undo.push({ id: `step_${steps}`, file: edit.file, before: files[edit.file]!, after: text });
      redo.length = 0;
      files[edit.file] = text;
      return { ...result, rev: await announce("self") };
    },
    undo: (wanted) => step(undo, redo, "before", wanted),
    redo: (wanted) => step(redo, undo, "after", wanted),
    history: async () => {
      const at = "2026-12-28T09:00:00.000Z";
      const stepOf = (entry: (typeof undo)[number] | undefined) =>
        entry === undefined ? undefined : { id: entry.id, file: entry.file, at };
      return { undo: stepOf(undo.at(-1)), redo: stepOf(redo.at(-1)) };
    },
    earlier: async () =>
      seen.slice(1).map(({ revision }) => ({
        revision,
        at: "2026-12-28T09:00:00.000Z",
        opened: revision === opened,
      })),
    compare: async ({ revision, fixture }) => {
      const then = seen.find((state) => state.revision === revision);
      if (then === undefined) return Promise.reject(new Error("unknown revision"));
      // The earlier message under the example as it is now, as every host compares.
      const { examples } = await builtFrom({ ...then.files, [USUAL]: files[USUAL]! }, PARCEL);
      const email = examples?.find(({ name }) => name === fixture)?.email;
      const now = await read();
      return {
        before: email === undefined ? null : { revision, ...email },
        changes:
          email === undefined || now.message === undefined
            ? null
            : [{ part: "link", before: "Open parcel", after: "See parcel" }],
      };
    },
  };

  last = await content();
  const { authoredSource, rev, ...rest } = last;
  const initial: EditableEditorDocument = {
    id: PARCEL,
    name: "Parcel",
    rev,
    origin: { kind: "html", file: PARCEL, authoredSource },
    access: { kind: "editable" },
    variables: [],
    metadata: {},
    channel: "email",
    ...rest,
  };
  return {
    files,
    applied,
    typed,
    rules,
    change: async (file, text) => {
      files[file] = text;
      await announce("external");
    },
    editElsewhere: () => {
      steps += 1;
      undo.push({ id: `step_${steps}`, file: NOTICE, before: "", after: files[NOTICE]! });
    },
    storage,
    host: {
      contractVersion,
      access: "editable",
      sourceAccess: "editable",
      document: {
        open: async (onChange) => {
          publish = onChange as (change: never) => void;
          return { initial, close: () => {} };
        },
      },
      writer: {
        save: async (update) => {
          if (update.kind !== "authoredSource") return { rev };
          if (!storage.available)
            return Promise.reject(new DocumentUnavailable({ reason: "The server is down." }));
          files[PARCEL] = update.authoredSource;
          return { rev: await announce("self") };
        },
      },
      fixtures: {
        status: "ready",
        api: {
          view: async (name) => {
            showing = name;
            await announce("self");
          },
        },
      },
      ...(options.project === false ? {} : { project: { status: "ready" as const, api: project } }),
    },
  };
};
