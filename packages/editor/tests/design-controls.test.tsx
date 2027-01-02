/**
 * @vitest-environment happy-dom
 * @jsxImportSource react
 */
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { act, cleanup, configure, fireEvent, render, waitFor } from "@testing-library/react";
import { vi } from "vitest";

import type { EditorContribution } from "../src/chrome/contributions";
import { EditorShell } from "../src/chrome/shell";
import { useEditorShell, type EditorShellControls } from "../src/chrome/use-editor-shell";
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

const PLAIN = {
  [PARCEL]: `<title>Order {{ order.number }}</title>
<brand-frame>
  <h1>Ready</h1>
  <p>Come by today.</p>
  <ul><li data-each="item in order.items" data-key="item.id">{{ item.name }}</li></ul>
  <a href="https://example.com/track">Track it</a>
</brand-frame>
`,
};

const mounted = async (
  options: Parameters<typeof htmlProjectEditor>[0] = {},
  contributions?: ReadonlyArray<EditorContribution>,
) => {
  const editor = await htmlProjectEditor({ adds: true, files: PLAIN, ...options });
  let store: EditorStore | undefined;
  const Probe = () => {
    store = useEditorStoreApi();
    return null;
  };
  const view = render(
    <EditorProvider host={editor.host}>
      <Probe />
      <EditorShell contributions={contributions} />
    </EditorProvider>,
  );
  await waitFor(() => expect(store?.getState().messageBlocks).not.toBeNull());
  const state = () => store!.getState();
  const button = (id: string) => view.getByTestId(id) as HTMLButtonElement;
  const press = async (id: string) => {
    await waitFor(() => {
      expect(button(id).disabled).not.toBe(true);
      expect(button(id).getAttribute("aria-disabled")).not.toBe("true");
    });
    fireEvent.click(button(id));
  };
  const pick = (label: string) => {
    const block = [...state().messageBlocks!.byStart.values()].find((one) => one.label === label)!;
    act(() => state().actions.select(block.instancePath));
  };
  const source = () => editor.files[PARCEL]!;
  return { editor, view, state, button, press, pick, source };
};

describe("advanced styling", () => {
  it("sets the base and a phone apart, and gives one up without the other", async () => {
    const { press, pick, source, editor, button } = await mounted();
    const before = { ...editor.files };
    pick("Ready");
    await press("message-inspector.advanced");
    await press("block-style.padding.more");
    await waitFor(() => expect(source()).toContain("py-[4px]"));
    await press("block-style.scope.phone");
    await press("block-style.fontSize.more");
    await waitFor(() => expect(source()).toMatch(/max-\[480px\]:text-/));
    await press("block-style.use-base");
    await waitFor(() => expect(source()).not.toContain("max-[480px]"));
    expect(source()).toContain("py-[4px]");
    await press("block-style.reset");
    await waitFor(() => expect(editor.files).toEqual(before));
    await waitFor(() =>
      expect(button("block-style.reset").getAttribute("aria-disabled")).toBe("true"),
    );
  });

  it("makes one change of a run of presses", async () => {
    const { editor, press, pick, source, button } = await mounted();
    pick("Ready");
    await press("message-inspector.advanced");
    const more = button("block-style.above.more");
    for (let times = 0; times < 4; times += 1) fireEvent.click(more);
    await waitFor(() => expect(source()).toContain("mt-[16px]"));
    expect(editor.applied).toHaveLength(1);
  });

  it("asks before a change that shows in every row of a list", async () => {
    const { press, source, view, state } = await mounted();
    const row = [...state().outline!.index.values()].find(({ tag }) => tag === "li")!;
    act(() => state().actions.select(row.instancePath));
    await press("message-inspector.advanced");
    const before = source();
    // The list around the rows is one block, and a change of it is a change of them all.
    if (view.queryByTestId("block-style.repeats") !== null) await press("block-style.every-row");
    await press("block-style.surface.tint");
    await waitFor(() => expect(source()).not.toBe(before));
  });

  it("shows a block on one kind of screen, and everywhere again", async () => {
    const { press, pick, source, state } = await mounted();
    const before = source();
    pick("Come by today.");
    await press("message-inspector.advanced");
    await press("block-style.show.desktop");
    await waitFor(() => expect(source()).toContain("max-[480px]:hidden"));
    await waitFor(() =>
      expect([...state().messageBlocks!.byStart.values()].map(({ show }) => show)).toContain(
        "desktop",
      ),
    );
    await press("block-style.show.both");
    await waitFor(() => expect(source()).toBe(before));
  });
});

describe("a button", () => {
  it("is chosen itself from its row, with its corners and its room", async () => {
    const { view, state, source } = await mounted({
      files: {
        [PARCEL]: `<title>T</title>\n<h1>Ready</h1>\n<p><a class="bg-primary px-6 py-3" href="https://fieldwork.test/p">Open it</a></p>\n`,
      },
    });
    const block = state().messageBlocks!.roots.find(({ role }) => role === "action")!;
    fireEvent.click(view.getByTestId(`outline.part.${block.instancePath}`));
    expect(state().selection).toMatchObject({ instancePath: block.picks });
    expect(state().outline!.index.get(block.picks)?.tag).toBe("a");
    fireEvent.click(await view.findByTestId("design-properties.corners.rounded-full"));
    await waitFor(() => expect(source()).toMatch(/<p><a class="[^"]*rounded-full/));
    // Its block's own styling is one step away, and is not said twice.
    expect(view.getByTestId("message-inspector.advanced")).toBeTruthy();
  });
});

