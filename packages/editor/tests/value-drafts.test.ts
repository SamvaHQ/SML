import { describe, expect, it } from "@effect/vitest";

import { changedSpan, fieldText, typedInto } from "../src/state/value-drafts";

describe("text typed into a file whose lines end in CRLF", () => {
  const source = "one\r\ntwo\r\n\r\nthree\r\n";
  it.each([
    ["a word", "one\n2\n\nthree\n", "one\r\n2\r\n\r\nthree\r\n"],
    ["a new line", "one\nand\ntwo\n\nthree\n", "one\r\nand\r\ntwo\r\n\r\nthree\r\n"],
    ["an empty line", "one\n\ntwo\n\nthree\n", "one\r\n\r\ntwo\r\n\r\nthree\r\n"],
    ["two lines joined", "onetwo\n\nthree\n", "onetwo\r\n\r\nthree\r\n"],
    ["the last line ending gone", "one\ntwo\n\nthree", "one\r\ntwo\r\n\r\nthree"],
    ["words before the first line", "0 one\ntwo\n\nthree\n", "0 one\r\ntwo\r\n\r\nthree\r\n"],
    ["nothing", "one\ntwo\n\nthree\n", source],
    ["everything gone", "", ""],
  ])("keeps every other ending: %s", (_what, typed, after) => {
    expect(typedInto(source, typed)).toBe(after);
    expect(fieldText(after)).toBe(typed);
  });

  it("leaves the endings of a file that mixes them where they are", () => {
    const mixed = "a\nb\r\nc\nd\r\n";
    const after = typedInto(mixed, "a\nb\nsea\nd\n");
    expect(after).toBe("a\nb\r\nsea\nd\r\n");
    expect(changedSpan(mixed, after)).toMatchObject({ before: "c", after: "sea" });
  });

  it("is the typed text for a file with line feeds", () => {
    expect(typedInto("a\nb", "a\nc")).toBe("a\nc");
  });
});
