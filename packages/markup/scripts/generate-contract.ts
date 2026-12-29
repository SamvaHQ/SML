import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { parse } from "@babel/parser";

import {
  SMS_ATTRIBUTES,
  SMS_CATEGORIES,
  WHATSAPP_ATTRIBUTES,
  WHATSAPP_CATEGORIES,
  WHATSAPP_HEADER_TYPES,
} from "../src/channel-specs";
import { COMPILED_TEMPLATE_VERSION } from "../src/compiled-template";
import { DIAGNOSTIC_CODE_FAMILIES, DIAGNOSTIC_CODES } from "../src/diagnostic-codes";
import { CONTRAST_THRESHOLDS } from "../src/email/contrast";
import { EMAIL_ELEMENTS, EMAIL_GLOBAL_ATTRIBUTES } from "../src/email/elements";
import { PRIMITIVE_CLASSES, STACK_BREAKPOINT_PX } from "../src/email/primitive-css";
import { FORMATTER_NAMES } from "../src/fmt";
import { PREPARE_LIMITS } from "../src/prepare/ir";
import {
  GLOBALS,
  LIST_METHODS,
  MAP_METHODS,
  MATH,
  PREPARE_FORMS,
  PREPARE_REFUSED,
  REPLACED,
  SET_METHODS,
  TEXT_METHODS,
} from "../src/prepare/language";
import { PROFILE_FORMS, PROFILE_REJECTED } from "../src/sml/profile";
import { TEMPLATE_ID_PATTERN } from "../src/template";
import {
  DEFAULT_THEME,
  FILL_COLORS,
  THEME_COLOR_ROLES,
  THEME_COLORS,
  THEME_TOKENS,
} from "../src/theme-css";
import { WHATSAPP_DEFERRALS } from "../src/whatsapp/deferrals";
import { WHATSAPP_ELEMENTS } from "../src/whatsapp/html/grammar";
import { REVIEW_FILE } from "../src/whatsapp/review";
import { WHATSAPP_RULES_SNAPSHOT } from "../src/whatsapp/rules";
import { WHATSAPP_SUPPORT } from "../src/whatsapp/support";

// `generated/contract.json` and `generated/reference.md` are written from the modules that own
// each fact: interface declarations for component props and formatters, the profile table, the
// diagnostic registry, the element table and the channel specs. Run `bun run codegen:contract`.

