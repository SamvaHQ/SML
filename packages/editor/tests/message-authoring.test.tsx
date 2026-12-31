/**
 * @vitest-environment happy-dom
 * @jsxImportSource react
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import type { SelectedContent } from "@samva/editor/host";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";

import type { EditorContribution } from "../src/chrome/contributions";
import { EditorShell } from "../src/chrome/shell";
import type { EditorAssistantControls } from "../src/chrome/use-assistant";
import { useEditorStoreApi } from "../src/state/context";
import { EditorProvider } from "../src/state/provider";
import type { EditorStore } from "../src/state/store";
import { stubFrame } from "./frame";
import { FRAME, htmlProjectEditor, PARCEL, WITHOUT_CUSTOMER } from "./html-host";

// The host compiles the project for real, which a busy machine does not finish within a second.
configure({ asyncUtilTimeout: 10_000 });

beforeEach(() => stubFrame(1440));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const HEADING = "Your parcel is ready";
const THANKS = "Thanks, Mina.";
const PREPARE = "templates/parcel/prepare.js";

const mounted = async (
  options: Parameters<typeof htmlProjectEditor>[0] & {
    readonly contributions?: ReadonlyArray<EditorContribution>;
    readonly onSelectContent?: (selected: SelectedContent | null) => void;
  } = {},
) => {
  const { contributions, onSelectContent, ...rest } = options;
  const editor = await htmlProjectEditor({ adds: true, ...rest });
  let store: EditorStore | undefined;
  const Probe = () => {
    store = useEditorStoreApi();
    return null;
  };
  const view = render(
    <EditorProvider host={editor.host} onSelectContent={onSelectContent}>
      <Probe />
      <EditorShell contributions={contributions} />
    </EditorProvider>,
  );
  await waitFor(() => expect(store?.getState().messageOutline).not.toBeNull());
  const state = () => store!.getState();
  const select = (label: string) => {
    const found = [...state().messageOutline!.index.values()].find(
      ({ node }) => node.label === label,
    );
    act(() => state().actions.select(found!.node.instancePath));
  };
  const selected = () => {
    const { selection, messageOutline } = state();
    return selection.kind === "element"
      ? messageOutline?.index.get(selection.instancePath)?.node.label
      : undefined;
  };
  const button = (id: string) => view.getByTestId(id) as HTMLButtonElement;
  /** Press a control once the last change has landed. */
  const press = async (id: string) => {
    await waitFor(() => expect(button(id).getAttribute("aria-disabled") ?? "false").toBe("false"));
    await waitFor(() => expect(button(id).disabled).toBe(false));
    fireEvent.click(button(id));
  };
  const pick = async (menu: string, item: string) => {
    await press(menu);
    const chosen = await view.findByTestId(item);
    await waitFor(() => expect(chosen.getAttribute("aria-disabled") ?? "false").toBe("false"));
    fireEvent.click(chosen);
  };
  const source = () => editor.files[PARCEL]!;
  return { editor, view, state, select, selected, press, pick, source };
};

/** The order a message says things in. */
const order = (source: string, ...words: string[]) =>
  words.toSorted((a, b) => source.indexOf(a) - source.indexOf(b));

