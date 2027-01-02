import {
  DocumentUnavailable,
  contractVersion,
  type AsyncDesignsApi,
  type AsyncEditableEditorHost,
  type AsyncProjectApi,
  type AsyncSectionsApi,
  type DesignChoiceRef,
  type DesignList,
  type DesignRequest,
  type EditableEditorDocument,
  type EmailRender,
  type GeneratedCase,
  type MessageSource,
  type ProjectEdit,
  type ProjectEditResult,
  type SavedSection,
  type SectionPlacement,
  type SectionResult,
  type ShownCase,
} from "@samva/editor/host";
import { compileTemplate } from "@samva/markup/compiler";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";
import {
  designDigest,
  extractSection,
  planDesign,
  planSection,
  previewEmail,
  sectionAround,
  type PortableSection,
  type SectionProject,
} from "@samva/markup/edit";

import { designRecipes, type DesignRecipe } from "./design-recipes";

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
/** The picture at the top of the frame, in a project that is asked to hold one. */
export const MARK = "assets/mark.png";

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

export const WITHOUT_CUSTOMER: GeneratedCase = {
  id: "1.usual.without-customer",
  label: "Without customer",
  example: "usual",
  outcome: "rendered",
};
export const WITHOUT_NUMBER: GeneratedCase = {
  id: "1.usual.without-order-number",
  label: "Without order.number",
  example: "usual",
  outcome: "refused",
};

/** What each generated input leaves out of the usual example. */
const CASES = [
  { made: WITHOUT_CUSTOMER, line: `  "customer": "Mina",\n`, findings: [] },
  {
    made: WITHOUT_NUMBER,
    line: `    "number": "P-1",\n`,
    findings: [
      {
        code: "missing-input",
        severity: "error" as const,
        message: "The message needs `order.number`.",
        origins: [{ fileName: PARCEL, lineNumber: 1, columnNumber: 14 }],
        span: { start: 13, end: 31 },
      },
    ],
  },
];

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
  readonly generated?: ShownCase | undefined;
  readonly message: MessageSource;
  readonly render: EmailRender | null;
  readonly diagnostics: ReadonlyArray<EmailDiagnostic>;
  readonly incompatibilities: readonly [];
}

export interface HtmlProjectEditor {
  readonly host: AsyncEditableEditorHost;
  readonly files: Record<string, string>;
  readonly images: Record<string, Uint8Array>;
  /** Every edit the editor asked the project to make, in order. */
  readonly applied: ProjectEdit[];
  /** Those of them it said were being typed. */
  readonly typed: ProjectEdit[];
  /** What only the examples show wrong, which the source alone does not say. */
  readonly rules: {
    refuses: (text: string) => string | undefined;
    /** What a sender would have to change, for an edit that can still be made. */
    warns: (text: string) => string | undefined;
  };
  /** The names of the examples it was asked to keep, plans included. */
  readonly kept: Array<{ readonly name: string; readonly plan: boolean }>;
  /** How often the generated inputs were asked for. */
  readonly asked: { count: number };
  /** Change a file from outside the editor and tell it. */
  readonly change: (file: string, text: string | Uint8Array) => Promise<void>;
  /** Edit another message with the project's tools, which this message has no reason to hear of. */
  readonly editElsewhere: () => void;
  /** Keep a part of another message, as an author would from that message. */
  readonly keepFrom: (other: {
    readonly name: string;
    readonly source: string;
    readonly example: string;
    /** The markup the kept part starts with. */
    readonly markup: string;
  }) => Promise<void>;
  /** Whether a save of the source reaches the files. */
  readonly storage: { available: boolean };
}

const ASSETS = "https://assets.example";

const builtFrom = async (
  files: Readonly<Record<string, string | Uint8Array>>,
  entry: string,
  pictureBase = ASSETS,
) => {
  const compiled = await compileTemplate({ files, entry, assetBase: ASSETS });
  const { template, trace } = compiled;
  if (template === undefined || trace === undefined) return { compiled };
  const examples = Object.entries(compiled.fixtures).map(([name, input]) => {
    const email = previewEmail(template, input, { trace });
    return { name, email: { ...email, html: email.html.replaceAll(ASSETS, pictureBase) } };
  });
  return { compiled, trace, examples };
};

/** A picture's bytes as something to compare, short enough to hold. */
const bytesName = (bytes: Uint8Array): string => `${bytes.length} ${bytes.slice(-64).join(" ")}`;