const read = (path: string) =>
  readFile(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

interface Prop {
  readonly name: string;
  readonly type: string;
  readonly optional: boolean;
  readonly description?: string;
}

/** The property signatures of every exported interface in a source file, with their doc comments. */
const interfacesOf = (source: string): Map<string, Prop[]> => {
  const ast = parse(source, { sourceType: "module", plugins: ["typescript"], attachComment: true });
  const found = new Map<string, Prop[]>();
  for (const statement of ast.program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : undefined;
    if (declaration?.type !== "TSInterfaceDeclaration") continue;
    const props: Prop[] = [];
    for (const member of declaration.body.body) {
      if (member.type !== "TSPropertySignature" || member.key.type !== "Identifier") continue;
      const annotation = member.typeAnnotation?.typeAnnotation;
      const type =
        annotation === undefined
          ? "unknown"
          : source
              .slice(annotation.start ?? 0, annotation.end ?? 0)
              .replace(/\s+/g, " ")
              .replace(/ \| undefined$/, "");
      const comment = member.leadingComments
        ?.filter((entry) => entry.type === "CommentBlock" || entry.type === "CommentLine")
        .map((entry) =>
          entry.value
            .split("\n")
            .map((line) => line.replace(/^\s*\*?\s?/, "").trim())
            .filter((line) => line !== "")
            .join(" "),
        )
        .join(" ");
      props.push({
        name: member.key.name,
        type,
        optional: member.optional === true,
        ...(comment === undefined || comment === "" ? {} : { description: comment }),
      });
    }
    found.set(declaration.id.name, props);
  }
  return found;
};

const emailInterfaces = interfacesOf(await read("src/email/components.ts"));
const brandInterfaces = interfacesOf(await read("src/email/brand.ts"));
const smsInterfaces = interfacesOf(await read("src/sms.ts"));
const whatsappInterfaces = interfacesOf(await read("src/whatsapp.ts"));
const fmtSource = await read("src/fmt.ts");
const issueInterfaces = interfacesOf(await read("src/issue-content.ts"));
const frontmatterInterfaces = interfacesOf(await read("src/markdown/types.ts"));

const propsOf = (interfaces: Map<string, Prop[]>, name: string): Prop[] => {
  const props = interfaces.get(name);
  if (props === undefined) throw new Error(`${name} is not an exported interface.`);
  return props;
};

const component = (
  name: string,
  importFrom: string,
  interfaces: Map<string, Prop[]>,
  propsName: string,
) => ({ name, import: importFrom, props: propsOf(interfaces, propsName) });

const components = [
  ...["Email", "Section", "Columns", "Column", "Button", "Spacer", "Divider", "Image", "Link"].map(
    (name) => component(name, "@samva/markup/email", emailInterfaces, `${name}Props`),
  ),
  component("BrandLogo", "samva:brand", brandInterfaces, "BrandLogoProps"),
  component("BrandFooter", "samva:brand", brandInterfaces, "BrandFooterProps"),
];

const channelComponents = [
  component("Sms", "@samva/markup/sms", smsInterfaces, "SmsProps"),
  component("WhatsApp", "@samva/markup/whatsapp", whatsappInterfaces, "WhatsAppProps"),
  component("WhatsApp.Header", "@samva/markup/whatsapp", whatsappInterfaces, "WhatsAppHeaderProps"),
  component("WhatsApp.Body", "@samva/markup/whatsapp", whatsappInterfaces, "WhatsAppTextProps"),
  component("WhatsApp.Footer", "@samva/markup/whatsapp", whatsappInterfaces, "WhatsAppTextProps"),
  component(
    "WhatsApp.Buttons",
    "@samva/markup/whatsapp",
    whatsappInterfaces,
    "WhatsAppButtonsProps",
  ),
  component(
    "WhatsApp.UrlButton",
    "@samva/markup/whatsapp",
    whatsappInterfaces,
    "WhatsAppUrlButtonProps",
  ),
  component(
    "WhatsApp.PhoneButton",
    "@samva/markup/whatsapp",
    whatsappInterfaces,
    "WhatsAppPhoneButtonProps",
  ),
  component(
    "WhatsApp.QuickReplyButton",
    "@samva/markup/whatsapp",
    whatsappInterfaces,
    "WhatsAppQuickReplyButtonProps",
  ),
  component(
    "WhatsApp.CopyCodeButton",
    "@samva/markup/whatsapp",
    whatsappInterfaces,
    "WhatsAppCopyCodeButtonProps",
  ),
  component(
    "WhatsApp.FlowButton",
    "@samva/markup/whatsapp",
    whatsappInterfaces,
    "WhatsAppFlowButtonProps",
  ),
];

/** `money(amount: number, currency: string, locale?: string): string;` lines of the Fmt interface. */
const formatters = (() => {
  const body = /export interface Fmt \{([\s\S]*?)\n\}/.exec(fmtSource)?.[1] ?? "";
  const signatures = body
    .split("\n")
    .map((line) => line.trim().replace(/;$/, ""))
    .filter((line) => line !== "");
  const names = signatures.map((line) => /^(\w+)\(/.exec(line)?.[1]);
  if (JSON.stringify(names) !== JSON.stringify([...FORMATTER_NAMES]))
    throw new Error("The Fmt interface and FORMATTER_NAMES list different formatters.");
  return signatures.map((signature) => ({ name: `fmt.${signature.split("(")[0]}`, signature }));
})();

const diagnostics = Object.entries(DIAGNOSTIC_CODES)
  .map(([code, spec]) => ({ code, ...spec }))
  .sort((a, b) => a.code.localeCompare(b.code));
const diagnosticFamilies = Object.entries(DIAGNOSTIC_CODE_FAMILIES).map(([prefix, spec]) => ({
  prefix,
  ...spec,
}));

const contract = {
  contract: 1,
  compiledTemplateVersion: COMPILED_TEMPLATE_VERSION,
  template: {
    extension: ".tsx",
    directories: ["templates", "emails"],
    jsxImportSource: "@samva/markup/email",
    definition: { import: "@samva/markup", name: "defineTemplate" },
    fields: ["id", "schema", "fixtures", "locale?", "email?", "sms?", "whatsapp?"],
    idPattern: TEMPLATE_ID_PATTERN.source,
    emailBody: "{ subject, preheader?, body }, each a function of the validated input",
    schema:
      "Any Standard JSON Schema converter, or a literal jsonSchema<Input>({ ... }); portable JSON Schema 2020-12. It validates every send and drives the binding checker. No coercion and no inserted defaults.",
    fixtures:
      "Named payloads that must validate. At least one. Each is a preview and a publish check.",
    execution:
      "Nothing runs at send time. A template compiles to a compiled template and the send path renders it against the input. Locale and time zone are send options.",
  },
  profile: { forms: PROFILE_FORMS, rejected: PROFILE_REJECTED },
  formatters,
  components,
  issue: {
    frontmatter: propsOf(frontmatterInterfaces, "IssueFrontmatter"),
    layout:
      "compileIssue inserts static Markdown and metadata into an email-only TSX layout before styling. Directives render as escaped text or content in both email and web; they are invalid in ordinary templates or Markdown prose. Exactly one unconditional IssueContent is required. IssueTitle and IssueDate are optional and may repeat, outside loops and conditions, including after partial expansion. Directives take no children.",
    date: "Optional valid ISO calendar date (YYYY-MM-DD). IssueDate uses fmt.date conventions: medium style, en-US locale, UTC. Literal style (short, medium, long or full) and locale props override the format at compile time; layout and render locale/time zone options do not change it. Without date, the directive renders nothing.",
    directives: [
      {
        name: "IssueContent",
        import: "@samva/markup/email",
        props: [],
        renders: "The parsed issue body.",
      },
      {
        name: "IssueTitle",
        import: "@samva/markup/email",
        props: [],
        renders: "The frontmatter title as escaped text.",
      },
      {
        ...component("IssueDate", "@samva/markup/email", issueInterfaces, "IssueDateProps"),
        renders: "The formatted frontmatter date as escaped text, or nothing when absent.",
      },
    ],
  },
  channelComponents,
  elements: EMAIL_ELEMENTS,
  globalAttributes: EMAIL_GLOBAL_ATTRIBUTES,
  styles: {
    dialect: "Tailwind classes plus theme.css tokens. Classes must be literal.",
    themeLayers: [
      "the default theme",
      '@import "./starter.css";',
      '@import "samva:brand";',
      "the project's own @theme",
    ],
    theme: {
      colors: THEME_COLORS.map((name) => ({
        name,
        variable: `--color-${name}`,
        role: THEME_COLOR_ROLES[name],
        light: DEFAULT_THEME.variables[`--color-${name}`],
        dark: DEFAULT_THEME.dark[`--color-${name}`],
      })),
      tokens: THEME_TOKENS.map((variable) => ({
        variable,
        default: DEFAULT_THEME.variables[variable],
      })),
      darkMode:
        "One mechanism: the theme's @media (prefers-color-scheme: dark) { @theme { --color-*: … } } block. Write each token's utility once (bg-card); every declaration that reads a color the dark block sets switches in dark mode. Use dark: only to pick a different token in dark mode. Opacity modifiers (bg-primary/10) keep the light value.",
      layering:
        "Each layer owns the colors it sets: a color a layer sets in light mode and not in its dark block keeps that value in dark mode.",
      fillForegrounds: `A layer that sets ${FILL_COLORS.map((fill) => `--color-${fill}`).join(", ")} without its -foreground gets black or white, whichever contrasts more, in each mode.`,
    },
    contrast: CONTRAST_THRESHOLDS,
    primitives: {
      classes: PRIMITIVE_CLASSES,
      stackBelowPx: STACK_BREAKPOINT_PX,
      defaults:
        "Primitive defaults sit beneath utilities: a class on a primitive overrides its default; a prop is an inline style and overrides both.",
    },
    fonts: "WOFF2 files in the project through @font-face; a stack must end in a generic family.",
  },
  prepare: {
    file: "prepare.js",
    forms: PREPARE_FORMS.map(([form, note]) => ({ form, note })),
    methods: {
      list: [...new Set(LIST_METHODS)],
      Map: MAP_METHODS,
      Set: SET_METHODS,
      text: Object.keys(TEXT_METHODS),
      Math: [...MATH],
    },
    refused: [
      ...PREPARE_REFUSED,
      ...Object.entries(REPLACED).map(([name, fix]) => [`.${name}()`, fix] as const),
      ...Object.entries(GLOBALS),
    ].map(([form, instead]) => ({ form, instead })),
    limits: PREPARE_LIMITS,
  },
  channels: {
    sms: { categories: SMS_CATEGORIES, attributes: SMS_ATTRIBUTES },
    whatsapp: {
      categories: WHATSAPP_CATEGORIES,
      attributes: WHATSAPP_ATTRIBUTES,
      headerTypes: WHATSAPP_HEADER_TYPES,
      html: {
        entry: "whatsapp.html",
        reviewFile: REVIEW_FILE,
        rules: WHATSAPP_RULES_SNAPSHOT,
        elements: WHATSAPP_ELEMENTS,
        support: WHATSAPP_SUPPORT,
        deferrals: WHATSAPP_DEFERRALS,
      },
    },
  },
  diagnostics,
  diagnosticFamilies,
  qualityBar: [
    "Run the check until it reports no errors, then render every fixture.",
    "Cover every branch with a fixture: default, missing optional fields, many items.",
    "Look at the render at desktop and mobile widths before finishing.",
    "Compute anything the profile cannot express where the message is sent and add it to the schema.",
  ],
};

const table = (headers: string[], rows: string[][]) =>
  [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`),
  ].join("\n");

/** Prose with the WhatsApp elements it names set as code. */
const tagged = (text: string): string => text.replace(/<wa-[a-z-]+>/g, "`$&`");
const code = (value: string) => (value.includes("`") ? `\`\` ${value} \`\`` : `\`${value}\``);

const reference = `# Template authoring reference

A template is one TSX file that default-exports \`defineTemplate({ id, schema, fixtures, email })\`
from \`@samva/markup\`, in \`templates/\` (\`emails/\` is also recognized). Set
\`jsxImportSource: "@samva/markup/email"\`. \`email\` is \`{ subject, preheader?, body }\`; each is a
function of the validated input that the compiler reads without running. The compiled template it
produces is what every preview and send renders (compiled template version ${COMPILED_TEMPLATE_VERSION}).

## Static profile

${table(
  ["Form", "Example", "Compiles to"],
  PROFILE_FORMS.map((form) => [form.form, code(form.example), form.compilesTo]),
)}

Refused, each with a diagnostic that names the fix:

${table(
  ["Form", "Example", "Code"],
  PROFILE_REJECTED.map((form) => [form.form, code(form.example), code(form.code)]),
)}

There is no escape hatch: compute the value where the message is sent and add it to the schema.

## Formatters

${table(
  ["Formatter", "Signature"],
  formatters.map((formatter) => [code(formatter.name), code(formatter.signature)]),
)}

## Components

${components
  .map(
    (entry) =>
      `### ${entry.name}\n\nImport from \`${entry.import}\`.\n\n${table(
        ["Prop", "Type", "Notes"],
        entry.props.map((prop) => [
          code(`${prop.name}${prop.optional ? "?" : ""}`),
          code(prop.type),
          prop.description ?? "",
        ]),
      )}`,
  )
  .join("\n\n")}

## Markdown issues and layout directives

${contract.issue.layout}

Frontmatter fields:

${table(
  ["Field", "Type", "Notes"],
  contract.issue.frontmatter.map((prop) => [
    code(`${prop.name}${prop.optional ? "?" : ""}`),
    code(prop.type),
    prop.description ?? "",
  ]),
)}

${contract.issue.date}

${contract.issue.directives
  .map(
    (entry) =>
      `### ${entry.name}\n\nImport from \`${entry.import}\`. ${entry.renders}\n\n${
        entry.props.length === 0
          ? "Takes no props."
          : table(
              ["Prop", "Type", "Notes"],
              entry.props.map((prop) => [
                code(`${prop.name}${prop.optional ? "?" : ""}`),
                code(prop.type),
                prop.description ?? "",
              ]),
            )
      }`,
  )
  .join("\n\n")}

## Theme

Every project compiles over a default theme in this vocabulary. \`starter.css\`, a brand
(\`@import "samva:brand";\`) and the project's own \`@theme\` in \`theme.css\` layer over it, each
setting the same names. A block that reads only these utilities restyles with the theme.

${table(
  ["Token", "Utilities", "Role", "Default light", "Default dark"],
  contract.styles.theme.colors.map((color) => [
    code(color.variable),
    code(
      color.name.endsWith("foreground")
        ? `text-${color.name}`
        : color.name === "border"
          ? "border-border"
          : `bg-${color.name}`,
    ),
    color.role,
    code(color.light ?? ""),
    code(color.dark ?? ""),
  ]),
)}

${table(
  ["Token", "Utilities", "Default"],
  contract.styles.theme.tokens.map((token) => [
    code(token.variable),
    code(
      token.variable === "--radius"
        ? "rounded, rounded-sm … rounded-xl"
        : token.variable.replace("--font-", "font-"),
    ),
    code(token.default ?? ""),
  ]),
)}

- Dark mode: ${contract.styles.theme.darkMode}
- Layers: ${contract.styles.theme.layering}
- Fills: ${contract.styles.theme.fillForegrounds}
- Primitives: ${contract.styles.primitives.defaults} \`Email\` paints \`--color-background\` and pads
  its content 16px each side (\`gutter\`); \`Columns\` stacks its cells below ${STACK_BREAKPOINT_PX}px unless
  \`stack={false}\`.
- Contrast: \`email-contrast\` checks every fixture in light and dark mode. Text below
  ${CONTRAST_THRESHOLDS.textError}:1 and a filled button below ${CONTRAST_THRESHOLDS.shapeError}:1 against its surroundings are errors;
  text under ${CONTRAST_THRESHOLDS.largePx}px (${CONTRAST_THRESHOLDS.largeBoldPx}px bold) below ${CONTRAST_THRESHOLDS.textWarning}:1 and a button below ${CONTRAST_THRESHOLDS.shapeWarning}:1 are warnings.

## HTML elements

${Object.entries(EMAIL_ELEMENTS)
  .map(
    ([name, spec]) =>
      `- ${code(name)}: ${spec.content} content; attributes: ${
        Object.keys(spec.attributes)
          .map((attribute) => code(attribute))
          .join(", ") || "global attributes only"
      }.`,
  )
  .join("\n")}

Global attributes: ${Object.keys(EMAIL_GLOBAL_ATTRIBUTES)
  .map((name) => code(name))
  .join(", ")}.

## prepare.js

A message family of an HTML project can hold a \`prepare.js\` with one
\`export function prepare(input, { strings })\`. The object it returns is \`view\` in every channel of
that family. It is synchronous JavaScript that is never run: the compiler turns it into
operations inside the compiled template, and reports what it cannot turn, where it is written. The
second argument holds the strings of the message's language.

${table(
  ["Supported", "Notes"],
  contract.prepare.forms.map((entry) => [code(entry.form), entry.note]),
)}

${Object.entries(contract.prepare.methods)
  .map(([owner, names]) => `- ${owner}: ${names.map((name) => code(name)).join(", ")}`)
  .join("\n")}

\`sort\` and \`reverse\` work on a list the function made itself, such as \`[...items].sort(…)\`.
\`.replace()\` and \`.replaceAll()\` take text for both arguments.

${table(
  ["Not supported", "Instead"],
  contract.prepare.refused.map((entry) => [code(entry.form), entry.instead]),
)}

One send stops with \`prepare-limit\` after ${contract.prepare.limits.steps.toLocaleString("en-US")} operations, ${contract.prepare.limits.entries.toLocaleString("en-US")} entries in what it builds,
${contract.prepare.limits.characters.toLocaleString("en-US")} characters of text, or ${contract.prepare.limits.depth} operations inside one another. Searching, trimming and comparing long text or
lists, and formatting, count as operations in proportion to what they read.

## WhatsApp entries

\`whatsapp.html\` holds one \`<wa-template>\` or one \`<wa-authentication>\`. It is checked against what
Meta documented on ${WHATSAPP_RULES_SNAPSHOT}. Whether a host or an account can send a form is theirs to say.

- Meta registers the words once, so nothing in them branches. A placeholder reads one input field.
- \`${REVIEW_FILE}\` beside the entry holds the examples Meta reviews, shaped like the input. It is
  neither a preview example nor a send, and only an edit to it changes what is submitted. Use
  invented data.
- A code and a product id are text: send \`"048291"\`, not \`48291\`.
- Keep the quick replies together, before or after every other button.

### Elements

${Object.entries(WHATSAPP_ELEMENTS)
  .map(([tag, spec]) => {
    const attributes = Object.entries(spec.attributes);
    return `- ${code(`<${tag}>`)}: ${tagged(spec.summary)} Content: ${tagged(spec.content)}${attributes
      .map(
        ([name, attribute]) =>
          `\n  - ${code(name)}${"required" in attribute ? " (required)" : ""}, ${attribute.kind}: ${tagged(attribute.summary)} ${code(attribute.example)}`,
      )
      .join("")}`;
  })
  .join("\n")}

### Forms

${table(
  ["Form", "Category", "Meta's component", "Review payload", "Send", "Preview", "Host"],
  WHATSAPP_SUPPORT.map((entry) => [
    `${entry.feature}${entry.action === undefined ? "" : `: ${entry.action}`}`,
    entry.categories.join(", "),
    code(entry.component),
    entry.review,
    entry.send,
    entry.preview,
    entry.host,
  ]),
)}

${WHATSAPP_SUPPORT.map(
  (entry) =>
    // A formatter would wrap the text of a body, where a line break is part of the message.
    `${entry.feature}:\n\n<!-- prettier-ignore -->\n\`\`\`html\n${entry.example.trimEnd()}\n\`\`\`${
      entry.open === undefined ? "" : `\n\nMeta leaves open: ${entry.open}`
    }`,
).join("\n\n")}

