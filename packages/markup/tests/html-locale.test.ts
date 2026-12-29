// oxlint-disable typescript/no-explicit-any -- Each case breaks one place of a plain JSON document.
import { describe, expect, it } from "@effect/vitest";

import { selectHtmlEntry } from "../src/compiler";
import { render } from "../src/render";
import { compileTemplate } from "../src/sml/compile";

// One message in three languages. The strings and the frame are shared, and each language has its
// own entry, so a layout, a preparation and a WhatsApp approval can differ where they have to.

const LOCALES = {
  "locales/en.json": {
    default: true,
    timeZone: "America/New_York",
    strings: {
      reset: {
        title: "Reset your password",
        greeting: "Hello {{ customer.firstName }},",
        action: "Choose a new password",
        expires: "The link works until",
        tries: { one: "{n} try left", other: "{n} tries left" },
      },
      logo: "Fieldwork & co",
    },
  },
  "locales/hi.json": {
    timeZone: "Asia/Kolkata",
    dateStyle: "long",
    fallback: "en",
    strings: {
      reset: {
        title: "अपना पासवर्ड बदलें",
        greeting: "नमस्ते {{ customer.firstName }},",
        action: "नया पासवर्ड चुनें",
        expires: "यह लिंक इस समय तक काम करेगा",
        tries: { one: "{n} प्रयास बाकी", other: "{n} प्रयास बाकी हैं" },
      },
      logo: "फ़ील्डवर्क",
    },
  },
  "locales/ar.json": {
    timeZone: "Africa/Cairo",
    strings: {
      reset: {
        title: "أعد تعيين كلمة المرور",
        greeting: "مرحبًا {{ customer.firstName }}،",
        action: "اختر كلمة مرور جديدة",
        expires: "يعمل الرابط حتى",
        tries: {
          zero: "لا محاولات",
          one: "محاولة واحدة",
          two: "محاولتان",
          few: "{n} محاولات",
          many: "{n} محاولة",
          other: "{n} محاولة",
        },
      },
      logo: "فيلدوورك",
    },
  },
};
const FRAME = `<style>.sheet { padding: 24px }</style>
<div class="sheet"><img data-bind-alt="strings.logo" src="../assets/mark.png" width="24" height="24">
<slot></slot></div>`;
const EMAIL = `<title>{{ strings.reset.title }}</title>
<mail-frame>
  <h1>{{ strings.reset.title }}</h1>
  <p>{{ strings.reset.greeting }}</p>
  <p>{{ strings.reset.expires }} {{ view.until }}. {{ view.tries }}</p>
  <a href="https://example.com/reset/{{ reset.token }}">{{ strings.reset.action }}</a>
</mail-frame>`;
const PREPARE = `import { fmt } from "@samva/markup/fmt";

export function prepare(input, { strings }) {
  return {
    until: fmt.date(input.reset.expiresAt),
    tries: fmt.plural(input.reset.tries, strings.reset.tries).replaceAll("{n}", String(input.reset.tries)),
  };
}
`;
const whatsapp = (language: string) => `<wa-template language="${language}" category="utility">
  <wa-body>{{ strings.reset.greeting }} {{ strings.reset.title }}.</wa-body>
  <wa-url href="https://example.com/reset/{{ reset.token }}">{{ strings.reset.action }}</wa-url>
</wa-template>`;
const EXAMPLE = {
  customer: { firstName: "Asha" },
  reset: { token: "k7", tries: 3, expiresAt: "2026-03-01T20:30:00Z" },
};
// One transparent pixel.
const PIXEL = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  ),
  (letter) => letter.charCodeAt(0),
);

type Files = Readonly<Record<string, unknown>>;

