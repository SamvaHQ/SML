import { describe, expect, it } from "@effect/vitest";

import { applySourceReplacements, planReversal, type SourceReplacement } from "../src/edit";

const FILE = "templates/note/email.html";
const START = `<h1 class="text-3xl">First title</h1>
<p class="my-4 text-base">Some words here.</p>
<p><a href="https://example.com/a">Open</a></p>
`;

const change = (source: string, before: string, after: string): SourceReplacement => {
  const start = source.indexOf(before);
  expect(start).toBeGreaterThanOrEqual(0);
  return { start, end: start + before.length, before, after };
};
const apply = (source: string, replacements: readonly SourceReplacement[]): string => {
  const result = applySourceReplacements(source, replacements);
  if (!result.ok) throw new Error(result.reason);
  return result.source;
};

/** One edit of three places, and then each of `steps` by somebody else. */
const history = (steps: readonly (readonly [string, string])[]) => {
  const edit = {
    replacements: [
      change(START, "First title", "Better title"),
      change(START, "text-base", "text-sm"),
      change(START, "https://example.com/a", "https://example.com/b"),
    ],
  };
  const written = apply(START, edit.replacements);
  let source = written;
  const later = steps.map(([before, after]) => {
    const replacements = [change(source, before, after)];
    source = apply(source, replacements);
    return { replacements };
  });
  const reversal = planReversal({ file: FILE, source, written, edit, later });
  return { source, reversal, result: apply(source, reversal.replacements) };
};

describe("taking back one edit", () => {
  it("restores all of it when nothing came after", () => {
    const { reversal, result } = history([]);
    expect(reversal.skipped).toEqual([]);
    expect(result).toBe(START);
  });

  it("keeps what somebody else wrote since and restores the rest around it", () => {
    const { reversal, result } = history([
      ["Better", "Best"],
      ["Some words", "More words"],
    ]);
    expect(reversal.skipped.map(({ text }) => text)).toEqual(["Best title"]);
    expect(result).toBe(
      START.replace("First title", "Best title").replace("Some words", "More words"),
    );
  });

  it("lets a later edit win even when it wrote the same words", () => {
    const { reversal, result } = history([
      ["Better title", "Other title"],
      ["Other title", "Better title"],
    ]);
    expect(reversal.skipped).toHaveLength(1);
    expect(result).toContain("Better title");
    expect(result).toContain("https://example.com/a");
  });

  it("has nothing left when every place was written again", () => {
    const { reversal } = history([
      ["Better title", "A"],
      ["text-sm", "text-lg"],
      ["example.com/b", "example.com/c"],
    ]);
    expect(reversal.replacements).toEqual([]);
    expect(reversal.skipped).toHaveLength(3);
  });

  it("follows its words through a part that came before them", () => {
    const { result } = history([["<h1", "<p>New first line.</p>\n<h1"]]);
    expect(result).toBe(`<p>New first line.</p>\n${START}`);
  });

  it("takes a moved part back whole or not at all", () => {
    const moved = '<p class="my-4 text-base">Some words here.</p>\n';
    const edit = {
      replacements: [{ start: 0, end: 0, before: "", after: moved }, change(START, moved, "")],
    };
    const written = apply(START, edit.replacements);
    const back = planReversal({ file: FILE, source: written, written, edit, later: [] });
    expect(apply(written, back.replacements)).toBe(START);
    const replacements = [change(written, "Some words", "Other words")];
    const source = apply(written, replacements);
    const kept = planReversal({ file: FILE, source, written, edit, later: [{ replacements }] });
    expect(kept.replacements).toEqual([]);
    expect(kept.skipped).toHaveLength(2);
  });
});
