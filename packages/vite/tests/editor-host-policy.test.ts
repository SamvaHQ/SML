import { describe, expect, it } from "@effect/vitest";

import { createFileHost } from "../editor/src/host";

describe("Vite file host source access", () => {
  it("exposes revision-bound authored source persistence for email", () => {
    const host = createFileHost({ id: "welcome.tsx", sourceKind: "tsx", channel: "email" });

    expect(host.access).toBe("editable");
    expect(host.sourceAccess).toBe("editable");
    expect(host.writer).toBeDefined();
  });

  it("can always show another declared fixture", () => {
    const host = createFileHost({ id: "welcome.tsx", sourceKind: "tsx", channel: "email" });

    expect(host.fixtures?.status).toBe("ready");
  });

  it("offers project edits for an HTML entry alone, and the web page for an email alone", () => {
    const html = createFileHost({
      id: "templates/shipped/sms.txt",
      sourceKind: "html",
      channel: "sms",
    });
    const tsx = createFileHost({ id: "welcome.tsx", sourceKind: "tsx", channel: "email" });

    expect(html.project?.status).toBe("ready");
    expect(html.render).toBeUndefined();
    expect(tsx.project).toBeUndefined();
    expect(tsx.render).toBeDefined();
  });
});
