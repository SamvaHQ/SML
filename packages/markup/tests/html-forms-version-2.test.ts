import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";

import type { CompiledTemplate } from "../src/compiled-template";
import { render, RenderError } from "../src/render";
import { smsSegmentInfo } from "../src/sms-segments";

// A compiled template can hold forms no HTML or text file writes: a template string, a choice
// between two values, a filtered or counted list and columns made from a list. A published message
// keeps them, so the renderer reads them from templates frozen at version 2.

const version2 = (
  name: string,
): {
  readonly template: CompiledTemplate;
  readonly inputs: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
} =>
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, "fixtures/compiled-templates", `static-${name}.golden`),
      "utf8",
    ),
  );

describe("a version 2 email", () => {
  const { template, inputs } = version2("email-bindings");
  const email = (input: unknown) => render(template, input, { target: "email" });

  it("shows template strings, choices and formatted values", () => {
    const { subject, preheader, html } = email(inputs.default);
    expect(subject).toBe("Order A-1 for Ada");
    expect(preheader).toBe("2 items, $84.00");
    expect(html).toContain("Hi Ada");
    expect(html).toContain('href="https://track.example/A-1"');
    expect(html).toContain('title="Track A-1"');
    expect(html).toContain("<p>Pro</p>");
    expect(html).not.toContain("Not vip");
    expect(html).toContain("Many");
    expect(html).toContain("Shirt $84.00");
    expect(html).toContain("Hat $10.00");
  });

  it("filters a list before it repeats it and before it counts it", () => {
    const { html } = email(inputs.default);
    expect(html).toContain("1 of 2 bulk");
    expect(html).toContain("<p>Bulk Shirt</p>");
    expect(html).not.toContain("<p>Bulk Hat</p>");
    expect(html).toContain("<p>Note Gift</p>");
  });

  it("takes the other side of each choice", () => {
    const { html } = email(inputs.bare);
    expect(html).not.toContain("Track");
    expect(html).toContain("<p>Free</p>");
    expect(html).toContain("<p>Not vip</p>");
    expect(html).not.toContain("Many");
    expect(html).toContain("0 of 0 bulk");
  });

  it("gives a conditional class its conditional style", () => {
    expect(email(inputs.default).html).toContain('class="font-bold" style="font-weight:700"');
    expect(email(inputs.bare).html).toContain('class="font-normal" style="font-weight:400"');
  });
});

describe("version 2 columns made from a list", () => {
  const { template, inputs } = version2("email-columns");
  const html = (count: number): string => {
    const items = Array.from({ length: count }, (_, index) => ({
      title: `T${index}`,
      qty: 1,
      price: 1,
    }));
    return render(template, { ...inputs.default, items }, { target: "email" }).html;
  };

  it("makes one table per chunk and keeps the last partial row's cell width", () => {
    const rendered = html(3);
    const cells = rendered.match(/<td class="sml-stack pair"[^>]*>/g);
    expect(cells).toHaveLength(3);
    for (const cell of cells!) expect(cell).toContain('width="50%"');
    // The index restarts in each row.
    expect(rendered).toContain("T0 0");
    expect(rendered).toContain("T1 1");
    expect(rendered).toContain("T2 0");
    expect(html(0)).not.toContain('class="sml-stack');
  });

  it("splits a single row equally, rounded down, for any count", () => {
    for (const [count, width] of [
      [1, 100],
      [2, 50],
      [3, 33],
      [4, 25],
      [6, 16],
      [7, 14],
    ] as const)
      expect(
        html(count).match(new RegExp(`class="sml-stack row" valign="top" width="${width}%"`, "g")),
      ).toHaveLength(count);
  });
});

describe("a version 2 template with three channels", () => {
  const { template, inputs } = version2("channels");

  it("writes an SMS from bindings, conditions, formatters and rows", () => {
    expect(template.sms?.category).toBe("transactional");
    expect(render(template, inputs.default, { target: "sms" }).text).toBe(
      "Hi Ada, order A-1 ships. Priority. Track: https://track.example/A-1 Total $84.00. [Shirt] [Hat]",
    );
    expect(render(template, inputs.bare, { target: "sms" }).text).toBe(
      "Hi Bo, order B-2 ships. Total $5.00.",
    );
  });

  it("renders each channel to its own message shape", () => {
    const email = render(template, inputs.default, { target: "email" });
    expect(Object.keys(email).sort()).toEqual(["html", "preheader", "subject", "text"]);
    expect(email.subject).toBe("Order A-1");
    expect(email.html).toContain("Hi Ada");

    const sms = render(template, inputs.default, { target: "sms" });
    expect(Object.keys(sms).sort()).toEqual(["segments", "text"]);
    expect(sms.segments).toEqual(smsSegmentInfo(sms.text));
    expect(sms.segments).toMatchObject({ encoding: "gsm7", segmentCount: 1 });

    const whatsapp = render(template, inputs.default, { target: "whatsapp" });
    expect(whatsapp).toMatchObject({
      language: "en_US",
      body: "Hi Ada, your order A-1 has shipped.",
    });
    expect(whatsapp.buttons).toBeInstanceOf(Array);
  });

  it("names the channel a template does not declare", () => {
    const { email: _, ...rest } = template;
    expect(() => render(rest, inputs.default, { target: "email" })).toThrow(RenderError);
  });
});