describe("the sections of a message", () => {
  it("moves one and keeps it selected, in one step to undo", async () => {
    const { editor, view, select, selected, press, source } = await mounted();
    const before = { ...editor.files };
    select(HEADING);
    await press("part.move-down");
    await waitFor(() => expect(order(source(), "<h1>", "Thanks,")).toEqual(["Thanks,", "<h1>"]));
    await waitFor(() => expect(selected()).toBe(HEADING));
    // The control the keyboard is on is still there.
    expect(view.getByTestId("part.move-down")).toBeTruthy();
    await press("topbar.undo");
    await waitFor(() => expect(editor.files).toEqual(before));
    expect(editor.applied).toHaveLength(1);
  });

  it("copies and removes one, and never touches a shared part", async () => {
    const { editor, select, press, source } = await mounted();
    const frame = editor.files[FRAME];
    select(HEADING);
    await press("part.duplicate");
    await waitFor(() => expect(source().split(HEADING)).toHaveLength(3));
    await press("part.remove");
    await waitFor(() => expect(source().split(HEADING)).toHaveLength(2));
    expect(editor.files[FRAME]).toBe(frame);
  });

  it("adds each kind of part after the selected one and selects it", async () => {
    const { view, select, selected, press, pick, source } = await mounted();
    select(HEADING);
    await pick("add-part", "add-part.heading");
    await waitFor(() => expect(selected()).toBe("New heading"));
    expect(order(source(), HEADING, "New heading", "Thanks,")).toEqual([
      HEADING,
      "New heading",
      "Thanks,",
    ]);
    await pick("add-part", "add-part.button");
    await waitFor(() => expect(source()).toContain("Open the page"));
    await pick("add-part", "add-part.note");
    await waitFor(() => expect(source()).toContain("Add a short note."));
    await pick("add-part", "add-part.divider");
    await waitFor(() => expect(source()).toContain("<hr"));
    await pick("add-part", "add-part.text");
    await waitFor(() => expect(source()).toContain("Write your message here."));
    await press("insert-part");
    expect(await view.findByTestId("insert-part.image")).toBeTruthy();
  });

  it("offers no image where the host takes no files", async () => {
    const { view, select, press } = await mounted({ adds: false });
    select(HEADING);
    await press("add-part");
    expect(await view.findByTestId("add-part.text")).toBeTruthy();
    expect(view.queryByTestId("add-part.image")).toBeNull();
  });

  it("says why a move was refused and leaves the message as it was", async () => {
    const { editor, view, select, press } = await mounted();
    const before = { ...editor.files };
    select(HEADING);
    editor.rules.refuses = () => "Keep the greeting under the title.";
    await press("part.move-down");
    await waitFor(() =>
      expect(view.getByTestId("editor.notice").textContent).toBe(
        "Keep the greeting under the title.",
      ),
    );
    expect(editor.files).toEqual(before);
  });

  it("offers nothing to move for a part of a shared component", async () => {
    const { view, select } = await mounted();
    select("Reply to this email.");
    expect(view.queryByTestId("part.move-down")).toBeNull();
    expect(view.getByTestId("source.partial-warning").textContent).toContain(
      "Shared by 2 messages",
    );
  });
});

describe("sections kept for other messages", () => {
  it("keeps one under a name and adds a copy that is edited on its own", async () => {
    // The copy is in the file before the message shows it, and is selected once it does.
    const { editor, view, select, press, source, state } = await mounted({
      sections: true,
      slow: 300,
    });
    select(HEADING);
    await press("part.save");
    const name = (await view.findByTestId("save-section.name")) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Ready" } });
    fireEvent.click(view.getByTestId("save-section.save"));
    await waitFor(() => expect(view.queryByTestId("save-section")).toBeNull());
    await waitFor(() => expect(state().savedSections).toHaveLength(1));
    select("Open parcel");
    await press("saved-sections.add.section_1");
    await waitFor(() => expect(source().split(`<h1>${HEADING}</h1>`)).toHaveLength(3));
    expect(source().lastIndexOf("<h1>")).toBeGreaterThan(source().indexOf("Open parcel"));
    const words = () => view.getAllByTestId("message-value.input")[0] as HTMLInputElement;
    await waitFor(() => expect(words().value).toBe(HEADING));
    fireEvent.change(words(), { target: { value: "Bring a friend" } });
    await press("message-value.save");
    await waitFor(() => expect(source()).toContain("<h1>Bring a friend</h1>"));
    expect(source()).toContain(`<h1>${HEADING}</h1>`);
    expect(editor.files[FRAME]).toContain("Reply to this email.");
    await press("saved-sections.remove.section_1");
    await waitFor(() => expect(state().savedSections).toEqual([]));
  });

  it("asks what a field from another message shows here, and writes nothing until told", async () => {
    const { editor, view, state, press, source } = await mounted({ sections: true });
    await editor.keepFrom({
      name: "Renewal",
      source: `<title>T</title>\n<div>\n  <h1>Hi</h1>\n  <p>{{ member.name }} renews on {{ date }}.</p>\n</div>\n`,
      example: `{ "member": { "name": "Ada" }, "date": "1 May" }`,
      markup: "<p>",
    });
    const before = source();
    act(() => state().actions.listSections());
    await press("saved-sections.add.section_1");
    const dialog = within(await view.findByTestId("map-fields"));
    const add = dialog.getByTestId("map-field.add") as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(source()).toBe(before);
    fireEvent.change(dialog.getByTestId("map-field.member.name"), {
      target: { value: "customer" },
    });
    expect(add.disabled).toBe(true);
    const date = dialog.getByTestId("map-field.date") as HTMLSelectElement;
    fireEvent.change(date, { target: { value: date.options[date.options.length - 1]!.value } });
    fireEvent.change(dialog.getByTestId("map-field.date.text"), { target: { value: "Friday" } });
    fireEvent.click(add);
    await waitFor(() => expect(source()).toContain("{{ customer }} renews on Friday."));
    await waitFor(() => expect(view.queryByTestId("map-fields")).toBeNull());
  });

  it("shows nothing about saved sections for a host that keeps none", async () => {
    const { view, select } = await mounted();
    select(HEADING);
    expect(view.queryByTestId("saved-sections")).toBeNull();
    expect(view.queryByTestId("part.save")).toBeNull();
  });
});