const outlineText = (html: string): string => html.replaceAll(/<[^>]*>/g, " ");

export const htmlProjectEditor = async (
  options: {
    readonly project?: boolean;
    readonly image?: boolean;
    /** Take new files with an edit. */
    readonly adds?: boolean;
    /** Keep sections for other messages. */
    readonly sections?: boolean;
    /** Offer generated inputs, as a host may. */
    readonly cases?: boolean;
    /** Offer other designs of the message, and take one asked for in words. */
    readonly designs?: boolean;
    /** Files the project holds as well, or instead. */
    readonly files?: Readonly<Record<string, string>>;
    readonly pictures?: Readonly<Record<string, Uint8Array>>;
    /** Where the page that shows the message serves its pictures. */
    readonly pictureBase?: string;
    /** How long a change that is in the files takes to show, as on a busy machine. */
    readonly slow?: number;
    /** What the message is called. */
    readonly name?: string;
  } = {},
): Promise<HtmlProjectEditor> => {
  const files: Record<string, string> = { ...BASE, ...options.files };
  const images: Record<string, Uint8Array> = { ...options.pictures };
  const build = (held: Readonly<Record<string, string | Uint8Array>>, entry: string) =>
    builtFrom(held, entry, options.pictureBase);
  if (options.image === true) {
    images[MARK] = new Uint8Array([137, 80, 78, 71, 1]);
    files[FRAME] =
      `<img src="../${MARK}" width="36" height="36" alt="Fieldwork mark" />${files[FRAME]!}`;
  }
  const applied: ProjectEdit[] = [];
  const typed: ProjectEdit[] = [];
  const rules: HtmlProjectEditor["rules"] = {
    refuses: () => undefined,
    warns: () => undefined,
  };
  const undo: Array<{
    id: string;
    file: string;
    before?: string;
    after: string;
    /** Files the edit brought with it, which go and come back with it. */
    adds?: Readonly<Record<string, string | Uint8Array>>;
  }> = [];
  const kept: HtmlProjectEditor["kept"] = [];
  const asked = { count: 0 };
  let steps = 0;
  const redo: typeof undo = [];
  const seen: Array<{ revision: string; files: Readonly<Record<string, string>> }> = [];
  let publish: ((change: never) => void) | null = null;
  let last: Content | undefined;
  let showing = "usual";
  let opened: string | undefined;
  const storage = { available: true };

  const read = async () => {
    const { compiled, trace, examples } = await build({ ...files, ...images }, PARCEL);
    if (trace === undefined || examples === undefined) return { compiled };
    const notice = await build({ ...files, ...images }, NOTICE);
    const readers: Record<string, string[]> = {};
    for (const [entry, reads] of [
      [PARCEL, trace.files],
      [NOTICE, notice.trace?.files ?? []],
    ] as const)
      for (const file of reads) (readers[file] ??= []).push(IDS[entry]!);
    const message: MessageSource = {
      template: IDS[PARCEL]!,
      trace,
      files: Object.fromEntries(
        trace.files.flatMap((file) => (files[file] === undefined ? [] : [[file, files[file]]])),
      ),
      images: Object.fromEntries(
        trace.files.flatMap((file) =>
          images[file] === undefined ? [] : [[file, bytesName(images[file])]],
        ),
      ),
      readers,
    };
    return { compiled, message, examples };
  };

  const content = async (): Promise<Content> => {
    const { compiled, message, examples } = await read();
    const generated = CASES.find(
      ({ made, line }) => made.id === showing && files[USUAL]?.includes(line) === true,
    );
    // A generated input that is none any more gives way to the example it was made from.
    const fixture =
      generated === undefined && CASES.some(({ made }) => made.id === showing) ? "usual" : showing;
    const shown =
      generated?.made.outcome !== "rendered" || message === undefined
        ? (examples?.find(({ name }) => name === fixture) ?? examples?.[0])
        : {
            name: fixture,
            email: previewEmail(
              compiled.template!,
              JSON.parse(files[USUAL]!.replace(generated.line, "")),
              { trace: message.trace },
            ),
          };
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
      fixture: generated?.made.id ?? shown.name,
      ...(generated === undefined
        ? {}
        : { generated: { ...generated.made, findings: generated.findings } }),
      message,
      render:
        generated?.made.outcome === "refused"
          ? null
          : { ...shown.email, preheader: shown.email.preheader ?? "", revision: rev },
      diagnostics: compiled.diagnostics,
      incompatibilities: [],
    };
  };

  const announce = async (origin: "self" | "external"): Promise<string> => {
    if (options.slow !== undefined)
      await new Promise((resolve) => setTimeout(resolve, options.slow));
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
  const outcome = async (
    file: string,
    after: string,
    adds: Readonly<Record<string, string | Uint8Array>> = {},
  ): Promise<ProjectEditResult> => {
    const { message } = await read();
    const refused = rules.refuses(after);
    if (refused !== undefined) return refusal("refused", refused);
    const held = { ...files, ...images };
    const next = { ...held, ...adds, [file]: after };
    const templates = [];
    for (const id of message?.readers[file] ?? []) {
      const entry = id === IDS[PARCEL] ? PARCEL : NOTICE;
      const [was, now] = await Promise.all([build(held, entry), build(next, entry)]);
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
    const warning = rules.warns(after);
    return {
      ok: true,
      file,
      templates,
      rev: message?.trace.revision ?? "",
      ...(warning === undefined
        ? {}
        : {
            warnings: [
              {
                code: "sender-input-changed",
                severity: "warning",
                message: warning,
                origins: [],
                template: IDS[PARCEL]!,
                entryPath: PARCEL,
                path: "order.note",
              },
            ],
          }),
    };
  };

  const edited = async (
    edit: Extract<ProjectEdit, { readonly replacements: unknown }>,
  ): Promise<string | ProjectEditResult> => {
    const { message } = await read();
    if (message?.trace.revision !== edit.revision)
      return refusal("stale", "The files changed since this was read.");
    let text = files[edit.file] ?? "";
    for (const { start, end, before, after } of edit.replacements.toReversed()) {
      if (text.slice(start, end) !== before) return refusal("stale", "The text moved.");
      text = text.slice(0, start) + after + text.slice(end);
    }
    return text;
  };

  const replacedImage = async (
    edit: Extract<ProjectEdit, { readonly content: Uint8Array }>,
    write: boolean,
  ): Promise<ProjectEditResult> => {
    const { message } = await read();
    if (message?.trace.revision !== edit.revision)
      return refusal("stale", "The files changed since this was read.");
    if (images[edit.file] === undefined) return refusal("refused", "There is no such image.");
    if (write) images[edit.file] = edit.content;
    const templates = (message.readers[edit.file] ?? []).map((id) => ({
      id,
      channel: "email" as const,
      examples: [{ name: "usual", changes: [{ part: "image" as const, before: "a", after: "b" }] }],
    }));
    const rev = write ? await announce("self") : message.trace.revision;
    return { ok: true, file: edit.file, templates, rev };
  };

  const put = (adds: Readonly<Record<string, string | Uint8Array>> = {}) => {
    for (const [file, held] of Object.entries(adds))
      if (typeof held === "string") files[file] = held;
      else images[file] = held;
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
    const text = entry[direction];
    const result = await outcome(entry.file, text ?? files[entry.file] ?? "");
    if (!result.ok) return result;
    from.pop();
    to.push(entry);
    if (text === undefined) delete files[entry.file];
    else files[entry.file] = text;
    if (direction === "after") put(entry.adds);
    else
      for (const file of Object.keys(entry.adds ?? {})) {
        delete files[file];
        delete images[file];
      }
    return { ...result, rev: await announce("self") };
  };

  const added = (edit: ProjectEdit): Readonly<Record<string, string | Uint8Array>> =>
    "content" in edit
      ? {}
      : Object.fromEntries((edit.adds ?? []).map((item) => [item.file, item.content]));

  const project: AsyncProjectApi = {
    ...(options.adds === true ? { addsFiles: true as const } : {}),
    plan: async (edit) => {
      if ("content" in edit) return replacedImage(edit, false);
      const text = await edited(edit);
      return typeof text === "string" ? outcome(edit.file, text, added(edit)) : text;
    },
    apply: async (edit, given) => {
      applied.push(edit);
      if (given?.typing === true) typed.push(edit);
      if ("content" in edit) return replacedImage(edit, true);
      const text = await edited(edit);
      if (typeof text !== "string") return text;
      const adds = added(edit);
      const result = await outcome(edit.file, text, adds);
      if (!result.ok) return result;
      steps += 1;
      undo.push({
        id: `step_${steps}`,
        file: edit.file,
        before: files[edit.file]!,
        after: text,
        adds,
      });
      redo.length = 0;
      put(adds);
      files[edit.file] = text;
      return { ...result, rev: await announce("self") };
    },
    ...(options.cases === true
      ? {
          keep: async (example, given) => {
            kept.push({ name: example.name, plan: given?.plan === true });
            const { message } = await read();
            const found = CASES.find(({ made }) => made.id === example.case);
            if (message?.trace.revision !== example.revision || found === undefined)
              return refusal("stale", "The files changed since this was read.");
            const file = `templates/parcel/examples/${example.name}.json`;
            if (files[file] !== undefined)
              return refusal("refused", `There is already an example named \`${example.name}\`.`);
            const text = files[USUAL]!.replace(found.line, "");
            const done = { ok: true as const, file, content: text, templates: [] };
            if (given?.plan === true) return { ...done, rev: message.trace.revision };
            steps += 1;
            undo.push({ id: `step_${steps}`, file, after: text });
            redo.length = 0;
            files[file] = text;
            return { ...done, rev: await announce("self") };
          },
        }
      : {}),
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
      const { examples } = await build(
        { ...then.files, ...images, [USUAL]: files[USUAL]! },
        PARCEL,
      );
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

  const held = new Map<string, SavedSection & { readonly section: PortableSection }>();
  const projectOf = async (
    given: Readonly<Record<string, string | Uint8Array>>,
    entry: string,
  ): Promise<SectionProject> => {
    const { trace, compiled } = await build(given, entry);
    if (trace === undefined) throw new Error(JSON.stringify(compiled.diagnostics));
    const all = Object.entries(given);
    return {
      files: Object.fromEntries(
        all.filter((item): item is [string, string] => typeof item[1] === "string"),
      ),
      assets: Object.fromEntries(
        all.flatMap(([file, bytes]) =>
          typeof bytes === "string" ? [] : [[file, bytes.join("-")] as const],
        ),
      ),
      trace,
    };
  };
  const hold = (from: SectionProject, start: number, end: number, name: string): SavedSection => {
    const taken = extractSection({
      ...from,
      file: from.trace.entry,
      range: { start, end },
    });
    if (!taken.ok) throw new Error(taken.reason);
    const { section } = taken;
    const saved = { id: `section_${held.size + 1}`, name, inputs: section.inputs };
    held.set(saved.id, { ...saved, section });
    return saved;
  };
  const planned = async (
    placement: SectionPlacement,
  ): Promise<Extract<SectionResult, { ok: false }> | ProjectEdit> => {
    const { message } = await read();
    if (message?.trace.revision !== placement.revision)
      return refusal("stale", "The files changed since this was read.");
    const plan = planSection(held.get(placement.id)!.section, {
      ...(await projectOf({ ...files, ...images }, PARCEL)),
      ...placement,
    });
    if (!plan.ok) return plan.kind === "inputs" ? plan : refusal("refused", plan.reason);
    return {
      template: placement.template,
      revision: placement.revision,
      file: plan.file,
      replacements: plan.replacements,
      adds: plan.adds,
    };
  };
  const sections: AsyncSectionsApi = {
    list: async () => [...held.values()].map(({ section: _, ...saved }) => saved),
    save: async ({ range, name }) =>
      hold(await projectOf({ ...files, ...images }, PARCEL), range.start, range.end, name),
    remove: async ({ id }) => void held.delete(id),
    plan: async (placement) => {
      const edit = await planned(placement);
      return "ok" in edit ? edit : project.plan(edit);
    },
    insert: async (placement) => {
      const edit = await planned(placement);
      return "ok" in edit ? edit : project.apply(edit);
    },
  };

  /** A design by what it does now, whose digest names exactly that. */
  const choiceOf = async (revision: string, recipe: DesignRecipe) => ({
    ...recipe,
    revision,
    digest: await designDigest({ revision, operations: recipe.operations }),
  });
  const designed = (operations: DesignRecipe["operations"]) =>
    planDesign({ files, entry: PARCEL, operations, protect: true });
  const directed = new Map<string, DesignRecipe>();
  const recipesFor = (request: DesignRequest) => [
    ...designRecipes(files[PARCEL]!, PARCEL, request),
    ...directed.values(),
  ];
  const offered = async (
    revision: string,
    recipes: ReadonlyArray<DesignRecipe>,
  ): Promise<DesignList> => {
    const fits = recipes.filter(({ operations }) => designed(operations).ok);
    const made = await Promise.all(fits.map((recipe) => choiceOf(revision, recipe)));
    return { ok: true, choices: made.map(({ operations: _, ...choice }) => choice) };
  };
  const chosen = async (request: DesignRequest & { readonly choice: DesignChoiceRef }) => {
    const { message } = await read();
    const stale = {
      ok: false as const,
      kind: "stale" as const,
      reason: "The message changed since this design was made.",
    };
    if (message?.trace.revision !== request.revision) return stale;
    const { id, version, digest } = request.choice;
    const recipe = recipesFor(request).find((one) => one.id === id && one.version === version);
    if (recipe === undefined) return stale;
    if ((await choiceOf(request.revision, recipe)).digest !== digest) return stale;
    const plan = designed(recipe.operations);
    return plan.ok
      ? { ok: true as const, edit: plan.edits[0]! }
      : { ok: false as const, kind: "refused" as const, reason: plan.reason };
  };
  const designs: AsyncDesignsApi = {
    list: async (request) => {
      const { message } = await read();
      if (message?.trace.revision !== request.revision)
        return { ok: false, kind: "stale", reason: "The message changed." };
      directed.clear();
      return offered(request.revision, designRecipes(files[PARCEL]!, PARCEL, request));
    },
    refine: {
      actor: "Demo assistant",
      usage: "Uses one of your 20 requests this month.",
      run: async ({ direction, from, ...request }, { signal }) => {
        await new Promise((resolve) => setTimeout(resolve, options.slow ?? 0));
        if (signal.aborted) return { ok: false, kind: "refused", reason: "Stopped." };
        const all = designRecipes(files[PARCEL]!, PARCEL, { ...request, density: "compact" });
        const base = all.find(({ id }) => id === from) ?? all[0];
        if (base === undefined) return { ok: false, kind: "refused", reason: "Nothing fits." };
        const made = {
          ...base,
          id: `asked-${base.id}`,
          name: "Your direction",
          summary: direction,
        };
        directed.set(made.id, made);
        return offered(request.revision, [made, ...designRecipes(files[PARCEL]!, PARCEL, request)]);
      },
    },
    render: async (request) => {
      const found = await chosen(request);
      if (!found.ok) return found;
      const text = found.edit.replacements
        .toReversed()
        .reduce(
          (source, { start, end, after }) => source.slice(0, start) + after + source.slice(end),
          files[PARCEL]!,
        );
      const { examples, trace } = await build({ ...files, ...images, [PARCEL]: text }, PARCEL);
      const shown = examples?.find(({ name }) => name === request.fixture) ?? examples?.[0];
      if (shown === undefined || trace === undefined)
        return { ok: false, kind: "refused", reason: "This design does not fit the message." };
      const { digest } = request.choice;
      const { revision, fixture } = request;
      const email = {
        ...shown.email,
        preheader: shown.email.preheader ?? "",
        revision: trace.revision,
      };
      return { ok: true, digest, revision, fixture, email };
    },
    apply: async (request) => {
      const found = await chosen(request);
      if (!found.ok) return refusal(found.kind, found.reason);
      const { template, revision } = request;
      return project.apply({ template, revision, ...found.edit });
    },
  };

  last = await content();
  const { authoredSource, rev, ...rest } = last;
  const initial: EditableEditorDocument = {
    id: PARCEL,
    name: options.name ?? "Parcel",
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
    images,
    applied,
    typed,
    rules,
    kept,
    asked,
    change: async (file, text) => {
      if (typeof text === "string") files[file] = text;
      else images[file] = text;
      await announce("external");
    },
    editElsewhere: () => {
      steps += 1;
      undo.push({ id: `step_${steps}`, file: NOTICE, before: "", after: files[NOTICE]! });
    },
    keepFrom: async ({ name, source, example, markup }) => {
      const entry = "templates/other/email.html";
      const other = await projectOf(
        { ...files, ...images, [entry]: source, "templates/other/examples/one.json": example },
        entry,
      );
      const start = source.indexOf(markup);
      const range = sectionAround(source, entry, { start });
      if (range === undefined) throw new Error(`${markup} is in no section`);
      hold(other, range.start, range.end, name);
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
          ...(options.cases === true
            ? {
                cases: async () => {
                  asked.count += 1;
                  return { rev: last!.rev, cases: CASES.map(({ made }) => made) };
                },
              }
            : {}),
        },
      },
      ...(options.project === false ? {} : { project: { status: "ready" as const, api: project } }),
      ...(options.sections === true
        ? { sections: { status: "ready" as const, api: sections } }
        : {}),
      ...(options.designs === true ? { designs: { status: "ready" as const, api: designs } } : {}),
    },
  };
};
