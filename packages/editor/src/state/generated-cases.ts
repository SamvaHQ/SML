import type { AsyncFixtureApi } from "@samva/editor/host";

import type { EditorState, EditorStore } from "./store";

// The inputs a host makes from the examples of an HTML message. They are asked for once the message
// has settled, so typing never waits for them, and the list on show stays until its successor is
// here. What is on show is the host's to say, like any example.

/** How long the message has to stand still before its cases are asked for again. */
const SETTLED_MS = 600;

export interface CaseList {
  /** Follow the document: a new revision has other cases, or none. */
  readonly follow: (state: EditorState, previous: EditorState) => void;
  readonly dispose: () => void;
}

export const createCaseList = (
  cases: NonNullable<AsyncFixtureApi["cases"]>,
  store: EditorStore,
): CaseList => {
  let request = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const ask = (): void => {
    request += 1;
    const asked = request;
    void cases().then(
      ({ rev, cases: generatedCases }) => {
        // An answer about another revision is followed by that revision, which asks again.
        if (asked === request && store.getState().doc?.rev === rev)
          store.setState({ generatedCases });
      },
      // Without an answer the author keeps the examples and what was listed before.
      () => {},
    );
  };

  return {
    follow: ({ doc }, { doc: before }) => {
      if (doc === null || doc === before) return;
      if (before !== null && doc.rev === before.rev) return;
      clearTimeout(timer);
      timer = setTimeout(ask, before === null ? 0 : SETTLED_MS);
      const gone = before?.generated;
      // The example a case was made from changed, or the case with it: the host shows the example.
      const note =
        gone !== undefined && doc.generated === undefined && doc.fixture === gone.example
          ? `“${gone.label}” is not a change of ${gone.example} any more, so ${gone.example} is shown.`
          : null;
      if (note !== store.getState().caseNote) store.setState({ caseNote: note });
    },
    dispose: () => {
      request += 1;
      clearTimeout(timer);
    },
  };
};
