import { describe, expect, it } from "@effect/vitest";
import type { SourceReplacement } from "@samva/markup/edit";

import { emailOutline } from "../src/chrome/email-outline";
import { messageOutline, placeInMessage, type MessageNode } from "../src/chrome/message-outline";
import {
  agentRequest,
  envelopeValues,
  messageName,
  resolveProjectPath,
  scopeOf,
  selectedValues,
} from "../src/chrome/message-values";
import { BUTTON, FRAME, htmlProjectEditor, PARCEL, USUAL } from "./html-host";

const opened = async () => {
  const editor = await htmlProjectEditor();
  const { initial } = await editor.host.document.open(() => {});
  if (initial.channel !== "email" || initial.message === undefined || initial.render === null)
    expect.unreachable();
  const { message, render } = initial;
  const outline = emailOutline(render.selections);
  const parts = messageOutline(outline, message, render.html);
  const named = (label: string) => {
    const found = [...parts.index.values()].find(({ node }) => node.label === label);
    return found === undefined ? expect.unreachable(label) : found.node;
  };
  return { message, render, outline, parts, named };
};

const drawn = (nodes: ReadonlyArray<MessageNode>, depth = 0): string[] =>
  nodes.flatMap((node) => [
    `${"  ".repeat(depth)}${node.part}: ${node.label}${node.owner === undefined ? "" : ` (${node.owner})`}`,
    ...drawn(node.children, depth + 1),
  ]);

describe("the outline of an HTML message", () => {
  it("names what a reader meets and leaves the layout tables out", async () => {
    const { parts } = await opened();
    expect(drawn(parts.roots)).toEqual([
      "header: Header",
      "  text: Fieldwork (shared)",
      "heading: Your parcel is ready",
      "text: Thanks, Mina.",
      "row: Strap (row)",
      "row: Strap (row)",
      "button: Open parcel",
      "footer: Footer",
      "  text: Reply to this email. (shared)",
    ]);
  });

  it("names an unlisted element by its own words and places it in the part around it", async () => {
    const { outline, parts, render } = await opened();
    const cell = [...outline.index.values()].find(
      ({ tag, row, start, end }) =>
        tag === "td" &&
        row?.input === "order.items.1" &&
        render.html.slice(start, end).includes("$9.00"),
    )!;
    const place = placeInMessage(outline, parts, render.html, cell);
    expect(place).toMatchObject({ part: "text", label: "$9.00" });
    expect(place.around.map(({ label }) => label)).toEqual(["Strap"]);
  });
});

/** The parcel message once a change is made. */
const written = (
  { files }: { readonly files: Readonly<Record<string, string>> },
  { start, end, after }: SourceReplacement,
): string => files[PARCEL]!.slice(0, start) + after + files[PARCEL]!.slice(end);

describe("the values of a selected part", () => {
  it("edits a button's words in the message and names the component its frame comes from", async () => {
    const { message, named } = await opened();
    const [label, link] = selectedValues(
      message,
      named("Open parcel").selection,
      "usual",
      "Button text",
    );
    expect(label).toMatchObject({ kind: "written", label: "Button text", place: { file: PARCEL } });
    expect(label!.edit).toMatchObject({ file: PARCEL, text: "Open parcel" });
    // Only what differs is written, so what the author has around it stays as it is.
    expect(written(message, label!.edit!.replace("See parcel")!)).toContain(">See parcel</");
    expect(link).toMatchObject({ kind: "written", label: "Link" });
    expect(scopeOf(message, PARCEL, "written")).toBe("Only this message uses it.");
    expect(scopeOf(message, BUTTON, "written")).toBe(
      "Shared by 2 messages: Parcel email and Notice email.",
    );
  });

  it("writes a field as a field, and leaves the text alone where it is not whole", async () => {
    const { message, named } = await opened();
    const [label] = selectedValues(message, named("Open parcel").selection, "usual", "Button text");
    expect(written(message, label!.edit!.replace("Open, {{ customer }}")!)).toContain(
      ">Open, {{ customer }}</",
    );
    expect(label!.edit!.replace("Open {{ customer")).toBeNull();
    expect(label!.edit!.refusal!("Open {{ customer")).toBeTruthy();
  });

  it("writes new words as words, never as markup", async () => {
    const { message, named } = await opened();
    const [label] = selectedValues(message, named("Open parcel").selection, "usual", "Button text");
    expect(written(message, label!.edit!.replace("Open <b> & go")!)).toContain(
      ">Open &lt;b> & go</",
    );
  });

  it("follows a row by its key to its own value in the example, with twins beside it", async () => {
    const { message, parts } = await opened();
    const rows = [...parts.index.values()].filter(({ node }) => node.part === "row");
    expect(rows.map(({ node }) => node.selection.row?.key)).toEqual(['["small"]', '["large"]']);
    const [name, price, rule] = selectedValues(message, rows[1]!.node.selection, "usual", "Text");
    expect(name).toMatchObject({ kind: "sent", name: "order.items.1.name", shown: "Strap" });
    expect(price).toMatchObject({ kind: "sent", name: "order.items.1.price", shown: "$9.00" });
    expect(rule).toMatchObject({ kind: "rule", label: "Repeats for each", name: "order.items" });
    const change = name!.edit!.replace("Belt")!;
    const example = message.files[USUAL]!;
    const next = example.slice(0, change.start) + change.after + example.slice(change.end);
    expect(JSON.parse(next).order.items.map((item: { name: string }) => item.name)).toEqual([
      "Strap",
      "Belt",
    ]);
  });

  it("reads the subject as its words and the value your app sends", async () => {
    const { message } = await opened();
    expect(
      envelopeValues(message, "subject", "usual").map(({ kind, shown }) => [kind, shown]),
    ).toEqual([
      ["written", "Order "],
      ["sent", "P-1"],
      ["written", " is ready"],
    ]);
  });

  it("writes a request an agent can act on without this editor", async () => {
    const { message, named } = await opened();
    const values = selectedValues(message, named("Open parcel").selection, "usual", "Button text");
    const request = agentRequest({
      message,
      example: "usual",
      target: "email",
      device: "phone",
      element: "Button: Open parcel",
      values,
      drafts: new Map([[values[0]!.id, "See parcel"]]),
    });
    expect(request).toContain('Change: Change button text to "See parcel".');
    expect(request).toContain("Message: parcel-email");
    expect(request).toContain(`Revision: ${message.trace.revision}`);
    expect(request).toMatch(/Button text \(written\) shows "Open parcel" — .*email\.html:\d+:\d+/);
    expect(request).toContain("sml edit --patch - --dry-run");
  });
});

it("names a message by its folder, channel and language", () => {
  expect(["split-shipment-sms", "reset-email-hi", "weekly"].map(messageName)).toEqual([
    "Split shipment text message",
    "Reset email (hi)",
    "Weekly",
  ]);
});

it("resolves a file named beside another and nothing outside the project", () => {
  expect(resolveProjectPath(FRAME, "../assets/mark.png")).toBe("assets/mark.png");
  expect(resolveProjectPath(FRAME, "../../secret.png")).toBeUndefined();
  expect(resolveProjectPath(FRAME, "https://example.com/mark.png")).toBeUndefined();
});
