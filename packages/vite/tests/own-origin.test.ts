import { describe, expect, it } from "@effect/vitest";

import { isOwnOrigin, type RequestOrigin } from "../src/internal/own-origin";

const PAGE: RequestOrigin = {
  remoteAddress: "127.0.0.1",
  encrypted: false,
  authority: "localhost:5173",
  origin: "http://localhost:5173",
};
const from = (change: Partial<RequestOrigin>) => isOwnOrigin({ ...PAGE, ...change });

describe("the editor's own origin", () => {
  it.each<[string, Partial<RequestOrigin>]>([
    ["localhost", {}],
    ["127.0.0.1", { authority: "127.0.0.1:5173", origin: "http://127.0.0.1:5173" }],
    ["::1", { remoteAddress: "::1", authority: "[::1]:5173", origin: "http://[::1]:5173" }],
    ["an IPv4 peer on an IPv6 socket", { remoteAddress: "::ffff:127.0.0.1" }],
    [
      "a localhost subdomain",
      { authority: "mail.localhost:5173", origin: "http://mail.localhost:5173" },
    ],
    ["the default http port, unwritten", { authority: "localhost", origin: "http://localhost" }],
    ["the default http port, written", { authority: "localhost:80", origin: "http://localhost" }],
    ["https", { encrypted: true, origin: "https://localhost:5173" }],
    [
      "the default https port, written",
      { encrypted: true, authority: "localhost:443", origin: "https://localhost" },
    ],
    ["a host in capitals", { authority: "LocalHost:5173" }],
  ])("is the page itself at %s", (_name, change) => {
    expect(from(change)).toBe(true);
  });

  it.each<[string, Partial<RequestOrigin>]>([
    ["another port", { origin: "http://localhost:3000" }],
    ["no port", { origin: "http://localhost" }],
    ["another loopback name", { origin: "http://127.0.0.1:5173" }],
    ["another loopback address", { origin: "http://[::1]:5173" }],
    ["a localhost subdomain", { origin: "http://mail.localhost:5173" }],
    ["https for an http page", { origin: "https://localhost:5173" }],
    ["http for an https page", { encrypted: true }],
    ["a website", { origin: "https://attacker.example" }],
    ["a name that starts like localhost", { origin: "http://localhost.attacker.example:5173" }],
    ["no origin", { origin: undefined }],
    ["an empty origin", { origin: "" }],
    ["an opaque origin", { origin: "null" }],
    ["a trailing slash", { origin: "http://localhost:5173/" }],
    ["a path", { origin: "http://localhost:5173/editor" }],
    ["credentials", { origin: "http://me:secret@localhost:5173" }],
    ["a list", { origin: "http://localhost:5173, http://localhost:5173" }],
    ["no scheme", { origin: "localhost:5173" }],
    ["another scheme", { origin: "file://localhost:5173" }],
  ])("is not %s", (_name, change) => {
    expect(from(change)).toBe(false);
  });

  it("is refused at an address that is not this machine's own, even when they agree", () => {
    const rebound = { authority: "attacker.example:5173", origin: "http://attacker.example:5173" };
    expect(from(rebound)).toBe(false);
    expect(from({ authority: "192.168.1.20:5173", origin: "http://192.168.1.20:5173" })).toBe(
      false,
    );
  });

  it("is refused for a peer elsewhere, a missing address and one no browser sends", () => {
    expect(from({ remoteAddress: "192.168.1.20" })).toBe(false);
    expect(from({ remoteAddress: undefined })).toBe(false);
    for (const authority of [
      undefined,
      "",
      "localhost:port",
      "localhost:99999",
      "me@localhost:5173",
      "localhost:5173/editor",
      "localhost:5173?a",
    ])
      expect(from({ authority })).toBe(false);
  });
});
