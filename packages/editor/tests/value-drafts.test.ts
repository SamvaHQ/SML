import { describe, expect, it } from "@effect/vitest";
import { compileTemplate } from "@samva/markup/compiler";

import {
  carryDrafts,
  changedSpan,
  fieldText,
  typedInto,
  writtenId,
} from "../src/state/value-drafts";
import { followPlaces, type ReadMessage } from "../src/state/written-places";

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

describe("the draft of words in a file that changed", () => {
  const EMAIL = "templates/parcel/email.html";
  const EXAMPLE = '{ "name": "Mina" }';

  const message = async (body: string): Promise<ReadMessage> => {
    const files = {
      [EMAIL]: `<title>Parcel</title>\n${body}\n`,
      "templates/parcel/examples/usual.json": EXAMPLE,
    };
    const { trace } = await compileTemplate({
      files,
      entry: EMAIL,
      assetBase: "https://assets.example",
    });
    if (trace === undefined) expect.unreachable(`${body} compiles`);
    return { files, trace };
  };

  /** Where the words marked `[[ ]]` start, in the message without the marks. */
  const marked = async (body: string) => {
    const read = await message(body.replace(/\[\[|\]\]/g, ""));
    const start = `<title>Parcel</title>\n${body}`.indexOf("[[");
    return { read, start };
  };
  const draftAt = (start: number, base = "Track") =>
    new Map([[writtenId(EMAIL, start), { base, text: "Follow" }]]);

  // The words the draft is for before, and where it belongs after.
  it.each([
    [
      "paragraphs put on both sides",
      "<h1>Hi</h1><p>[[Track]]</p><p>Bye</p>",
      "<h1>Hi</h1><p>One</p><p>[[Track]]</p><p>Two</p><p>Bye</p>",
    ],
    [
      "one put above and one taken out below",
      "<p>[[Track]]</p><p>Bye</p><p>Last</p>",
      "<p>One, and more</p><p>[[Track]]</p><p>Last</p>",
    ],
    [
      "other words changed on both sides",
      "<h1>Hi</h1><p>[[Track]]</p><p>Bye</p>",
      "<h1>Hello there</h1><p>[[Track]]</p><p>See you</p>",
    ],
    [
      "the paragraph moved below another, with changes around both",
      "<h1>Hi</h1><p>[[Track]]</p><p>Bye</p>",
      "<h1>Hello</h1><p>Bye</p><p>New</p><p>[[Track]]</p>",
    ],
    [
      "the second of two alike, between other words",
      "<p>Track</p><h2>Mid</h2><p>[[Track]]</p><p>Bye</p>",
      "<p>One</p><p>Track</p><h2>Mid</h2><p>Two</p><p>[[Track]]</p><p>Three</p><p>Bye</p>",
    ],
    [
      "two alike in different elements",
      '<p class="a">Track</p><p class="b">[[Track]]</p>',
      '<p>One</p><p class="b">[[Track]]</p><p class="c">Track</p><p class="a">Track</p>',
    ],
    [
      "one more alike below other words, where the offset of this one was",
      "<p>Hello</p><p>[[Track]]</p><h2>Mid</h2>",
      "<p>[[Track]]</p><h2>Mid</h2><p>Track</p><p>Two</p>",
    ],
    [
      "two alike side by side, with changes around them",
      "<p>Track</p><p>[[Track]]</p><h2>Mid</h2>",
      "<p>One</p><p>Track</p><p>[[Track]]</p><p>Two</p><h2>Mid</h2>",
    ],
    [
      "a class added to its element",
      "<h1>Hi</h1><p>[[Track]]</p><p>Bye</p>",
      '<h1>Hi</h1><p>One</p><p class="lead">[[Track]]</p><p>Two</p><p>Bye</p>',
    ],
    [
      "an attribute, beside text that reads the same",
      '<p title="[[Track]]">Track</p>',
      '<p>One</p><p title="[[Track]]">Track</p><p>Track</p>',
    ],
    [
      "words beside a value",
      "<p>[[Track]] {{ name }} now</p><p>Bye</p>",
      "<p>One</p><p>[[Track]] {{ name }} soon</p><p>Two</p><p>Bye</p>",
    ],
  ])("goes with them: %s", async (_name, from, to) => {
    const [before, after] = [await marked(from), await marked(to)];
    expect(carryDrafts(draftAt(before.start), before.read, after.read)).toEqual(
      draftAt(after.start),
    );
    // The same change taken back brings it back.
    expect(carryDrafts(draftAt(after.start), after.read, before.read)).toEqual(
      draftAt(before.start),
    );
  });

  it("stays with an element whose own words changed too, over the words it was typed for", async () => {
    const before = await marked("<h1>Hi</h1><h2>[[Track]]</h2><p>Bye</p>");
    const after = await marked("<h1>Hi</h1><p>One</p><h2>[[Find]]</h2><p>Two</p><p>Bye</p>");
    expect(carryDrafts(draftAt(before.start), before.read, after.read)).toEqual(
      draftAt(after.start),
    );
  });

  it.each([
    ["one more alike beside it", "<p>[[Track]]</p>", "<p>One</p><p>[[Track]]</p><p>Track</p>"],
    [
      "one more alike and other words, at the offset it had",
      "<h1>Hi</h1><p>[[Track]]</p><h2>Mid</h2>",
      "<h1>Hi</h1><p>[[Track]]</p><p>Two</p><p>Track</p><h2>Mid</h2>",
    ],
  ])("is not sure of its place: %s", async (_name, from, to) => {
    const [before, after] = [await marked(from), await marked(to)];
    const carried = carryDrafts(draftAt(before.start), before.read, after.read);
    const [draft] = draftAt(before.start).values();
    expect(carried).toEqual(new Map([[writtenId(EMAIL, after.start), { ...draft, unsure: true }]]));
    // Nor does a later change elsewhere make it sure.
    const later = await marked(`<h3>Top</h3>${to}`);
    expect([...carryDrafts(carried, after.read, later.read).values()]).toEqual([
      { ...draft, unsure: true },
    ]);
  });

  it("stands apart while its words are gone, and is back when they are", async () => {
    const before = await marked("<h1>Hi</h1><p>[[Track]]</p><p>Bye</p>");
    const gone = await message("<h1>Hi</h1><p>Bye</p>");
    const other = await message("<h1>Hey</h1><h2>New</h2><p>Bye</p>");
    const back = await marked("<h1>Hey</h1><h2>New</h2><p>[[Track]]</p><p>Bye</p>");
    const drafts = draftAt(before.start);
    // The paragraph after it is where it was.
    expect(gone.trace.values.some(({ source }) => source.start === before.start)).toBe(true);
    let carried = carryDrafts(drafts, before.read, gone);
    expect([...carried.keys()]).toEqual([expect.stringMatching(/^lost:/)]);
    expect([...carried.values()]).toMatchObject([{ base: "Track", text: "Follow" }]);
    expect(carryDrafts(carried, gone, before.read)).toEqual(drafts);
    carried = carryDrafts(carried, gone, other);
    expect(carried.size).toBe(1);
    expect(carryDrafts(carried, other, back.read)).toEqual(draftAt(back.start));
  });

  it("keeps every draft when two were for words there is one of now", async () => {
    const before = await marked("<p>Track</p><p>[[Track]]</p>");
    const after = await message("<h1>One</h1><p>Track</p><h2>Two</h2>");
    const drafts = new Map(
      [before.start - "Track</p><p>".length, before.start].map((start, index) => [
        writtenId(EMAIL, start),
        { base: "Track", text: `Follow ${index}` },
      ]),
    );
    const carried = carryDrafts(drafts, before.read, after);
    expect([...carried.values()].map(({ text }) => text)).toEqual(["Follow 0", "Follow 1"]);
    expect([...carried.values()].map(({ unsure, lost }) => [unsure, lost !== undefined])).toEqual([
      [true, false],
      [undefined, true],
    ]);
  });

  it("leaves drafts that are for no words of a file where they are", async () => {
    const [before, after] = [await message("<p>One</p>"), await message("<p>Two</p>")];
    const drafts = new Map([
      ["examples/usual.json|name", { base: "Mina", text: "Zoe" }],
      [`file:${EMAIL}`, { base: "a", text: "b" }],
    ]);
    expect(carryDrafts(drafts, before, after)).toEqual(drafts);
  });

  it("is found among thousands alike without comparing each with each", async () => {
    const many = 20_000;
    const { trace } = await message("<p>Track</p>");
    const one = trace.values.find(({ text }) => text === "Track")!;
    const read = (paragraphs: readonly string[]): ReadMessage => {
      let at = 0;
      const values = paragraphs.map((text) => {
        const start = at + "<p>".length;
        at = start + text.length + "</p>".length;
        return { ...one, source: { ...one.source, start, end: start + text.length }, text };
      });
      const source = paragraphs.map((text) => `<p>${text}</p>`).join("");
      return { files: { [EMAIL]: source }, trace: { ...trace, values } };
    };
    const alike = Array.from({ length: many }, () => "Track");
    const before = read([...alike, "Mid", ...alike]);
    const after = read(["One", ...alike, "Two", "Mid", ...alike, "Three"]);
    const began = performance.now();
    const places = followPlaces(EMAIL, before, after);
    expect(performance.now() - began).toBeLessThan(5_000);
    expect(places.size).toBe(2 * many + 1);
    const last = before.trace.values.at(-1)!.source.start;
    expect(places.get(last)).toEqual({
      start: after.trace.values.at(-2)!.source.start,
      sure: true,
    });
  });
});