describe("a field somebody has no value for", () => {
  it("shows other words, which the preview without it proves", async () => {
    const { editor, view, state, select, source } = await mounted({ cases: true });
    // The greeting is left out already, so it is always shown first.
    editor.files[PARCEL] = source().replace(' data-if="customer"', "");
    await act(() => editor.change(PARCEL, editor.files[PARCEL]!));
    select(THANKS);
    const choice = (await view.findByTestId("when-missing.choice")) as HTMLSelectElement;
    fireEvent.change(choice, { target: { value: "word" } });
    fireEvent.change(await view.findByTestId("when-missing.word"), {
      target: { value: "friend" },
    });
    fireEvent.click(view.getByTestId("when-missing.save"));
    await waitFor(() => expect(editor.files[PREPARE]).toContain("friend"));
    expect(source()).toMatch(/Thanks, \{\{ view\.\w+ \}\}\./);
    await waitFor(() => expect(state().doc?.message?.trace.files).toContain(PREPARE));
    await act(() => state().actions.viewFixture(WITHOUT_CUSTOMER.id));
    await waitFor(() => expect(state().render?.html).toContain("Thanks, friend."));
    // One step takes back the words and the file that came with them.
    fireEvent.click(view.getByTestId("topbar.undo"));
    await waitFor(() => expect(editor.files[PREPARE]).toBeUndefined());
    expect(source()).toContain("Thanks, {{ customer }}.");
  });

  it("leaves a part out, or shows it to everybody", async () => {
    const { view, select, source } = await mounted();
    select(THANKS);
    const show = () => view.getByTestId("show-when") as HTMLSelectElement;
    expect(show().value).toBe("customer");
    fireEvent.change(show(), { target: { value: "" } });
    await waitFor(() => expect(source()).not.toContain("data-if"));
    await waitFor(() => expect(show().value).toBe(""));
    fireEvent.change(show(), { target: { value: "order.number" } });
    await waitFor(() => expect(source()).toContain('<p data-if="order.number">'));
  });

  it("puts a field into the text where the caret is", async () => {
    const { view, select, press, pick, source } = await mounted();
    select(HEADING);
    const field = view.getByTestId("message-value.input") as HTMLTextAreaElement;
    field.focus();
    field.setSelectionRange(4, 4);
    await pick("insert-field", "insert-field.order.number");
    await waitFor(() => expect(field.value).toBe("Your {{ order.number }} parcel is ready"));
    await press("message-value.save");
    await waitFor(() => expect(source()).toContain("<h1>Your {{ order.number }} parcel is ready"));
  });
});

describe("the assistant beside the message", () => {
  const assisted = async (options: Parameters<typeof mounted>[0] = {}) => {
    let controls!: EditorAssistantControls;
    const mount = await mounted({
      ...options,
      contributions: [
        {
          slot: "rail.assistant",
          id: "assistant",
          placement: "panel",
          render: (given) => {
            controls = given;
            return <textarea aria-label="Ask" data-testid="ask" />;
          },
        },
      ],
    });
    return { ...mount, controls: () => controls };
  };

  it("shares the panel with the controls, and keeps a prompt while the other tab shows", async () => {
    const { view, controls } = await assisted();
    const visible = (id: string) => !view.getByTestId(id).hasAttribute("hidden");
    expect(visible("side-panel.edit")).toBe(true);
    expect(visible("side-panel.assistant")).toBe(false);
    act(() => controls().openAssistant());
    await waitFor(() => expect(visible("side-panel.assistant")).toBe(true));
    fireEvent.change(view.getByTestId("ask"), { target: { value: "Shorter" } });
    fireEvent.click(view.getByTestId("side-panel.tab.edit"));
    await waitFor(() => expect(visible("side-panel.assistant")).toBe(false));
    expect((view.getByTestId("ask") as HTMLTextAreaElement).value).toBe("Shorter");
    // It is not docked: the message keeps its outline beside it.
    expect(view.getByTestId("add-part")).toBeTruthy();
  });

  it("tells the assistant what is selected and makes, refuses and takes back its edits", async () => {
    const { editor, controls, select, source } = await assisted();
    expect(controls().workspace.selected).toBeNull();
    select(HEADING);
    await waitFor(() => expect(controls().workspace.selected?.part).toBe("heading"));
    const selected = controls().workspace.selected!;
    const [text] = selected.fields;
    expect(source().slice(text!.start, text!.end)).toBe(HEADING);
    const edit = {
      template: selected.template,
      revision: selected.revision,
      file: text!.file,
      replacements: [{ start: text!.start, end: text!.end, before: text!.text, after: "Come in" }],
    };
    const plan = await controls().planEdit!(edit);
    expect(plan).toMatchObject({ ok: true, templates: [{ id: "parcel-email" }] });
    expect(source()).toContain(HEADING);
    await act(async () => expect(await controls().applyEdit!(edit)).toMatchObject({ ok: true }));
    expect(source()).toContain("<h1>Come in</h1>");
    // The same proposal again is about a message that is no longer there.
    await act(async () =>
      expect(await controls().applyEdit!(edit)).toMatchObject({ ok: false, kind: "stale" }),
    );
    expect(source()).toContain("<h1>Come in</h1>");
    await waitFor(() => expect(controls().workspace.selected?.excerpt).toBe("Come in"));
    await act(async () => expect(await controls().undoEdit!()).toMatchObject({ ok: true }));
    expect(source()).toContain(`<h1>${HEADING}</h1>`);
    expect(editor.applied).toHaveLength(2);
  });
});

