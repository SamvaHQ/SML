/**
 * @vitest-environment happy-dom
 * @jsxImportSource react
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";

import { earlierName } from "../src/chrome/compare-pane";
import { EditorShell } from "../src/chrome/shell";
import { useEditorStoreApi } from "../src/state/context";
import { EditorProvider } from "../src/state/provider";
import type { EditorStore } from "../src/state/store";
import { stubFrame } from "./frame";
import { BUTTON, FRAME, htmlProjectEditor, MARK, PARCEL, USUAL } from "./html-host";

// The host compiles the project for real, which a busy machine does not finish within a second.
configure({ asyncUtilTimeout: 10_000 });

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
  const shell = (host: typeof editor.host) => (
    <EditorProvider host={host}>
      <Probe />
      <EditorShell />
    </EditorProvider>
  );
  const view = render(shell(editor.host));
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
  /** Open another document in the same editor, as following a link in the project does. */
  const open = async (host: typeof editor.host) => {
    const before = store;
    view.rerender(shell(host));
    await waitFor(() => {
      expect(store).not.toBe(before);
      expect(state().messageOutline).not.toBeNull();
    });
  };
  return { editor, view, state, select, input, type, save, open };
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
    await waitFor(() =>
      expect(view.getByTestId("editor.notice").textContent).toBe(
        `Saved ${PARCEL}. 1 message changed.`,
      ),
    );
  });

  it("says what a sender has to change, and still saves the edit", async () => {
    const { editor, view, state, select, type, save } = await mounted();
    const warning = "`order.note` is now required.";
    editor.rules.warns = (text) => (text.includes("See parcel") ? warning : undefined);
    select("Open parcel");
    type("Show parcel");
    await waitFor(() => expect(view.getByTestId("message-value.reach")).toBeTruthy());
    expect(view.queryByTestId("message-value.warning")).toBeNull();
    type("See parcel");
    await waitFor(() =>
      expect(view.getByTestId("message-value.warning").textContent).toBe(
        "order.note is now required.",
      ),
    );
    await save();
    await waitFor(() => expect(has(state(), "See parcel")).toBe(true));
    await waitFor(() =>
      expect(view.getByTestId("editor.notice").textContent).toBe(
        `Saved ${PARCEL}. 1 message changed. It needs more from its sender now.`,
      ),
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

  it("asks before using a draft at the same position in a changed unkeyed list", async () => {
    const { editor, view, select, input, type, save } = await mounted();
    await act(() =>
      editor.change(PARCEL, editor.files[PARCEL]!.replace(' data-key="item.id"', "")),
    );
    select("Strap", 0);
    type("Belt");
    const example = JSON.parse(editor.files[USUAL]!);
    // Both names are Strap, but a different item now occupies the first row.
    example.order.items.reverse();
    await act(() => editor.change(USUAL, JSON.stringify(example, null, 2)));
    select("Strap", 0);
    expect(input().value).toBe("Belt");
    expect(view.queryByTestId("message-value.save")).toBeNull();
    expect(view.getByTestId("message-value.moved").textContent).toContain("row");
    const copy = view.getByTestId("message-inspector.copy-request") as HTMLButtonElement;
    expect(copy.disabled).toBe(true);
    type("New belt");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(editor.applied).toHaveLength(0);
    fireEvent.click(view.getByTestId("message-value.keep"));
    expect(copy.disabled).toBe(false);
    await save();
    await waitFor(() =>
      expect(JSON.parse(editor.files[USUAL]!).order.items[0]).toMatchObject({
        id: "large",
        name: "New belt",
      }),
    );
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

  it("shows what the file holds again once a saved change is undone", async () => {
    const { view, state, select, input, type, save } = await mounted();
    select("Open parcel");
    type("See parcel");
    await save();
    await waitFor(() => expect(has(state(), "See parcel")).toBe(true));
    const undo = view.getByTestId("topbar.undo") as HTMLButtonElement;
    await waitFor(() => expect(undo.disabled).toBe(false));
    fireEvent.click(undo);
    await waitFor(() => expect(has(state(), "Open parcel")).toBe(true));
    expect(input().value).toBe("Open parcel");
    expect(state().valueDrafts.size).toBe(0);
  });

  it("leaves typed words with the words they replace, whatever moves around them", async () => {
    const { editor, view, state, select, input, type, save } = await mounted();
    select("Open parcel");
    type("See parcel");
    // A paragraph above that starts the same way takes the place this one had.
    await act(() =>
      editor.change(
        PARCEL,
        editor.files[PARCEL]!.replace("<primary-button", "<p>Open late</p>\n  <primary-button"),
      ),
    );
    select("Open late");
    expect(input().value).toBe("Open late");
    expect(view.queryByTestId("message-value.moved")).toBeNull();
    select("Open parcel");
    expect(input().value).toBe("See parcel");
    await save();
    await waitFor(() => expect(has(state(), "See parcel")).toBe(true));
    expect(has(state(), "Open late")).toBe(true);
  });

  describe("when one change puts paragraphs on both sides of typed words", () => {
    /** The button with a paragraph above and below it, as one change of the file. */
    const around = (source: string, button = "Open parcel") =>
      source
        .replace("<primary-button", "<p>Parcel details</p>\n  <primary-button")
        .replace(
          "Open parcel</primary-button>",
          `${button}</primary-button>\n  <p>Keep this receipt</p>`,
        );

    it("keeps them with the button, saves only them, and undoes only them", async () => {
      const { editor, view, state, select, input, type, save } = await mounted();
      select("Open parcel");
      type("See parcel");
      const next = around(editor.files[PARCEL]!);
      await act(() => editor.change(PARCEL, next));
      for (const label of ["Parcel details", "Keep this receipt"]) {
        select(label);
        expect(input().value).toBe(label);
        expect(view.queryByTestId("message-value.save")).toBeNull();
        expect(view.queryByTestId("message-value.moved")).toBeNull();
      }
      select("Open parcel");
      expect(input().value).toBe("See parcel");
      expect(view.queryByTestId("message-value.moved")).toBeNull();
      await save();
      await waitFor(() => expect(has(state(), "See parcel")).toBe(true));
      expect(editor.files[PARCEL]).toBe(next.replace("Open parcel", "See parcel"));
      const undo = view.getByTestId("topbar.undo") as HTMLButtonElement;
      await waitFor(() => expect(undo.disabled).toBe(false));
      fireEvent.click(undo);
      await waitFor(() => expect(has(state(), "Open parcel")).toBe(true));
      expect(editor.files[PARCEL]).toBe(next);
    });

    it("lets go of them when that change wrote the same words there", async () => {
      const { editor, state, select, input, type } = await mounted();
      select("Open parcel");
      type("See parcel");
      await act(() => editor.change(PARCEL, around(editor.files[PARCEL]!, "See parcel")));
      await waitFor(() => expect(has(state(), "See parcel")).toBe(true));
      expect(state().valueDrafts.size).toBe(0);
      select("See parcel");
      expect(input().value).toBe("See parcel");
    });

    it("says so when that change wrote other words there", async () => {
      const { editor, view, select, input, type } = await mounted();
      select("Open parcel");
      type("See parcel");
      await act(() => editor.change(PARCEL, around(editor.files[PARCEL]!, "Track parcel")));
      select("Track parcel");
      expect(input().value).toBe("See parcel");
      expect(view.getByTestId("message-value.moved").textContent).toContain(
        "This was changed to “Track parcel”",
      );
      expect(view.queryByTestId("message-value.save")).toBeNull();
    });

    it("asks before saving them where the words now stand twice", async () => {
      const { editor, view, state, select, input, type, save } = await mounted();
      select("Open parcel");
      type("See parcel");
      const button = '<primary-button href="https://example.com/p">Open parcel</primary-button>';
      const next = editor.files[PARCEL]!.replace(button, `<p>One</p>${button}<p>Two</p>${button}`);
      await act(() => editor.change(PARCEL, next));
      select("Open parcel", 1);
      expect(input().value).toBe("Open parcel");
      select("Open parcel", 0);
      expect(input().value).toBe("See parcel");
      expect(view.getByTestId("message-value.moved").textContent).toContain(
        "“Open parcel” is in more places now",
      );
      expect(view.queryByTestId("message-value.save")).toBeNull();
      expect(state().actions.unsaved()).toBe(true);
      type("See parcel now");
      expect(view.getByTestId("message-value.moved").textContent).toContain("in more places");
      expect(view.queryByTestId("message-value.save")).toBeNull();
      fireEvent.keyDown(input(), { key: "Enter" });
      expect(editor.files[PARCEL]).toBe(next);
      fireEvent.click(view.getByTestId("message-value.keep"));
      await save();
      await waitFor(() => expect(has(state(), "See parcel now")).toBe(true));
      expect(editor.files[PARCEL]).toBe(next.replace("Open parcel", "See parcel now"));
    });

    it("shows them on no other words while their own are gone", async () => {
      const { editor, view, state, select, input, type } = await mounted();
      const before = editor.files[PARCEL]!;
      select("Your parcel is ready");
      type("It is here");
      const without = before.replace("<h1>Your parcel is ready</h1>", "<h2>Another title</h2>");
      await act(() => editor.change(PARCEL, without));
      select("Another title");
      expect(input().value).toBe("Another title");
      expect(view.queryByTestId("message-value.moved")).toBeNull();
      expect(state().actions.unsaved()).toBe(true);
      await act(() => editor.change(PARCEL, before));
      select("Your parcel is ready");
      expect(input().value).toBe("It is here");
    });
  });

  it("keeps an example's words with that example and its row", async () => {
    const { editor, view, state, select, input, type } = await mounted();
    const example = JSON.parse(editor.files[USUAL]!);
    const other = USUAL.replace("usual", "other");
    await act(() => editor.change(other, JSON.stringify(example, null, 2)));
    select("Strap", 1);
    type("Belt");
    await act(async () => state().actions.viewFixture("other"));
    await waitFor(() => expect(state().doc?.fixture).toBe("other"));
    select("Strap", 1);
    expect(input().value).toBe("Strap");
    await act(async () => state().actions.viewFixture("usual"));
    await waitFor(() => expect(state().doc?.fixture).toBe("usual"));
    example.order.items.reverse();
    await act(() => editor.change(USUAL, JSON.stringify(example, null, 2)));
    select("Strap", 0);
    expect(input().value).toBe("Belt");
    expect(view.queryByTestId("message-value.moved")).toBeNull();
    select("Strap", 1);
    expect(input().value).toBe("Strap");
  });

  describe("lets go of typed words someone else has written", () => {
    const written = (editor: { files: Record<string, string> }, from: string, to: string) =>
      editor.files[PARCEL]!.replace(from, to);

    it("so nothing is asked about them, and the next change shows", async () => {
      const { editor, view, state, select, input, type } = await mounted();
      select("Your parcel is ready");
      type("It is here");
      select("Open parcel");
      type("See parcel");
      // Another part is on screen when the change comes.
      select("Strap", 1);
      await act(() => editor.change(PARCEL, written(editor, "Open parcel", "See parcel")));
      await waitFor(() => expect(state().valueDrafts.size).toBe(1));
      select("See parcel");
      expect(input().value).toBe("See parcel");
      await act(() => editor.change(PARCEL, written(editor, "See parcel", "Check parcel")));
      await waitFor(() => expect(input().value).toBe("Check parcel"));
      expect(view.queryByTestId("message-value.moved")).toBeNull();
      // Words for another place are still the author's.
      select("Your parcel is ready");
      expect(input().value).toBe("It is here");
    });

    it("when other words of the file changed at the same time", async () => {
      const { editor, state, select, type } = await mounted();
      select("Open parcel");
      type("See parcel");
      const both = written(editor, "Open parcel", "See parcel").replace("Your parcel is", "All is");
      await act(() => editor.change(PARCEL, both));
      await waitFor(() => expect(has(state(), "All is ready")).toBe(true));
      expect(state().actions.unsaved()).toBe(false);
    });

    it("but keeps them when the same words were written somewhere else", async () => {
      const { editor, state, select, input, type } = await mounted();
      select("Open parcel");
      type("See parcel");
      await act(() =>
        editor.change(
          PARCEL,
          written(editor, "<primary-button", "<p>See parcel</p>\n  <primary-button"),
        ),
      );
      await waitFor(() => expect(has(state(), "See parcel")).toBe(true));
      select("Open parcel");
      expect(input().value).toBe("See parcel");
      expect(state().actions.unsaved()).toBe(true);
    });

    it("but keeps them when two places only traded words", async () => {
      const { editor, state, select, type } = await mounted();
      select("Open parcel");
      type("Your parcel is ready");
      const traded = written(editor, "Your parcel is ready", "@")
        .replace("Open parcel", "Your parcel is ready")
        .replace("@", "Open parcel");
      await act(() => editor.change(PARCEL, traded));
      await waitFor(() => expect(state().doc?.origin.authoredSource).toBe(traded));
      expect(state().actions.unsaved()).toBe(true);
    });

    it("in the row they were typed for, wherever that row is now", async () => {
      const { editor, state, select, input, type } = await mounted();
      select("Strap", 1);
      type("Belt");
      const example = JSON.parse(editor.files[USUAL]!);
      const [small, large] = example.order.items;
      small.name = "Belt";
      await act(() => editor.change(USUAL, JSON.stringify(example, null, 2)));
      select("Strap");
      expect(input().value).toBe("Belt");
      expect(state().actions.unsaved()).toBe(true);
      large.name = "Belt";
      example.order.items.reverse();
      await act(() => editor.change(USUAL, JSON.stringify(example, null, 2)));
      await waitFor(() => expect(state().actions.unsaved()).toBe(false));
    });

    it("in an example that was not on screen, and in a shared file", async () => {
      const { editor, state } = await mounted();
      const { setValueDraft } = state().actions;
      const footer = editor.files[FRAME]!.replace("Reply to this", "Answer this");
      act(() => {
        setValueDraft(`${USUAL}|customer`, { base: "Mina", text: "Zoe" });
        setValueDraft(`file:${FRAME}`, { base: editor.files[FRAME]!, text: footer });
      });
      await act(() => editor.change(FRAME, footer));
      expect([...state().valueDrafts.keys()]).toEqual([`${USUAL}|customer`]);
      await act(() => editor.change(USUAL, editor.files[USUAL]!.replace("Mina", "Zoe")));
      expect(state().valueDrafts.size).toBe(0);
    });
  });

  it("asks before leaving words that are in no file", async () => {
    const { view, state, select, type } = await mounted();
    const go = vi.fn();
    act(() => state().actions.leave(go));
    expect(go).toHaveBeenCalledTimes(1);
    select("Open parcel");
    type("See parcel");
    act(() => state().actions.leave(go));
    const dialog = await view.findByTestId("editor.leave-dialog");
    expect(dialog.textContent).toContain("“See parcel”");
    fireEvent.click(view.getByTestId("editor.leave-dialog.stay"));
    await waitFor(() => expect(view.queryByTestId("editor.leave-dialog")).toBeNull());
    expect(go).toHaveBeenCalledTimes(1);
    act(() => state().actions.leave(go));
    fireEvent.click(await view.findByTestId("editor.leave-dialog.leave"));
    expect(go).toHaveBeenCalledTimes(2);
  });

  describe("with a picked image", () => {
    const OURS = new Uint8Array([137, 80, 78, 71, 7]);
    const THEIRS = new Uint8Array([137, 80, 78, 71, 8]);
    const picture = (content = OURS, name = "ours.png") =>
      new File([content.slice()], name, { type: "image/png" });
    /** A picture the browser reads only when it is told to. */
    const slowPicture = (content = OURS, name = "slow.png") => {
      const { promise, resolve, reject } = Promise.withResolvers<ArrayBuffer>();
      const file = picture(content, name);
      file.arrayBuffer = () => promise;
      return {
        file,
        read: () => act(async () => resolve(content.slice().buffer)),
        fail: () => act(async () => reject(new Error("gone"))),
      };
    };
    const started = async () => {
      const live = new Set<string>();
      let made = 0;
      vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
        made += 1;
        live.add(`blob:${made}`);
        return `blob:${made}`;
      });
      vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void live.delete(url));
      const project = await mounted({ image: true });
      const { view, select } = project;
      const pick = (file: File) =>
        fireEvent.change(view.getByTestId("message-value.file"), { target: { files: [file] } });
      const chosen = () => view.queryByAltText(/^New: /)?.getAttribute("alt") ?? null;
      const image = () => select("Fieldwork mark");
      const elsewhere = () => {
        select("Open parcel");
        expect(view.queryByTestId("message-value.file")).toBeNull();
      };
      image();
      return { ...project, live, pick, chosen, image, elsewhere };
    };
    /** Hold the next save of the project until it is let through. */
    const heldSave = ({ host }: Awaited<ReturnType<typeof htmlProjectEditor>>) => {
      if (host.project?.status !== "ready") return expect.unreachable();
      const { api } = host.project;
      const { apply } = api;
      const gate = Promise.withResolvers<void>();
      const spy = vi.spyOn(api, "apply").mockImplementation(async (edit, given) => {
        const result = await apply(edit, given);
        await gate.promise;
        return result;
      });
      return { asked: () => spy.mock.calls.length, land: () => act(async () => gate.resolve()) };
    };

    it("keeps it while another element is selected, and saves it afterwards", async () => {
      const { editor, view, live, pick, chosen, image, elsewhere, save } = await started();
      pick(picture());
      await waitFor(() => expect(chosen()).toBe("New: ours.png"));
      elsewhere();
      image();
      expect(chosen()).toBe("New: ours.png");
      expect(live.size).toBe(1);
      await save();
      await waitFor(() => expect(chosen()).toBeNull());
      expect(editor.images[MARK]).toEqual(OURS);
      expect(live.size).toBe(0);
      expect(document.activeElement).toBe(view.getByTestId("message-value.replace"));
    });

    it("lets go of it when the author cancels, and of its picture", async () => {
      const { editor, view, live, pick, chosen, image, elsewhere } = await started();
      const before = editor.images[MARK];
      pick(picture());
      await waitFor(() => expect(chosen()).not.toBeNull());
      elsewhere();
      image();
      fireEvent.click(view.getByTestId("message-value.cancel"));
      expect(chosen()).toBeNull();
      expect(live.size).toBe(0);
      expect(document.activeElement).toBe(view.getByTestId("message-value.replace"));
      expect(editor.images[MARK]).toEqual(before);
    });

    it("asks before leaving it from another element, and carries it into no other message", async () => {
      const { view, state, live, pick, chosen, image, elsewhere, type, open } = await started();
      pick(picture());
      await waitFor(() => expect(chosen()).not.toBeNull());
      elsewhere();
      expect(state().actions.unsaved()).toBe(true);
      type("See parcel");
      const go = vi.fn();
      act(() => state().actions.leave(go));
      const dialog = await view.findByTestId("editor.leave-dialog");
      expect(dialog.textContent).toContain("You have changes that are not saved.");
      expect(go).not.toHaveBeenCalled();
      fireEvent.click(view.getByTestId("editor.leave-dialog.leave"));
      expect(go).toHaveBeenCalledTimes(1);

      await open((await htmlProjectEditor({ image: true })).host);
      expect(live.size).toBe(0);
      expect(state().actions.unsaved()).toBe(false);
      image();
      expect(chosen()).toBeNull();
      view.getByTestId("message-value.replace");
    });

    it("asks about it once the image changed while another element was selected", async () => {
      const { editor, view, pick, chosen, image, elsewhere, save } = await started();
      pick(picture());
      await waitFor(() => expect(chosen()).not.toBeNull());
      elsewhere();
      await act(() => editor.change(MARK, THEIRS));
      image();
      expect(chosen()).not.toBeNull();
      view.getByTestId("message-value.moved");
      expect(view.queryByTestId("message-value.save")).toBeNull();
      fireEvent.click(view.getByTestId("message-value.keep"));
      expect(document.activeElement).toBe(view.getByTestId("message-value.cancel"));
      // The answer stands while the author looks at something else again.
      elsewhere();
      image();
      expect(view.queryByTestId("message-value.moved")).toBeNull();
      expect(editor.images[MARK]).toEqual(THEIRS);
      await save();
      await waitFor(() => expect(editor.images[MARK]).toEqual(OURS));
    });

    it("takes the one picked last, and none that was cancelled or left before it was read", async () => {
      const { editor, view, state, live, pick, chosen, image, elsewhere, save, open } =
        await started();
      const [slow, cancelled, left] = [slowPicture(THEIRS), slowPicture(), slowPicture()];
      pick(slow.file);
      // Leaving now would drop it, although the browser has not read it yet.
      elsewhere();
      expect(state().actions.unsaved()).toBe(true);
      image();
      pick(picture());
      await slow.read();
      expect(chosen()).toBe("New: ours.png");
      await save();
      await waitFor(() => expect(chosen()).toBeNull());
      expect(editor.images[MARK]).toEqual(OURS);

      pick(cancelled.file);
      fireEvent.click(view.getByTestId("message-value.cancel"));
      await cancelled.read();
      expect(chosen()).toBeNull();

      pick(left.file);
      await open((await htmlProjectEditor({ image: true })).host);
      await left.read();
      image();
      expect(chosen()).toBeNull();
      expect(live.size).toBe(0);
    });

    it("is read while another element is selected", async () => {
      const { editor, pick, image, elsewhere, save } = await started();
      const slow = slowPicture();
      pick(slow.file);
      elsewhere();
      await slow.read();
      image();
      await save();
      await waitFor(() => expect(editor.images[MARK]).toEqual(OURS));
    });

    it("says so when the browser cannot read it", async () => {
      const { view, live, pick, chosen } = await started();
      const slow = slowPicture();
      pick(slow.file);
      await slow.fail();
      expect(chosen()).toBeNull();
      expect(live.size).toBe(0);
      expect(view.getByTestId("editor.notice").textContent).toContain(
        "slow.png could not be read. Choose it again.",
      );
    });

    it("lets go of it when its save lands while another element is selected", async () => {
      const { editor, view, state, live, pick, chosen, image, elsewhere, save } = await started();
      const { asked, land } = heldSave(editor);
      pick(picture());
      await save();
      await waitFor(() => expect(asked()).toBe(1));
      await waitFor(() => expect(editor.images[MARK]).toEqual(OURS));
      elsewhere();
      image();
      // The image is the author's own by now, so there is nothing to ask.
      expect(chosen()).not.toBeNull();
      expect(view.queryByTestId("message-value.moved")).toBeNull();
      elsewhere();
      await land();
      await waitFor(() => expect(state().projectBusy).toBe(false));
      image();
      expect(chosen()).toBeNull();
      expect(live.size).toBe(0);
      expect(state().actions.unsaved()).toBe(false);
    });

    it("keeps it when its save is refused", async () => {
      const { editor, view, state, pick, chosen, image, elsewhere, save } = await started();
      if (editor.host.project?.status !== "ready") return expect.unreachable();
      vi.spyOn(editor.host.project.api, "apply").mockResolvedValue({
        ok: false,
        kind: "refused",
        diagnostics: [],
      });
      pick(picture());
      await save();
      await view.findByTestId("editor.notice");
      elsewhere();
      image();
      expect(chosen()).toBe("New: ours.png");
      expect(state().actions.unsaved()).toBe(true);
    });
  });

  it("takes back only the edit its undo button names", async () => {
    const { editor, view, state, select, type, save } = await mounted();
    select("Open parcel");
    type("See parcel");
    await save();
    await waitFor(() => expect(state().projectHistory?.undo).toBeDefined());
    editor.editElsewhere();
    act(() => state().actions.undo());
    await waitFor(() =>
      expect(view.getByTestId("editor.notice").textContent).toContain("Another edit was made"),
    );
    expect(editor.files[PARCEL]).toContain("See parcel");
    // The next step is in a message this one does not read, so there is none to offer here.
    await waitFor(() =>
      expect((view.getByTestId("topbar.undo") as HTMLButtonElement).disabled).toBe(true),
    );
  });

  it("waits with undo while typed source could not be written, and goes on after a retry", async () => {
    const { editor, view, state, select, type, save } = await mounted();
    select("Open parcel");
    type("See parcel");
    await save();
    await waitFor(() => expect(state().projectHistory?.undo).toBeDefined());
    editor.storage.available = false;
    const next = state().doc!.origin.authoredSource.replace("Your parcel", "The parcel");
    act(() => state().actions.replaceAuthoredSource(next));
    await waitFor(() => expect(state().storageError).toBe("The server is down."));
    const undo = view.getByTestId("topbar.undo") as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
    act(() => state().actions.undo());
    expect(state().projectBusy).toBe(false);
    editor.storage.available = true;
    fireEvent.click(view.getByTestId("storage.retry"));
    await waitFor(() => expect(editor.files[PARCEL]).toContain("The parcel"));
    await waitFor(() => expect(undo.disabled).toBe(false));
  });

  it("goes to a place in the source once", async () => {
    const { view, state, select } = await mounted();
    select("Open parcel");
    fireEvent.click(view.getAllByTestId("message-value.place")[0]!);
    const field = await waitFor(
      () => view.getByTestId("source-workspace.authored-html") as HTMLTextAreaElement,
    );
    expect(field.value.slice(field.selectionStart, field.selectionEnd)).toContain("Open parcel");
    expect(state().sourcePlace).toBeNull();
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
    const close = view.getByTestId("compare.close");
    close.focus();
    fireEvent.click(close);
    expect(state().comparison).toBeNull();
    expect(document.activeElement).toBe(view.getByTestId("preview-bar.compare"));
  });

  it("names the message it was opened with as that one after an undo and another edit", async () => {
    const { view, state, select, type, save } = await mounted();
    select("Open parcel");
    type("See parcel");
    await save();
    await waitFor(() => expect(has(state(), "See parcel")).toBe(true));
    const opened = state().earlierMessages;
    const undo = view.getByTestId("topbar.undo") as HTMLButtonElement;
    await waitFor(() => expect(undo.disabled).toBe(false));
    fireEvent.click(undo);
    await waitFor(() => expect(has(state(), "Open parcel")).toBe(true));
    type("Track parcel");
    await save();
    await waitFor(() => expect(state().earlierMessages).toHaveLength(2));
    const names = state().earlierMessages.map((_, index) =>
      earlierName(state().earlierMessages, index),
    );
    expect(names[0]).toBe("When you opened it");
    expect(names[1]).toMatch(/^As it was at /);
    expect(opened.every(({ opened: first }) => first)).toBe(true);
    act(() => state().actions.compareWith(state().earlierMessages[0]!.revision));
    await waitFor(() =>
      expect(view.getByTestId("compare").querySelector("h2")?.textContent).toBe(
        "What changed since you opened it",
      ),
    );
  });

  it("does not say nothing changed when the earlier message cannot show the example", async () => {
    const { editor, view, state } = await mounted();
    const rename = (file: string) => editor.files[file]!.replaceAll("number", "reference");
    editor.files[USUAL] = rename(USUAL);
    await act(() => editor.change(PARCEL, rename(PARCEL)));
    await waitFor(() => expect(state().earlierMessages).toHaveLength(1));
    act(() => state().actions.compareWith(state().earlierMessages[0]!.revision));
    const said = await waitFor(() => view.getByTestId("compare.unknown"));
    expect(said.textContent).toContain("what changed is not known");
    expect(view.getByTestId("compare").textContent).not.toMatch(/Nothing a reader sees/);
    expect(view.queryByTestId("compare.changes")).toBeNull();
  });

  for (const [frame, now, stale] of [
    ["beside it", "Now", "Last good preview"],
    ["one at a time", "Now", "Last good"],
  ] as const)
    it(`says a comparison waits for source that compiles, with the earlier message ${frame}`, async () => {
      const wide = frame === "beside it";
      const { editor, view, state, select, type, save } = await mounted();
      select("Open parcel");
      type("See parcel");
      await save();
      await waitFor(() => expect(state().earlierMessages).toHaveLength(1));
      act(() => state().actions.setLayoutMode(wide ? "wide" : "standard"));
      act(() => state().actions.compareWith(state().earlierMessages[0]!.revision));
      await waitFor(() => view.getByTestId("compare.changes"));
      const label = () =>
        wide
          ? [...view.getByTestId("compare").querySelectorAll("figcaption")].at(-1)?.textContent
          : view.getByTestId("compare.now").textContent;
      expect(label()).toBe(now);

      const good = editor.files[BUTTON]!;
      await act(() => editor.change(BUTTON, '<p><a data-bind-href="props.href"></a></p>\n'));
      const said = await waitFor(() => view.getByTestId("compare.unknown"));
      expect(said.textContent).toBe(
        "The source did not compile, so what changed is not known. Fix the error in Source to compare again.",
      );
      expect(label()).toBe(stale);

      await act(() => editor.change(BUTTON, good));
      await waitFor(() => view.getByTestId("compare.changes"));
      expect(label()).toBe(now);
      expect(view.queryByTestId("compare.unknown")).toBeNull();
    });

  describe("whose words are in a language file", () => {
    const EN = "locales/en.json";
    const HI = "locales/hi.json";
    const strings = (parcel: Record<string, string>, more: Record<string, unknown> = {}) =>
      `${JSON.stringify({ ...more, strings: { parcel } }, null, 2)}\n`;

    /** The parcel message with its title, button and subject in the project's default language. */
    const translated = async () => {
      const mount = await mounted();
      const { editor, state } = mount;
      editor.files[EN] = strings(
        { title: "It is ready", open: "Open it", for: "Ready for {{ customer }} now" },
        { default: true },
      );
      editor.files[HI] = strings({ title: "तैयार है", open: "खोलें", for: "{{ customer }}" });
      await act(() =>
        editor.change(
          PARCEL,
          editor.files[PARCEL]!.replace("Your parcel is ready", "{{ strings.parcel.title }}")
            .replace("Open parcel", "{{ strings.parcel.open }}")
            .replace("Thanks, {{ customer }}.", "{{ strings.parcel.for }}"),
        ),
      );
      await waitFor(() => expect(has(state(), "It is ready")).toBe(true));
      return mount;
    };

    it("changes the string in the file of the message's own language, and nothing else", async () => {
      const { editor, view, state, select, input, type, save } = await translated();
      const before = { ...editor.files };
      select("It is ready");
      expect(input().value).toBe("It is ready");
      type("Come and get it");
      await save();
      await waitFor(() => expect(has(state(), "Come and get it")).toBe(true));
      expect(editor.files).toEqual({
        ...before,
        [EN]: before[EN]!.replace("It is ready", "Come and get it"),
      });
      expect(view.queryByTestId("message-value.moved")).toBeNull();
    });

    it("edits each string in the language that supplied it, even across two fallbacks", async () => {
      const { editor, state, select, input, type, save } = await translated();
      const FR = "locales/fr.json";
      editor.files[FR] = strings({ title: "Disponible" }, { fallback: "en" });
      editor.files[EN] = strings({ title: "It is ready", open: "Open it" });
      await act(() =>
        editor.change(
          HI,
          strings({ for: "Ready for {{ customer }} now" }, { default: true, fallback: "fr" }),
        ),
      );
      await waitFor(() => expect(has(state(), "Disponible")).toBe(true));
      const before = { ...editor.files };
      select("Disponible");
      expect(input().value).toBe("Disponible");
      type("Prêt");
      expect([...state().valueDrafts.keys()]).toEqual([`${FR}|strings.parcel.title`]);
      select("Open it");
      type("View it");
      await save();
      await waitFor(() => expect(has(state(), "View it")).toBe(true));
      expect(editor.files).toEqual({ ...before, [EN]: before[EN]!.replace("Open it", "View it") });
      select("Disponible");
      expect(input().value).toBe("Prêt");
      await save();
      await waitFor(() => expect(has(state(), "Prêt")).toBe(true));
      expect(editor.files[FR]).toBe(before[FR]!.replace("Disponible", "Prêt"));
      expect(editor.files[HI]).toBe(before[HI]);
    });

    it("offers a string with a placeholder once, as the whole string", async () => {
      const { editor, state, view, select, input, type, save } = await translated();
      const { label } = [...state().messageOutline!.index.values()].find(({ node }) =>
        node.label.startsWith("Ready for"),
      )!.node;
      select(label);
      const shown = view
        .getAllByTestId("message-value.input")
        .map((item) => (item as HTMLInputElement).value);
      expect(shown).toEqual(["Ready for {{ customer }} now", "Mina"]);
      expect(input().value).toBe("Ready for {{ customer }} now");
      type("{{ customer }}, it is ready");
      await save();
      await waitFor(() => expect(has(state(), "Mina, it is ready")).toBe(true));
      expect(JSON.parse(editor.files[EN]!).strings.parcel.for).toBe("{{ customer }}, it is ready");
    });

    it("lets go of a draft someone else has written there, and of no other", async () => {
      const { editor, state, select, input, type } = await translated();
      select("It is ready");
      type("Come and get it");
      await act(() => editor.change(HI, editor.files[HI]!.replace("तैयार है", "Come and get it")));
      expect(state().actions.unsaved()).toBe(true);
      await act(() =>
        editor.change(EN, editor.files[EN]!.replace("It is ready", "Come and get it")),
      );
      await waitFor(() => expect(state().actions.unsaved()).toBe(false));
      expect(input().value).toBe("Come and get it");
    });
  });

  it("changes the words beside a placeholder in an attribute, inside its quotes", async () => {
    const { editor, state, select, input, type, save } = await mounted();
    await act(() =>
      editor.change(
        PARCEL,
        editor.files[PARCEL]!.replace(
          "<h1>Your parcel is ready</h1>",
          '<h1 title="Hi {{ customer }} friend">Your parcel is ready</h1>',
        ),
      ),
    );
    select("Your parcel is ready");
    const at = [0, 1, 2, 3].find((nth) => input(nth).value === "friend")!;
    type('"pal"', at);
    await save();
    await waitFor(() =>
      expect(editor.files[PARCEL]).toContain('<h1 title="Hi {{ customer }} &quot;pal&quot;">'),
    );
    await waitFor(() => expect(has(state(), "Hi Mina &quot;pal&quot;")).toBe(true));
  });

  it("keeps a no-break space in words that are edited, and folds only what HTML folds", async () => {
    const { editor, view, state, select, input, type, save } = await mounted();
    const address = "<p>Fieldwork,&nbsp;1 Example\n    Street, Portland</p>";
    await act(() =>
      editor.change(FRAME, editor.files[FRAME]!.replace("<p>Reply to this email.</p>", address)),
    );
    const { label } = [...state().messageOutline!.index.values()].find(({ node }) =>
      node.label.includes("Portland"),
    )!.node;
    select(label);
    expect(input().value).toBe("Fieldwork,\u00a01 Example Street, Portland");
    type(input().value.replace("Portland", "Salem"));
    await save();
    await waitFor(() => expect(has(state(), "Salem")).toBe(true));
    expect(editor.files[FRAME]).toContain("<p>Fieldwork,&nbsp;1 Example Street, Salem</p>");
    expect(view.queryByTestId("message-value.save")).toBeNull();
  });

  it("changes one word of a shared file whose lines end in CRLF, and no line ending", async () => {
    const { editor, view, state } = await mounted();
    const lines = [
      "<div>",
      "  <p>Fieldwork</p>",
      "</div>",
      "<slot></slot>",
      "<p>Reply to us.</p>",
      "",
    ];
    const source = lines.join("\r\n");
    await act(() => editor.change(FRAME, source));
    act(() => state().actions.openSource({ file: FRAME, start: 0, end: 0 }));
    const field = await waitFor(
      () => view.getByTestId("source-workspace.shared") as HTMLTextAreaElement,
    );
    fireEvent.change(field, {
      target: { value: source.replaceAll("\r\n", "\n").replace("Reply to", "Write to") },
    });
    const press = view.getByTestId("source-workspace.save") as HTMLButtonElement;
    await waitFor(() => expect(press.disabled).toBe(false));
    fireEvent.click(press);
    await waitFor(() => expect(has(state(), "Write to us.")).toBe(true));
    expect(editor.files[FRAME]).toBe(source.replace("Reply to", "Write to"));
    const [edit] = editor.applied;
    expect(edit && "replacements" in edit && edit.replacements).toEqual([
      expect.objectContaining({ before: "Reply", after: "Write" }),
    ]);
  });

  describe("through its markup", () => {
    const HEADING = "Your parcel is ready";
    const REPLY = "Reply to this email.";

    const opened = async (label: string) => {
      const mount = await mounted();
      const { editor, view, select } = mount;
      const writer = vi.spyOn(editor.host.writer, "save");
      select(label);
      /** Set one style of the part, as its toolbar of styles does. */
      const style = async (size: string) => {
        const field = (await view.findByTestId("design-properties.size")) as HTMLSelectElement;
        await waitFor(() => expect(field.disabled).toBe(false));
        fireEvent.change(field, { target: { value: size } });
      };
      const review = (html: string) => {
        fireEvent.change(view.getByTestId("source.insert"), { target: { value: html } });
        fireEvent.click(view.getByTestId("source.review-insert"));
      };
      const use = () => view.getByTestId("source.apply-structure") as HTMLButtonElement;
      return { ...mount, writer, style, review, use };
    };

    it("changes its own file by the project's edit, at the revision on screen", async () => {
      const { editor, state, style, writer } = await opened(HEADING);
      const before = { ...editor.files };
      const { rev } = state().doc!;
      await style("text-3xl");
      await waitFor(() =>
        expect(editor.files).toEqual({
          ...before,
          [PARCEL]: before[PARCEL]!.replace("<h1>", '<h1 class="text-3xl">'),
        }),
      );
      expect(editor.applied).toMatchObject([
        { template: "parcel-email", revision: rev, file: PARCEL },
      ]);
      expect(writer).not.toHaveBeenCalled();
    });

    it("changes a shared part, says who else reads it, and undoes it", async () => {
      const { editor, view, style, writer } = await opened(REPLY);
      const before = { ...editor.files };
      expect(view.getByTestId("source.partial-warning").textContent).toContain(
        "Shared by 2 messages: Parcel email and Notice email.",
      );
      await style("text-xs");
      await waitFor(() =>
        expect(editor.files).toEqual({
          ...before,
          [FRAME]: before[FRAME]!.replace(`<p>${REPLY}`, `<p class="text-xs">${REPLY}`),
        }),
      );
      await waitFor(() =>
        expect(view.getByTestId("editor.notice").textContent).toBe(
          `Saved ${FRAME}. No message reads differently.`,
        ),
      );
      const undo = view.getByTestId("topbar.undo") as HTMLButtonElement;
      await waitFor(() => expect(undo.disabled).toBe(false));
      fireEvent.click(undo);
      await waitFor(() => expect(editor.files).toEqual(before));
      expect(writer).not.toHaveBeenCalled();
    });

    it.each([
      ["its own file", HEADING],
      ["a shared part", REPLY],
    ])(
      "writes nothing the project refuses in %s, and takes the next choice",
      async (_name, label) => {
        const { editor, view, state, style } = await opened(label);
        const before = { ...editor.files };
        editor.rules.refuses = (text) =>
          text.includes("text-xs") ? "The words are too small to read." : undefined;
        await style("text-xs");
        await waitFor(() =>
          expect(view.getByTestId("source.edit-error").textContent).toBe(
            "The words are too small to read.",
          ),
        );
        expect(editor.files).toEqual(before);
        expect(state().doc!.origin.authoredSource).toBe(before[PARCEL]);
        await style("text-lg");
        await waitFor(() => expect(editor.files).not.toEqual(before));
        expect(view.queryByTestId("source.edit-error")).toBeNull();
      },
    );

    it("asks the project about a block before it offers to use it", async () => {
      const { editor, view, state, review, use } = await opened(REPLY);
      editor.rules.refuses = (text) => (text.includes("pale") ? "Too pale to read." : undefined);
      review("<b> pale</b>");
      expect(use().disabled).toBe(true);
      await waitFor(() =>
        expect(view.getByTestId("message-value.refusal").textContent).toBe("Too pale to read."),
      );
      expect(use().disabled).toBe(true);
      review("<b> Cheers</b>");
      await waitFor(() =>
        expect(view.getByTestId("message-value.reach").textContent).toBe(
          "Changes 2 messages: Parcel email, Notice email.",
        ),
      );
      expect(editor.applied).toEqual([]);
      fireEvent.click(use());
      await waitFor(() => expect(has(state(), "Cheers")).toBe(true));
      expect(editor.files[FRAME]).toContain(`${REPLY}<b> Cheers</b>`);
    });

    it("refuses a reviewed change once a file it was read with moved on", async () => {
      const { editor, view, review, use } = await opened(REPLY);
      review("<b> Cheers</b>");
      await waitFor(() => expect(use().disabled).toBe(false));
      // Nothing has told the editor yet.
      editor.files[USUAL] = editor.files[USUAL]!.replace('"Mina"', '"Mina Rao"');
      const before = { ...editor.files };
      fireEvent.click(use());
      await waitFor(() =>
        expect(view.getByTestId("source.edit-error").textContent).toContain("files changed"),
      );
      expect(editor.files).toEqual(before);
    });

    it("duplicates a block from the style toolbar by the project's edit", async () => {
      const { editor, view, state, writer } = await opened(HEADING);
      act(() => state().actions.setCanvasMode("design"));
      const duplicate = () => view.getByTestId("design-toolbar.duplicate") as HTMLButtonElement;
      editor.rules.refuses = () => "Once is enough.";
      fireEvent.click(await view.findByTestId("design-toolbar.duplicate"));
      await waitFor(() =>
        expect(view.getByTestId("editor.notice").textContent).toBe("Once is enough."),
      );
      expect(editor.files[PARCEL]!.split(HEADING)).toHaveLength(2);
      editor.rules.refuses = () => undefined;
      fireEvent.click(duplicate());
      await waitFor(() => expect(editor.files[PARCEL]!.split(HEADING)).toHaveLength(3));
      expect(writer).not.toHaveBeenCalled();
    });
  });

  describe("as its text is typed in a form", () => {
    const pale = (text: string) => (text.includes("pale") ? "Too pale to read." : undefined);

    const typing = async () => {
      const mount = await mounted();
      const { editor, state } = mount;
      const writer = vi.spyOn(editor.host.writer, "save");
      const shown = () => /<h1>(.*)<\/h1>/.exec(state().doc!.origin.authoredSource)![1]!;
      /** What a channel's form asks for as its field comes to hold `text`. */
      const typed = (text: string) =>
        act(() => {
          const { doc, actions } = state();
          const source = doc!.origin.authoredSource;
          const before = shown();
          const start = source.indexOf(`<h1>${before}`) + "<h1>".length;
          actions.applySourceEdit({
            revision: doc!.rev,
            source,
            edits: [{ start, end: start + before.length, before, after: text }],
            coalesceKey: "body-1",
          });
        });
      return { ...mount, writer, typed, shown };
    };

    it("loses no character while the project makes the edits before it", async () => {
      const { editor, state, typed, shown, writer } = await typing();
      const text = "Come and get your parcel";
      for (const length of Array.from(text, (_, at) => at + 1)) {
        typed(text.slice(0, length));
        expect(shown()).toBe(text.slice(0, length));
        // oxlint-disable-next-line no-await-in-loop -- a pause now and then, as in typing, lets a save start
        await act(() => new Promise((resolve) => setTimeout(resolve, length % 8 === 0 ? 320 : 5)));
      }
      await waitFor(() => expect(editor.files[PARCEL]).toContain(`<h1>${text}</h1>`));
      await waitFor(() => expect(state().pendingAuthoredSource).toBeNull());
      expect(shown()).toBe(text);
      expect(editor.typed.length).toBeGreaterThan(1);
      expect(editor.typed).toEqual(editor.applied);
      expect(writer).not.toHaveBeenCalled();
      expect(state().conflict).toBe(false);
    });

    it("keeps refused text on screen, unsaved, and saves it once it is mended", async () => {
      const { editor, view, state, typed, shown } = await typing();
      const before = editor.files[PARCEL];
      editor.rules.refuses = pale;
      typed("A pale line");
      await waitFor(() => expect(state().storageError).toBe("Too pale to read."));
      expect(shown()).toBe("A pale line");
      expect(editor.files[PARCEL]).toBe(before);
      expect(state().actions.unsaved()).toBe(true);
      expect(view.getByTestId("storage.retry")).toBeDefined();
      typed("A dark line");
      await waitFor(() => expect(editor.files[PARCEL]).toContain("<h1>A dark line</h1>"));
      await waitFor(() => expect(state().storageError).toBeNull());
      await waitFor(() => expect(state().actions.unsaved()).toBe(false));
    });

    it("saves the newest text when the project refuses what was typed before it", async () => {
      const { editor, state, typed } = await typing();
      editor.rules.refuses = pale;
      typed("A pale line");
      await waitFor(() => expect(editor.applied).toHaveLength(1), { interval: 1 });
      typed("A dark line");
      await waitFor(() => expect(editor.files[PARCEL]).toContain("<h1>A dark line</h1>"));
      await waitFor(() => expect(state().storageError).toBeNull());
    });

    it("settles when refused text goes back to what the file says", async () => {
      const { editor, state, typed, shown } = await typing();
      const before = shown();
      editor.rules.refuses = pale;
      typed("A pale line");
      await waitFor(() => expect(state().storageError).not.toBeNull());
      typed(before);
      await waitFor(() => expect(state().storageError).toBeNull());
      expect(state().pendingAuthoredSource).toBeNull();
      expect(editor.applied).toHaveLength(1);
      expect(state().actions.unsaved()).toBe(false);
    });

    it("mends an entry that does not compile the way Source writes it", async () => {
      const { editor, state, typed, writer } = await typing();
      const broken = editor.files[PARCEL]!.replace("{{ customer }}", "{{ customer. }}");
      await act(() => editor.change(PARCEL, broken));
      expect(state().doc!.preview.status).toBe("stale");
      typed("Still here");
      await waitFor(() => expect(editor.files[PARCEL]).toContain("<h1>Still here</h1>"));
      expect(writer).toHaveBeenCalledOnce();
      expect(editor.applied).toEqual([]);
    });
  });

  it("edits only through the source when the host has no project", async () => {
    const { editor, view, state, select } = await mounted({ project: false });
    select("Your parcel is ready");
    expect(state().projectHistory).toBeNull();
    expect(view.queryByTestId("message-value.save")).toBeNull();
    const before = editor.files[PARCEL]!;
    const field = view.getByTestId(/^design-properties\.text\./);
    fireEvent.change(field, { target: { value: "Come and get it" } });
    fireEvent.blur(field);
    await waitFor(() =>
      expect(editor.files[PARCEL]).toBe(before.replace("Your parcel is ready", "Come and get it")),
    );
    expect(editor.applied).toEqual([]);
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
    // A phone has one sheet, which opens on the outline.
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("data-testid")).toBe("side-panel.tab.sections"),
    );
    fireEvent.click(view.getByTestId("side-panel.close"));
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("data-testid")).toBe("shell.show-left"),
    );
  });
});
