/**
 * @vitest-environment happy-dom
 * @jsxImportSource react
 */
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import type { AsyncDesignsApi, AsyncEditorHost, DesignList } from "@samva/editor/host";
import { act, cleanup, configure, fireEvent, render, waitFor } from "@testing-library/react";
import { vi } from "vitest";

import { EditorShell } from "../src/chrome/shell";
import { useEditorStoreApi } from "../src/state/context";
import { EditorProvider } from "../src/state/provider";
import type { EditorStore } from "../src/state/store";
import { stubFrame } from "./frame";
import { htmlProjectEditor, PARCEL } from "./html-host";

// The host compiles the project for real, which a busy machine does not finish within a second.
configure({ asyncUtilTimeout: 10_000 });

beforeEach(() => stubFrame(1440));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A promise somebody else settles. */
const held = <T,>() => {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
};

const mounted = async (change: (api: AsyncDesignsApi) => AsyncDesignsApi = (api) => api) => {
  const editor = await htmlProjectEditor({ designs: true });
  if (editor.host.designs?.status !== "ready") expect.unreachable();
  const api = change(editor.host.designs.api);
  const host: AsyncEditorHost = { ...editor.host, designs: { status: "ready", api } };
  let store: EditorStore | undefined;
  const Probe = () => {
    store = useEditorStoreApi();
    return null;
  };
  const view = render(
    <EditorProvider host={host}>
      <Probe />
      <EditorShell />
    </EditorProvider>,
  );
  await waitFor(() => expect(store?.getState().messageBlocks).not.toBeNull());
  const button = (id: string) => view.getByTestId(id) as HTMLButtonElement;
  const press = async (id: string) => {
    await waitFor(() => expect(button(id).disabled).not.toBe(true));
    fireEvent.click(button(id));
  };
  const applies = () => button("explore.apply").getAttribute("aria-disabled") !== "true";
  return { editor, view, press, button, applies, state: () => store!.getState() };
};

describe("other designs of a message", () => {
  it("writes nothing and asks nobody until one is applied, and takes it back in one step", async () => {
    const refined = vi.fn();
    const { editor, press, applies, state, view } = await mounted((api) => ({
      ...api,
      refine: { ...api.refine!, run: refined },
    }));
    const before = { ...editor.files };
    await press("canvas-bar.explore");
    await waitFor(() => expect(applies()).toBe(true));
    await press("explore.choice.poster");
    await press("explore.fine-tune");
    await press("explore.density.airy");
    await waitFor(() => expect(applies()).toBe(true));
    expect(editor.files).toEqual(before);
    expect(refined).not.toHaveBeenCalled();
    await press("explore.apply");
    await waitFor(() => expect(editor.files[PARCEL]).toContain("bg-primary"));
    expect(editor.applied).toHaveLength(1);
    await waitFor(() => expect(view.queryByTestId("explore")).toBeNull());
    act(() => state().actions.undo());
    await waitFor(() => expect(editor.files).toEqual(before));
  });

  it("gives the keyboard back to the button that opened it", async () => {
    const { button, press, view } = await mounted();
    button("canvas-bar.explore").focus();
    await press("canvas-bar.explore");
    await waitFor(() =>
      expect(view.getByTestId("explore").contains(document.activeElement)).toBe(true),
    );
    fireEvent.keyDown(document.activeElement!, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(view.queryByTestId("explore")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button("canvas-bar.explore")));
  });

  it("drops an answer about settings somebody has changed since", async () => {
    const first = held<DesignList>();
    const asked: boolean[] = [];
    const { press, view } = await mounted((api) => ({
      ...api,
      list: (request) => {
        asked.push(request.keep.artwork);
        return asked.length === 1 ? first.promise : api.list(request);
      },
    }));
    await press("canvas-bar.explore");
    await press("explore.keep-artwork");
    await waitFor(() => expect(view.getByTestId("explore.choice.letter")).toBeTruthy());
    expect(asked).toEqual([false, true]);
    await act(async () => first.settle({ ok: true, choices: [] }));
    expect(view.getByTestId("explore.choice.letter")).toBeTruthy();
    await waitFor(() => expect(view.queryByTestId("explore.none")).toBeNull());
  });

  it("never shows one design's picture under another's name", async () => {
    const { press, view, applies } = await mounted((api) => ({
      ...api,
      // Every render comes back as the first design's.
      render: async (request, options) => {
        const { choices } = (await api.list(request)) as Extract<DesignList, { ok: true }>;
        const { id, version, digest } = choices[0]!;
        return api.render({ ...request, choice: { id, version, digest } }, options);
      },
    }));
    await press("canvas-bar.explore");
    await waitFor(() => expect(applies()).toBe(true));
    await press("explore.choice.poster");
    await waitFor(() =>
      expect(view.getByTestId("explore.alternative").textContent).toContain(
        "made for the message as it was before",
      ),
    );
    expect(applies()).toBe(false);
  });

  it("offers a refresh once the message changes underneath, and applies nothing until then", async () => {
    const { editor, press, view, applies } = await mounted();
    await press("canvas-bar.explore");
    await waitFor(() => expect(applies()).toBe(true));
    await act(() =>
      editor.change(PARCEL, editor.files[PARCEL]!.replace("Your parcel", "Your box")),
    );
    await waitFor(() => expect(view.getByTestId("explore.outdated")).toBeTruthy());
    expect(applies()).toBe(false);
    await press("explore.refresh");
    await waitFor(() => expect(applies()).toBe(true));
    await press("explore.apply");
    await waitFor(() => expect(editor.applied).toHaveLength(1));
    expect(editor.files[PARCEL]).toContain("Your box");
  });

  it("says who would make one in words, and stops when told to", async () => {
    let signal: AbortSignal | undefined;
    const answer = held<DesignList>();
    const { press, view, button } = await mounted((api) => ({
      ...api,
      refine: {
        ...api.refine!,
        run: (_request, options) => {
          signal = options.signal;
          return answer.promise;
        },
      },
    }));
    await press("canvas-bar.explore");
    await press("explore.fine-tune");
    expect(view.getByTestId("explore.refine-note").textContent).toBe(
      "Made by Demo assistant. Uses one of your 20 requests this month.",
    );
    expect(button("explore.ask").disabled).toBe(true);
    fireEvent.change(view.getByTestId("explore.direction"), { target: { value: "Calmer" } });
    await press("explore.ask");
    await press("explore.cancel");
    expect(signal?.aborted).toBe(true);
    await act(async () => answer.settle({ ok: true, choices: [] }));
    expect(await view.findByTestId("explore.choice.letter")).toBeTruthy();
    expect((view.getByTestId("explore.direction") as HTMLTextAreaElement).value).toBe("Calmer");
  });

  it("shows what was asked for first, beside the others", async () => {
    const { press, view } = await mounted();
    await press("canvas-bar.explore");
    await press("explore.fine-tune");
    fireEvent.change(view.getByTestId("explore.direction"), { target: { value: "Calmer" } });
    await press("explore.ask");
    await waitFor(() =>
      expect(view.getByTestId("explore.choice.asked-letter").getAttribute("aria-checked")).toBe(
        "true",
      ),
    );
  });

  it("is not there for a host that has none", async () => {
    const editor = await htmlProjectEditor();
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorShell />
      </EditorProvider>,
    );
    await view.findByTestId("canvas-bar");
    expect(view.queryByTestId("canvas-bar.explore")).toBeNull();
  });
});