describe("what a host hears of the selection", () => {
  it("names the source, the actions and who else reads it, and nothing while there is none", async () => {
    const heard: Array<SelectedContent | null> = [];
    const { select, state, source } = await mounted({
      onSelectContent: (selected) => heard.push(selected),
    });
    select(HEADING);
    await waitFor(() => expect(heard.at(-1)?.excerpt).toBe(HEADING));
    const heading = heard.at(-1)!;
    expect(heading).toMatchObject({
      template: "parcel-email",
      entry: PARCEL,
      revision: state().doc!.rev,
      example: "usual",
      part: "heading",
      sharedBy: [],
    });
    expect(source().slice(heading.source!.start, heading.source!.end)).toBe(`<h1>${HEADING}</h1>`);
    expect(heading.actions).toEqual(expect.arrayContaining(["text", "field", "move", "insert"]));
    expect(heading.actions).not.toContain("save");
    // Only a change of the selection or its source is news.
    const { length } = heard;
    act(() => state().actions.toggleLeft());
    act(() => state().actions.showPanel("edit"));
    expect(heard).toHaveLength(length);
    select("Reply to this email.");
    await waitFor(() => expect(heard.at(-1)?.source?.file).toBe(FRAME));
    expect(heard.at(-1)).toMatchObject({ sharedBy: ["notice-email"] });
    expect(heard.at(-1)?.section).toBeUndefined();
    act(() => state().actions.selectDocument());
    await waitFor(() => expect(heard.at(-1)).toBeNull());
  });
});

describe("on a phone", () => {
  beforeEach(() => stubFrame(390));

  it("opens one sheet with the outline and the controls, and leaves the message in view", async () => {
    const { view, state, select, press, pick, source } = await mounted({ slow: 300 });
    await waitFor(() => expect(state().layoutMode).toBe("narrow"));
    expect(view.getByTestId("side-panel").getAttribute("aria-hidden")).toBe("true");
    await press("shell.show-left");
    const sections = within(view.getByTestId("side-panel.sections"));
    const heading = [...state().messageOutline!.index.values()].find(
      ({ node }) => node.label === HEADING,
    );
    fireEvent.click(sections.getByTestId(`outline.part.${heading!.node.instancePath}`));
    await waitFor(() =>
      expect(view.getByTestId("side-panel.edit").hasAttribute("hidden")).toBe(false),
    );
    expect(view.getByTestId("canvas.frame")).toBeTruthy();
    fireEvent.change(view.getByTestId("message-value.input"), { target: { value: "Come in" } });
    await press("message-value.save");
    await waitFor(() => expect(source()).toContain("<h1>Come in</h1>"));
    await press("side-panel.close");
    select(THANKS);
    expect(view.getByTestId("shell.show-right").textContent).toBe("Edit");
    await pick("topbar.more", "topbar.undo");
    await waitFor(() => expect(source()).toContain(HEADING));
  });
});

describe("a host with none of the new abilities", () => {
  it("edits text through the source, and shows no control it cannot honour", async () => {
    const { view, select } = await mounted({ adds: false, project: false });
    select(HEADING);
    for (const id of [
      "part.move-up",
      "part.move-down",
      "part.duplicate",
      "part.save",
      "part.remove",
      "add-part",
      "insert-part",
      "insert-field",
      "show-when",
      "when-missing.choice",
      "image-crop",
      "message-value.ask",
      "side-panel",
    ])
      expect(view.queryByTestId(id), id).toBeNull();
    expect(view.getByTestId(/^design-properties\.text\./)).toBeTruthy();
  });
});
