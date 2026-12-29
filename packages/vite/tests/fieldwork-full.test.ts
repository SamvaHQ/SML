import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { checkInput } from "@samva/markup/compiler";
import { previewEmail } from "@samva/markup/edit";
import {
  render,
  RenderError,
  whatsappRegistrationRequest,
  whatsappSend,
  type CompiledTemplate,
} from "@samva/markup/render";

import { hasErrors, type CompiledEntry } from "../src/compile";
import { editProject, loadProject, type LoadedProject } from "../src/project";

// The larger Fieldwork project (`examples/fieldwork-full`): a prepared message, three languages, a
// whole HTML document, a shared schema and one WhatsApp message of each family.

const SOURCE = resolve(import.meta.dirname, "../../../examples/fieldwork-full");
const SPLIT = "templates/split-shipment";

let root: string;
let project: LoadedProject;

const load = () => loadProject({ root, assetBase: "https://assets.example.com" });
const entryIn = (loaded: LoadedProject, id: string): CompiledEntry => {
  const entry = loaded.catalog.templates.find((item) => item.id === id);
  expect(entry, id).toBeDefined();
  return entry!;
};
const entry = (id: string) => entryIn(project, id);
const read = (path: string) => readFile(join(root, path), "utf8");
const change = async (path: string, from: string, to: string) => {
  const source = await read(path);
  expect(source).toContain(from);
  await writeFile(join(root, path), source.replace(from, to));
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "samva-fieldwork-full-"));
  await cp(SOURCE, root, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|dist)(?:\/|$)/.test(path.slice(SOURCE.length)),
  });
  project = await load();
});
afterEach(() => rm(root, { recursive: true, force: true }));

