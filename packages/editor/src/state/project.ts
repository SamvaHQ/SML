import type {
  AddedFile,
  AsyncProjectApi,
  AsyncDesignsApi,
  AsyncSectionsApi,
  EarlierMessage,
  ProjectEdit,
  ProjectEditResult,
  ProjectHistory,
  ProjectHistoryStep,
  MessageComparison,
  RevisionToken,
  SectionPlacement,
  SectionResult,
  DesignChoiceRef,
  DesignRequest,
} from "@samva/editor/host";
import { DocumentConflict, DocumentUnavailable } from "@samva/editor/host";
import { planDesign, type DesignOperation, type SourceRange } from "@samva/markup/edit";
import { Predicate } from "effect";

import { blocksInOrder } from "../chrome/message-blocks";
import { withoutApplied, type ShownMessage } from "../chrome/message-values";
import { createPickedImages, type PickedImageActions } from "./picked-images";
import type { EditorSpine, SourceSave } from "./spine";
import type { EditorState, EditorStore } from "./store";
import { carryDrafts, changedSpan } from "./value-drafts";

// Edits of the HTML project a message belongs to. The host owns their history, because an edit can
// land in a shared component, the theme, an example or an image, and a reload must not lose the way
// back. The editor keeps only what it last heard and refuses to act on anything it cannot see.

/** What the last project edit came to, said once where the author is working. */
export interface ProjectNotice {
  readonly id: number;
  readonly tone: "done" | "refused";
  readonly text: string;
}

/** The earlier state of the message on show, and what is different since. */
export interface ProjectComparison {
  readonly revision: RevisionToken;
  /** The example both sides are given. */
  readonly fixture: string | null;
  /** Null while the host works it out. */
  readonly result: MessageComparison | null;
  /** Why it cannot be shown. */
  readonly problem?: string | undefined;
}

type HistoryState = Pick<
  EditorState,
  | "undoHistory"
  | "redoHistory"
  | "projectHistory"
  | "projectBusy"
  | "storageError"
  | "sourceEditable"
  | "doc"
>;

/** Whether a file is an example beside the message's own, which undo can have taken away. */
const isExampleOf = (entry: string | undefined, file: string): boolean =>
  entry !== undefined && file.startsWith(`${entry.slice(0, entry.lastIndexOf("/"))}/examples/`);

/** The project step a control would take: only one whose file the open message reads. */
const visibleStep = (
  state: HistoryState,
  direction: "undo" | "redo",
): ProjectHistoryStep | undefined => {
  const step = state.projectHistory?.[direction];
  return step !== undefined &&
    (step.file === state.doc?.origin.file ||
      isExampleOf(state.doc?.message?.trace.entry, step.file) ||
      state.doc?.message?.trace.files.includes(step.file) === true)
    ? step
    : undefined;
};

const canStep = (state: HistoryState, direction: "undo" | "redo"): boolean =>
  state.sourceEditable &&
  !state.projectBusy &&
  (state.projectHistory === null
    ? state[direction === "undo" ? "undoHistory" : "redoHistory"].length > 0
    : // Text that could not be written has to land first, or the step would be over it.
      state.storageError === null && visibleStep(state, direction) !== undefined);

export const undoAvailable = (state: HistoryState): boolean => canStep(state, "undo");
export const redoAvailable = (state: HistoryState): boolean => canStep(state, "redo");

/** The file the next step changes, when that is not simply the open one. */
export const stepFile = (state: HistoryState, direction: "undo" | "redo"): string | undefined => {
  const file = visibleStep(state, direction)?.file;
  return file === state.doc?.origin.file ? undefined : file;
};

export const countOf = (count: number, one: string): string =>
  `${count} ${count === 1 ? one : `${one}s`}`;

export const refusalText = (result: Extract<ProjectEditResult, { readonly ok: false }>): string =>
  result.diagnostics[0]?.message ?? "This change could not be made.";

const DONE = { apply: "Saved", undo: "Undid the last change to", redo: "Made again the change to" };

