import { describe, expect, it } from "@effect/vitest";

import { checkInput, compileTemplate } from "../src/compiler";
import { render, RenderError } from "../src/render";

const ENTRY = "templates/visit/email.html";

type Files = Record<string, string>;

const compile = (files: Files, entry = ENTRY) =>
  compileTemplate({ files, entry, assetBase: "https://assets.example" });

/** A project whose examples are given by name; a string example is written as it is. */
const visit = (
  body: string,
  examples: Readonly<Record<string, unknown>> = {},
  extra: Files = {},
): Files => ({
  [ENTRY]: `<title>Visit</title>\n${body}\n`,
  ...Object.fromEntries(
    Object.entries(examples).map(([name, value]) => [
      `templates/visit/examples/${name}.json`,
      typeof value === "string" ? value : JSON.stringify(value),
    ]),
  ),
  ...extra,
});

const summary = (diagnostics: Awaited<ReturnType<typeof compile>>["diagnostics"]) =>
  diagnostics.map((item) => `${item.severity} ${item.code}`);

const usable = async (files: Files, entry = ENTRY) => {
  const result = await compile(files, entry);
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  return { ...result, template: result.template!, trace: result.trace! };
};

const slice = (files: Files, diagnostic: Awaited<ReturnType<typeof compile>>["diagnostics"][0]) =>
  files[diagnostic.origins[0]!.fileName]!.slice(diagnostic.span!.start, diagnostic.span!.end);

const refused = (run: () => unknown) => {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(RenderError);
  return (caught as RenderError).diagnostics.map(({ code, path }) => ({ code, path }));
};

const missing = (...paths: readonly string[]) =>
  paths.map((path) => ({ code: "missing-input", path }));