const project = (files: Files = {}): Record<string, string | Uint8Array> =>
  Object.fromEntries(
    Object.entries({
      ...LOCALES,
      "assets/mark.png": PIXEL,
      "assets/mark.ar.png": new Uint8Array([...PIXEL, 0]),
      "components/mail-frame.html": FRAME,
      "templates/reset/email.html": EMAIL,
      "templates/reset/email.hi.html": EMAIL,
      "templates/reset/email.ar.html": EMAIL,
      "templates/reset/sms.txt":
        "{{ strings.reset.title }}: https://example.com/r/{{ reset.token }}",
      "templates/reset/sms.ar.txt":
        "{{ strings.reset.title }}: https://example.com/r/{{ reset.token }}",
      "templates/reset/whatsapp.html": whatsapp("en_US"),
      "templates/reset/whatsapp.hi.html": whatsapp("hi"),
      "templates/reset/prepare.js": PREPARE,
      "templates/reset/examples/standard.json": EXAMPLE,
      "templates/reset/whatsapp.review.json": EXAMPLE,
      ...files,
    })
      .filter(([, value]) => value !== undefined)
      .map(([path, value]) => [
        path,
        typeof value === "string" || value instanceof Uint8Array
          ? value
          : JSON.stringify(value, null, 2),
      ]),
  );
const compile = (entry: string, files?: Files) =>
  compileTemplate({
    entry: `templates/reset/${entry}`,
    files: project(files),
    assetBase: "https://assets.example",
  });
const compiled = async (entry: string, files?: Files) => {
  const result = await compile(entry, files);
  expect(result.diagnostics).toEqual([]);
  return { ...result, template: result.template!, trace: result.trace! };
};
const findings = async (entry: string, files?: Files) => {
  const { diagnostics } = await compile(entry, files);
  const sources = project(files);
  return diagnostics.map(({ code, severity, message, origins, span }) => [
    severity,
    code,
    String(sources[origins[0]!.fileName]).slice(span!.start, span!.end),
    message,
  ]);
};

describe("a message in three languages", () => {
  it("reads in each, with its direction, dates and plurals", async () => {
    const shown = await Promise.all(
      ["email.html", "email.hi.html", "email.ar.html"].map(async (entry) => {
        const { template } = await compiled(entry);
        const { subject, text, html } = render(template, EXAMPLE, { target: "email" });
        return {
          id: template.template,
          locale: template.locale,
          html: /<html[^>]*>/.exec(html)?.[0],
          subject,
          text,
        };
      }),
    );
    expect(shown).toMatchInlineSnapshot(`
      [
        {
          "html": "<html lang="en" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">",
          "id": "reset-email",
          "locale": "en",
          "subject": "Reset your password",
          "text": "[Fieldwork & co]

      Reset your password

      Hello Asha,

      The link works until Mar 1, 2026. 3 tries left

      Choose a new password (https://example.com/reset/k7)",
        },
        {
          "html": "<html lang="hi" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">",
          "id": "reset-email-hi",
          "locale": "hi",
          "subject": "अपना पासवर्ड बदलें",
          "text": "[फ़ील्डवर्क]

      अपना पासवर्ड बदलें

      नमस्ते Asha,

      यह लिंक इस समय तक काम करेगा 2 मार्च 2026. 3 प्रयास बाकी हैं

      नया पासवर्ड चुनें (https://example.com/reset/k7)",
        },
        {
          "html": "<html lang="ar" dir="rtl" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">",
          "id": "reset-email-ar",
          "locale": "ar",
          "subject": "أعد تعيين كلمة المرور",
          "text": "[فيلدوورك]

      أعد تعيين كلمة المرور

      مرحبًا Asha،

      يعمل الرابط حتى 01/03/2026. 3 محاولات

      اختر كلمة مرور جديدة (https://example.com/reset/k7)",
        },
      ]
    `);
  });

  it("asks a reader for the time zone only where a date is written", async () => {
    const { template: sms } = await compiled("sms.txt");
    expect(sms).toMatchObject({ sml: 2, locale: "en" });
    expect(sms.timeZone).toBeUndefined();
    const { template: email } = await compiled("email.html");
    expect(email).toMatchObject({ sml: 3, timeZone: "America/New_York" });
  });

  it("escapes a string as text and puts it where the message reads it", async () => {
    const { template } = await compiled("email.html");
    const { html } = render(template, EXAMPLE, { target: "email" });
    expect(html).toContain('alt="Fieldwork &amp; co"');
  });

  it("uses the asset drawn for the language", async () => {
    const paths = async (entry: string) =>
      (await compiled(entry)).assets.map((asset) => asset.path);
    expect(await paths("email.html")).toEqual(["assets/mark.png"]);
    expect(await paths("email.ar.html")).toEqual(["assets/mark.ar.png"]);
  });

  it("registers each WhatsApp language with its own words", async () => {
    const texts = async (entry: string) => {
      const { registration } = await compiled(entry);
      return [registration!.language, ...registration!.components.map((item) => item.text)];
    };
    expect(await texts("whatsapp.html")).toEqual([
      "en_US",
      "Hello {{1}}, Reset your password.",
      undefined,
    ]);
    expect(await texts("whatsapp.hi.html")).toEqual([
      "hi",
      "नमस्ते {{1}}, अपना पासवर्ड बदलें.",
      undefined,
    ]);
  });

  it("carries the strings it shows and no others", async () => {
    const { template } = await compiled("email.hi.html");
    const json = JSON.stringify(template);
    expect(json).toContain("प्रयास बाकी हैं");
    expect(json).not.toContain("tries left");
    expect(json).not.toContain("Reset your password");
    expect(json).not.toContain("strings");
    // The subject, the title of the document and the heading.
    expect(json.split("अपना पासवर्ड बदलें").length - 1).toBe(3);
  });

  it("says in the trace which string a text is", async () => {
    const { trace } = await compiled("email.hi.html");
    expect(trace.locale).toBe("hi");
    expect(trace.files).toEqual(expect.arrayContaining(["locales/en.json", "locales/hi.json"]));
    expect(
      trace.values
        .filter((value) => value.translation === "strings.reset.greeting")
        .map(({ text, source }) => [text, EMAIL.slice(source.start, source.end)]),
    ).toEqual([
      ["नमस्ते ", "{{ strings.reset.greeting }}"],
      [",", "{{ strings.reset.greeting }}"],
    ]);
  });

  it("is untouched by another language's strings", async () => {
    const before = await compiled("email.ar.html");
    const after = await compiled("email.ar.html", {
      "locales/hi.json": { ...LOCALES["locales/hi.json"], strings: { reset: { title: "x" } } },
    });
    expect(after.template).toEqual(before.template);
    expect(after.trace.revision).toBe(before.trace.revision);
  });
});

