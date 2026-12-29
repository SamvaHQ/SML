import { describe, expect, it } from "@effect/vitest";
import { renderedFooterMarkers } from "@samva/markup/brand";
import { compileTemplate } from "@samva/markup/compiler";
import { previewEmail } from "@samva/markup/edit";
import { render, type RenderedPage, type Target } from "@samva/markup/render";

import {
  compileProject,
  renderChannelFixture,
  renderEmailFixtures,
  type TemplateChannel,
} from "../src/compile";
import { emailMessage, multiChannelMessage, THEME } from "./support/project";

describe("compiled package entries and fixture render target API", () => {
  it("imports the published compiler, brand, edit and render entries without initialization cycles", async () => {
    expect(renderedFooterMarkers('<footer data-samva-footer=""></footer>')).toEqual({
      footer: true,
      unsubscribeLink: false,
    });
    const compiled = await compileTemplate({
      files: emailMessage("templates/published"),
      entry: "templates/published/email.html",
      assetBase: "https://assets.example.test",
    });
    expect(compiled.template).toBeDefined();
    const template = compiled.template!;
    expect(previewEmail(template, compiled.fixtures.first).html).toContain("Hello, Ada");
    const target: Target = "web";
    const page: RenderedPage = render(template, compiled.fixtures.first, { target });
    expect(page.html).toContain("<main");
    expect(page.html).toContain("Hello, Ada");
    expect(page.html).not.toMatch(/<table| style=/);
    expect(page.positions.some(({ tag, src }) => tag === "p" && src !== undefined)).toBe(true);
  });

  it("keeps authored channel results while calling the new markup target option", async () => {
    const files = { ...multiChannelMessage("templates/order"), "theme.css": THEME };
    const project = await compileProject({
      files,
      entries: [
        "templates/order/email.html",
        "templates/order/sms.txt",
        "templates/order/whatsapp.html",
      ],
      assetBase: "https://assets.example.test",
      theme: { css: THEME, path: "theme.css" },
    });
    expect(project.failures).toEqual([]);
    const of = (channel: TemplateChannel) =>
      project.templates.find((compiled) => compiled.channels.includes(channel))!;
    const entry = of("email");
    const email = renderEmailFixtures(entry);
    expect(email[0]!.diagnostics).toEqual([]);
    expect(email[0]!.rendered?.subject).toBe("Order for Ada");
    expect(renderChannelFixture(of("sms"), "sms", "first")).toEqual({
      ok: true,
      channel: "sms",
      text: "Hi Ada, your order shipped.",
    });
    expect(renderChannelFixture(of("whatsapp"), "whatsapp", "first")).toMatchObject({
      ok: true,
      channel: "whatsapp",
      message: { body: "Hi Ada, your order shipped." },
    });
    expect(render(entry.compiled, entry.fixtures.first, { target: "web" }).html).toContain(
      "Order for Ada",
    );
  });
});