const doneText = (
  kind: keyof typeof DONE,
  result: Extract<ProjectEditResult, { readonly ok: true }>,
): string => {
  if (kind === "apply" && result.content !== undefined) return `Added ${result.file}.`;
  const changed = result.templates.filter((entry) => entry.examples.length > 0).length;
  const sender = (result.warnings ?? []).length === 0 ? "" : " It needs more from its sender now.";
  return `${DONE[kind]} ${result.file}. ${changed === 0 ? "No message reads differently" : `${countOf(changed, "message")} changed`}.${sender}`;
};

type Refused = Extract<ProjectEditResult, { readonly ok: false }>;

const refused = (message: string): Refused => ({
  ok: false,
  kind: "refused",
  diagnostics: [{ code: "edit-refused", severity: "error", message, origins: [] }],
});

const shownIn = (doc: EditorState["doc"]): ShownMessage | undefined =>
  doc?.message === undefined
    ? undefined
    : {
        message: doc.message,
        example: doc.fixture,
        selections: doc.channel === "email" ? (doc.render?.selections ?? []) : [],
      };

/** The refusal of an edit the host could not be asked about. */
const unavailable = (cause: unknown): Refused =>
  refused(
    Predicate.hasProperty(cause, "reason") && typeof cause.reason === "string"
      ? cause.reason
      : "The change could not be sent. Try again.",
  );

/**
 * Where an edit puts a part, once it is made: the first block of the file at or after a place, or
 * how many come before it when only the host knows what else the edit writes above it.
 */
export type EditedPart = { readonly file: string } & (
  | { readonly from: number }
  | { readonly following: number }
);

/** A change to the blocks of the open message. */
export interface DesignChange {
  readonly operations: ReadonlyArray<DesignOperation>;
  /** Files the change brings, such as a picked image. */
  readonly adds?: ReadonlyArray<AddedFile> | undefined;
  /** Select the block it made or moved, once the message shows it. */
  readonly reveal?: boolean | undefined;
}

/** The host did not take the fields that were given for a saved section. */
const sectionResult = (result: SectionResult): ProjectEditResult =>
  result.ok || result.kind !== "inputs"
    ? result
    : refused(
        `Say what to show for ${result.missing.map(({ path }) => path).join(", ")} before adding this section.`,
      );