describe("the inferred schema", () => {
  const files = visit(
    [
      "<p>{{ clinic.name }}: {{ count }}</p>",
      '<p data-if="note">{{ note }}</p>',
      '<div data-if="gift"><p>{{ gift.from }}</p></div>',
      '<p data-if="owner.nick">{{ owner.nick }}</p>',
      '<p data-if="vip">Gold</p>',
      "<ul>",
      '  <li data-each="pet in pets" data-key="pet.tag">{{ pet.name }}',
      '    <b data-if="pet.age">{{ pet.age }}</b></li>',
      "</ul>",
      '<p data-each="word in words">{{ word }}</p>',
    ].join("\n"),
    {
      standard: {
        clinic: { name: "Paws" },
        count: 2,
        note: "n",
        gift: { from: "Jo" },
        owner: { nick: "Al" },
        vip: true,
        pets: [{ tag: "t1", name: "Miso", age: 3 }],
        words: ["a"],
      },
    },
  );

  it("requires what is always shown and lets a guarded field be absent or null", async () => {
    const { template } = await usable(files);
    expect(template.schema).toEqual({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        clinic: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
        count: { type: "number" },
        gift: {
          type: ["object", "null"],
          properties: { from: { type: "string" } },
          required: ["from"],
        },
        note: { type: ["string", "null"] },
        owner: { type: ["object", "null"], properties: { nick: { type: ["string", "null"] } } },
        pets: {
          type: "array",
          items: {
            type: "object",
            properties: {
              age: { type: ["number", "null"] },
              name: { type: "string" },
              tag: { type: ["string", "null"] },
            },
            required: ["name"],
          },
        },
        vip: { type: ["boolean", "null"] },
        words: { type: "array", items: { type: "string" } },
      },
      required: ["clinic", "count", "pets", "words"],
    });
  });

  it("renders without any guarded field, and with each of them null", async () => {
    const { template, trace } = await usable(files);
    const bare = {
      clinic: { name: "Paws" },
      count: 0,
      pets: [{ name: "Rex" }],
      words: [],
    };
    const nulls = {
      ...bare,
      note: null,
      gift: null,
      owner: null,
      vip: null,
      pets: [{ name: "Rex", age: null, tag: null }],
    };
    for (const input of [bare, nulls]) {
      expect(checkInput(template, trace, input)).toEqual([]);
      const { html } = render(template, input, { target: "email" });
      expect(html).toContain("Rex");
      expect(html).not.toContain("Gold");
    }
  });

  it("lets a component's guard cover a prop written as a placeholder", async () => {
    const { template } = await usable(
      visit(
        '<x-tag text="{{ note }}"></x-tag>',
        { standard: { note: "n" } },
        { "components/x-tag.html": '<b data-if="props.text">{{ props.text }}</b>\n' },
      ),
    );
    expect(template.schema).not.toHaveProperty("required");
  });

  describe("content written in a component that shows its slot on a condition", () => {
    const CARD = {
      "components/x-card.html": '<div data-if="props.note"><slot></slot></div>\n',
    };

    it("lets the guarded field be absent, in the examples, a delivery and the render", async () => {
      const { template, trace, diagnostics } = await usable(
        visit(
          '<x-card data-bind-note="note"><p>{{ note }}</p></x-card>',
          { standard: { note: "Bring his card" }, plain: {} },
          CARD,
        ),
      );
      const html = (input: object) => render(template, input, { target: "email" }).html;
      expect(diagnostics).toEqual([]);
      expect(template.schema).not.toHaveProperty("required");
      expect(checkInput(template, trace, {})).toEqual([]);
      expect(html({})).not.toContain("Bring");
      expect(html({ note: "Bring his card" })).toContain("Bring his card");
    });

    it("holds through a second component that passes its own slot on", async () => {
      const { template } = await usable(
        visit(
          '<x-outer data-bind-note="note"><p>{{ note }}</p></x-outer>',
          { standard: { note: "n" }, plain: {} },
          {
            "components/x-outer.html":
              '<x-card data-bind-note="props.note"><section><slot></slot></section></x-card>\n',
            ...CARD,
          },
        ),
      );
      expect(template.schema).not.toHaveProperty("required");
    });

    it("covers a field of the caller's own row, under the caller's name for it", async () => {
      const { template, trace } = await usable(
        visit(
          '<div data-each="pet in pets"><x-list data-bind-note="pet.note" data-bind-rows="pet.visits"><p>{{ pet.note }} {{ pet.name }}</p></x-list></div>',
          {
            standard: {
              pets: [
                { name: "Miso", note: "n", visits: [{ day: "Mon" }] },
                { name: "Biscuit", visits: [{ day: "Tue" }] },
              ],
            },
          },
          {
            // Its row has the caller's name, and the slot still means the caller's.
            "components/x-list.html":
              '<div data-if="props.note"><div data-each="pet in props.rows">{{ pet.day }}<slot></slot></div></div>\n',
          },
        ),
      );
      const html = (input: object) => render(template, input, { target: "email" }).html;
      const row = { name: "Biscuit", visits: [{ day: "Tue" }] };
      expect(checkInput(template, trace, { pets: [row] })).toEqual([]);
      expect(html({ pets: [row] })).not.toContain("Biscuit");
      expect(html({ pets: [{ ...row, note: "Shy" }] })).toContain("Shy Biscuit");
      // The guard is for the note alone: the name is still always read.
      expect(
        checkInput(template, trace, { pets: [{ note: "Shy", visits: [{ day: "Tue" }] }] }),
      ).toEqual([expect.objectContaining({ code: "missing-input" })]);
    });

    it("proves nothing for what stands beside the component, or outside its condition", async () => {
      for (const [body, card] of [
        [
          '<x-card data-bind-note="note"><p>{{ note }}</p></x-card>\n<p>{{ note }}</p>',
          CARD["components/x-card.html"],
        ],
        [
          '<x-card data-bind-note="note"><p>{{ note }}</p></x-card>',
          '<p data-if="props.note">{{ props.note }}</p>\n<slot></slot>\n',
        ],
        [
          '<x-card data-bind-note="other"><p>{{ note }}</p></x-card>',
          CARD["components/x-card.html"],
        ],
      ] as const) {
        const { template } = await usable(
          visit(body, { standard: { note: "n", other: "o" } }, { "components/x-card.html": card }),
        );
        expect(template.schema).toHaveProperty("required", ["note"]);
      }
    });
  });

  it("keeps a field required when one of its reads is unguarded", async () => {
    const { template } = await usable(
      visit('<p data-if="note">{{ note }}</p>\n<p>{{ note }}</p>', { standard: { note: "n" } }),
    );
    expect(template.schema).toMatchObject({
      properties: { note: { type: "string" } },
      required: ["note"],
    });
  });

  it("asks nothing of a row its loop shows nothing of", async () => {
    for (const rows of [[1, "two"], ["one"], [{ name: "a" }, ["b"], null, true]]) {
      const { template, trace } = await usable(
        visit('<p data-each="item in items">Item</p>', { standard: { items: rows } }),
      );
      expect(template.schema).toMatchObject({
        properties: { items: { type: "array", items: {} } },
        required: ["items"],
      });
      const input = { items: [null, 2, "three", {}] };
      expect(checkInput(template, trace, input)).toEqual([]);
      const { html } = render(template, input, { target: "email" });
      expect(html.match(/Item/g)).toHaveLength(4);
      expect(checkInput(template, trace, { items: "one" })).toHaveLength(1);
    }
  });

  it("still refuses examples whose shown rows disagree about a type", async () => {
    const result = await compile(
      visit('<p data-each="item in items">{{ item }}</p>', { standard: { items: [1, "two"] } }),
    );
    expect(summary(result.diagnostics)).toEqual(["error example-type-conflict"]);
  });

  it("makes an object required by the field always read under it", async () => {
    const { template } = await usable(
      visit('<p data-if="pet">here</p>\n<p>{{ pet.name }}</p>', {
        standard: { pet: { name: "Miso" } },
      }),
    );
    expect(template.schema).toMatchObject({
      properties: { pet: { type: "object", required: ["name"] } },
      required: ["pet"],
    });
  });

  it("takes a type from whichever example has the field", async () => {
    const { template } = await usable(
      visit('<p data-if="fee">{{ fee }}</p>', { standard: {}, paid: { fee: 12 } }),
    );
    expect(template.schema).toMatchObject({ properties: { fee: { type: ["number", "null"] } } });
  });

  it("refuses examples that disagree about a type", async () => {
    const conflicting = visit("<p>{{ count }}</p>", {
      standard: { count: 1 },
      words: { count: "one" },
    });
    const result = await compile(conflicting);
    expect(result.template).toBeUndefined();
    expect(summary(result.diagnostics)).toContain("error example-type-conflict");
    const [conflict] = result.diagnostics.filter((item) => item.code === "example-type-conflict");
    expect(conflict!.message).toContain('a number in example "standard"');
    expect(conflict!.message).toContain('text in "words"');
    expect(conflict!.fix).not.toBe("");
    expect(slice(conflicting, conflict!)).toBe("{{ count }}");
  });

  for (const [name, value] of [
    ["a list", ["a"]],
    ["an object", { a: 1 }],
    ["true or false", true],
  ] as const)
    it(`refuses showing ${name}`, async () => {
      const result = await compile(visit("<p>{{ thing }}</p>", { standard: { thing: value } }));
      expect(summary(result.diagnostics)).toEqual(["error invalid-binding-type"]);
      expect(result.template).toBeUndefined();
    });
});

