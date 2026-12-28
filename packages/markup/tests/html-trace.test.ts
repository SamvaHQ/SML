import { describe, expect, it } from "@effect/vitest";

import { compileTemplate, type TemplateTrace, type TraceSource } from "../src/compiler";
import { previewEmail } from "../src/edit";
import { isObject } from "../src/internal/guards";

const ENTRY = "templates/trip/email.html";
const PANEL = "components/x-panel.html";
const TITLE = "components/x-title.html";

type Files = Record<string, string | Uint8Array>;

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

const SOURCES: Readonly<Record<string, string>> = {
  [ENTRY]: [
    "<title>Trip to {{ city }}</title>",
    '<link rel="stylesheet" href="./styles.css">',
    '<x-panel data-bind-heading="city" tone="Calm">',
    '  <p data-if="guide">Meet {{ guide }}</p>',
    "</x-panel>",
    "<ul>",
    '  <li data-each="stop in stops" data-key="stop.id">{{ stop.name }}</li>',
    "</ul>",
    '<img src="./map.png" alt="Map">',
    "",
  ].join("\r\n"),
  [PANEL]: [
    "<div>",
    '  <x-title data-bind-text="props.heading"></x-title>',
    "  <em>{{ props.tone }}</em>",
    "  <slot></slot>",
    "</div>",
    "",
  ].join("\n"),
  [TITLE]: "<h1>{{ props.text }}</h1>\n",
};

const PROJECT: Files = {
  ...SOURCES,
  "theme.css": '@import "./tokens.css";\n',
  "tokens.css": "@theme { --color-brand: #123456; }\n",
  "templates/trip/styles.css": "p { color: #111111; }\n",
  "templates/trip/map.png": PNG,
  "templates/trip/examples/standard.json": JSON.stringify({
    city: "Oslo",
    guide: "Kim",
    stops: [{ id: "a", name: "Pier" }],
  }),
  // Nothing below is read by this compile.
  "components/x-unused.html": "<p>unused</p>\n",
  "assets/unused.png": new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 7, 7]),
  "templates/other/email.html": "<title>O</title>\n<p>o</p>\n",
  "templates/other/examples/standard.json": "{}",
  "notes.md": "n",
};

const compile = async (files: Files = PROJECT, entry = ENTRY) => {
  const result = await compileTemplate({ files, entry, assetBase: "https://assets.example" });
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  return { ...result, template: result.template!, trace: result.trace! };
};

const slice = (source: TraceSource): string =>
  SOURCES[source.file]!.slice(source.start, source.end);

/** Every `src` of a compiled tree, in document order. */
const sourced = (node: unknown): readonly (readonly number[])[] => {
  if (!isObject(node)) return [];
  const { src, children, then, else: otherwise } = node;
  return [
    ...(Array.isArray(src) ? [src as number[]] : []),
    ...[children, then, otherwise].flatMap((list) =>
      Array.isArray(list) ? list.flatMap(sourced) : [],
    ),
  ];
};

/** The 1-based position an offset has, counted from the text. */
const positionOf = (source: string, offset: number) => {
  const before = source.slice(0, offset).split("\n");
  return { line: before.length, column: before.at(-1)!.length + 1 };
};

const valuesFor = (trace: TemplateTrace, input: string) =>
  trace.values.filter((value) => value.input === input);

