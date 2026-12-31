/**
 * @vitest-environment happy-dom
 * @jsxImportSource react
 */
/* oxlint-disable samva/no-copy-string-selector -- The channel forms are found by their accessible field names, which are the contract under test. */
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";

import { SmsWorkspace } from "../src/channels/sms-workspace";
import { WhatsAppWorkspace } from "../src/channels/whatsapp-workspace";
import { EditorRoot, type EditorContribution } from "../src/shell";
import { EditorProvider } from "../src/state/provider";
import { stubFrame } from "./frame";
import { markupEditor, SMS_TXT, WHATSAPP_HTML } from "./markup-host";
import { useEditorProbe, type EditorProbe } from "./store-probe";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Probe({ onReady }: { onReady: (value: EditorProbe) => void }) {
  onReady(useEditorProbe());
  return null;
}

const value = (element: HTMLElement): string => (element as HTMLTextAreaElement).value;

const lastSave = (saves: ReadonlyArray<string>): string => saves.at(-1) ?? "";

describe("SMS workspace", () => {
  it("shows the form the authored file describes and the counter of the host's render", async () => {
    const view = render(
      <EditorProvider host={markupEditor("sms").host}>
        <EditorRoot>
          <SmsWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );

    await waitFor(() =>
      expect(value(view.getByTestId("sms-workspace.body-segment.1"))).toBe("Hi "),
    );
    expect(value(view.getByTestId("sms-workspace.body-segment.3"))).toBe(", your code is ");
    // Placeholders are locked, shown as authored.
    expect(view.getAllByText("{{ name }}").length).toBeGreaterThan(0);
    expect(view.getAllByText("{{ code }}").length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(view.getByTestId("sms-counter").textContent).toBe("GSM7 · 28 characters · 1 segment"),
    );
    for (const variable of ["code", "name"]) expect(view.getByText(variable)).toBeTruthy();
  });

  it("saves an exact source edit for a text change and updates the counter from the new render", async () => {
    const editor = markupEditor("sms");
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <SmsWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    const segment = await waitFor(() => view.getByTestId("sms-workspace.body-segment.3"));

    fireEvent.change(segment, { target: { value: ", your login code is " } });

    await waitFor(() => expect(editor.saves).toHaveLength(1));
    expect(lastSave(editor.saves)).toBe(
      SMS_TXT.replace(", your code is ", ", your login code is "),
    );
    await waitFor(() =>
      expect(view.getByTestId("sms-counter").textContent).toBe("GSM7 · 34 characters · 1 segment"),
    );
  });

  it("keeps typing while the last save is unanswered, and undoes it as one step", async () => {
    const editor = markupEditor("sms");
    let probe: EditorProbe | null = null;
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <SmsWorkspace />
        </EditorRoot>
        <Probe onReady={(ready) => (probe = ready)} />
      </EditorProvider>,
    );
    const segment = await waitFor(() => view.getByTestId("sms-workspace.body-segment.3"));

    fireEvent.change(segment, { target: { value: ", your c" } });
    fireEvent.change(segment, { target: { value: ", your co" } });
    fireEvent.change(segment, { target: { value: ", your code" } });

    await waitFor(() =>
      expect(lastSave(editor.saves)).toBe(SMS_TXT.replace(", your code is ", ", your code")),
    );
    expect(probe!.undoHistory).toHaveLength(1);
    act(() => probe!.undo());
    await waitFor(() => expect(lastSave(editor.saves)).toBe(SMS_TXT));
  });

  it("edits text in the message preview and keeps locked placeholders out of reach", async () => {
    const editor = markupEditor("sms");
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <SmsWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    const segment = view.getByTestId("sms-workspace.preview-segment.1");
    await waitFor(() => expect(segment.textContent).toBe("Hi "));
    expect(view.getAllByTestId("sms-workspace.locked-segment").length).toBeGreaterThan(0);

    segment.textContent = "Hello ";
    fireEvent.input(segment);

    await waitFor(() => expect(editor.saves).toHaveLength(1));
    expect(lastSave(editor.saves)).toBe(SMS_TXT.replace("Hi {{", "Hello {{"));
  });
});