const visible = (html: string) =>
  html
    .replaceAll(/<!--[\s\S]*?-->|<head[\s\S]*?<\/head>|<style[\s\S]*?<\/style>|<[^>]+>/g, " ")
    .replaceAll(/\u200b/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll(/\s+/g, " ")
    .trim();
const plain = (text: string) => text.replaceAll(/\s+/g, " ");

interface Row {
  readonly id: string;
  readonly shipment: string;
  readonly name: string;
  readonly price: string;
}
const row = (id: string, shipment: string, name = "Trail pack"): Row => ({
  id,
  shipment,
  name,
  price: `$${id.length}.00`,
});
const order = (items: readonly Row[]) => ({
  order: {
    number: "FW-1",
    trackingId: "t1",
    trackingUrl: "https://example.com/t/t1",
    items,
  },
});

it("compiles whole, with nothing to report", () => {
  expect(project.catalog.failures).toEqual([]);
  expect(project.diagnostics).toEqual([]);
  expect(project.catalog.templates.flatMap((item) => item.diagnostics)).toEqual([]);
  expect(project.catalog.templates.map(({ id }) => id)).toEqual([
    "delivered-whatsapp",
    "fit-survey-whatsapp",
    "launch-email",
    "launch-whatsapp",
    "reset-email",
    "reset-email-ar",
    "reset-email-hi",
    "reset-sms",
    "reset-sms-ar",
    "reset-sms-hi",
    "sign-in-sms",
    "sign-in-whatsapp",
    "split-shipment-email",
    "split-shipment-sms",
    "walk-email",
    "walk-sms",
    "weekend-offer-whatsapp",
  ]);
});

describe("an order in several parcels", () => {
  const rendered = (input: unknown, template: CompiledTemplate) => ({
    email: visible(render(template, input, { target: "email" }).html),
    web: visible(render(template, input, { target: "web" }).html),
    text: plain(render(template, input, { target: "email" }).text),
  });

  it("groups by first appearance, shows three of each and counts the rest", () => {
    const { compiled, fixtures } = entry("split-shipment-email");
    expect(compiled).toMatchObject({ sml: 3 });
    for (const said of Object.values(rendered(fixtures["standard"], compiled))) {
      expect(said).toMatch(
        /Parcel A.*Ultralight pack & belt.*CHF 1’234’567\.89.*Spare strap.*Trail map.*1 more.*Parcel B.*Rain cover.*Track order/,
      );
      expect(said).not.toContain("Light clip");
      expect(said.match(/\d more/g)).toHaveLength(1);
    }
  });

  it("follows the input's order, not the parcels' names, and tells equal names apart", () => {
    const { compiled, trace } = entry("split-shipment-email");
    const input = order([row("b1", "B"), row("a1", "A"), row("b2", "B"), row("a2", "A")]);
    expect(rendered(input, compiled).text).toMatch(/Parcel B.*Parcel A/);
    const { selections } = previewEmail(compiled, input, { trace });
    const drawn = new Map(
      selections.flatMap(({ row: at }) => (at?.input === undefined ? [] : [[at.input, at.key]])),
    );
    // Each drawn row names the row of the input it came from, wherever it was moved to.
    expect([...drawn.keys()]).toEqual([
      "order.items.0",
      "order.items.2",
      "order.items.1",
      "order.items.3",
    ]);
    expect(new Set(drawn.values()).size).toBe(4);
  });

  it("travels as data: the same after JSON, and with no author code in it", () => {
    const { compiled, fixtures } = entry("split-shipment-email");
    const wire = JSON.stringify(compiled);
    expect(wire).not.toMatch(/function|=>|groupBy|for \(/);
    expect(
      render(JSON.parse(wire) as CompiledTemplate, fixtures["standard"], { target: "email" }),
    ).toEqual(render(compiled, fixtures["standard"], { target: "email" }));
  });

  it("says nothing that an empty order or a single parcel would make untrue", () => {
    const { compiled, fixtures } = entry("split-shipment-email");
    const one = order([row("a1", "A")]);
    for (const input of [fixtures["empty"], one]) {
      const { subject, preheader } = render(compiled, input, { target: "email" });
      const { text } = rendered(input, compiled);
      const sms = render(entry("split-shipment-sms").compiled, input, { target: "sms" }).text;
      for (const said of [subject, preheader ?? "", text, sms])
        expect(said).not.toMatch(/in parts|more than one|each parcel|on its way|travels/i);
      expect(text).toContain("Track order");
    }
    expect(rendered(one, compiled).text.match(/Parcel A/g)).toHaveLength(1);
  });

  it("shows no parcel for an empty order, takes 80 and 120 rows, and refuses more", () => {
    const { compiled, fixtures, trace } = entry("split-shipment-email");
    expect(rendered(fixtures["empty"], compiled).text).not.toContain("Parcel ");
    for (const count of [80, 120]) {
      const items = Array.from({ length: count }, (_, at) => row(`r${at}`, `P${at % 8}`));
      const { text } = rendered(order(items), compiled);
      expect(text.match(/Parcel P\d/g)).toHaveLength(8);
      expect(text.match(new RegExp(`${count / 8 - 3} more`, "g"))).toHaveLength(8);
    }
    const tooMany = Array.from({ length: 121 }, (_, at) => row(`r${at}`, "A"));
    expect(checkInput(compiled, trace!, order(tooMany))).toMatchObject([
      { message: expect.stringContaining("120") as string },
    ]);
  });

  it("leaves the text message alone when only the email's preparation changes", async () => {
    await change(`${SPLIT}/prepare.js`, "rows.slice(0, 3)", "rows.slice(0, 2)");
    const after = await load();
    expect(entryIn(after, "split-shipment-sms").compiled).toEqual(
      entry("split-shipment-sms").compiled,
    );
    const { compiled, fixtures } = entryIn(after, "split-shipment-email");
    expect(rendered(fixtures["standard"], compiled).text).toContain("2 more");
  });
});

describe("a message in three languages", () => {
  it("keeps the layout and says each language's words, direction and time", () => {
    const show = (id: string) => {
      const { compiled, fixtures } = entry(id);
      return render(compiled, fixtures["standard"], { target: "email" });
    };
    const [en, hi, ar] = [show("reset-email"), show("reset-email-hi"), show("reset-email-ar")];
    expect(en.subject).toBe("Reset your Fieldwork password");
    expect(hi.html).toMatch(/<html[^>]* lang="hi"/);
    expect(ar.html).toMatch(/<html[^>]* lang="ar"[^>]* dir="rtl"/);
    expect(plain(en.text)).toContain("until 12:30 PM. 2 tries left today.");
    expect(plain(hi.text)).toContain("2:00 am तक काम करेगा। आज 2 कोशिशें बाकी हैं।");
    expect(plain(ar.text)).toContain("محاولتان متبقيتان اليوم.");
    for (const { html } of [en, hi, ar]) expect(html).toContain("https://example.com/reset/7c1f");
    const marks = (html: string) => [...html.matchAll(/assets\.example\.com\/([^"]+)"/g)].length;
    expect(marks(ar.html)).toBe(marks(en.html));
    expect(entry("reset-email-ar").assets.map(({ path }) => path)).toEqual([
      "assets/mark-dark.ar.png",
      "assets/mark.ar.png",
    ]);
  });

  it("borrows a missing string only where the language names another to borrow from", async () => {
    await change("locales/hi.json", '"action": "पासवर्ड बदलें",', "");
    await change("locales/ar.json", '"action": "أعد تعيين كلمة المرور",', "");
    const after = await load();
    expect(entryIn(after, "reset-email-hi").diagnostics).toMatchObject([
      { code: "missing-translation", severity: "warning" },
    ]);
    const failed = after.catalog.failures.map(({ id, diagnostics }) => [id, diagnostics[0]!.code]);
    expect(failed).toEqual([["reset-email-ar", "missing-translation"]]);
    expect(entryIn(after, "reset-email").compiled).toEqual(entry("reset-email").compiled);
  });

  it("changes one language when its string is edited where it is written", async () => {
    const { trace } = entry("reset-email-hi");
    const source = await read("locales/hi.json");
    const before = "पासवर्ड बदलें";
    const start = source.indexOf(`"action": "${before}"`) + `"action": "`.length;
    const result = await editProject(
      { root },
      {
        template: "reset-email-hi",
        revision: trace!.revision,
        file: "locales/hi.json",
        replacements: [{ start, end: start + before.length, before, after: "नया पासवर्ड बनाएँ" }],
      },
    );
    expect(result.ok && result.templates.map(({ id }) => id)).toEqual([
      "reset-email-hi",
      "reset-sms-hi",
    ]);
    const after = entryIn(await load(), "reset-email-hi");
    expect(render(after.compiled, after.fixtures["standard"], { target: "email" }).text).toContain(
      "नया पासवर्ड बनाएँ",
    );
  });
});

describe("the WhatsApp messages", () => {
  const send = (id: string, input = entry(id).fixtures["standard"]) =>
    whatsappSend(entry(id).compiled, input);

  it("carries a code as text, and never what Meta reviewed", () => {
    const { compiled, registration } = entry("sign-in-whatsapp");
    expect(JSON.stringify(send("sign-in-whatsapp"))).toContain('"004207"');
    expect(JSON.stringify([compiled, send("sign-in-whatsapp")])).not.toContain("123456");
    expect(registration).toMatchObject({ category: "authentication", complete: true });
    expect(() => send("sign-in-whatsapp", { code: 4207 })).toThrow(RenderError);
  });

  it("has everything Meta reviews, apart from the account's own names for it", () => {
    const requests = project.catalog.templates.flatMap(({ id, registration }) =>
      registration === undefined
        ? []
        : [[id, registration.complete, whatsappRegistrationRequest(registration, { name: id })]],
    );
    expect(requests).toMatchObject([
      ["delivered-whatsapp", true, { unresolved: ["assets/doorstep.png"] }],
      ["fit-survey-whatsapp", true, { unresolved: [] }],
      ["launch-whatsapp", true, { unresolved: ["assets/ridge.png"] }],
      ["sign-in-whatsapp", true, { unresolved: [] }],
      ["weekend-offer-whatsapp", true, { unresolved: [] }],
    ]);
  });

  it("sends each form's own parameters", () => {
    const types = (id: string) =>
      send(id).components.map((item) => (item as { readonly type?: string }).type);
    expect(types("delivered-whatsapp")).toEqual(["header", "body", "button", "button"]);
    expect(types("fit-survey-whatsapp")).toEqual(["body", "button"]);
    expect(types("launch-whatsapp")).toEqual(["body", "carousel"]);
    expect(types("weekend-offer-whatsapp")).toEqual([
      "body",
      "limited_time_offer",
      "button",
      "button",
    ]);
  });

  it("refuses buttons Meta would, where they are written", async () => {
    const path = "templates/delivered/whatsapp.html";
    await change(path, "</wa-url>", "</wa-url>\n  <wa-reply>Thanks</wa-reply>");
    const { failures } = (await load()).catalog;
    expect(failures).toMatchObject([
      {
        id: "delivered-whatsapp",
        diagnostics: [{ code: "whatsapp-button-order", origins: [{ fileName: path }] }],
      },
    ]);
  });
});

describe("a whole document", () => {
  it("keeps its two columns in email and on the web, and says how email draws them", () => {
    const { compiled, fixtures, adaptations } = entry("launch-email");
    const email = render(compiled, fixtures["standard"], { target: "email" });
    const web = render(compiled, fixtures["standard"], { target: "web" });
    expect(email.html.match(/<html/g)).toHaveLength(1);
    expect(email.html).not.toMatch(/display:\s*flex/);
    expect(web.headHints.styles).toContain("display:flex");
    expect(visible(web.html)).toContain("Ridge 40 Forty litres");
    expect(visible(email.html)).toContain("Ridge 40 Forty litres");
    expect(adaptations!.map(({ kind, feature }) => [kind, feature])).toEqual(
      expect.arrayContaining([
        ["fallback", "flex"],
        ["fallback", "grid"],
        ["fallback", "gradient"],
      ]),
    );
    expect(hasErrors(entry("launch-email").diagnostics)).toBe(false);
  });
});