describe("trace nodes", () => {
  it("match the compiled nodes one to one, in document order", async () => {
    const { template, trace } = await compile();
    const compiled = sourced(template.email!.body);
    expect(compiled).toHaveLength(trace.nodes.length);
    expect(
      compiled.map(([line, column, file]) => ({
        file: template.sources![file ?? 0],
        line,
        column,
      })),
    ).toEqual(trace.nodes.map(({ source: { file, line, column } }) => ({ file, line, column })));
    expect(template.sources![0]).toBe(ENTRY);
    expect(template.sources).toEqual(expect.arrayContaining([PANEL, TITLE]));
  });

  it("list every authored node with a range that slices to it", async () => {
    const { trace } = await compile();
    expect(
      trace.nodes.map((node) => [
        node.kind,
        node.source.file,
        /^<([a-z0-9-]+)/.exec(slice(node.source))?.[1],
      ]),
    ).toEqual([
      ["document", ENTRY, "title"],
      ["element", PANEL, "div"],
      ["element", TITLE, "h1"],
      ["element", PANEL, "em"],
      ["condition", ENTRY, "p"],
      ["element", ENTRY, "p"],
      ["element", ENTRY, "ul"],
      ["loop", ENTRY, "li"],
      ["element", ENTRY, "li"],
      ["element", ENTRY, "img"],
    ]);
    const [document, ...elements] = trace.nodes;
    expect(slice(document!.source)).toBe(SOURCES[ENTRY]);
    for (const { source } of elements) {
      const tag = /^<([a-z0-9-]+)/.exec(slice(source))![1]!;
      expect(slice(source).endsWith(tag === "img" ? ">" : `</${tag}>`)).toBe(true);
      expect({ line: source.line, column: source.column }).toEqual(
        positionOf(SOURCES[source.file]!, source.start),
      );
    }
  });

  it("record the invocations around a node and the slot it was written in", async () => {
    const { trace } = await compile();
    const node = (tag: string) =>
      trace.nodes.find((item) => item.kind === "element" && slice(item.source).startsWith(tag))!;
    expect(node("<h1").callers.map((caller) => [caller.file, slice(caller)])).toEqual([
      [PANEL, '<x-title data-bind-text="props.heading"></x-title>'],
      [ENTRY, expect.stringMatching(/^<x-panel [\s\S]*<\/x-panel>$/)],
    ]);
    expect(node("<h1").slots).toBeUndefined();
    expect(node("<em").callers.map((caller) => caller.file)).toEqual([ENTRY]);
    // Written in the entry, placed by the component's slot.
    expect(node("<p").callers).toEqual([]);
    expect(node("<p").slots!.map((slot) => [slot.file, slice(slot).slice(0, 8)])).toEqual([
      [ENTRY, "<x-panel"],
    ]);
    expect(node("<img").callers).toEqual([]);
  });

  it("record the loops a node repeats in, outermost first", async () => {
    const { trace } = await compile();
    const loop = { variable: "$stop", list: "stops", key: "$stop.id" };
    expect(
      trace.nodes.filter((node) => node.loops !== undefined).map((node) => node.loops),
    ).toEqual([[loop]]);
  });

  it("give a preview the node of each element", async () => {
    const { template, trace, fixtures } = await compile();
    const preview = previewEmail(template, fixtures.standard, { trace });
    expect(preview.revision).toBe(trace.revision);
    for (const selection of preview.selections.filter((item) => item.node !== undefined)) {
      const node = trace.nodes[selection.node!]!;
      expect(selection.origins[0]).toEqual({
        fileName: node.source.file,
        lineNumber: node.source.line,
        columnNumber: node.source.column,
      });
    }
    expect(preview.selections.find((item) => item.tag === "h1")!.node).toBe(2);
  });
});

describe("trace values", () => {
  it("name the input path each read takes, with `*` for a row", async () => {
    const { trace } = await compile();
    expect(
      valuesFor(trace, "stops.*.name").map((value) => [value.field, slice(value.source)]),
    ).toEqual([["body", "{{ stop.name }}"]]);
    expect(
      valuesFor(trace, "stops").map((value) => [value.attribute, slice(value.source)]),
    ).toEqual([["data-each", 'data-each="stop in stops"']]);
    expect(valuesFor(trace, "guide").map((value) => value.field)).toEqual(["condition", "body"]);
    expect(valuesFor(trace, "city").map((value) => value.field)).toEqual(["subject", "body"]);
  });

  it("follow a bound prop back through every attribute it was passed by", async () => {
    const { trace } = await compile();
    const [, heading] = valuesFor(trace, "city");
    expect(heading!.source.file).toBe(TITLE);
    expect(slice(heading!.source)).toBe("{{ props.text }}");
    expect(heading!.through!.map((source) => [source.file, slice(source)])).toEqual([
      [PANEL, 'data-bind-text="props.heading"'],
      [ENTRY, 'data-bind-heading="city"'],
    ]);
    expect(heading!.callers.map((caller) => caller.file)).toEqual([PANEL, ENTRY]);
  });

  it("locate a literal prop where the caller wrote it", async () => {
    const { trace } = await compile();
    const tone = trace.values.find((value) => value.text === "Calm")!;
    expect(tone.source.file).toBe(ENTRY);
    expect(slice(tone.source)).toBe("Calm");
    expect(tone.callers).toEqual([]);
    expect(tone.through!.map((source) => [source.file, slice(source)])).toEqual([
      [PANEL, "{{ props.tone }}"],
    ]);
  });

  it("record the slot literal text was written in", async () => {
    const { trace } = await compile();
    const meet = trace.values.find((value) => value.text === "Meet ")!;
    expect(slice(meet.source)).toBe("Meet ");
    expect(meet.slots!.map((slot) => slot.file)).toEqual([ENTRY]);
    expect(meet.callers).toEqual([]);
  });

  it("trace an SMS message, which has no nodes", async () => {
    const entry = "templates/trip/sms.txt";
    const source = "Off to {{ city }} soon\n";
    const { trace } = await compile({ [entry]: source }, entry);
    expect(trace).toMatchObject({
      template: "trip-sms",
      channel: "sms",
      entry,
      files: [entry],
      nodes: [],
    });
    expect(
      trace.values.map((value) => [
        value.field,
        value.text ?? value.input,
        source.slice(value.source.start, value.source.end),
      ]),
    ).toEqual([
      ["body", "Off to ", "Off to "],
      ["body", "city", "{{ city }}"],
      ["body", " soon", " soon"],
    ]);
  });
});

const changed = (path: string): Files => {
  const content = PROJECT[path]!;
  if (typeof content !== "string") return { ...PROJECT, [path]: new Uint8Array([...content, 4]) };
  return { ...PROJECT, [path]: `${content} ` };
};