const without = (locale: "hi" | "ar", name: string, more: object = {}) => {
  const file = structuredClone(LOCALES[`locales/${locale}.json`]) as any;
  delete file.strings.reset[name];
  return { [`locales/${locale}.json`]: { ...file, ...more } };
};

describe("a string a language lacks", () => {
  it("reads in the fallback the locale names, with a warning", async () => {
    const files = without("hi", "title");
    expect(await findings("email.hi.html", files)).toMatchInlineSnapshot(`
      [
        [
          "warning",
          "missing-translation",
          "{{ strings.reset.title }}",
          "locales/hi.json has no \`reset.title\`, so this reads in en.",
        ],
        [
          "warning",
          "missing-translation",
          "{{ strings.reset.title }}",
          "locales/hi.json has no \`reset.title\`, so this reads in en.",
        ],
      ]
    `);
    const { template, trace } = await compile("email.hi.html", files);
    expect(
      trace!.values.find((value) => value.translation === "strings.reset.title"),
    ).toMatchObject({
      translationFile: "locales/en.json",
    });
    expect(
      trace!.values.find((value) => value.translation === "strings.reset.greeting"),
    ).toMatchObject({
      translationFile: "locales/hi.json",
    });
    expect(render(template!, EXAMPLE, { target: "email" }).subject).toBe("Reset your password");
  });

  it("is an error without a fallback", async () => {
    expect(await findings("email.ar.html", without("ar", "action"))).toMatchInlineSnapshot(`
      [
        [
          "error",
          "missing-translation",
          "{{ strings.reset.action }}",
          "locales/ar.json has no \`reset.action\`.",
        ],
      ]
    `);
  });

  it("is always an error in a WhatsApp template", async () => {
    expect(await findings("whatsapp.hi.html", without("hi", "action"))).toMatchInlineSnapshot(`
      [
        [
          "error",
          "missing-translation",
          "{{ strings.reset.action }}",
          "locales/hi.json has no \`reset.action\`, and a WhatsApp template is approved in one language.",
        ],
      ]
    `);
  });

  it("is reported when only prepare.js reads it", async () => {
    expect(await findings("email.hi.html", without("hi", "tries"))).toMatchInlineSnapshot(`
      [
        [
          "warning",
          "missing-translation",
          "tries",
          "locales/hi.json has no \`reset.tries\`, so this reads in en.",
        ],
      ]
    `);
  });

  const EN = {
    default: true,
    strings: { t: { b: "Bye", c: "Call" }, items: { one: "{n} item", other: "{n} items" } },
  };
  const prepared = (code: string) => ({
    "locales/en.json": EN,
    "locales/hi.json": { fallback: "en", strings: { t: { a: "अ", b: "ब" } } },
    "templates/reset/prepare.js": code,
    "templates/reset/email.hi.html": "<title>x</title><p>{{ view.text }}</p>",
  });

  it("is not reported for a field, a variable or a method of the same name", async () => {
    const code = `export function prepare({ customer: c, reset }) {
  const items = [reset.tries];
  const t = { items: c.firstName + items.length };
  return { text: t.items };
}
`;
    expect(await findings("email.hi.html", prepared(code))).toEqual([]);
  });

  it("is reported for what a helper reads and not for what stands beside it", async () => {
    const code = `const label = (words, count) => (count === 1 ? words.c : words.b);
export function prepare({ reset }, { strings }) {
  const { t } = strings;
  return { text: label(t, reset.tries) };
}
`;
    expect(await findings("email.hi.html", prepared(code))).toEqual([
      ["warning", "missing-translation", "c", "locales/hi.json has no `t.c`, so this reads in en."],
    ]);
  });
});

