/**
 * @vitest-environment happy-dom
 * @jsxImportSource react
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import type { AsyncProjectApi, SenderWarning } from "@samva/editor/host";
import { act, cleanup, configure, fireEvent, render, waitFor } from "@testing-library/react";

import { CheckLine } from "../src/chrome/check-line";
import { EditorShell } from "../src/chrome/shell";
import { useEditorStoreApi } from "../src/state/context";
import { EditorProvider } from "../src/state/provider";
import type { EditorStore } from "../src/state/store";
import { stubFrame } from "./frame";
import {
  htmlProjectEditor,
  PARCEL,
  USUAL,
  WITHOUT_CUSTOMER,
  WITHOUT_NUMBER,
  type HtmlProjectEditor,
} from "./html-host";

// Looking at an input no example holds, and keeping one.

configure({ asyncUtilTimeout: 10_000 });

beforeEach(() => stubFrame(1440));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const mounted = async (
  options: Parameters<typeof htmlProjectEditor>[0] = { cases: true },
  change?: (host: HtmlProjectEditor["host"]) => HtmlProjectEditor["host"],
) => {
  const editor = await htmlProjectEditor(options);
  let store: EditorStore | undefined;
  const Probe = () => {
    store = useEditorStoreApi();
    return null;
  };
  const view = render(
    <EditorProvider host={change?.(editor.host) ?? editor.host}>
      <Probe />
      <EditorShell exportable />
    </EditorProvider>,
  );
  await waitFor(() => expect(store?.getState().messageOutline).not.toBeNull());
  const state = () => store!.getState();
  const picker = () =>
    view.getByTestId("preview-bar.fixture").querySelector("select") ??
    (view.getByTestId("preview-bar.fixture") as HTMLSelectElement);
  const show = async (id: string) => {
    await waitFor(() => expect(view.queryByTestId("preview-bar.fixture")).not.toBeNull());
    fireEvent.change(picker(), { target: { value: id } });
    await waitFor(() => expect(state().doc?.fixture).toBe(id));
  };
  return { editor, view, state, picker, show };
};

describe("the inputs a preview can show", () => {
  it("offers generated inputs beside one authored example, each group by name", async () => {
    const { view, picker } = await mounted();
    await waitFor(() => expect(view.queryByTestId("preview-bar.fixture")).not.toBeNull());
    expect(
      [...picker().querySelectorAll("optgroup")].map((group) => [
        group.label,
        [...group.querySelectorAll("option")].map((option) => option.textContent),
      ]),
    ).toEqual([
      ["Authored", ["usual"]],
      ["Generated", ["Without customer", "Without order.number · not accepted"]],
    ]);
    expect(picker().getAttribute("aria-label")).toBe("Example");
    expect(picker().value).toBe("usual");
  });

  it("shows no picker for a host that makes none, and one example", async () => {
    const { view, state } = await mounted({});
    expect(state().generatedCases).toEqual([]);
    expect(view.queryByTestId("preview-bar.fixture")).toBeNull();
    expect(view.queryByTestId("generated.keep")).toBeNull();
  });

  it("says what is on show and does not export it", async () => {
    const { view, state, show } = await mounted();
    /** Whether More lets it be exported, with the menu closed again. */
    const exports = async () => {
      fireEvent.click(view.getByTestId("topbar.more"));
      const item = await view.findByTestId("topbar.export");
      const allowed = item.getAttribute("aria-disabled") !== "true";
      fireEvent.keyDown(item, { key: "Escape" });
      await waitFor(() => expect(view.queryByTestId("topbar.export")).toBeNull());
      return allowed;
    };
    expect(await exports()).toBe(true);
    await show(WITHOUT_CUSTOMER.id);
    expect(state().render?.html).not.toContain("Mina");
    expect(view.getByTestId("generated.notice").textContent).toContain(
      "Without customer · Generated from usual.",
    );
    expect(state().doc?.fixtures).toEqual(["usual"]);
    expect(await exports()).toBe(false);
    fireEvent.click(view.getByTestId("generated.back"));
    await waitFor(() => expect(state().doc?.fixture).toBe("usual"));
    expect(await exports()).toBe(true);
  });

  it("shows why an input is not accepted in place of any preview, and the way back", async () => {
    const { view, state, show } = await mounted();
    await show(WITHOUT_NUMBER.id);
    const refusal = view.getByTestId("generated.refusal");
    expect(state().render).toBeNull();
    expect(view.container.querySelector("iframe")).toBeNull();
    expect(view.queryByTestId("canvas.unbuilt")).toBeNull();
    expect(refusal.textContent).toContain("The message needs order.number.");
    // The message itself is sound, so nothing is reported against it.
    expect(state().checks.filter(({ severity }) => severity === "error")).toEqual([]);
    expect(view.queryByTestId("inspector.document.error")).toBeNull();
    fireEvent.click(view.getByTestId("finding.source"));
    expect(state().workspaceView).toBe("source");
    expect(state().sourceFile).toBe(PARCEL);
    act(() => state().actions.viewFixture("usual"));
    await waitFor(() => expect(state().render).not.toBeNull());
  });

  it("asks for the inputs once an edit has settled, and keeps the chosen one", async () => {
    const { editor, state, show } = await mounted();
    await show(WITHOUT_CUSTOMER.id);
    expect(editor.asked.count).toBe(1);
    for (const words of ["Your parcel is here", "Your parcel is in", "Your parcel waits"])
      // oxlint-disable-next-line no-await-in-loop -- One edit follows another, as somebody types.
      await act(() =>
        editor.change(PARCEL, editor.files[PARCEL]!.replace(/Your parcel [^<]*/, words)),
      );
    expect(state().doc?.fixture).toBe(WITHOUT_CUSTOMER.id);
    expect(state().generatedCases).toHaveLength(2);
    expect(editor.asked.count).toBe(1);
    await waitFor(() => expect(editor.asked.count).toBe(2));
  });

  it("says when the chosen input gave way to its example", async () => {
    const { editor, view, state, show } = await mounted();
    await show(WITHOUT_CUSTOMER.id);
    await act(() =>
      editor.change(USUAL, editor.files[USUAL]!.replace(`  "customer": "Mina",\n`, "")),
    );
    expect(state().doc?.fixture).toBe("usual");
    expect(view.getByTestId("generated.notice").textContent).toContain(
      "“Without customer” is not a change of usual any more",
    );
  });
});