describe("fields no example has", () => {
  it("is an unknown field, with the one that was meant, when always shown", async () => {
    const files = visit("<p>{{ pet.nam }}</p>", { standard: { pet: { name: "Miso" } } });
    const result = await compile(files);
    expect(result.template).toBeUndefined();
    expect(summary(result.diagnostics)).toEqual(["error unknown-field"]);
    const [finding] = result.diagnostics;
    expect(finding!.message).toContain("pet.nam");
    expect(finding!.fix).toBe("Did you mean `pet.name`?");
    expect(slice(files, finding!)).toBe("{{ pet.nam }}");
  });

  it("is an unproven binding, and still compiles, when guarded", async () => {
    const files = visit('<p data-if="promo">{{ promo }}</p>', { standard: {} });
    const result = await compile(files);
    expect(summary(result.diagnostics)).toEqual([
      "warning unproven-binding",
      "warning unproven-binding",
    ]);
    expect(result.diagnostics.map((item) => slice(files, item)).toSorted()).toEqual([
      'data-if="promo"',
      "{{ promo }}",
    ]);
    expect(result.template!.schema).toMatchObject({
      properties: { promo: { type: ["string", "null"] } },
    });
    expect(result.template!.schema).not.toHaveProperty("required");
  });

  it("warns about a list every example leaves empty, and still compiles", async () => {
    const files = visit('<p data-each="pet in pets">{{ pet.name }}</p>', {
      standard: { pets: [] },
    });
    const result = await compile(files);
    expect(summary(result.diagnostics)).toEqual(["warning unproven-binding"]);
    expect(slice(files, result.diagnostics[0]!)).toBe('data-each="pet in pets"');
    expect(result.template!.schema).toMatchObject({
      properties: {
        pets: { type: "array", items: { type: "object", required: ["name"] } },
      },
      required: ["pets"],
    });
  });

  it("warns once when there is no example at all, and compiles with text fields", async () => {
    const result = await compile(visit("<p>{{ pet.name }}</p>"));
    expect(summary(result.diagnostics)).toEqual(["warning missing-fixtures"]);
    expect(result.diagnostics[0]!.fix).toContain("templates/visit/examples/standard.json");
    expect(result.fixtures).toEqual({});
    expect(result.template!.schema).toMatchObject({
      properties: {
        pet: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      },
      required: ["pet"],
    });
  });

  it("says nothing about examples for a message that reads no input", async () => {
    expect((await compile(visit("<p>Hello</p>"))).diagnostics).toEqual([]);
  });
});

