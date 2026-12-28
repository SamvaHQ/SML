import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import {
  render,
  RenderError,
  type CompiledTemplate,
  type RenderedWhatsApp,
} from "@samva/markup/render";

import { editProject, loadProject, type LoadedProject } from "../src/project";

// The Fieldwork project (`examples/fieldwork`) as its author has it: what each message says for an
// order, what a missing or hostile value does, and what one edit changes.

const FIELDWORK = resolve(import.meta.dirname, "../../../examples/fieldwork");
const EMAIL = "templates/shipped/email.html";
const SHELL = "components/brand-email.html";

let root: string;
let project: LoadedProject;

const load = () => loadProject({ root, assetBase: "https://assets.example.com" });
const compiledIn = (loaded: LoadedProject, id: string): CompiledTemplate => {
  const entry = loaded.catalog.templates.find((item) => item.id === id);
  expect(entry, id).toBeDefined();
  return entry!.compiled;
};
const compiled = (id: string) => compiledIn(project, id);
const read = (path: string) => readFile(join(root, path), "utf8");
const example = async (name: string) =>
  JSON.parse(await read(`templates/shipped/examples/${name}.json`));
const urlOf = (message: RenderedWhatsApp) =>
  message.buttons.flatMap((button) => (button.type === "url" ? [button.url] : []));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "samva-fieldwork-"));
  await cp(FIELDWORK, root, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|dist)(?:\/|$)/.test(path.slice(FIELDWORK.length)),
  });
  project = await load();
});
afterEach(() => rm(root, { recursive: true, force: true }));

