import { describe, expect, it } from "@effect/vitest";

import { compareContracts, compileTemplate, entryContract } from "../src/compiler";
import { render, whatsappSend } from "../src/render";

// One `prepare.js` serves every message beside it. Each message carries the part of it that it
// reads: what another message shows can neither be asked of its input nor stop its send.

const DIR = "templates/order";
type Entry = "email.html" | "sms.txt" | "whatsapp.html";
type Files = Readonly<Record<string, unknown>>;

const COUNT = "You have {{ view.count }} items.";
const message = (body: string, language = "en_US") =>
  `<wa-template language="${language}" category="utility"><wa-body>${body}</wa-body></wa-template>`;
/** `count` is every message's, `promo` and `total` the email's alone. */
const BOTH = `import { fmt } from "@samva/markup/fmt";
export function prepare({ items, promo, total, currency }) {
  const code = promo.code.toUpperCase();
  return { count: items.length, promo: code, total: fmt.money(total, currency) };
}
`;
const COUNT_ALONE = `export function prepare({ items }) {
  return { count: items.length, promo: "", total: "" };
}
`;
const INPUT = { items: [1, 2], promo: { code: "a" }, total: 5, currency: "USD" };
const FILES: Files = {
  "email.html": "<title>Order</title><p>{{ view.promo }} {{ view.total }}</p>",
  "sms.txt": COUNT,
  "whatsapp.html": message(COUNT),
  "whatsapp.review.json": { items: [1] },
  "prepare.js": BOTH,
  "examples/standard.json": INPUT,
};
const SCHEMA = {
  type: "object",
  required: ["items", "promo", "total", "currency"],
  properties: {
    items: { type: "array", items: { type: "number" } },
    promo: { type: "object", required: ["code"], properties: { code: { type: "string" } } },
    total: { type: "number" },
    currency: { type: "string" },
  },
};

const compile = async (entry: string, more: Files = {}) => {
  const files = Object.entries({ ...FILES, ...more }).map(([name, value]) => [
    name.startsWith("locales/") ? name : `${DIR}/${name}`,
    typeof value === "string" ? value : JSON.stringify(value),
  ]);
  const result = await compileTemplate({
    files: Object.fromEntries(files) as Record<string, string>,
    entry: `${DIR}/${entry}`,
    assetBase: "https://assets.example",
    tailwind: false,
  });
  expect(result.diagnostics).toEqual([]);
  return { ...result, template: result.template! };
};
const textOf = (entry: Entry, template: Awaited<ReturnType<typeof compile>>["template"]) =>
  entry === "sms.txt"
    ? (input: unknown) => render(template, input, { target: "sms" }).text
    : (input: unknown) => render(template, input, { target: "whatsapp" }).body;

describe("a preparation several messages share", () => {
  describe.each<Entry>(["sms.txt", "whatsapp.html"])("%s", (entry) => {
    it.each<[string, Files]>([
      ["its examples", {}],
      ["the family's schema", { "schema.json": SCHEMA }],
    ])("asks only for what it shows, by %s", async (_name, more) => {
      const { template, registration } = await compile(entry, more);
      expect(Object.keys(template.schema.properties as object)).toEqual(["items"]);
      expect(JSON.stringify(template)).not.toMatch(/promo|currency|total/);
      const text = textOf(entry, template);
      expect(text({ items: [1, 2] })).toBe("You have 2 items.");
      // The email's own values are neither checked nor computed here.
      expect(text({ items: [1, 2], total: "five", currency: "dollars", promo: null })).toBe(
        "You have 2 items.",
      );
      if (entry === "whatsapp.html") expect(registration).toMatchObject({ complete: true });
    });

    it("keeps its contract when only the email's values change", async () => {
      const contract = async (prepare: string) =>
        entryContract(await compile(entry, { "prepare.js": prepare, "schema.json": SCHEMA }));
      const [before, after] = [await contract(COUNT_ALONE), await contract(BOTH)];
      expect(compareContracts([before], [after])).toEqual([]);
      expect(after.digests).toEqual(before.digests);
    });
  });

  it("still holds the email to all it reads", async () => {
    const { template } = await compile("email.html");
    const show = (input: unknown) => render(template, input, { target: "email" }).text;
    expect(show(INPUT)).toContain("A $5.00");
    expect(show({ ...INPUT, items: null })).toContain("A $5.00");
    expect(() => show({ ...INPUT, promo: undefined })).toThrow("has no promo");
    expect(() => show({ ...INPUT, currency: "dollars" })).toThrow("dollars");
  });

  it("keeps the changes a shown value depends on", async () => {
    const { template } = await compile("sms.txt", {
      "prepare.js": `export function prepare({ items, promo }) {
  const kept = [];
  const same = kept;
  const codes = [];
  for (const item of items) {
    codes.push(promo.code);
    if (item === 0) continue;
    same.push(item);
  }
  return { count: kept.length, promo: codes.length };
}
`,
      "email.html": "<title>Order</title><p>{{ view.promo }}</p>",
    });
    expect(JSON.stringify(template)).not.toContain("promo");
    expect(render(template, { items: [1, 0, 2] }, { target: "sms" }).text).toBe(
      "You have 2 items.",
    );
  });
});

