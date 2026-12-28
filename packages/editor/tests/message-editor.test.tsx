/**
 * @vitest-environment happy-dom
 * @jsxImportSource react
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";

import { EditorShell } from "../src/chrome/shell";
import { useEditorStoreApi } from "../src/state/context";
import { EditorProvider } from "../src/state/provider";
import type { EditorStore } from "../src/state/store";
import { stubFrame } from "./frame";
import { BUTTON, FRAME, htmlProjectEditor, PARCEL, USUAL } from "./html-host";

beforeEach(() => stubFrame(1440));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const mounted = async (options?: Parameters<typeof htmlProjectEditor>[0]) => {
  const editor = await htmlProjectEditor(options);
  let store: EditorStore | undefined;
  const Probe = () => {
    store = useEditorStoreApi();
    return null;
  };
  const view = render(
    <EditorProvider host={editor.host}>
      <Probe />
      <EditorShell />
    </EditorProvider>,
  );
  await waitFor(() => expect(store?.getState().messageOutline).not.toBeNull());
  const state = () => store!.getState();
  const select = (label: string, nth = 0) => {
    const found = [...state().messageOutline!.index.values()].filter(
      ({ node }) => node.label === label,
    )[nth];
    act(() => state().actions.select(found!.node.instancePath));
  };
  const input = (nth = 0) =>
    view.getAllByTestId("message-value.input")[nth] as HTMLInputElement | HTMLTextAreaElement;
  const type = (text: string, nth = 0) => fireEvent.change(input(nth), { target: { value: text } });
  const save = async () => {
    await waitFor(() =>
      expect((view.getByTestId("message-value.save") as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(view.getByTestId("message-value.save"));
  };
  return { editor, view, state, select, input, type, save };
};

const has = (state: { render: { html: string } | null }, text: string): boolean =>
  state.render?.html.includes(text) === true;

describe("editing an HTML message where it is written", () => {
  it("changes one label in the message, and leaves its component and every other file alone", async () => {
    const { editor, view, state, select, input, type, save } = await mounted();
    const before = { ...editor.files };
    select("Open parcel");
    type("See parcel");
    await waitFor(() =>
      expect(view.getByTestId("message-value.reach").textContent).toBe("Changes Parcel email."),
    );
    await save();
    await waitFor(() => expect(has(state(), "See parcel")).toBe(true));
    expect(editor.files).toEqual({
      ...before,
      [PARCEL]: before[PARCEL]!.replace("Open parcel", "See parcel"),
    });
    expect(input().value).toBe("See parcel");
    // The button that was pressed leaves with the draft; the text it was about keeps the keyboard.
    expect(document.activeElement).toBe(input());
    expect(view.getByTestId("editor.notice").textContent).toBe(
      `Saved ${PARCEL}. 1 message changed.`,
    );
  });

  it("says a shared file's reach before saving and undoes it from the same button", async () => {
    const { editor, view, state, select, type, save } = await mounted();
    const before = editor.files[FRAME];
    select("Reply to this email.");
    expect(view.getByTestId("message-value.scope").textContent).toBe(
      "Shared by 2 messages: Parcel email and Notice email.",
    );
    type("Write to us.");
    await waitFor(() =>
      expect(view.getByTestId("message-value.reach").textContent).toBe(
        "Changes 2 messages: Parcel email, Notice email.",
      ),
    );
    await save();
    await waitFor(() => expect(has(state(), "Write to us.")).toBe(true));
    const undo = view.getByTestId("topbar.undo");
    await waitFor(() => expect(undo.getAttribute("aria-label")).toContain(FRAME));
    await waitFor(() => expect((undo as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(undo);
    await waitFor(() => expect(has(state(), "Reply to this email.")).toBe(true));
    expect(editor.files[FRAME]).toBe(before);
  });

  it("changes only the example for a value the app sends, in the row that was picked", async () => {
    const { editor, view, state, select, type, save } = await mounted();
    select("Strap", 1);
    expect(view.getAllByTestId("message-value.scope")[0]!.textContent).toContain(
      "This changes the example.",
    );
    type("Belt");
    await save();
    await waitFor(() => expect(has(state(), "Belt")).toBe(true));
    expect(editor.applied.map(({ file }) => file)).toEqual([USUAL]);
    const { items } = JSON.parse(editor.files[USUAL]!).order;
    expect(items.map((item: { name: string }) => item.name)).toEqual(["Strap", "Belt"]);
  });

  it("keeps the picked row by its key when the rows change places", async () => {
    const { editor, state, select } = await mounted();
    select("Strap", 1);
    const example = JSON.parse(editor.files[USUAL]!);
    example.order.items.reverse();
    await act(() => editor.change(USUAL, `${JSON.stringify(example, null, 2)}\n`));
    const { selection, outline } = state();
    if (selection.kind !== "element") expect.unreachable("the row stays selected");
    const row = outline!.index.get(selection.instancePath)!;
    expect(row.row?.key).toBe('["large"]');
    expect(state().render!.html.slice(row.start, row.end)).toContain("$9.00");
  });

  it("lets go of a picked row that is gone", async () => {
    const { editor, state, select } = await mounted();
    select("Strap", 1);
    const example = JSON.parse(editor.files[USUAL]!);
    example.order.items.pop();
    await act(() => editor.change(USUAL, `${JSON.stringify(example, null, 2)}\n`));
    expect(state().selection.kind).toBe("document");
  });

  it("keeps typed words through a change somewhere else, and says when that change was to them", async () => {
    const { editor, view, select, input, type, save, state } = await mounted();
    select("Open parcel");
    type("See parcel");
    await act(() =>
      editor.change(FRAME, editor.files[FRAME]!.replace("Reply to this", "Answer this")),
    );
    expect(input().value).toBe("See parcel");
    expect(view.queryByTestId("message-value.moved")).toBeNull();

    await act(() =>
      editor.change(PARCEL, editor.files[PARCEL]!.replace("Open parcel", "Track parcel")),
    );
    await waitFor(() =>
      expect(view.getByTestId("message-value.moved").textContent).toContain("“Track parcel”"),
    );
    expect(view.queryByTestId("message-value.save")).toBeNull();
    fireEvent.click(view.getByTestId("message-value.keep"));
    await save();
    await waitFor(() => expect(has(state(), "See parcel")).toBe(true));
    expect(editor.files[FRAME]).toContain("Answer this");
  });

  it("refuses an undo over a newer change and keeps that change", async () => {
    const { editor, view, state, select, type, save } = await mounted();
    select("Open parcel");
    type("See parcel");
    await save();
    await waitFor(() => expect(has(state(), "See parcel")).toBe(true));
    const newer = editor.files[PARCEL]!.replace("Your parcel is ready", "It is here");
    await act(() => editor.change(PARCEL, newer));
    const undo = view.getByTestId("topbar.undo") as HTMLButtonElement;
    await waitFor(() => expect(undo.disabled).toBe(false));
    fireEvent.click(undo);
    await waitFor(() =>
      expect(view.getByTestId("editor.notice").textContent).toContain("Your newer change is kept."),
    );
    expect(editor.files[PARCEL]).toBe(newer);
    expect(within(view.container).getByRole("alert").textContent).toContain("newer change");
  });

  it("shows the last good message while a shared file is broken, and recovers when it is fixed", async () => {
    const { editor, view, state, select, input } = await mounted();
    const good = editor.files[BUTTON]!;
    select("Open parcel");
    await act(() => editor.change(BUTTON, '<p><a data-bind-href="props.href"></a></p>\n'));
    expect(state().doc?.preview.status).toBe("stale");
    expect(has(state(), "Open parcel")).toBe(true);
    expect(view.getByTestId("message-inspector.blocked").textContent).toContain(
      "The preview is behind the files.",
    );
    expect(input().disabled).toBe(true);
    await act(() => editor.change(BUTTON, good));
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(state().doc?.preview.status).toBe("current");
  });

  it("compares with the message as it was opened, under a list of what changed", async () => {
    const { view, state, select, type, save } = await mounted();
    const opened = state().render!.html;
    expect(view.queryByTestId("preview-bar.compare")).toBeNull();
    select("Open parcel");
    type("See parcel");
    await save();
    await waitFor(() => expect(state().earlierMessages).toHaveLength(1));
    act(() => state().actions.compareWith(state().earlierMessages[0]!.revision));
    await waitFor(() => expect(view.getByTestId("compare.changes").textContent).toContain("Link"));
    const before = state().comparison?.result?.before;
    expect(before !== null && before !== undefined && "html" in before && before.html).toBe(opened);
    fireEvent.click(view.getByTestId("compare.close"));
    expect(state().comparison).toBeNull();
  });

  it("edits only through the source when the host has no project", async () => {
    const { view, state, select } = await mounted({ project: false });
    select("Open parcel");
    expect(state().projectHistory).toBeNull();
    expect(view.queryByTestId("message-value.save")).toBeNull();
  });
});

describe("a closed rail", () => {
  it("opens with the keyboard inside it and gives focus back when it closes", async () => {
    stubFrame(390);
    const { view, state } = await mounted();
    await waitFor(() => expect(state().layoutMode).toBe("narrow"));
    const open = view.getByTestId("shell.show-left");
    open.focus();
    fireEvent.click(open);
    await waitFor(() =>
      expect(document.activeElement?.closest('[data-editor-rail="left"]')).not.toBeNull(),
    );
    fireEvent.click(view.getByTestId("left-rail.collapse"));
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("data-testid")).toBe("shell.show-left"),
    );
  });
});
