/**
 * @vitest-environment happy-dom
 * @jsxImportSource react
 */
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

import { EditorMessageSwitch, type MessageVariant } from "../src/chrome/message-switch";
import { EditorRoot } from "../src/chrome/shell";
import { EditorProvider } from "../src/state/provider";
import { stubFrame } from "./frame";
import { mockEditor } from "./mock-host";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const VARIANTS: ReadonlyArray<MessageVariant> = [
  { id: "sms.fr", channel: "sms", locale: "fr" },
  { id: "email.fr", channel: "email", locale: "fr" },
  { id: "email", channel: "email" },
  { id: "sms", channel: "sms" },
  { id: "whatsapp", channel: "whatsapp" },
];

const mounted = async (value: string, variants = VARIANTS, width = 1440) => {
  stubFrame(width);
  const onSelect = vi.fn();
  const view = render(
    <EditorProvider host={(await mockEditor()).host}>
      <EditorRoot>
        <EditorMessageSwitch variants={variants} value={value} onSelect={onSelect} />
      </EditorRoot>
    </EditorProvider>,
  );
  await waitFor(() =>
    expect(view.container.querySelector('[data-slot="editor-message-switch"]')).not.toBeNull(),
  );
  return { view, onSelect };
};

describe("the channels and languages of one message", () => {
  it("keeps the language across channels, and falls back where a channel lacks it", async () => {
    const { view, onSelect } = await mounted("email.fr");
    fireEvent.click(view.getByTestId("message-switch.sms"));
    expect(onSelect).toHaveBeenLastCalledWith("sms.fr");
    fireEvent.click(view.getByTestId("message-switch.whatsapp"));
    expect(onSelect).toHaveBeenLastCalledWith("whatsapp");
    const language = view.getByTestId("message-switch.language") as HTMLSelectElement;
    expect([...language.options].map(({ value }) => value)).toEqual(["email", "email.fr"]);
    fireEvent.change(language, { target: { value: "email" } });
    expect(onSelect).toHaveBeenLastCalledWith("email");
  });

  it("is a menu on a phone", async () => {
    const { view, onSelect } = await mounted("email", VARIANTS, 390);
    // It is drawn as an icon, and still says what it is and what it is set to.
    const channel = (await view.findByTestId("message-switch.channel")) as HTMLSelectElement;
    expect(channel.getAttribute("aria-label")).toBe("Channel");
    expect(channel.selectedOptions[0]!.text).toBe("Email");
    fireEvent.change(channel, { target: { value: "sms" } });
    expect(onSelect).toHaveBeenLastCalledWith("sms");
  });

  it("draws nothing to choose from for a message with one channel and language", async () => {
    const { view } = await mounted("email", [{ id: "email", channel: "email" }]);
    expect(view.container.querySelector("button, select")).toBeNull();
  });
});