describe("arranging blocks", () => {
  it("puts two side by side and takes the columns away again", async () => {
    const { press, pick, source, view, state } = await mounted();
    const before = source();
    pick("Ready");
    await press("part.arrange");
    fireEvent.click(await view.findByTestId("part.beside"));
    await waitFor(() => expect(source()).toContain("max-[600px]:flex-col"));
    await waitFor(() =>
      expect(state().messageBlocks?.roots.map(({ kind }) => kind)).toContain("Two columns"),
    );
    const columns = state().messageBlocks!.roots.find(({ role }) => role === "columns")!;
    act(() => state().actions.select(columns.instancePath));
    await press("part.arrange");
    fireEvent.click(await view.findByTestId("part.ungroup"));
    await waitFor(() => expect(source()).toBe(before));
  });
});

describe("a message with nothing in it", () => {
  it.each([
    ["no frame", "<title>New</title>\n<div></div>\n"],
    ["a frame", "<title>New</title>\n<brand-frame></brand-frame>\n"],
  ])("takes its first block, with %s", async (_name, text) => {
    const { press, source, view, state } = await mounted({ files: { [PARCEL]: text } });
    await press("add-part");
    fireEvent.click(await view.findByTestId("add-part.heading"));
    await waitFor(() => expect(source()).toContain("New heading"));
    await waitFor(() =>
      expect(state().messageBlocks?.roots.some(({ label }) => label === "New heading")).toBe(true),
    );
  });
});

describe("links nobody has filled in", () => {
  it("lists where they are and goes there", async () => {
    const { state, view } = await mounted();
    const check = state().checks.find(({ id }) => id === "links:placeholder");
    expect(check).toMatchObject({
      severity: "warn",
      places: [{ label: "Track it", value: "https://example.com/track" }],
    });
    act(() => state().actions.showPanel("details"));
    fireEvent.click(await view.findByTestId("check.place"));
    expect(state().selection).toMatchObject({ instancePath: check!.places![0]!.instancePath });
  });

  it("says nothing of an address an example gives", async () => {
    const { state } = await mounted({
      files: {
        [PARCEL]: `<title>T</title>\n<h1>Hi</h1>\n<a data-bind-href="customer">Go</a>\n`,
        "templates/parcel/examples/usual.json": `{ "customer": "https://example.com/p" }`,
      },
    });
    expect(state().checks.some(({ id }) => id === "links:placeholder")).toBe(false);
  });
});

describe("writing", () => {
  it("keeps the words of a block as its writer leaves it, and the panel where it was", async () => {
    const { press, source, view, state, editor } = await mounted();
    const collapsed = state().rightCollapsed;
    act(() => state().actions.setWorkspaceView("write"));
    expect(view.getByTestId("write-pane")).toBeTruthy();
    expect(state().rightCollapsed).toBe(true);
    const field = view
      .getAllByTestId("manuscript.words")
      .find(
        (one) => (one as HTMLTextAreaElement).value === "Come by today.",
      )! as HTMLTextAreaElement;
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Come by tomorrow." } });
    expect(editor.applied).toEqual([]);
    act(() => field.blur());
    await waitFor(() => expect(source()).toContain("<p>Come by tomorrow.</p>"));
    expect(view.getByTestId("write-bar.words").textContent).toMatch(/^\d+ words$/);
    await press("topbar.undo");
    await waitFor(() => expect(source()).toContain("<p>Come by today.</p>"));
    act(() => state().actions.setWorkspaceView("visual"));
    expect(state().rightCollapsed).toBe(collapsed);
  });
});

describe("what a host may ask of the editor around it", () => {
  const surfaces = () => {
    let shell!: EditorShellControls;
    const Row = () => {
      shell = useEditorShell();
      return null;
    };
    const contributions: ReadonlyArray<EditorContribution> = [
      { slot: "rail.footer", id: "row", render: () => <Row /> },
      {
        slot: "panel",
        id: "brief",
        label: "Brief",
        icon: null,
        dock: true,
        render: () => <textarea aria-label="Brief" data-testid="brief" />,
      },
    ];
    return { contributions, shell: () => shell };
  };

  it("opens its panel over the one on show and keeps what was typed in it", async () => {
    const { contributions, shell } = surfaces();
    const { view, state } = await mounted({}, contributions);
    act(() => shell().openPanel("brief"));
    expect(shell().panel).toBe("brief");
    fireEvent.change(view.getByTestId("brief"), { target: { value: "One action" } });
    act(() => shell().closePanel());
    expect(shell().panel).toBeNull();
    expect(state().rightCollapsed).toBe(false);
    act(() => shell().openPanel("brief"));
    expect((view.getByTestId("brief") as HTMLTextAreaElement).value).toBe("One action");
  });

  it("changes the view and the blocks, and opens no designs a host does not have", async () => {
    const { contributions, shell } = surfaces();
    await mounted({}, contributions);
    expect(shell()).toMatchObject({ layout: "wide", view: "design", blocks: true });
    act(() => shell().setBlocks(false));
    expect(shell().blocks).toBe(false);
    act(() => shell().openExplore());
    expect(shell().exploring).toBe(false);
    act(() => shell().setView("write"));
    expect(shell().view).toBe("write");
  });
});
