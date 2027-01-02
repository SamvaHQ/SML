import type {
  AsyncDesignsApi,
  DesignChoice,
  DesignDensity,
  DesignList,
  DesignRender,
  DesignRequest,
} from "@samva/editor/host";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore, useEditorStoreApi } from "../state/context";
import { reasonOf } from "../state/store";
import type { MessageBlock } from "./message-blocks";

// Comparing other designs of the open message. Everything is for one message at one revision: an
// answer about another, or about settings somebody has since changed, is dropped. Looking costs
// nothing and writes nothing; only a press of its own button asks for a design in words, and only
// Apply changes the message.

/** The most alternatives there are to choose from at once. */
const MOST = 3;

export interface DesignSettings {
  readonly style: boolean;
  readonly artwork: boolean;
  readonly density?: DesignDensity | undefined;
}

/** The message as it was when the alternatives were asked for. */
export type DesignBasis = Pick<DesignRequest, "template" | "revision" | "fixture">;

export const sameBasis = (one: DesignBasis, other: DesignBasis): boolean =>
  one.template === other.template &&
  one.revision === other.revision &&
  one.fixture === other.fixture;

/** Whether a render is of exactly the alternative and the message it was asked for. */
export const isRenderOf = (
  render: DesignRender,
  choice: Pick<DesignChoice, "digest">,
  basis: DesignBasis,
): boolean =>
  !render.ok ||
  (render.digest === choice.digest &&
    render.revision === basis.revision &&
    render.fixture === basis.fixture);

/** What is known of one alternative as it would look. */
export type Look =
  | { readonly status: "waiting" }
  | { readonly status: "shown"; readonly html: string }
  | { readonly status: "failed"; readonly reason: string };

export type Choices =
  | { readonly status: "looking" }
  | { readonly status: "ready"; readonly choices: ReadonlyArray<DesignChoice> }
  | { readonly status: "failed"; readonly reason: string };

const LOOKING: Choices = { status: "looking" };
const WAITING: Look = { status: "waiting" };
const NO_CHOICES: ReadonlyArray<DesignChoice> = [];
const NO_LOOKS: ReadonlyMap<string, Look> = new Map();

/** One asking for alternatives. Each is its own object, so an answer is known by what it answers. */
interface Question {
  readonly attempt: number;
  readonly request: DesignRequest;
}
interface Answer {
  readonly question: Question;
  readonly list: Choices;
}
interface Seen {
  readonly question: Question;
  readonly looks: ReadonlyMap<string, Look>;
}
interface Refused {
  readonly question: Question | null;
  readonly reason: string;
}

/** What an alternative is known by: its name can outlive its content. */
const keyOf = ({ id, version, digest }: DesignChoice): string => `${id} ${version} ${digest}`;

const requestOf = (
  { template, revision, fixture }: DesignBasis,
  { style, artwork, density }: DesignSettings,
): DesignRequest => ({
  template,
  revision,
  fixture,
  keep: { style, artwork },
  ...(density === undefined ? {} : { density }),
});

const failedList = (cause: unknown): DesignList => ({
  ok: false,
  kind: "refused",
  reason: reasonOf(cause, "Other designs could not be made just now."),
});

const choicesOf = (list: DesignList): Choices =>
  list.ok
    ? { status: "ready", choices: list.choices.slice(0, MOST) }
    : { status: "failed", reason: list.reason };

/** The open message as alternatives can be asked for; null while there is none to lay out. */
const useBasis = (): DesignBasis | null =>
  useEditorStore(
    useShallow((state) =>
      state.doc?.channel !== "email" ||
      state.doc.message === undefined ||
      state.doc.fixture === null
        ? null
        : {
            template: state.doc.message.template,
            revision: state.doc.message.trace.revision,
            fixture: state.doc.fixture,
          },
    ),
  );

const holdsArtwork = (blocks: ReadonlyArray<MessageBlock>): boolean =>
  blocks.some(
    ({ section, role, children }) =>
      (section !== undefined && role === "artwork") || holdsArtwork(children),
  );