### Not supported

${table(
  ["Feature", "Reason", "Meta's page"],
  WHATSAPP_DEFERRALS.map((entry) => [entry.feature, tagged(entry.reason), entry.source]),
)}

### WhatsApp findings

${table(
  ["Code", "Meaning", "Fix"],
  diagnostics
    .filter((entry) => entry.code.startsWith("whatsapp-"))
    .map((entry) => [code(entry.code), entry.summary, entry.fix]),
)}

## Diagnostics

${table(
  ["Code", "Meaning", "Fix"],
  [
    ...diagnostics
      .filter((entry) => !("channelOnly" in entry))
      .map((entry) => [code(entry.code), entry.summary, entry.fix]),
    ...diagnosticFamilies.map((entry) => [
      code(`${entry.prefix}<feature>`),
      entry.summary,
      entry.fix,
    ]),
  ],
)}

## Upgrades

${diagnostics
  .filter((entry) => !("channelOnly" in entry))
  .flatMap((entry) => ("upgrade" in entry ? [`### ${code(entry.code)}\n\n${entry.upgrade}`] : []))
  .join("\n\n")}

## Quality bar

${contract.qualityBar.map((item) => `- ${item}`).join("\n")}
`;

const artifacts = [
  ["contract.json", `${JSON.stringify(contract, null, 2)}\n`],
  ["reference.md", reference],
] as const;
const paths = artifacts.map(([name]) =>
  fileURLToPath(new URL(`../generated/${name}`, import.meta.url)),
);
await Promise.all(artifacts.map(([, contents], index) => writeFile(paths[index]!, contents)));
const formatted = spawnSync("oxfmt", paths, { stdio: "inherit" });
if (formatted.status !== 0) process.exit(formatted.status ?? 1);