describe("what a locale refuses", () => {
  const cases: readonly (readonly [name: string, entry: string, files: Files])[] = [
    [
      "a document in another language",
      "email.hi.html",
      {
        "templates/reset/email.hi.html": `<html lang="en"><head><title>x</title></head><body><p>x</p></body></html>`,
      },
    ],
    [
      "a template registered in another language",
      "whatsapp.hi.html",
      { "templates/reset/whatsapp.hi.html": whatsapp("en_US") },
    ],
    [
      "a plural shown as text",
      "sms.txt",
      { "templates/reset/sms.txt": "{{ strings.reset.tries }}" },
    ],
    ["a group shown as text", "sms.txt", { "templates/reset/sms.txt": "{{ strings.reset }}" }],
    ["a misspelled string", "sms.txt", { "templates/reset/sms.txt": "{{ strings.reset.titel }}" }],
    [
      "a string that reads a string",
      "sms.txt",
      { "locales/en.json": { default: true, strings: { reset: { title: "{{ strings.logo }}" } } } },
    ],
    [
      "a condition on a string",
      "email.html",
      { "templates/reset/email.html": '<title>x</title><p data-if="strings.logo">x</p>' },
    ],
    [
      "a fallback the project lacks",
      "sms.ar.txt",
      { "locales/ar.json": { ...LOCALES["locales/ar.json"], fallback: "fr" } },
    ],
    [
      "fallbacks in a circle",
      "sms.ar.txt",
      {
        "locales/ar.json": { ...LOCALES["locales/ar.json"], fallback: "hi" },
        "locales/hi.json": { fallback: "ar" },
      },
    ],
    [
      "settings it does not know",
      "sms.ar.txt",
      {
        "locales/ar.json": {
          ...LOCALES["locales/ar.json"],
          timezone: "Africa/Cairo",
          timeZone: "Cairo",
          direction: "right",
          dateStyle: "wide",
        },
      },
    ],
    [
      "a plural without a form the language uses",
      "sms.ar.txt",
      {
        "locales/ar.json": {
          strings: { reset: { title: "x", tries: { one: "x", other: "y" } } },
        },
      },
    ],
    [
      "an entry without a locale where no file is the default",
      "sms.txt",
      { "locales/en.json": { strings: LOCALES["locales/en.json"].strings } },
    ],
    [
      "two defaults",
      "sms.txt",
      { "locales/hi.json": { ...LOCALES["locales/hi.json"], default: true } },
    ],
    ["a file that is not JSON", "sms.ar.txt", { "locales/ar.json": "{ strings }" }],
    [
      "a fallback that is not JSON",
      "sms.ar.txt",
      {
        "locales/ar.json": { ...LOCALES["locales/ar.json"], fallback: "fr" },
        "locales/fr.json": "{ strings }",
      },
    ],
    [
      "a file named after no language",
      "sms.txt",
      { "locales/en.json": undefined, "locales/en_US.json": '{ "default": true }' },
    ],
  ];

  it("is said where it is written", async () => {
    const said: Record<string, unknown> = {};
    for (const [name, entry, files] of cases) said[name] = await findings(entry, files);
    expect(said).toMatchInlineSnapshot(`
      {
        "a condition on a string": [
          [
            "error",
            "invalid-binding-type",
            "data-if="strings.logo"",
            "\`strings.logo\` is fixed when the message is compiled, and \`data-if\` reads the input.",
          ],
        ],
        "a document in another language": [
          [
            "error",
            "invalid-locale",
            "lang="en"",
            "This document says it is in \`en\`, and templates/reset/email.hi.html is the message in \`hi\`.",
          ],
        ],
        "a fallback that is not JSON": [
          [
            "error",
            "invalid-locale",
            "{ strings }",
            "locales/fr.json is not JSON: Expected property name or '}' in JSON at position 2 (line 1 column 3)",
          ],
        ],
        "a fallback the project lacks": [
          [
            "error",
            "invalid-locale",
            ""fr"",
            "The project has no locales/fr.json.",
          ],
        ],
        "a file named after no language": [
          [
            "error",
            "invalid-locale",
            "{ "default": true }",
            "locales/en_US.json names no language: \`en_US\` is not a language tag.",
          ],
        ],
        "a file that is not JSON": [
          [
            "error",
            "invalid-locale",
            "{ strings }",
            "locales/ar.json is not JSON: Expected property name or '}' in JSON at position 2 (line 1 column 3)",
          ],
        ],
        "a group shown as text": [
          [
            "error",
            "invalid-binding-type",
            "{{ strings.reset }}",
            "\`strings.reset\` is a group of strings.",
          ],
        ],
        "a misspelled string": [
          [
            "error",
            "missing-translation",
            "{{ strings.reset.titel }}",
            "locales/en.json has no \`reset.titel\`.",
          ],
        ],
        "a plural shown as text": [
          [
            "error",
            "invalid-binding-type",
            "{{ strings.reset.tries }}",
            "\`strings.reset.tries\` has a form for each count, and this shows one.",
          ],
        ],
        "a plural without a form the language uses": [
          [
            "warning",
            "missing-translation",
            "{
              "one": "x",
              "other": "y"
            }",
            "\`reset.tries\` has no \`zero\` or \`two\` or \`few\` or \`many\` form, which ar uses for some counts, so those read as \`other\`.",
          ],
        ],
        "a string that reads a string": [
          [
            "error",
            "binding-syntax",
            "{{ strings.reset.title }}",
            "\`strings.reset.title\` reads \`strings.logo\`, and a string reads only the input.",
          ],
        ],
        "a template registered in another language": [
          [
            "error",
            "invalid-locale",
            "language="en_US"",
            "This template registers \`en_US\`, and templates/reset/whatsapp.hi.html is the message in \`hi\`.",
          ],
        ],
        "an entry without a locale where no file is the default": [
          [
            "error",
            "missing-translation",
            "{{ strings.reset.title }}",
            "templates/reset/sms.txt names no locale, and no file in locales/ is the default one.",
          ],
        ],
        "fallbacks in a circle": [
          [
            "error",
            "invalid-locale",
            ""ar"",
            "The fallbacks of hi lead back to it.",
          ],
        ],
        "settings it does not know": [
          [
            "error",
            "invalid-locale",
            ""Africa/Cairo"",
            "A locale file has no \`timezone\`.",
          ],
          [
            "error",
            "invalid-locale",
            ""right"",
            "\`direction\` cannot be "right".",
          ],
          [
            "error",
            "invalid-locale",
            ""Cairo"",
            "\`timeZone\` cannot be "Cairo".",
          ],
          [
            "error",
            "invalid-locale",
            ""wide"",
            "\`dateStyle\` cannot be "wide".",
          ],
        ],
        "two defaults": [
          [
            "error",
            "invalid-locale",
            "true",
            "locales/en.json and locales/hi.json both say they are the default.",
          ],
        ],
      }
    `);
  });
});

