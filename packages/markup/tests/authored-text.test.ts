import { describe, expect, it } from "@effect/vitest";

import { compileTemplate } from "../src/compiler";
import {
  applySourceReplacements,
  attributeEdit,
  authoredFields,
  conditionEdit,
  textEdit,
  type SourceProposal,
} from "../src/edit";
import { render } from "../src/render";

const ENTRY = "templates/welcome/email.html";

const at = (source: string, markup: string) => ({ start: source.indexOf(markup) });

const applied = (source: string, proposal: SourceProposal, file = ENTRY): string => {
  if (!proposal.ok) throw new Error(proposal.reason);
  const result = applySourceReplacements(source, proposal.edits, { profile: { entry: file } });
  if (!result.ok) throw new Error(result.reason);
  return result.source;
};

const reason = (proposal: SourceProposal): string | undefined =>
  proposal.ok ? undefined : proposal.reason;

describe("authored text", () => {
  const source = [
    "<title>Hi {{ customer.firstName }}</title>",
    "<h1>Good to have you, {{ customer.firstName }}</h1>",
    "<p>",
    "    Fish &amp; chips at noon,",
    "    {{ place }} &copy; us.",
    "</p>",
    "<p>One <strong>two</strong></p>",
    "<p>One <!-- note --> two</p>",
    "",
  ].join("\n");

  it("reads fields where they stand in the words", () => {
    expect(authoredFields(source, ENTRY, at(source, "<h1>"))).toEqual([
      expect.objectContaining({ id: "text", text: "Good to have you, {{ customer.firstName }}" }),
    ]);
    expect(authoredFields(source, ENTRY, at(source, "<p>\n"))[0]?.text).toBe(
      "Fish & chips at noon, {{ place }} © us.",
    );
  });

  it("touches only the words that changed", () => {
    const next = applied(
      source,
      textEdit(source, ENTRY, at(source, "<p>\n"), "Fish & chips at one, {{ place }} © us."),
    );
    expect(next).toBe(source.replace("noon,", "one,"));
  });

  it("adds, moves and removes a field", () => {
    const heading = at(source, "<h1>");
    const next = applied(
      source,
      textEdit(source, ENTRY, heading, "{{customer.firstName}}, meet {{ place }} & <friends>"),
    );
    expect(next).toContain("<h1>{{ customer.firstName }}, meet {{ place }} & &lt;friends></h1>");
    expect(authoredFields(next, ENTRY, heading)[0]?.text).toBe(
      "{{ customer.firstName }}, meet {{ place }} & <friends>",
    );
  });

  it("writes back exactly what it read, whatever the words are", () => {
    for (const text of [
      "a {b} c",
      "{ {{ place }} }",
      "x&amp;y &#123;",
      "tab\u00A0nbsp",
      "R&D <b> \"quoted\" 'single'",
      "{{ place }}{{ place }}",
      "नमस्ते {{ place }} مرحبا",
    ]) {
      const next = applied(source, textEdit(source, ENTRY, at(source, "<h1>"), text));
      expect(authoredFields(next, ENTRY, at(next, "<h1>"))[0]?.text).toBe(text);
    }
  });

  it("refuses text it would flatten or misread, and changes nothing", () => {
    expect(reason(textEdit(source, ENTRY, at(source, "<p>One <strong>"), "x"))).toMatch(/style/);
    expect(reason(textEdit(source, ENTRY, at(source, "<p>One <!--"), "x"))).toMatch(/note/);
    expect(
      reason(textEdit(source, ENTRY, at(source, "<h1>"), "Hi {{ first name }}")),
    ).toBeDefined();
    expect(reason(textEdit(source, ENTRY, at(source, "<h1>"), "Hi {{ name"))).toMatch(/braces/);
  });

  it("leaves words that show double braces to the source", () => {
    const shown = "<p>Type &#123;&#123; code }} now</p>\n";
    const alt = '<img src="a.png" alt="&#123;&#123; code &#125;&#125;">\n';
    for (const markup of [shown, alt])
      expect(authoredFields(markup, ENTRY, { start: 0 }).at(-1)?.refused).toMatch(/double braces/);
    expect(reason(textEdit(shown, ENTRY, { start: 0 }, "Type it"))).toMatch(/double braces/);
  });

  it("keeps the lines of a WhatsApp body and of an SMS", () => {
    const whatsapp =
      '<wa-template category="utility" language="en">\n  <wa-body>\n    Hi {{ name }},\n    your order left.\n  </wa-body>\n</wa-template>\n';
    const file = "templates/w/whatsapp.html";
    const body = at(whatsapp, "<wa-body>");
    expect(authoredFields(whatsapp, file, body)[0]?.text).toBe("Hi {{ name }},\nyour order left.");
    expect(
      applied(whatsapp, textEdit(whatsapp, file, body, "Hi {{ name }},\nit left.\nBye"), file),
    ).toContain("    Hi {{ name }},\n    it left.\n    Bye\n  </wa-body>");
    const sms = "Hi {{ name }}\r\nIt left.\r\n";
    const text = "templates/w/sms.txt";
    expect(authoredFields(sms, text, { start: 0 })[0]?.text).toBe("Hi {{ name }}\nIt left.");
    expect(
      applied(sms, textEdit(sms, text, { start: 0 }, "Hello {{ name }}\nIt left."), text),
    ).toBe("Hello {{ name }}\r\nIt left.\r\n");
  });
});