describe("WhatsApp workspace", () => {
  it("shows the parts, buttons and fields of the authored file", async () => {
    const view = render(
      <EditorProvider host={markupEditor("whatsapp").host}>
        <EditorRoot>
          <WhatsAppWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );

    const body = await waitFor(() => view.getByTestId("whatsapp-workspace.body.1"));
    expect(value(body)).toBe("Hi ");
    expect(view.queryByLabelText("Template name")).toBeNull();
    expect(value(view.getByLabelText("Button 1 label"))).toBe("Track order");
    expect(value(view.getByLabelText("Button 1 URL"))).toBe("https://example.com/track");
    expect(value(view.getByLabelText("Button 2 label"))).toBe("Stop");
    await waitFor(() => expect(view.getAllByText("Track order").length).toBeGreaterThan(0));
  });

  it("edits a body segment as an exact replacement", async () => {
    const editor = markupEditor("whatsapp");
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <WhatsAppWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    const body = await waitFor(() => view.getByTestId("whatsapp-workspace.body.3"));

    fireEvent.change(body, { target: { value: ", your parcel shipped." } });

    await waitFor(() => expect(editor.saves).toHaveLength(1));
    expect(lastSave(editor.saves)).toBe(
      WHATSAPP_HTML.replace(", your order shipped.", ", your parcel shipped."),
    );
  });

  it("adds and removes a button", async () => {
    const editor = markupEditor("whatsapp");
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <WhatsAppWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    fireEvent.click(await waitFor(() => view.getByTestId("whatsapp-workspace.add-button")));

    await waitFor(() => expect(editor.saves).toHaveLength(1));
    expect(lastSave(editor.saves)).toContain(
      "<wa-reply>Stop</wa-reply>\n  <wa-reply>Reply</wa-reply>",
    );
    await waitFor(() => expect(view.getByLabelText("Button 3 label")).toBeTruthy());

    fireEvent.click(view.getByLabelText("Remove button 3"));
    await waitFor(() => expect(editor.saves).toHaveLength(2));
    expect(lastSave(editor.saves)).toBe(WHATSAPP_HTML);
  });

  it("edits the text of a header that also reads the input", async () => {
    const editor = markupEditor("whatsapp");
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <WhatsAppWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    // The header reads "Order {{ orderId }}": editing its text leaves the placeholder.
    const header = await waitFor(() => view.getByTestId("whatsapp-workspace.slot.header"));
    fireEvent.change(header, { target: { value: "Ref " } });
    await waitFor(() => expect(editor.saves).toHaveLength(1));
    expect(lastSave(editor.saves)).toBe(
      WHATSAPP_HTML.replace("<wa-header>Order ", "<wa-header>Ref "),
    );
  });

  it("refuses an edit that stops the message compiling and says why", async () => {
    const source = WHATSAPP_HTML.replace(
      "<wa-body>Hi {{ name }}, your order shipped.</wa-body>",
      "<wa-body>Hello</wa-body>",
    );
    const editor = markupEditor("whatsapp", source);
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <WhatsAppWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    const body = await waitFor(() => view.getByTestId("whatsapp-workspace.body.1"));
    fireEvent.change(body, { target: { value: "" } });

    await waitFor(() => expect(view.getByTestId("channel-workspace.edit-refusal")).toBeTruthy());
    expect(view.getByTestId("channel-workspace.edit-refusal").textContent).toContain("body");
    expect(editor.saves).toHaveLength(0);
    expect(value(body)).toBe("Hello");
  });
});