describe("choosing an entry", () => {
  const choose = (channel: "email" | "whatsapp" | "sms", locale: string, files?: Files) => {
    const found = selectHtmlEntry(project(files), { family: "reset", channel, locale });
    return found === undefined
      ? undefined
      : `${found.entry.path.split("/").at(-1)!} ${found.locale}${found.fallback ? " (fallback)" : ""}`;
  };

  it("finds the message written in the language", () => {
    expect(choose("email", "hi")).toBe("email.hi.html hi");
    expect(choose("email", "en")).toBe("email.html en");
    expect(choose("whatsapp", "hi")).toBe("whatsapp.hi.html hi");
  });

  it("follows a fallback the locale file names, except for WhatsApp", () => {
    expect(choose("sms", "hi")).toBe("sms.txt en (fallback)");
    expect(choose("sms", "ar")).toBe("sms.ar.txt ar");
    expect(choose("whatsapp", "ar")).toBeUndefined();
    expect(choose("whatsapp", "hi", { "templates/reset/whatsapp.hi.html": undefined })).toBe(
      undefined,
    );
  });

  it("guesses nothing", () => {
    expect(choose("email", "hi-IN")).toBeUndefined();
    expect(choose("email", "fr")).toBeUndefined();
    expect(choose("sms", "en", { "locales/en.json": { strings: {} } })).toBeUndefined();
  });
});

