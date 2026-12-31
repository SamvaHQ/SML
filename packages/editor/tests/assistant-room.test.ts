import { describe, expect, it } from "@effect/vitest";

import { roomAbove } from "../src/chrome/assistant-room";

describe("the room a keyboard leaves", () => {
  it("is the top of the frame while nothing has scrolled", () => {
    expect(roomAbove({ page: 549, top: 0, height: 287, scale: 1, frame: 0 })).toEqual({
      top: 0,
      height: 287,
    });
  });

  it("follows a browser that scrolls the field into view", () => {
    expect(roomAbove({ page: 549, top: 262, height: 287, scale: 1, frame: 0 })).toEqual({
      top: 262,
      height: 287,
    });
  });

  // What Safari on an iPhone SE reports once it has zoomed in on a field with small text.
  it("stays on the page, and as tall as without the zoom", () => {
    expect(roomAbove({ page: 549, top: 313, height: 233, scale: 1.232, frame: 0 })).toEqual({
      top: 262,
      height: 287,
    });
  });

  it("starts at the frame where a host's page stands above it", () => {
    expect(roomAbove({ page: 700, top: 100, height: 400, scale: 1, frame: 60 })).toEqual({
      top: 40,
      height: 400,
    });
    expect(roomAbove({ page: 700, top: 0, height: 400, scale: 1, frame: 60 }).top).toBe(0);
  });
});