describe("examples", () => {
  it("puts `standard` first and the rest in order", async () => {
    const { fixtures } = await usable(
      visit("<p>Hi</p>", { zed: {}, alpha: {}, standard: {}, mid: {} }),
    );
    expect(Object.keys(fixtures)).toEqual(["standard", "alpha", "mid", "zed"]);
  });

  for (const [name, content, at] of [
    ["is not JSON", '{ "pet": "a", }', 14],
    ["is a list", "[1]", 0],
    ["is a string", '"pet"', 0],
  ] as const)
    it(`stops one example that ${name} and leaves the template usable`, async () => {
      const files = visit("<p>{{ pet }}</p>", { standard: { pet: "a" }, broken: content });
      const result = await compile(files);
      expect(summary(result.diagnostics)).toEqual(["error invalid-example"]);
      const [finding] = result.diagnostics;
      expect(finding!.fixtures).toEqual(["broken"]);
      expect(finding!.origins[0]!.fileName).toBe("templates/visit/examples/broken.json");
      expect(finding!.span).toEqual({ start: at, end: content.length });
      expect(finding!.message).toContain('"broken"');
      expect(finding!.fix).not.toBe("");
      expect(Object.keys(result.fixtures)).toEqual(["standard"]);
      expect(result.template).toBeDefined();
    });

  it("warns about a file that cannot name an example", async () => {
    const result = await compile(visit("<p>Hi</p>", { standard: {}, "two words": {} }));
    expect(summary(result.diagnostics)).toEqual(["warning invalid-fixture-name"]);
    expect(Object.keys(result.fixtures)).toEqual(["standard"]);
  });

  it("stops one example that lacks an always shown field", async () => {
    const files = visit('<p data-each="pet in pets">{{ pet.name }}</p>', {
      standard: { pets: [{ name: "a" }] },
      short: { pets: [{ name: "b" }, {}] },
    });
    const result = await compile(files);
    expect(summary(result.diagnostics)).toEqual(["error fixture-invalid"]);
    const [finding] = result.diagnostics;
    expect(finding!.fixtures).toEqual(["short"]);
    expect(finding!.message).toContain("pets.1.name");
    expect(finding!.fix).toContain("templates/visit/examples/short.json");
    expect(slice(files, finding!)).toBe("{{ pet.name }}");
    expect(result.template).toBeDefined();
    expect(
      refused(() => render(result.template!, result.fixtures.short, { target: "email" })),
    ).toEqual(missing("pets.1.name"));
  });
});

const HEAD = "components/x-head.html";
const DELIVERY = visit(
  [
    '<x-head data-bind-heading="order.title"></x-head>',
    '<ul><li data-each="line in order.lines">{{ line.name }} x{{ line.qty }}</li></ul>',
    '<p data-if="order.note">{{ order.note }}</p>',
  ].join("\n"),
  {
    standard: {
      order: { title: "T", lines: [{ name: "n", qty: 1 }], note: "x" },
    },
  },
  { [HEAD]: "<h1>{{ props.heading }}</h1>\n" },
);
const PARTIAL = { order: { lines: [{ name: "a", qty: 1 }, { qty: 2 }, { name: "c" }] } };