/** `all` is whether the alternatives beside the chosen one are on screen too. */
export const useExplore = (api: AsyncDesignsApi, all: boolean) => {
  const store = useEditorStoreApi();
  const now = useBasis();
  const [basis, setBasis] = useState(now);
  // A picture the message already has is somebody's choice, so it stays until they say otherwise.
  const [settings, setSettings] = useState<DesignSettings>(() => ({
    style: true,
    artwork: holdsArtwork(store.getState().messageBlocks?.roots ?? []),
  }));
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  const [seen, setSeen] = useState<Seen | null>(null);
  const [asking, setAsking] = useState<AbortController | null>(null);
  const [refused, setRefused] = useState<Refused | null>(null);
  const [applying, setApplying] = useState(false);

  const question = useMemo<Question | null>(
    () => (basis === null ? null : { attempt, request: requestOf(basis, settings) }),
    [attempt, basis, settings],
  );
  /** An answer to any question before this one is about settings that are gone. */
  const latest = useRef(question);
  useEffect(() => {
    latest.current = question;
    if (question === null) return;
    void api
      .list(question.request)
      .catch(failedList)
      .then((given) => {
        if (latest.current !== question) return;
        // Designs asked for in words can be there first, and have the others beside them.
        setAnswer((held) =>
          held?.question === question ? held : { question, list: choicesOf(given) },
        );
      });
    return () => {
      latest.current = null;
    };
  }, [api, question]);
  const request = question?.request ?? null;
  const list = answer !== null && answer.question === question ? answer.list : LOOKING;
  const looks = seen !== null && seen.question === question ? seen.looks : NO_LOOKS;
  const problem = refused !== null && refused.question === question ? refused.reason : null;

  const choices = list.status === "ready" ? list.choices : NO_CHOICES;
  const chosen = choices.find(({ id }) => id === wanted) ?? choices[0];

  // The chosen one first, and then those whose picture is on screen, one at a time.
  const due = useMemo(() => {
    const inView = all ? choices : [];
    return [...(chosen === undefined ? [] : [chosen]), ...inView].find(
      (choice) => !looks.has(keyOf(choice)),
    );
  }, [all, choices, chosen, looks]);
  const dueKey = due === undefined ? null : keyOf(due);
  const latestDue = useRef(due);
  useEffect(() => {
    latestDue.current = due;
  });
  useEffect(() => {
    const choice = latestDue.current;
    if (dueKey === null || choice === undefined || question === null) return;
    const controller = new AbortController();
    const { id, version, digest } = choice;
    void api
      .render(
        { ...question.request, choice: { id, version, digest } },
        { signal: controller.signal },
      )
      .catch((cause: unknown): DesignRender => ({
        ok: false,
        kind: "refused",
        reason: reasonOf(cause, "This design could not be shown."),
      }))
      .then((render) => {
        if (controller.signal.aborted) return;
        const look: Look = !isRenderOf(render, choice, question.request)
          ? { status: "failed", reason: "This design was made for the message as it was before." }
          : render.ok
            ? { status: "shown", html: render.email.html }
            : { status: "failed", reason: render.reason };
        setSeen((held) => ({
          question,
          looks: new Map(held?.question === question ? held.looks : NO_LOOKS).set(dueKey, look),
        }));
      });
    return () => controller.abort();
  }, [api, dueKey, question]);

  const stale = basis !== null && now !== null && !sameBasis(basis, now);
  const cancel = useCallback(() => {
    asking?.abort();
    setAsking(null);
  }, [asking]);
  const refresh = useCallback(() => {
    cancel();
    setBasis(now);
    setAttempt((count) => count + 1);
  }, [cancel, now]);

  // Leaving the surface takes back what was asked for.
  const ending = useRef(asking);
  useEffect(() => {
    ending.current = asking;
  }, [asking]);
  useEffect(() => () => ending.current?.abort(), []);

  const ask = useCallback(
    (direction: string) => {
      const { refine } = api;
      if (refine === undefined || question === null) return;
      const controller = new AbortController();
      setAsking(controller);
      setRefused(null);
      void refine
        .run(
          { ...question.request, direction, ...(chosen === undefined ? {} : { from: chosen.id }) },
          { signal: controller.signal },
        )
        .catch(failedList)
        .then((given) => {
          if (controller.signal.aborted || question !== latest.current) return;
          setAsking(null);
          if (!given.ok) return setRefused({ question, reason: given.reason });
          setAnswer({ question, list: choicesOf(given) });
          setWanted(given.choices[0]?.id ?? null);
        });
    },
    [api, question, chosen],
  );

  const change = useCallback(
    (next: Partial<DesignSettings>) => {
      cancel();
      setBasis(now);
      setSettings((held) => ({ ...held, ...next }));
    },
    [cancel, now],
  );

  const look = chosen === undefined ? WAITING : (looks.get(keyOf(chosen)) ?? WAITING);
  const ready = look.status === "shown" && !stale && !applying && asking === null;
  const apply = async (): Promise<boolean> => {
    if (!ready || chosen === undefined || request === null) return false;
    const { id, version, digest } = chosen;
    setApplying(true);
    setRefused(null);
    const result = await store
      .getState()
      .actions.applyDesign({ ...request, choice: { id, version, digest } });
    setApplying(false);
    if (result.ok) return true;
    setRefused({
      question,
      reason: result.diagnostics[0]?.message ?? "This design could not be applied.",
    });
    return false;
  };

  return {
    settings,
    change,
    list,
    choices,
    chosen,
    choose: setWanted,
    look,
    lookOf: (choice: DesignChoice): Look => looks.get(keyOf(choice)) ?? WAITING,
    /** The message is no longer the one these are for. */
    stale,
    refresh,
    problem,
    asking: asking !== null,
    ask,
    cancel,
    ready,
    applying,
    apply,
  };
};

export type Explore = ReturnType<typeof useExplore>;