describe("a project saved with byte order marks", () => {
  const marked = (bytes: boolean) =>
    Object.fromEntries(
      Object.entries(project())
        .filter(([, value]) => typeof value === "string")
        .map(([path, value]) => {
          const source = `\uFEFF${String(value)}`;
          return [path, bytes ? new TextEncoder().encode(source) : source];
        }),
    );

  it.each(["email.hi.html", "sms.txt", "whatsapp.html"])(
    "compiles %s to the same message",
    async (entry) => {
      const plain = await compiled(entry);
      const text = await compiled(entry, marked(false));
      const bytes = await compiled(entry, marked(true));
      expect(text.registration).toEqual(plain.registration);
      const target = entry.startsWith("sms") ? "sms" : "email";
      if (!entry.startsWith("whatsapp"))
        expect(render(text.template, EXAMPLE, { target })).toEqual(
          render(plain.template, EXAMPLE, { target }),
        );
      expect(bytes.template).toEqual(text.template);
      expect(bytes.trace.revision).toBe(text.trace.revision);
    },
  );

  it("places what a message shows and what is wrong in the file as it is saved", async () => {
    const files = marked(false);
    for (const [entry, shown] of [
      ["email.hi.html", "{{ strings.reset.greeting }}"],
      ["sms.txt", "{{ strings.reset.title }}"],
    ] as const) {
      const { trace } = await compiled(entry, files);
      const found = trace.values.find((value) => value.translation === shown.slice(3, -3))!;
      expect(files[found.source.file]!.slice(found.source.start, found.source.end)).toBe(shown);
    }
    const broken = {
      "templates/reset/prepare.js": `\uFEFF${PREPARE.replace("replaceAll", "replaced")}`,
      "locales/hi.json": '\uFEFF{ "fallback": "fr" }',
    };
    expect(await findings("email.html", broken)).toEqual([
      expect.arrayContaining(["prepare-syntax", "replaced"]),
    ]);
    expect(
      (
        await findings("sms.txt", {
          ...broken,
          "templates/reset/sms.txt": "\uFEFF{{ strings.nope }}",
        })
      )[0],
    ).toEqual(expect.arrayContaining(["missing-translation", "{{ strings.nope }}"]));
    expect(
      (await findings("email.hi.html", { "locales/hi.json": broken["locales/hi.json"] }))[0],
    ).toEqual(expect.arrayContaining(["invalid-locale", '"fr"']));
  });
});