describe("keeping a generated input", () => {
  it("shows the file before it writes it, shows the new example, and undoes it", async () => {
    const { editor, view, state, show } = await mounted();
    await show(WITHOUT_CUSTOMER.id);
    fireEvent.click(view.getByTestId("generated.keep"));
    const name = await view.findByTestId("generated.keep.name");
    fireEvent.change(name, { target: { value: "usual" } });
    await waitFor(() =>
      expect(view.getByTestId("generated.keep.problem").textContent).toBe(
        "There is already an example named usual.",
      ),
    );
    expect((view.getByTestId("generated.keep.save") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(name, { target: { value: "no-customer" } });
    const content = await view.findByTestId("generated.keep.content");
    expect(content.textContent).not.toContain("customer");
    const file = "templates/parcel/examples/no-customer.json";
    expect(editor.files[file]).toBeUndefined();
    expect(editor.kept.every(({ plan }) => plan)).toBe(true);
    fireEvent.click(view.getByTestId("generated.keep.save"));
    await waitFor(() => expect(state().doc?.fixture).toBe("no-customer"));
    expect(editor.files[file]).toBe(content.textContent);
    expect(state().projectNotice?.text).toBe(`Added ${file}.`);
    expect(state().doc?.fixtures).toContain("no-customer");
    expect(state().caseNote).toBeNull();
    await waitFor(() =>
      expect(view.getByTestId("topbar.undo").getAttribute("aria-disabled")).not.toBe("true"),
    );
    fireEvent.click(view.getByTestId("topbar.undo"));
    await waitFor(() => expect(editor.files[file]).toBeUndefined());
    await waitFor(() =>
      expect(view.getByTestId("topbar.redo").getAttribute("aria-disabled")).not.toBe("true"),
    );
  });

  it("is not offered for an input the message refuses", async () => {
    const { view, show } = await mounted();
    await show(WITHOUT_NUMBER.id);
    expect(view.queryByTestId("generated.keep")).toBeNull();
  });
});

describe("what a sender has to change", () => {
  const warning = (template: string, path = "meeting"): SenderWarning => ({
    code: "sender-input-changed",
    severity: "warning",
    message: `Senders must now include \`${path}\`.`,
    notes: "The condition around it checks `view.hasMeeting`.",
    fix: "Show `view.meeting`.",
    origins: [{ fileName: PARCEL, lineNumber: 1, columnNumber: 14 }],
    span: { start: 13, end: 31 },
    template,
    entryPath: `${template}.html`,
    path,
  });

  it("says once what several messages ask for, and names them", () => {
    const keys = vi.spyOn(console, "error");
    const view = render(
      <CheckLine
        invalid={null}
        check={{
          status: "answered",
          result: {
            ok: true,
            file: "components/x.html",
            rev: "r",
            templates: [
              { id: "week-email", channel: "email", examples: [] },
              { id: "week-sms", channel: "sms", examples: [] },
            ],
            warnings: [
              warning("week-email"),
              warning("week-sms"),
              warning("week-email", "leader"),
              { ...warning("week-sms", "leader"), notes: "It is always read." },
            ],
          },
        }}
      />,
    );
    expect(
      view
        .getAllByTestId("message-value.warning")
        .map((line) => [line.textContent, line.nextElementSibling?.textContent]),
    ).toEqual([
      ["Senders must now include meeting.", "Week email, Week text message"],
      ["Senders must now include leader.", "Week email"],
      ["Senders must now include leader.", "Week text message"],
    ]);
    expect(view.container.textContent).not.toContain("`");
    expect(view.container.querySelector("code")?.textContent).toBe("meeting");
    expect(keys).not.toHaveBeenCalled();
  });

  const comparing = (sender: Awaited<ReturnType<AsyncProjectApi["compare"]>>["sender"]) =>
    mounted({ cases: true }, (host) => {
      if (host.project?.status !== "ready") return host;
      const { api } = host.project;
      return {
        ...host,
        project: {
          status: "ready",
          api: {
            ...api,
            compare: async (input) => ({ ...(await api.compare(input)), changes: [], sender }),
          },
        },
      };
    });

  it.each([
    [{ status: "compared", warnings: [warning("parcel-email")] }, "Senders must now include"],
    [{ status: "compared", warnings: [] }, "Senders have nothing to change."],
    [{ status: "unknown", reason: "`x` is not closed." }, "Not known: x is not closed."],
  ] as const)("is a section of the comparison: %o", async (sender, text) => {
    const { editor, view, state } = await comparing(sender);
    await act(() => editor.change(PARCEL, editor.files[PARCEL]!.replace("ready", "here")));
    await waitFor(() => expect(state().earlierMessages.length).toBeGreaterThan(0));
    act(() => state().actions.compareWith(state().earlierMessages[0]!.revision));
    const section = await view.findByTestId("compare.sender");
    expect(section.textContent).toContain(text);
    const source = view.queryByTestId("finding.source");
    expect(source !== null).toBe(sender.status === "compared" && sender.warnings.length > 0);
    if (source === null) return;
    fireEvent.click(source);
    expect(state().workspaceView).toBe("source");
  });

  it("is left out of a comparison by a host that does not say", async () => {
    const { editor, view, state } = await mounted();
    await act(() => editor.change(PARCEL, editor.files[PARCEL]!.replace("ready", "here")));
    await waitFor(() => expect(state().earlierMessages.length).toBeGreaterThan(0));
    act(() => state().actions.compareWith(state().earlierMessages[0]!.revision));
    await view.findByTestId("compare.changes");
    expect(view.queryByTestId("compare.sender")).toBeNull();
  });
});