export interface ProjectEdits {
  readonly plan: (edit: ProjectEdit) => Promise<ProjectEditResult>;
  /** Make an edit. The draft it saves, when it is one, stands in until the message holds it. */
  readonly apply: (
    edit: ProjectEdit,
    draft?: string,
    /** The part to select once the message on screen holds the edit. */
    reveal?: EditedPart,
  ) => Promise<ProjectEditResult>;
  /** Change how the open message is laid out, as one step of its history. */
  readonly design: (change: DesignChange) => Promise<ProjectEditResult | null>;
  /**
   * Store the open file as somebody types in it. A refusal leaves the text unsaved, as a store that
   * is full does, and the next text is tried again.
   */
  readonly typed: (source: string) => SourceSave;
  /** Keep the generated input on show as an example with this name, or say what that would write. */
  readonly example: (name: string, how: "plan" | "apply") => Promise<ProjectEditResult>;
  /** Say what putting a saved section here would change, or which fields it needs first. */
  readonly planSection: (placement: SectionPlacement) => Promise<SectionResult>;
  /** Put a saved section in as one step of the project's history. */
  readonly insertSection: (placement: SectionPlacement) => Promise<ProjectEditResult>;
  /** Lay the message out as one of the host's alternatives, as one step of its history. */
  readonly applyDesign: (
    request: DesignRequest & { readonly choice: DesignChoiceRef },
  ) => Promise<ProjectEditResult>;
  readonly images: PickedImageActions;
  /** Read the sections that were kept, once somebody looks for them. */
  readonly listSections: () => void;
  /** Keep a section of the open message for others. */
  readonly saveSection: (
    range: SourceRange,
    name: string,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
  readonly removeSection: (id: string) => Promise<void>;
  readonly step: (direction: "undo" | "redo") => Promise<ProjectEditResult>;
  readonly compareWith: (revision: RevisionToken | null) => void;
  /** Follow the document as it moves: its drafts, its history and what it is compared with. */
  readonly follow: (state: EditorState, previous: EditorState) => void;
}

export const createProjectEdits = (
  api: AsyncProjectApi,
  store: EditorStore,
  spine: Pick<EditorSpine, "flushSaves" | "adoptRev">,
  sections?: AsyncSectionsApi | undefined,
  designs?: AsyncDesignsApi | undefined,
): ProjectEdits => {
  let noticeId = 0;
  let historyRequest = 0;
  let compareRequest = 0;
  /** A new example to show once the message has it. */
  let added: string | undefined;
  /** A part to select once the message that holds it is on screen. */
  let revealing: (EditedPart & { readonly rev: RevisionToken }) | undefined;
  /** The open file as the last typed save left it, until the message that follows it arrives. */
  let stored: { readonly rev: RevisionToken; readonly source: string } | undefined;

  /** Compare with one earlier state. The document or example moving on asks again. */
  const compare = (revision: RevisionToken): void => {
    const { doc, comparison } = store.getState();
    const fixture = doc?.fixture ?? null;
    compareRequest += 1;
    const request = compareRequest;
    if (fixture === null) {
      store.setState({
        comparison: {
          revision,
          fixture,
          result: null,
          problem: "There is no example to compare with.",
        },
      });
      return;
    }
    // An answer about another example is not one about this, however short the wait.
    if (comparison?.revision !== revision || comparison.fixture !== fixture)
      store.setState({ comparison: { revision, fixture, result: null } });
    const settle = (answer: ProjectComparison): void => {
      if (request === compareRequest && store.getState().comparison?.revision === revision)
        store.setState({ comparison: answer });
    };
    void api.compare({ revision, fixture }).then(
      (result) => settle({ revision, fixture, result }),
      () =>
        settle({
          revision,
          fixture,
          result: null,
          problem: "The earlier message is no longer available.",
        }),
    );
  };

  const reveal = (): void => {
    const { doc, messageBlocks, render, actions } = store.getState();
    if (revealing === undefined || doc?.rev !== revealing.rev || render?.revision !== doc.rev)
      return;
    const edited = revealing;
    revealing = undefined;
    const { message } = doc;
    if (message === undefined || messageBlocks === null || edited.file !== message.trace.entry)
      return;
    const inOrder = blocksInOrder(messageBlocks);
    const part =
      "from" in edited
        ? inOrder.find(({ start }) => start >= edited.from)
        : inOrder[edited.following];
    if (part !== undefined) actions.followTo(part.block.instancePath);
  };

  /** Select what an edit put in, now or when the message that holds it arrives. */
  const revealed = (result: ProjectEditResult, part: EditedPart | undefined): ProjectEditResult => {
    if (result.ok && part !== undefined) {
      revealing = { ...part, rev: result.rev };
      reveal();
    }
    return result;
  };

  const refresh = (): void => {
    historyRequest += 1;
    const request = historyRequest;
    const settle = (projectHistory: ProjectHistory): void => {
      if (request === historyRequest) store.setState({ projectHistory });
    };
    // What was last heard still says what to undo; the host refuses a step that is no longer there.
    void api.history().then(settle, () => {});
    const list = (earlierMessages: ReadonlyArray<EarlierMessage>): void => {
      if (request === historyRequest) store.setState({ earlierMessages });
    };
    void api.earlier().then(list, () => list([]));
    const { comparison } = store.getState();
    if (comparison !== null) compare(comparison.revision);
  };

  const notice = (tone: ProjectNotice["tone"], text: string): void => {
    noticeId += 1;
    store.setState({ projectNotice: { id: noticeId, tone, text } });
  };

  // One at a time, after the text already typed has landed: the host binds each edit to the
  // revision it finds, and an edit made over an unsaved one would refuse them both.
  const run = async (
    kind: "apply" | "undo" | "redo",
    make: () => Promise<ProjectEditResult>,
  ): Promise<ProjectEditResult> => {
    const state = store.getState();
    const blocked =
      state.projectBusy || state.lifecycleBusy || state.previewRefreshing
        ? "Another change is on its way. Try again in a moment."
        : state.conflict || !state.sourceEditable
          ? "This template changed somewhere else. Reload it to go on."
          : state.storageError;
    if (blocked !== null) {
      notice("refused", blocked);
      return refused(blocked);
    }
    store.setState({ projectBusy: true, projectNotice: null, sourceEditError: null });
    const result = await spine.flushSaves().then(make).catch(unavailable);
    if (result.ok) spine.adoptRev(result.rev);
    store.setState({ projectBusy: false });
    notice(
      result.ok ? "done" : "refused",
      result.ok ? doneText(kind, result) : refusalText(result),
    );
    refresh();
    return result;
  };

  let sectionsRequest = 0;
  const listSections = (): void => {
    if (sections === undefined) return;
    sectionsRequest += 1;
    const request = sectionsRequest;
    const settle = (savedSections: EditorState["savedSections"]): void => {
      if (request === sectionsRequest) store.setState({ savedSections });
    };
    void sections.list().then(settle, () => settle("failed"));
  };

  return {
    images: createPickedImages({
      store,
      apply: (edit) => run("apply", () => api.apply(edit)),
      unreadable: (name) => notice("refused", `${name} could not be read. Choose it again.`),
    }),
    plan: (edit) => api.plan(edit).catch(unavailable),
    planSection: (placement) =>
      sections === undefined
        ? Promise.resolve(refused("This project keeps no sections."))
        : sections.plan(placement).catch(unavailable),
    insertSection: async (placement) => {
      if (sections === undefined) return refused("This project keeps no sections.");
      const { messageBlocks } = store.getState();
      const { file, beside, side } = placement;
      const place = side === "after" ? beside.end : beside.start;
      // The section's own styles may go in above it, so its place is told by what it follows.
      const part =
        messageBlocks === null
          ? undefined
          : {
              file,
              following: blocksInOrder(messageBlocks).filter(({ start }) => start < place).length,
            };
      return revealed(
        await run("apply", () => sections.insert(placement).then(sectionResult)),
        part,
      );
    },
    apply: async (edit, draft, part) => {
      const result = revealed(await run("apply", () => api.apply(edit)), part);
      const { valueDrafts, doc } = store.getState();
      const saved = draft === undefined ? undefined : valueDrafts.get(draft);
      if (!result.ok || draft === undefined || saved === undefined) return result;
      const next = new Map(valueDrafts);
      if (doc?.rev === result.rev) next.delete(draft);
      else next.set(draft, { ...saved, saved: true });
      store.setState({ valueDrafts: next });
      return result;
    },
    design: async ({ operations, adds, reveal: reveals }) => {
      const message = store.getState().doc?.message;
      if (message === undefined) return null;
      const { template, files, trace } = message;
      const plan = planDesign({ files, entry: trace.entry, operations });
      if (!plan.ok) {
        const answer = refused(plan.reason);
        notice("refused", refusalText(answer));
        return answer;
      }
      // A change of how the message is laid out is one file's; nothing at all is no step to undo.
      const [edit, ...others] = plan.edits;
      if (edit === undefined || others.length > 0) return null;
      const made = plan.touched.at(-1);
      return revealed(
        await run("apply", () =>
          api.apply({
            template,
            revision: trace.revision,
            file: edit.file,
            replacements: edit.replacements,
            ...(adds === undefined ? {} : { adds }),
          }),
        ),
        reveals === true && made !== undefined ? { file: made.file, from: made.start } : undefined,
      );
    },
    applyDesign: (request) =>
      designs === undefined
        ? Promise.resolve(refused("This project has no other designs."))
        : run("apply", () => designs.apply(request)),
    example: async (name, how) => {
      const make = (): Promise<ProjectEditResult> => {
        const { doc } = store.getState();
        const { keep } = api;
        if (keep === undefined || doc?.message === undefined || doc.generated === undefined)
          return Promise.resolve(refused("There is no generated input to keep."));
        const { template, trace } = doc.message;
        const example = { template, revision: trace.revision, case: doc.generated.id, name };
        return keep(example, { plan: how === "plan" });
      };
      if (how === "plan") return make().catch(unavailable);
      added = name;
      const result = await run("apply", make);
      if (!result.ok) added = undefined;
      return result;
    },
    typed: (source) => async (baseRev) => {
      const { doc } = store.getState();
      if (doc?.message === undefined)
        return Promise.reject(
          new DocumentUnavailable({ reason: "There is no message to change." }),
        );
      const { file } = doc.origin;
      const { template, files, trace } = doc.message;
      const before = stored?.rev === baseRev ? stored.source : (files[file] ?? "");
      if (before === source) {
        // Nothing changes, so no message will follow to say that this text has landed.
        if (trace.revision === baseRev)
          store.setState((state) =>
            state.pendingAuthoredSource === source ? { pendingAuthoredSource: null } : state,
          );
        return { rev: baseRev };
      }
      const result = await api.apply(
        { template, revision: baseRev, file, replacements: [changedSpan(before, source)] },
        { typing: true },
      );
      if (!result.ok)
        return Promise.reject(
          result.kind === "stale"
            ? new DocumentConflict({ expectedRev: baseRev, actualRev: trace.revision })
            : new DocumentUnavailable({ reason: refusalText(result) }),
        );
      stored = { rev: result.rev, source };
      return { rev: result.rev };
    },
    listSections,
    saveSection: async (range, name) => {
      const message = store.getState().doc?.message;
      const { save } = sections ?? {};
      if (save === undefined || message === undefined)
        return { ok: false, reason: "This project keeps no sections." };
      const { template, trace } = message;
      return save({ template, revision: trace.revision, file: trace.entry, range, name }).then(
        () => {
          listSections();
          notice("done", `Saved “${name}”. Add it to any message from Saved blocks.`);
          return { ok: true } as const;
        },
        (cause: unknown) => ({ ok: false, reason: refusalText(unavailable(cause)) }) as const,
      );
    },
    removeSection: async (id) => {
      const { remove } = sections ?? {};
      if (remove === undefined) return;
      await remove({ id }).then(listSections, (cause: unknown) =>
        notice("refused", refusalText(unavailable(cause))),
      );
    },
    step: (direction) => {
      const state = store.getState();
      const step = visibleStep(state, direction);
      return step === undefined || !canStep(state, direction)
        ? Promise.resolve(refused(`There is nothing to ${direction}.`))
        : run(direction, () => api[direction](step.id));
    },
    compareWith: (revision) => {
      if (revision === null) {
        compareRequest += 1;
        store.setState({ comparison: null });
        return;
      }
      compare(revision);
    },
    follow: (state, previous) => {
      reveal();
      const [now, before] = [state.doc, previous.doc];
      if (now?.rev === before?.rev && now?.fixture === before?.fixture) return;
      if (added !== undefined && now?.fixtures.includes(added) === true) {
        const shown = added;
        added = undefined;
        store.getState().actions.viewFixture(shown);
      }
      if (state.valueDrafts.size > 0) {
        const unsaved =
          now?.rev === before?.rev
            ? state.valueDrafts
            : new Map([...state.valueDrafts].filter(([, draft]) => !draft.saved));
        const [from, to] = [shownIn(before), shownIn(now)];
        store.setState({
          valueDrafts:
            from === undefined || to === undefined
              ? unsaved
              : carryDrafts(withoutApplied(unsaved, from, to), from.message, to.message),
        });
      }
      refresh();
    },
  };
};