describe("attributes and conditions", () => {
  const source =
    '<a class="x" data-bind-href="order.url">Go</a>\n<img src=\'a.png\' alt="A">\n<p data-if="note">N</p>\n';

  it("turns a bound address into a written one and back", () => {
    const link = at(source, "<a");
    expect(authoredFields(source, ENTRY, link).map(({ id, text }) => [id, text])).toEqual([
      ["text", "Go"],
      ["href", "{{ order.url }}"],
    ]);
    const other = applied(source, attributeEdit(source, ENTRY, link, "href", "{{ shop.url }}"));
    expect(other).toContain('data-bind-href="shop.url"');
    const literal = applied(
      source,
      attributeEdit(source, ENTRY, link, "href", "https://example.com/?a=1&b=2"),
    );
    expect(literal).toContain('href="https://example.com/?a=1&amp;b=2"');
    expect(literal).not.toContain("data-bind-href");
    expect(
      applied(literal, attributeEdit(literal, ENTRY, link, "href", "https://example.com/{{ id }}")),
    ).toContain('href="https://example.com/{{ id }}"');
  });

  it("adds, changes and removes an attribute and a condition", () => {
    const image = at(source, "<img");
    expect(applied(source, attributeEdit(source, ENTRY, image, "alt", 'The "A"'))).toContain(
      'alt="The &quot;A&quot;"',
    );
    expect(attributeEdit(source, ENTRY, image, "alt", null)).toMatchObject({
      ok: true,
      edits: [{ before: ' alt="A"', after: "" }],
    });
    const note = at(source, "<p");
    expect(applied(source, conditionEdit(source, ENTRY, note, null))).toContain("<p>N</p>");
    expect(applied(source, conditionEdit(source, ENTRY, note, "order.note"))).toContain(
      '<p data-if="order.note">',
    );
    expect(applied(source, conditionEdit(source, ENTRY, at(source, "<a"), "order.url"))).toContain(
      '<a data-if="order.url" class="x"',
    );
  });

  it("shows a greeting with the name and leaves it out without one", async () => {
    const before = "<title>Hi</title>\n<p>Hi {{ customer.firstName }},</p>\n<p>Welcome.</p>\n";
    const next = applied(
      before,
      conditionEdit(before, ENTRY, at(before, "<p>Hi"), "customer.firstName"),
    );
    const { template } = await compileTemplate({
      files: {
        [ENTRY]: next,
        "templates/welcome/examples/standard.json": '{"customer":{"firstName":"Asha"}}',
      },
      entry: ENTRY,
      assetBase: "https://assets.example",
    });
    const text = (input: unknown) => render(template!, input, { target: "email" }).html;
    expect(text({ customer: { firstName: "Asha" } })).toContain("Hi Asha,");
    expect(text({ customer: {} })).not.toContain("Hi ,");
    expect(text({ customer: {} })).toContain("Welcome.");
  });
});
