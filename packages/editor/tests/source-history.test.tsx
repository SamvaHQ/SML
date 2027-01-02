/**
 * @vitest-environment happy-dom
 * @jsxImportSource react
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";

import { EditorRoot, EditorTopBar, EditorWorkspace } from "../src/shell";
import { useEditorStore } from "../src/state/context";
import { EditorProvider } from "../src/state/provider";
import { stubFrame } from "./frame";
import { emitChange, mockEditor } from "./mock-host";

beforeEach(() => stubFrame(1440));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Probe() {
  const doc = useEditorStore((state) => state.doc);
  const actions = useEditorStore((state) => state.actions);
  return (
    <>
      <output data-testid="source">{doc?.origin.authoredSource}</output>
      <button
        data-testid="probe.edit"
        type="button"
        onClick={() => {
          if (doc !== null)
            actions.applySourceEdit({
              revision: doc.rev,
              source: doc.origin.authoredSource,
              edits: [{ start: 0, end: 0, before: "", after: "<!-- Visual edit -->\n" }],
            });
        }}
      >
        Edit source
      </button>
      <button
        data-testid="probe.design-edit"
        type="button"
        onClick={() => {
          if (doc !== null)
            actions.applySourceEdit({
              revision: doc.rev,
              source: doc.origin.authoredSource,
              edits: [{ start: 0, end: 0, before: "", after: "<!-- Design edit -->\n" }],
              design: { label: "Design edit" },
            });
        }}
      >
        Design edit
      </button>
      <button
        data-testid="probe.stale"
        type="button"
        onClick={() => {
          if (doc !== null)
            actions.applySourceEdit({
              revision: "stale",
              source: doc.origin.authoredSource,
              edits: [],
            });
        }}
      >
        Stale edit
      </button>
      <button
        data-testid="probe.flush"
        type="button"
        onClick={() => {
          void actions.flushSaves();
        }}
      >
        Flush
      </button>
    </>
  );
}

describe("source history persistence boundary", () => {
  it("undoes and redoes authored source through the real host writer", async () => {
    const editor = await mockEditor();
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <EditorTopBar />
          <Probe />
          <EditorWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    await waitFor(() => expect(view.getByTestId("source").textContent).toContain("<h1>"));
    const original = view.getByTestId("source").textContent!;
    fireEvent.click(view.getByTestId("probe.edit"));
    fireEvent.click(view.getByTestId("probe.flush"));
    await waitFor(() =>
      expect(view.getByTestId("source").textContent).toBe(`<!-- Visual edit -->\n${original}`),
    );
    fireEvent.click(view.getByTestId("topbar.undo"));
    fireEvent.click(view.getByTestId("probe.flush"));
    await waitFor(() => expect(view.getByTestId("source").textContent).toBe(original));
    fireEvent.click(view.getByTestId("topbar.redo"));
    fireEvent.click(view.getByTestId("probe.flush"));
    await waitFor(() =>
      expect(view.getByTestId("source").textContent).toBe(`<!-- Visual edit -->\n${original}`),
    );
  });
  it("undoes and redoes a staged Design edit from the same controls", async () => {
    const editor = await mockEditor();
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <EditorTopBar />
          <Probe />
          <EditorWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    await waitFor(() => expect(view.getByTestId("source").textContent).toContain("<h1>"));
    const original = view.getByTestId("source").textContent!;
    expect(view.getByTestId("topbar.undo").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(view.getByTestId("probe.design-edit"));
    fireEvent.click(view.getByTestId("probe.flush"));
    await waitFor(() =>
      expect(view.getByTestId("topbar.undo").getAttribute("aria-disabled")).not.toBe("true"),
    );
    fireEvent.click(view.getByTestId("topbar.undo"));
    fireEvent.click(view.getByTestId("probe.flush"));
    await waitFor(() => expect(view.getByTestId("source").textContent).toBe(original));
    expect(view.getByTestId("topbar.redo").getAttribute("aria-disabled")).not.toBe("true");
  });
  it("rejects stale revisions and preserves foreign edits when undo conflicts", async () => {
    const editor = await mockEditor();
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <EditorTopBar />
          <Probe />
          <EditorWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    await waitFor(() => expect(view.getByTestId("source").textContent).toContain("<h1>"));
    fireEvent.click(view.getByTestId("probe.stale"));
    expect(view.getByTestId("editor.notice").textContent).toContain("stale");
    fireEvent.click(view.getByTestId("probe.edit"));
    fireEvent.click(view.getByTestId("probe.flush"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const foreign = `<!-- Agent change -->\n${view.getByTestId("source").textContent!}`;
    await act(() => emitChange(editor, { origin: "agent", authoredSource: foreign }));
    fireEvent.click(view.getByTestId("topbar.undo"));
    expect(view.getByTestId("source").textContent).toBe(foreign);
    expect(view.getByTestId("editor.notice").textContent).toContain("History conflicts");
  });
});