describe("the files of a project", () => {
  const beside = {
    "templates/shipped/examples/standard.json": JSON.stringify({ name: "Ada", code: "P-1" }),
  };

  it("edits an SMS file around its placeholders and offers nothing the file cannot say", async () => {
    const source = "Hi {{ name }}, parcel {{ code }} moved.\n";
    const editor = markupEditor("sms", source, { file: "templates/shipped/sms.txt", beside });
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <SmsWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    const segment = await waitFor(() => view.getByTestId("sms-workspace.body-segment.3"));
    expect(value(segment)).toBe(", parcel ");
    expect(view.queryByTestId("sms-workspace.category")).toBeNull();

    fireEvent.change(segment, { target: { value: ", your parcel " } });
    await waitFor(() => expect(editor.saves).toHaveLength(1));
    expect(lastSave(editor.saves)).toBe(source.replace(", parcel ", ", your parcel "));
    await waitFor(() => expect(view.getByTestId("sms-counter").textContent).toContain("GSM7"));
  });

  it("refuses text that would read as a placeholder", async () => {
    const source = "Hi {{ name }}.\n";
    const editor = markupEditor("sms", source, { file: "templates/shipped/sms.txt", beside });
    let probe: EditorProbe | null = null;
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <SmsWorkspace />
        </EditorRoot>
        <Probe onReady={(next) => (probe = next)} />
      </EditorProvider>,
    );
    const segment = view.getByTestId("sms-workspace.body-segment.1");
    await waitFor(() => expect(value(segment)).toBe("Hi "));
    fireEvent.change(segment, { target: { value: "Hi {{ order }} " } });
    await waitFor(() => expect(probe!.sourceEditError).toBeTruthy());
    expect(editor.saves).toHaveLength(0);
  });

  it("edits a WhatsApp file's parts in place", async () => {
    const source = `<wa-template language="en_US" category="utility">
  <wa-header>Update</wa-header>
  <wa-body>Hi {{ name }}, parcel {{ code }} moved.</wa-body>
</wa-template>
`;
    const editor = markupEditor("whatsapp", source, {
      file: "templates/shipped/whatsapp.html",
      beside,
    });
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <WhatsAppWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    const greeting = await waitFor(() => view.getByTestId("whatsapp-workspace.body.1"));
    expect(value(greeting)).toBe("Hi ");
    fireEvent.change(greeting, { target: { value: "Hello " } });
    await waitFor(() => expect(editor.saves).toHaveLength(1));
    expect(lastSave(editor.saves)).toBe(source.replace("Hi {{", "Hello {{"));
  });

  it("shows a message its form cannot hold, and leaves it to Source", async () => {
    const source = `<wa-template language="en_US" category="marketing">
  <wa-body>New this week.</wa-body>
  <wa-carousel>
    <wa-card>
      <wa-header type="image" src="https://example.com/lamp.jpg" sample="https://example.com/lamp.jpg"></wa-header>
      <wa-body>The lamp</wa-body>
      <wa-reply>Tell me more</wa-reply>
    </wa-card>
    <wa-card>
      <wa-header type="image" src="https://example.com/rope.jpg" sample="https://example.com/rope.jpg"></wa-header>
      <wa-body>The rope</wa-body>
      <wa-reply>Tell me more</wa-reply>
    </wa-card>
  </wa-carousel>
</wa-template>
`;
    const editor = markupEditor("whatsapp", source, {
      file: "templates/shipped/whatsapp.html",
      beside: { "templates/shipped/examples/standard.json": "{}" },
    });
    const view = render(
      <EditorProvider host={editor.host}>
        <EditorRoot>
          <WhatsAppWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    const message = await waitFor(() => view.getByTestId("whatsapp-message"));
    expect(message.textContent).toContain("New this week.");
    expect(message.textContent).toContain("The rope");
    expect(message.querySelectorAll("img")).toHaveLength(2);
    expect(view.queryByTestId("whatsapp-workspace.body.1")).toBeNull();
    expect(view.container.textContent).toContain("edited in Source");
  });
});

describe("a form beside its preview", () => {
  const ASSISTANT: EditorContribution = {
    slot: "rail.assistant",
    id: "assistant",
    render: () => <textarea aria-label="Ask" data-testid="ask" />,
  };
  const opened = async (width: number, contributions: ReadonlyArray<EditorContribution>) => {
    stubFrame(width);
    const view = render(
      <EditorProvider host={markupEditor("whatsapp").host}>
        <EditorRoot contributions={contributions}>
          <WhatsAppWorkspace />
        </EditorRoot>
      </EditorProvider>,
    );
    await waitFor(() => expect(view.getByTestId("whatsapp-workspace.body.1")).toBeTruthy());
    const hidden = (id: string) => view.getByTestId(id).closest("[hidden]") !== null;
    return { view, hidden };
  };

  it("shows all of it where it fits, with no tabs", async () => {
    const { view, hidden } = await opened(1440, [ASSISTANT]);
    expect(view.queryByTestId("channel-panes.tab.edit")).toBeNull();
    expect(hidden("ask")).toBe(false);
    expect(hidden("whatsapp-workspace.body.1")).toBe(false);
  });

  it("is a tab each on a phone, and keeps what is typed in the others", async () => {
    const { view, hidden } = await opened(390, [ASSISTANT]);
    await waitFor(() => expect(hidden("ask")).toBe(true));
    fireEvent.click(view.getByTestId("channel-panes.tab.assistant"));
    await waitFor(() => expect(hidden("ask")).toBe(false));
    expect(hidden("whatsapp-workspace.body.1")).toBe(true);
    fireEvent.change(view.getByTestId("ask"), { target: { value: "Shorter" } });
    fireEvent.click(view.getByTestId("channel-panes.tab.preview"));
    await waitFor(() => expect(hidden("ask")).toBe(true));
    fireEvent.click(view.getByTestId("channel-panes.tab.assistant"));
    expect(value(view.getByTestId("ask"))).toBe("Shorter");
  });

  it("offers no assistant where the host has none", async () => {
    const { view } = await opened(390, []);
    await waitFor(() => expect(view.getByTestId("channel-panes.tab.preview")).toBeTruthy());
    expect(view.queryByTestId("channel-panes.tab.assistant")).toBeNull();
  });
});