describe("checkInput and the renderer", () => {
  it("names each absent field with its row, at the place the input is named", async () => {
    const { template, trace } = await usable(DELIVERY);
    const findings = checkInput(template, trace, PARTIAL);
    expect(
      findings.map((item) => [item.code, item.message.split(" is ")[0], slice(DELIVERY, item)]),
    ).toEqual(
      expect.arrayContaining([
        ["missing-input", "`order.title`", 'data-bind-heading="order.title"'],
        ["missing-input", "`order.lines.1.name`", "{{ line.name }}"],
        ["missing-input", "`order.lines.2.qty`", "{{ line.qty }}"],
      ]),
    );
    expect(findings).toHaveLength(3);
    for (const finding of findings) {
      expect(finding.severity).toBe("error");
      expect(finding.fix).not.toBe("");
      expect(finding.origins[0]!.fileName).toBe(ENTRY);
    }
  });

  it("locates a prop passed through two components at the entry's attribute", async () => {
    const files = visit(
      '<x-outer data-bind-who="pet.name"></x-outer>',
      { standard: { pet: { name: "a" } } },
      {
        "components/x-outer.html": '<x-inner data-bind-name="props.who"></x-inner>\n',
        "components/x-inner.html": "<p>{{ props.name }}</p>\n",
      },
    );
    const { template, trace } = await usable(files);
    const [finding] = checkInput(template, trace, { pet: {} });
    expect(finding!.origins.map((origin) => origin.fileName)).toEqual([ENTRY]);
    expect(slice(files, finding!)).toBe('data-bind-who="pet.name"');
  });

  it("refuses the same absent fields when the email renders", async () => {
    const { template } = await usable(DELIVERY);
    for (const target of ["email", "web"] as const)
      expect(refused(() => render(template, PARTIAL, { target }))).toEqual(
        expect.arrayContaining(missing("order.title", "order.lines.1.name", "order.lines.2.qty")),
      );
  });

  it("names an absent list, and refuses it in the render", async () => {
    const { template, trace } = await usable(DELIVERY);
    const input = { order: { title: "T" } };
    const [finding, ...others] = checkInput(template, trace, input);
    expect(others).toEqual([]);
    expect(finding!.message).toContain("`order.lines` is absent");
    expect(slice(DELIVERY, finding!)).toBe('data-each="line in order.lines"');
    expect(refused(() => render(template, input, { target: "email" }))).toEqual(
      missing("order.lines"),
    );
  });

  describe("a field that one place guards and another always shows", () => {
    const CARD = { "components/x-card.html": '<div data-if="props.note"><slot></slot></div>\n' };
    const ROWS = { standard: { rows: [{ note: "n" }] } };
    for (const [name, body, example, extra, path, at] of [
      [
        "in the entry",
        '<p data-if="note">{{ note }}</p>\n<p>Note: {{ note }}</p>',
        { standard: { note: "n" } },
        {},
        "note",
        "<p>Note: ",
      ],
      [
        "in the slot of a component",
        '<x-card data-bind-note="note">{{ note }}</x-card>\n<p>Note: {{ note }}</p>',
        { standard: { note: "n" } },
        CARD,
        "note",
        "<p>Note: ",
      ],
      [
        "in a row",
        '<p data-each="row in rows"><b data-if="row.note">{{ row.note }}</b> Note: {{ row.note }}</p>',
        ROWS,
        {},
        "rows.0.note",
        "</b> Note: ",
      ],
      [
        "in another loop over the list",
        '<p data-each="row in rows"><b data-if="row.note">{{ row.note }}</b></p>\n<p data-each="row in rows">Note: {{ row.note }}</p>',
        ROWS,
        {},
        "rows.0.note",
        '">Note: ',
      ],
    ] as const)
      it(`is located where it is needed, ${name}`, async () => {
        const absent = path === "note" ? {} : { rows: [{}] };
        const files = visit(body, { ...example, short: absent }, extra);
        const { diagnostics, template, trace } = await compile(files);
        const needed = files[ENTRY]!.indexOf(at) + at.length;
        const findings = [...diagnostics, ...checkInput(template!, trace!, absent)];
        expect(findings.map((item) => [item.code, item.span!.start, slice(files, item)])).toEqual(
          ["fixture-invalid", "missing-input"].map((code) => [
            code,
            needed,
            path === "note" ? "{{ note }}" : "{{ row.note }}",
          ]),
        );
        expect(findings[0]!.message).toContain(`\`${path}\` is absent`);
      });

    it("is located at the list a loop needs, and at the attribute a component is given", async () => {
      const files = visit(
        '<div data-if="rows"><p data-each="row in rows">Row</p></div>\n<x-list data-bind-rows="rows"></x-list>',
        { standard: { rows: [1] } },
        { "components/x-list.html": '<p data-each="row in props.rows">Row</p>\n' },
      );
      const { template, trace } = await usable(files);
      const [finding, ...others] = checkInput(template, trace, {});
      expect(others).toEqual([]);
      expect(slice(files, finding!)).toBe('data-bind-rows="rows"');
    });
  });

  it("reports a wrong type as invalid input", async () => {
    const { template, trace } = await usable(DELIVERY);
    const [finding] = checkInput(template, trace, {
      order: { title: "T", lines: [{ name: "a", qty: "1" }] },
    });
    expect(finding).toMatchObject({ code: "invalid-input" });
    expect(finding!.message).toContain("`order.lines.0.qty` is text");
  });

  it("requires a guarded object's field only when the object is sent", async () => {
    const files = visit('<div data-if="gift"><p>{{ gift.from }}</p></div>', {
      standard: { gift: { from: "Jo" } },
    });
    const { template, trace } = await usable(files);
    expect(checkInput(template, trace, {})).toEqual([]);
    expect(() => render(template, {}, { target: "email" })).not.toThrow();
    const [finding] = checkInput(template, trace, { gift: {} });
    expect(finding!.message).toContain("`gift.from` is absent");
    expect(refused(() => render(template, { gift: {} }, { target: "email" }))).toEqual(
      missing("gift.from"),
    );
  });

  const CHANNELS = [
    {
      target: "sms",
      entry: "templates/visit/sms.txt",
      source: "Hi {{ owner.name }}, code {{ code }}.{{ extra }}",
    },
    {
      target: "whatsapp",
      entry: "templates/visit/whatsapp.html",
      source: [
        '<wa-template language="en_US" category="utility">',
        "  <wa-body>Hi {{ owner.name }}, code {{ code }}.{{ extra }} Bye.</wa-body>",
        "</wa-template>",
      ].join("\n"),
    },
  ] as const;

  for (const channel of CHANNELS)
    it(`locates and refuses absent fields of a ${channel.target} message`, async () => {
      const files: Files = {
        [channel.entry]: channel.source,
        "templates/visit/examples/standard.json": JSON.stringify({
          owner: { name: "Al" },
          code: "1",
          extra: "!",
        }),
      };
      const { template, trace } = await usable(files, channel.entry);
      const input = { owner: {}, extra: "." };
      const findings = checkInput(template, trace, input);
      expect(findings.map((item) => [item.code, slice(files, item)]).toSorted()).toEqual([
        ["missing-input", "{{ code }}"],
        ["missing-input", "{{ owner.name }}"],
      ]);
      expect(refused(() => render(template, input, { target: channel.target }))).toEqual(
        expect.arrayContaining(missing("owner.name", "code")),
      );
      const sent = { owner: { name: "Al" }, code: "2", extra: "" };
      expect(() => render(template, sent, { target: channel.target })).not.toThrow();
    });

  it("requires a WhatsApp button's variable", async () => {
    const entry = "templates/visit/whatsapp.html";
    const files: Files = {
      [entry]: [
        '<wa-template language="en_US" category="utility">',
        "  <wa-body>Ready</wa-body>",
        '  <wa-url href="https://example.com/t/{{ ticket }}">Open</wa-url>',
        "</wa-template>",
      ].join("\n"),
      "templates/visit/examples/standard.json": '{"ticket":"1"}',
    };
    const { template, trace } = await usable(files, entry);
    const [finding] = checkInput(template, trace, {});
    expect(finding).toMatchObject({ code: "missing-input" });
    expect(slice(files, finding!)).toBe("{{ ticket }}");
    expect(refused(() => render(template, {}, { target: "whatsapp" }))).toEqual(missing("ticket"));
  });
});
