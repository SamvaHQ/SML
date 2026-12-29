import { describe, expect, it } from "@effect/vitest";

import { createFileHost } from "../editor/src/host";

describe("Vite file host source access", () => {
  it("exposes revision-bound authored source persistence for email", () => {
    const host = createFileHost({ id: "templates/welcome/email.html", channel: "email" });

    expect(host.access).toBe("editable");
    expect(host.sourceAccess).toBe("editable");
    expect(host.writer).toBeDefined();
  });

  it("can always show another declared fixture", () => {
    const host = createFileHost({ id: "templates/welcome/email.html", channel: "email" });

    expect(host.fixtures?.status).toBe("ready");
  });

  it("offers project edits for every entry, and the web page for an email alone", () => {
    const sms = createFileHost({ id: "templates/shipped/sms.txt", channel: "sms" });
    const email = createFileHost({ id: "templates/shipped/email.html", channel: "email" });

    expect(sms.project?.status).toBe("ready");
    expect(sms.render).toBeUndefined();
    expect(email.project?.status).toBe("ready");
    expect(email.render).toBeDefined();
  });
});