const visible = (html: string) =>
  html
    .replaceAll(/<!--[\s\S]*?-->|<head[\s\S]*?<\/head>|<[^>]+>/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();

describe("the shipped message", () => {
  it("says the same order in email, on the web and in plain text", async () => {
    const input = await example("standard");
    const email = render(compiled("shipped-email"), input, { target: "email" });
    const web = render(compiled("shipped-email"), input, { target: "web" });
    expect(email.subject).toBe("Order FW-2841 has shipped");
    expect(email.preheader).toBe("Follow your delivery");
    for (const said of [visible(email.html), visible(web.html), email.text.replaceAll(/\s+/g, " ")])
      expect(said).toMatch(
        /Your gear is on its way.*Thanks, Mina\..*Trail pack.*\$249\.00.*Rain cover.*\$24\.00.*Track order/,
      );
    for (const linked of [email.html, web.html, email.text])
      expect(linked).toContain("https://example.com/t/a93");
  });

  it("keeps every row of a longer order in its order", async () => {
    const input = await example("split");
    const { text } = render(compiled("shipped-email"), input, { target: "email" });
    const at = input.order.items.map((item: { readonly name: string }) => text.indexOf(item.name));
    expect(at).toHaveLength(5);
    expect(at).toEqual(at.toSorted((left: number, right: number) => left - right));
    expect(at.every((index: number) => index >= 0)).toBe(true);
  });

  it("carries the order to WhatsApp and SMS", async () => {
    const input = await example("standard");
    const whatsapp = render(compiled("shipped-whatsapp"), input, { target: "whatsapp" });
    expect(whatsapp).toMatchObject({ header: { text: "Shipment update" } });
    expect(whatsapp.body).toContain("Hi Mina, order *FW-2841*");
    expect(urlOf(whatsapp)).toEqual(["https://example.com/t/a93"]);
    const sms = render(compiled("shipped-sms"), input, { target: "sms" });
    expect(sms.text).toContain("FW-2841");
    expect(sms.text).toContain("https://example.com/t/a93");
    expect(sms.segments.segmentCount).toBe(1);
  });

  it("drops the greeting without a name, and refuses the WhatsApp message that needs one", async () => {
    const { order } = await example("standard");
    const email = render(compiled("shipped-email"), { order }, { target: "email" });
    expect(email.html).not.toMatch(/Thanks|undefined|\{\{/);
    expect(email.text).not.toMatch(/Thanks|undefined|\{\{/);
    expect(() => render(compiled("shipped-whatsapp"), { order }, { target: "whatsapp" })).toThrow(
      RenderError,
    );
    const least = { order: { number: order.number, trackingId: order.trackingId } };
    expect(render(compiled("shipped-sms"), least, { target: "sms" }).text).toBe(
      render(compiled("shipped-sms"), await example("standard"), { target: "sms" }).text,
    );
  });

  it("refuses an email with no tracking address and one that would run", async () => {
    const { customer, order } = await example("standard");
    const { trackingUrl: _, ...unlinked } = order;
    const send = (next: unknown) => () =>
      render(compiled("shipped-email"), { customer, order: next }, { target: "email" });
    expect(send(unlinked)).toThrow(RenderError);
    for (const url of ["javascript:alert(1)", "data:text/html,x", " JaVaScRiPt:alert(1)"])
      expect(send({ ...order, trackingUrl: url })).toThrow(RenderError);
  });

  it("writes markup in a value as text", async () => {
    const input = await example("standard");
    input.customer.firstName = `<img src=x onerror="alert(1)">`;
    input.order.items[0].name = "</td><script>alert(1)</script>";
    const { html, text } = render(compiled("shipped-email"), input, { target: "email" });
    expect(html).not.toMatch(/<script|<img src=x/);
    expect(html).toContain("&lt;script&gt;");
    expect(text).toContain("</td><script>alert(1)</script>");
  });
});

describe("one edit to the action's label", () => {
  const relabel = async (loaded: LoadedProject) => {
    const { trace } = loaded.catalog.templates.find((entry) => entry.id === "shipped-email")!;
    const label = trace!.values.find(
      (value) => value.action !== undefined && value.attribute === undefined,
    )!.source;
    return editProject(
      { root },
      {
        template: "shipped-email",
        revision: trace!.revision,
        file: label.file,
        replacements: [
          { start: label.start, end: label.end, before: "Track order", after: "Follow shipment" },
        ],
      },
    );
  };

  it("changes the words where the message uses the button, and nothing else", async () => {
    const input = await example("standard");
    const source = await read(EMAIL);
    const result = await relabel(project);
    expect(result).toMatchObject({ ok: true, templates: [{ id: "shipped-email" }] });
    const after = await load();
    const changed = Object.keys(after.files).filter(
      (path) =>
        Buffer.compare(Buffer.from(after.files[path]!), Buffer.from(project.files[path]!)) !== 0,
    );
    expect(changed).toEqual([EMAIL]);
    expect(await read(EMAIL)).toBe(source.replace("Track order", "Follow shipment"));

    for (const target of ["email", "web"] as const) {
      const was = render(compiled("shipped-email"), input, { target });
      const is = render(compiledIn(after, "shipped-email"), input, { target });
      expect(is.html).toBe(was.html.replaceAll("Track order", "Follow shipment"));
      expect(is.html).toContain("Follow shipment");
    }
    expect(render(compiledIn(after, "shipped-email"), input, { target: "email" }).text).toContain(
      "Follow shipment (https://example.com/t/a93)",
    );
    for (const id of ["reset-email", "shipped-sms", "shipped-whatsapp"])
      expect(compiledIn(after, id)).toEqual(compiled(id));
  });

  it("is refused after someone else's edit to a shared file, whose bytes stay", async () => {
    const shell = (await read(SHELL)).replace(
      "Questions? Reply to this email.",
      "Questions? We’re here.",
    );
    await writeFile(join(root, SHELL), shell);
    const source = await read(EMAIL);
    expect(await relabel(project)).toMatchObject({ ok: false, kind: "stale" });
    expect(await read(EMAIL)).toBe(source);

    expect(await relabel(await load())).toMatchObject({ ok: true });
    expect(await read(SHELL)).toBe(shell);
    const after = render(
      compiledIn(await load(), "shipped-email"),
      { order: { number: "FW-1", trackingUrl: "https://example.com/t/z", items: [] } },
      { target: "email" },
    ).text;
    expect(after).toContain("Questions? We’re here.");
    expect(after).toContain("Follow shipment (https://example.com/t/z)");
  });

  it("follows a swapped mark into every message that shows it", async () => {
    const shell = await read(SHELL);
    const start = shell.indexOf("../assets/mark.png");
    const { trace } = project.catalog.templates.find((entry) => entry.id === "shipped-email")!;
    await writeFile(join(root, "assets/mark-new.png"), project.files["assets/mark-dark.png"]!);
    const result = await editProject(
      { root },
      {
        template: "shipped-email",
        revision: trace!.revision,
        file: SHELL,
        replacements: [
          { start, end: start + 18, before: "../assets/mark.png", after: "../assets/mark-new.png" },
        ],
      },
    );
    expect(result.ok && result.templates.map((item) => item.id)).toEqual([
      "order-confirmed-email",
      "reset-email",
      "shipped-email",
      "terms-email",
      "welcome-email",
    ]);
  });
});
