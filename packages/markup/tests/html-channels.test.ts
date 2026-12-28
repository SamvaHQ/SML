import { describe, expect, it } from "@effect/vitest";

import { checkInput, compileTemplate } from "../src/compiler";
import { render } from "../src/render";

const SMS = "templates/pickup/sms.txt";
const WHATSAPP = "templates/pickup/whatsapp.html";

const compile = (entry: string, source: string, example?: unknown) =>
  compileTemplate({
    files: {
      [entry]: source,
      ...(example === undefined
        ? {}
        : { "templates/pickup/examples/standard.json": JSON.stringify(example) }),
    },
    entry,
    assetBase: "https://assets.example",
  });

const usable = async (entry: string, source: string, example?: unknown) => {
  const result = await compile(entry, source, example);
  expect(result.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  return { ...result, template: result.template!, trace: result.trace! };
};

const EXAMPLE = { name: "Al", id: "7", code: "X1" };

describe("sms.txt", () => {
  const sms = async (source: string, input: unknown = EXAMPLE) => {
    const { template } = await usable(SMS, source, EXAMPLE);
    return render(template, input, { target: "sms" }).text;
  };

  it("delivers the file character for character, with its line breaks and indentation", async () => {
    const source = "  Hi {{ name }},\n\n  your   parcel 🎉 is in.\n\t- {{ id }}\n";
    expect(await sms(source)).toBe("  Hi Al,\n\n  your   parcel 🎉 is in.\n\t- 7");
  });

  it("does not decode entities or read markup", async () => {
    const source = 'Tom &amp; Jo &#123; <b>bold</b> <a href="x">';
    expect(await sms(source)).toBe(source);
  });

  for (const [name, ending] of [
    ["a newline", "\n"],
    ["a CRLF", "\r\n"],
    ["blank lines and spaces", "  \n\n"],
    ["nothing", ""],
  ] as const)
    it(`drops ${name} at the end of the file`, async () => {
      expect(await sms(`Code {{ code }}${ending}`)).toBe("Code X1");
    });

  it("reads CRLF line breaks as one line break each", async () => {
    expect(await sms("one\r\ntwo {{ id }}\r\nthree\r\n")).toBe("one\ntwo 7\nthree");
  });

  it("delivers what the input holds without reading it again", async () => {
    expect(await sms("Hi {{ name }}", { name: "<i>&amp; {{ id }}</i>" })).toBe(
      "Hi <i>&amp; {{ id }}</i>",
    );
  });

  for (const source of ["", "\n", "  \r\n  "])
    it(`refuses a file holding ${JSON.stringify(source)}`, async () => {
      const result = await compile(SMS, source);
      expect(result.template).toBeUndefined();
      const [finding] = result.diagnostics;
      expect(finding).toMatchObject({ code: "missing-body", severity: "error" });
      expect(finding!.fix).not.toBe("");
      expect(finding!.span).toEqual({ start: 0, end: source.length });
    });

  it("locates a bad placeholder", async () => {
    const source = "Code\n{{ code + 1 }}";
    const result = await compile(SMS, source, EXAMPLE);
    expect(result.template).toBeUndefined();
    const [finding] = result.diagnostics;
    expect(finding).toMatchObject({ code: "binding-syntax" });
    expect(source.slice(finding!.span!.start, finding!.span!.end)).toBe("{{ code + 1 }}");
    expect(finding!.origins[0]).toEqual({ fileName: SMS, lineNumber: 2, columnNumber: 1 });
  });
});

const wrap = (parts: string, attributes = 'language="en_US" category="utility"'): string =>
  `<wa-template ${attributes}>\n${parts}\n</wa-template>\n`;

const FULL = wrap(
  [
    "  <wa-header>Parcel",
    "    {{ id }}</wa-header>",
    "  <wa-body>",
    "    Hi {{ name }},",
    "    your  collar &amp; lead arrived.",
    "",
    "    Bye.",
    "  </wa-body>",
    "  <wa-footer>",
    "    Reply STOP to",
    "    opt out",
    "  </wa-footer>",
    '  <wa-url href="https://example.com/t/{{ id }}">Track</wa-url>',
    '  <wa-url href="https://example.com/help">Help</wa-url>',
    '  <wa-phone number="+15550100123">Call us</wa-phone>',
    "  <wa-copy-code>{{ code }}</wa-copy-code>",
    "  <wa-reply>",
    "    Stop",
    "  </wa-reply>",
  ].join("\n"),
);

describe("whatsapp.html", () => {
  for (const [name, source] of [
    ["LF", FULL],
    ["CRLF", FULL.replaceAll("\n", "\r\n")],
  ] as const)
    it(`delivers every part of a ${name} file`, async () => {
      const { template } = await usable(WHATSAPP, source, EXAMPLE);
      const { message, ...parts } = render(template, EXAMPLE, { target: "whatsapp" });
      expect(message).toMatchObject({ type: "template", parameters: "positional" });
      expect(parts).toEqual({
        language: "en_US",
        category: "utility",
        header: { type: "text", text: "Parcel 7" },
        body: "Hi Al,\nyour  collar & lead arrived.\n\nBye.",
        footer: "Reply STOP to opt out",
        buttons: [
          { type: "url", text: "Track", url: "https://example.com/t/7" },
          { type: "url", text: "Help", url: "https://example.com/help" },
          { type: "phone", text: "Call us", phone: "+15550100123" },
          { type: "copy-code", code: "X1" },
          { type: "quick-reply", text: "Stop" },
        ],
      });
    });

  it("accepts the marketing category and a body alone", async () => {
    const { template } = await usable(
      WHATSAPP,
      wrap("<wa-body>Sale</wa-body>", 'language="pt_BR" category="marketing"'),
    );
    expect(render(template, {}, { target: "whatsapp" })).toEqual({
      language: "pt_BR",
      category: "marketing",
      body: "Sale",
      buttons: [],
    });
  });

  for (const [name, parts, slice] of [
    ["header", `<wa-header>${"h".repeat(61)}</wa-header><wa-body>b</wa-body>`, "h".repeat(61)],
    ["body", `<wa-body>${"b".repeat(1025)}</wa-body>`, "b".repeat(1025)],
    ["footer", `<wa-body>b</wa-body><wa-footer>${"f".repeat(61)}</wa-footer>`, "f".repeat(61)],
    ["button label", `<wa-body>b</wa-body><wa-reply>${"r".repeat(41)}</wa-reply>`, "r".repeat(41)],
  ] as const)
    it(`refuses a ${name} whose fixed words pass Meta's limit`, async () => {
      const source = wrap(parts);
      const result = await compile(WHATSAPP, source);
      expect(result.template).toBeUndefined();
      expect(result.diagnostics).toHaveLength(1);
      const [finding] = result.diagnostics;
      expect(finding).toMatchObject({ code: "whatsapp-length", severity: "error" });
      expect(finding!.fix).not.toBe("");
      expect(source.slice(finding!.span!.start, finding!.span!.end)).toBe(slice);
    });

  it("allows each part to be exactly at its limit", async () => {
    const result = await compile(
      WHATSAPP,
      wrap(
        [
          `<wa-header>${"h".repeat(60)}</wa-header>`,
          `<wa-body>${"b".repeat(1024)}</wa-body>`,
          `<wa-footer>${"f".repeat(60)}</wa-footer>`,
          `<wa-reply>${"r".repeat(40)}</wa-reply>`,
        ].join(""),
      ),
    );
    expect(result.diagnostics).toEqual([]);
  });
});

interface Refusal {
  readonly name: string;
  readonly source: string;
  readonly code: string;
  readonly slice: string;
  readonly fix?: RegExp;
}

const BODY = "<wa-body>Hi</wa-body>";

const url = (attribute: string, code: string, name: string): Refusal => ({
  name,
  source: wrap(`${BODY}<wa-url ${attribute}>Go</wa-url>`),
  code,
  slice: attribute,
});

const REFUSALS: readonly Refusal[] = [
  url(
    'href="https://example.com/{{ id }}/more"',
    "whatsapp-url-variable",
    "text after the variable",
  ),
  url('href="https://example.com/{{ id }}{{ code }}"', "whatsapp-url-variable", "two variables"),
  url('href="https://{{ id }}/x"', "whatsapp-url-variable", "a variable site"),
  url('href="https://example.com{{ id }}"', "whatsapp-url-variable", "a variable ending the host"),
  url('href="{{ id }}"', "whatsapp-url-variable", "a whole URL as a placeholder"),
  url('data-bind-href="id"', "whatsapp-url-variable", "a bound URL"),
  url('href="http://example.com/{{ id }}"', "whatsapp-url-variable", "http before a variable"),
  url('href="http://example.com/a"', "unsafe-url", "a literal http address"),
  url('href="javascript:alert(1)"', "unsafe-url", "a javascript: address"),
  {
    name: "a URL button with no href",
    source: wrap(`${BODY}<wa-url>Go</wa-url>`),
    code: "missing-attribute",
    slice: "<wa-url>",
  },
  {
    name: "a missing language",
    source: wrap(BODY, 'category="utility"'),
    code: "missing-attribute",
    slice: '<wa-template category="utility">',
  },
  {
    name: "a missing category",
    source: wrap(BODY, 'language="en_US"'),
    code: "missing-attribute",
    slice: '<wa-template language="en_US">',
  },
  {
    name: "a language Meta does not spell",
    source: wrap(BODY, 'language="english" category="utility"'),
    code: "invalid-attribute",
    slice: 'language="english"',
  },
  {
    name: "a language from the input",
    source: wrap(BODY, 'language="{{ lang }}" category="utility"'),
    code: "invalid-attribute",
    slice: 'language="{{ lang }}"',
  },
  {
    name: "an unknown category",
    source: wrap(BODY, 'language="en_US" category="promo"'),
    code: "invalid-attribute",
    slice: 'category="promo"',
  },
  {
    name: "the authentication category",
    source: wrap(BODY, 'language="en_US" category="authentication"'),
    code: "invalid-attribute",
    slice: 'category="authentication"',
  },
  {
    name: "a template name",
    source: wrap(BODY, 'name="x" language="en_US" category="utility"'),
    code: "whatsapp-template-name",
    slice: 'name="x"',
  },
  {
    name: "an unknown attribute",
    source: wrap('<wa-body class="a">Hi</wa-body>'),
    code: "unknown-attribute",
    slice: 'class="a"',
  },
  {
    name: "data-if on a part",
    source: wrap(`${BODY}<wa-footer data-if="vip">f</wa-footer>`),
    code: "whatsapp-conditional",
    slice: 'data-if="vip"',
  },
  {
    name: "data-each on a button",
    source: wrap(`${BODY}<wa-reply data-each="a in b">r</wa-reply>`),
    code: "whatsapp-conditional",
    slice: 'data-each="a in b"',
  },
  {
    name: "bold markup in the body",
    source: wrap("<wa-body>Hi <b>you</b></wa-body>"),
    code: "whatsapp-structure",
    slice: "<b>",
    fix: /\*bold\*/,
  },
  {
    name: "a link in the body",
    source: wrap('<wa-body>Hi <a href="https://example.com">x</a></wa-body>'),
    code: "whatsapp-structure",
    slice: '<a href="https://example.com">',
    fix: /wa-url/,
  },
  {
    name: "a line break element",
    source: wrap("<wa-body>Hi<br>there</wa-body>"),
    code: "whatsapp-structure",
    slice: "<br>",
  },
  {
    name: "a variable in the footer",
    source: wrap(`${BODY}<wa-footer>{{ id }}</wa-footer>`),
    code: "whatsapp-structure",
    slice: "<wa-footer>{{ id }}</wa-footer>",
  },
  {
    name: "two variables in the header",
    source: wrap(`<wa-header>{{ id }} {{ code }}</wa-header>${BODY}`),
    code: "whatsapp-header-variables",
    slice: "<wa-header>{{ id }} {{ code }}</wa-header>",
  },
  {
    name: "a second body",
    source: wrap(`${BODY}<wa-body>again</wa-body>`),
    code: "whatsapp-structure",
    slice: "<wa-body>",
  },
  {
    name: "an unknown part",
    source: wrap(`${BODY}<div>x</div>`),
    code: "whatsapp-structure",
    slice: "<div>",
  },
  {
    name: "an element outside the template",
    source: `<p>x</p>\n${wrap(BODY)}`,
    code: "whatsapp-structure",
    slice: "<p>",
  },
  {
    name: "a second template",
    source: `${wrap(BODY)}<wa-template></wa-template>`,
    code: "whatsapp-structure",
    slice: "<wa-template>",
  },
  {
    name: "a template with no body",
    source: wrap("<wa-footer>f</wa-footer>"),
    code: "whatsapp-body-required",
    slice: '<wa-template language="en_US" category="utility">',
  },
  {
    name: "an empty body",
    source: wrap("<wa-body>\n  </wa-body>"),
    code: "whatsapp-body-required",
    slice: "<wa-body>\n  </wa-body>",
  },
  {
    name: "an empty file",
    source: "",
    code: "whatsapp-body-required",
    slice: "",
  },
  {
    name: "a button with no label",
    source: wrap(`${BODY}<wa-reply> </wa-reply>`),
    code: "whatsapp-button-text",
    slice: "<wa-reply> </wa-reply>",
  },
  {
    name: "a phone button with no number",
    source: wrap(`${BODY}<wa-phone>Call</wa-phone>`),
    code: "missing-attribute",
    slice: "<wa-phone>",
  },
  {
    name: "a phone number with spaces",
    source: wrap(`${BODY}<wa-phone number="+1 555">Call</wa-phone>`),
    code: "invalid-attribute",
    slice: 'number="+1 555"',
  },
  {
    name: "a third URL button",
    source: wrap(
      `${BODY}${'<wa-url href="https://example.com/a">A</wa-url>'.repeat(2)}<wa-url href="https://example.com/c">C</wa-url>`,
    ),
    code: "whatsapp-button-limit",
    slice: '<wa-url href="https://example.com/c">C</wa-url>',
  },
  {
    name: "a second phone button",
    source: wrap(
      `${BODY}<wa-phone number="+15550100123">A</wa-phone><wa-phone number="+15550100124">B</wa-phone>`,
    ),
    code: "whatsapp-button-limit",
    slice: '<wa-phone number="+15550100124">B</wa-phone>',
  },
  {
    name: "an eleventh button",
    source: wrap(`${BODY}${"<wa-reply>r</wa-reply>".repeat(10)}<wa-reply>over</wa-reply>`),
    code: "whatsapp-button-limit",
    slice: "<wa-reply>over</wa-reply>",
  },
];

describe("whatsapp.html refusals", () => {
  for (const refusal of REFUSALS)
    it(`refuses ${refusal.name}`, async () => {
      const result = await compile(WHATSAPP, refusal.source);
      const errors = result.diagnostics.filter((item) => item.severity === "error");
      expect(errors.map((item) => item.code)).toEqual([refusal.code]);
      expect(result.template).toBeUndefined();
      const [finding] = errors;
      expect(finding!.message).not.toBe("");
      expect(finding!.fix ?? "").not.toBe("");
      expect(finding!.origins[0]!.fileName).toBe(WHATSAPP);
      expect(refusal.source.slice(finding!.span!.start, finding!.span!.end)).toBe(refusal.slice);
      if (refusal.fix !== undefined) expect(finding!.fix).toMatch(refusal.fix);
    });

  it("refuses text written straight inside the template", async () => {
    const source = wrap(`loose words\n${BODY}`);
    const result = await compile(WHATSAPP, source);
    expect(result.template).toBeUndefined();
    const [finding] = result.diagnostics;
    expect(finding).toMatchObject({ code: "whatsapp-structure" });
    expect(source.slice(finding!.span!.start, finding!.span!.end).trim()).toBe("loose words");
  });
});

describe("blank values", () => {
  const source = wrap("<wa-body>Hi {{ name }}.</wa-body>");

  for (const name of ["", "  \n "])
    it(`rejects ${JSON.stringify(name)} for a WhatsApp variable in checkInput`, async () => {
      const { template, trace } = await usable(WHATSAPP, source, EXAMPLE);
      const findings = checkInput(template, trace, { name });
      expect(findings.map((item) => item.code)).toEqual(["invalid-input"]);
      expect(findings[0]!.message).toContain("`name` is blank");
      expect(findings[0]!.fix).not.toBe("");
      const { span } = findings[0]!;
      expect(source.slice(span!.start, span!.end)).toBe("{{ name }}");
    });

  it("accepts a blank value in an SMS", async () => {
    const { template, trace } = await usable(SMS, "Hi {{ name }}!", EXAMPLE);
    expect(checkInput(template, trace, { name: "" })).toEqual([]);
  });

  it("refuses an example that leaves a WhatsApp variable blank", async () => {
    const result = await compile(WHATSAPP, source, { name: " " });
    expect(result.diagnostics.filter((item) => item.severity === "error")).toMatchObject([
      { code: "fixture-invalid", fixtures: ["standard"] },
    ]);
  });
});

describe("damaged whatsapp.html", () => {
  for (const [name, source, slice] of [
    [
      "an open quote on the template",
      '<wa-template language="en_US category="utility"><wa-body>Hi</wa-body></wa-template>',
      'language="en_US category="utility">',
    ],
    [
      "an open quote on a button",
      '<wa-template language="en_US" category="utility"><wa-body>Hi</wa-body><wa-url href="https://example.com/a>Go</wa-url></wa-template>\n',
      '<wa-url href="https://example.com/a>',
    ],
  ] as const)
    it(`refuses ${name} with one finding`, async () => {
      const file = "templates/note/whatsapp.html";
      const { template, diagnostics } = await compileTemplate({
        files: { [file]: source },
        entry: file,
        assetBase: "https://assets.example",
      });
      expect(template).toBeUndefined();
      expect(diagnostics.map((item) => item.code)).toEqual(["html-structure"]);
      const { start, end } = diagnostics[0]!.span!;
      expect(source.slice(start, end)).toBe(slice);
    });
});