const COVERED = [
  ENTRY,
  PANEL,
  TITLE,
  "templates/trip/map.png",
  "templates/trip/examples/standard.json",
  "templates/trip/styles.css",
  "theme.css",
  "tokens.css",
];

describe("revision", () => {
  it("covers every file the compile read, sorted", async () => {
    const { trace } = await compile();
    expect(trace.files).toEqual(COVERED.toSorted());
    expect(trace.revision).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is the same for the same files, whatever form their bytes are held in", async () => {
    const { trace } = await compile();
    const bytes = { ...PROJECT, [PANEL]: new TextEncoder().encode(SOURCES[PANEL]) };
    expect((await compile(bytes)).trace.revision).toBe(trace.revision);
  });

  for (const path of COVERED)
    it(`changes when ${path} changes`, async () => {
      const { trace } = await compile();
      expect((await compile(changed(path))).trace.revision).not.toBe(trace.revision);
    });

  for (const path of [
    "components/x-unused.html",
    "assets/unused.png",
    "templates/other/email.html",
    "templates/other/examples/standard.json",
    "notes.md",
  ])
    it(`does not change when ${path} changes`, async () => {
      const { trace } = await compile();
      expect((await compile(changed(path))).trace.revision).toBe(trace.revision);
    });

  it("changes when an example is added", async () => {
    const { trace } = await compile();
    const added = { ...PROJECT, "templates/trip/examples/two.json": PROJECT[COVERED[4]!]! };
    expect((await compile(added)).trace.revision).not.toBe(trace.revision);
  });
});

describe("the compiled template", () => {
  it("holds nothing of the trace", async () => {
    const { template, trace } = await compile();
    const serialized = JSON.stringify(template);
    for (const word of ["revision", "callers", "slots", "through", "loops", "offset"])
      expect(serialized).not.toContain(`"${word}"`);
    expect(serialized).not.toContain(trace.revision);
    expect(serialized).not.toContain('"start"');
    expect(template).not.toHaveProperty("trace");
  });
});

describe("the row a repeated element names", () => {
  const rowsOf = async (body: string, input: Readonly<Record<string, unknown>>) => {
    const { template, trace } = await compile({
      [ENTRY]: `<title>Trip</title>${body}`,
      "templates/trip/examples/standard.json": JSON.stringify(input),
    });
    return (sent: unknown) =>
      previewEmail(template!, sent, { trace: trace! })
        .selections.filter((item) => item.authored && item.row !== undefined)
        .map((item) => [item.tag, item.row!.key]);
  };

  it("has a key only when no other row of its list has the same", async () => {
    const stops = [{ id: "a", gate: 1 }, { id: "b", gate: 2 }, { id: "b", gate: "2" }, { gate: 4 }];
    // One list, by two of its fields.
    const rows = await rowsOf(
      '<p data-each="stop in stops" data-key="stop.id">Stop</p><b data-each="stop in stops" data-key="stop.gate">{{ stop.gate }}</b>',
      { stops: [{ id: "a", gate: 1 }] },
    );
    expect(rows({ stops })).toEqual([
      ["p", '["a"]'],
      ["p", undefined],
      ["p", undefined],
      ["p", undefined],
      ["b", "[1]"],
      ["b", "[2]"],
      ["b", '["2"]'],
      ["b", "[4]"],
    ]);
    // The next preview counts again, also in a list that changed in place.
    stops[2]!.id = "c";
    expect(rows({ stops }).slice(0, 4)).toEqual([
      ["p", '["a"]'],
      ["p", '["b"]'],
      ["p", '["c"]'],
      ["p", undefined],
    ]);
  });

  it("tells apart the rows of each inner list on its own", async () => {
    const days = [
      { id: "mon", stops: ["pier", "hut"] },
      { id: "tue", stops: ["pier", "pier"] },
    ];
    const rows = await rowsOf(
      '<div data-each="day in days" data-key="day.id"><p data-each="stop in day.stops" data-key="stop">{{ stop }}</p></div>',
      { days },
    );
    expect(rows({ days })).toEqual([
      ["div", '["mon"]'],
      ["p", '["mon","pier"]'],
      ["p", '["mon","hut"]'],
      ["div", '["tue"]'],
      ["p", undefined],
      ["p", undefined],
    ]);
  });

  it("reads the keys of a list once, however many elements repeat in it", async () => {
    const rows = await rowsOf(
      '<div data-each="stop in stops" data-key="stop.id"><p>One</p><p>Two</p><p>Three</p></div>',
      { stops: [{ id: "a" }] },
    );
    const reads = (length: number): number => {
      let count = 0;
      const stops = Array.from({ length }, (_, index) => ({
        get id() {
          count++;
          return `stop-${index}`;
        },
      }));
      const named = rows({ stops });
      expect(named).toHaveLength(length * 4);
      expect(named.at(-1)).toEqual(["p", `["stop-${length - 1}"]`]);
      return count;
    };
    // Each of the four elements reads its own row, and the list is counted once.
    expect(reads(50)).toBe(50 * 5);
    expect(reads(200)).toBe(200 * 5);
  });
});