describe("a registration's examples", () => {
  const PREPARE = `import { fmt } from "@samva/markup/fmt";
export function prepare({ amount, due }) {
  return { amount: fmt.money(amount, "EUR"), due: fmt.date(due) };
}
`;
  const DUE = { amount: 1234.5, due: "2026-03-01T23:30:00Z" };

  it("are formatted as a send is, in the entry's language and time zone", async () => {
    const { registration, template } = await compile("whatsapp.de.html", {
      "whatsapp.de.html": message("Summe {{ view.amount }} am {{ view.due }} fällig.", "de"),
      "email.html": "<title>Rechnung</title><p>{{ view.amount }}</p>",
      "sms.txt": "{{ view.due }}",
      "prepare.js": PREPARE,
      "examples/standard.json": DUE,
      "whatsapp.review.json": { amount: 1234.5, due: "2026-03-01T23:30:00Z" },
      "locales/de.json": {
        default: true,
        timeZone: "Europe/Berlin",
        dateStyle: "long",
        strings: {},
      },
    });
    const values = JSON.stringify(whatsappSend(template, DUE))
      .match(/(?<="text":")[^"]+/g)!
      .map(String);
    // 23:30 UTC on March 1 is March 2 in Berlin.
    expect(values).toEqual(["1.234,50\u00a0€", "2. März 2026"]);
    expect(JSON.stringify(registration)).toContain(
      JSON.stringify({ body_text: [values] }).slice(1, -1),
    );
  });
});

describe("an entry's identity", () => {
  it("stays when a direct value becomes a prepared one", async () => {
    const at = async (binding: string) =>
      entryContract(
        await compile("whatsapp.html", {
          "whatsapp.html": message(`Hi {{ ${binding} }}, thanks.`),
          "prepare.js": "export function prepare({ name }) {\n  return { name };\n}\n",
          "email.html": "<title>Hi</title><p>{{ name }}</p>",
          "sms.txt": "Hi {{ name }}",
          "examples/standard.json": { name: "Ada" },
          "whatsapp.review.json": { name: "Ada" },
        }),
      );
    const [before, after] = [await at("name"), await at("view.name")];
    expect([before.locale, after.locale]).toEqual([undefined, undefined]);
    const changes = compareContracts([before], [after]);
    expect(changes.filter(({ change }) => /^entry-/.test(change))).toEqual([]);
    expect(changes.filter(({ review }) => review === "binding")).toMatchObject([
      { path: "body.1", change: "parameter-remapped" },
    ]);
    expect(changes.filter(({ review }) => review === "registration")).toEqual([]);
  });

  it("stays when an email states the language it is written in", async () => {
    const at = async (open: string) =>
      entryContract(
        await compile("email.html", {
          "email.html": `${open}<head><title>Order</title></head><body><p>{{ view.promo }}</p></body></html>`,
        }),
      );
    expect(compareContracts([await at("<html>")], [await at('<html lang="en-US">')])).toEqual([]);
  });
});

describe("a value a preparation leaves blank", () => {
  it("is refused by a WhatsApp preview as by its send", async () => {
    const { template } = await compile("whatsapp.html", {
      "whatsapp.html": message("Hi {{ view.name }}, thanks."),
      "prepare.js": "export function prepare({ name }) {\n  return { name: name.trim() };\n}\n",
      "email.html": "<title>Hi</title><p>{{ name }}</p>",
      "sms.txt": "Hi {{ name }}",
      "examples/standard.json": { name: "Ada" },
      "whatsapp.review.json": { name: "Ada" },
    });
    const show = (name: string) => render(template, { name }, { target: "whatsapp" });
    expect(show(" Ada ")).toEqual({
      language: "en_US",
      category: "utility",
      body: "Hi Ada, thanks.",
      buttons: [],
    });
    expect(() => show("  ")).toThrow("The value of {{1}} in the body is blank.");
    expect(() => whatsappSend(template, { name: "  " })).toThrow("is blank");
  });
});

describe("a value counted at the start of a loop's turns", () => {
  it.each([
    [
      "a default of the row, with a break",
      `const again = () => { counted.push(1); return "Parcel"; };
  for (const { id, title = again() } of order.items) {
    if (id === "end") break;
    shown.push(title);
  }`,
      4,
    ],
    [
      "the limit, with a break",
      `const again = () => { counted.push(1); return order.items.length; };
  for (let i = 0; i < again(); i++) {
    if (i === 2) break;
    shown.push(order.items[i].id);
  }`,
      3,
    ],
    [
      "the limit, with a return from a helper",
      `const again = () => { counted.push(1); return order.items.length; };
  const show = () => {
    for (let i = 0; i < again(); i++) {
      if (order.items[i].id === "end") return;
      shown.push(order.items[i].id);
    }
  };
  show();`,
      4,
    ],
  ])("is the same in every message: %s", async (_, loop, count) => {
    const input = {
      order: {
        items: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "end" }, { id: "d", title: "Tent" }],
      },
    };
    const files = {
      "email.html":
        '<title>T</title><p data-each="l in view.shown">{{ l }}</p><p>{{ view.count }}</p>',
      "sms.txt": "{{ view.count }}",
      "whatsapp.html": message("There are {{ view.count }} here."),
      "whatsapp.review.json": input,
      "prepare.js": `export function prepare({ order }) {
  const counted = [];
  const shown = [];
  ${loop}
  return { shown, count: counted.length };
}
`,
      "examples/standard.json": input,
    };
    const [email, sms, whatsapp] = await Promise.all(
      ["email.html", "sms.txt", "whatsapp.html"].map((entry) => compile(entry, files)),
    );
    expect(render(email!.template, input, { target: "email" }).text).toMatch(
      new RegExp(`\\b${count}$`),
    );
    expect(render(sms!.template, input, { target: "sms" }).text).toBe(String(count));
    expect(render(whatsapp!.template, input, { target: "whatsapp" }).body).toBe(
      `There are ${count} here.`,
    );
  });
});
