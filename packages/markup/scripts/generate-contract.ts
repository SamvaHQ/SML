import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { parse } from "@babel/parser";

import { WHATSAPP_CATEGORIES } from "../src/channel-specs";
import { COMPILED_TEMPLATE_VERSION } from "../src/compiled-template";
import { DIAGNOSTIC_CODE_FAMILIES, DIAGNOSTIC_CODES } from "../src/diagnostic-codes";
import { CONTRAST_THRESHOLDS } from "../src/email/contrast";
import { EMAIL_ELEMENTS, EMAIL_GLOBAL_ATTRIBUTES } from "../src/email/elements";
import { PRIMITIVE_CLASSES, STACK_BREAKPOINT_PX } from "../src/email/primitive-css";
import { HTML_FORMS, HTML_REFUSED, ISSUE_FORMS, PROJECT_FILES } from "../src/html/forms";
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
const frontmatterInterfaces = interfacesOf(await read("src/markdown/types.ts"));

const propsOf = (interfaces: Map<string, Prop[]>, name: string): Prop[] => {
  const props = interfaces.get(name);
  if (props === undefined) throw new Error(`${name} is not an exported interface.`);
  return props;
};

/** Markdown writes literal attributes, so a prop no literal can spell is not one of its props. */
const isLiteral = ({ name, type }: Prop): boolean =>
  name === "children" ||
  type.split(/\s*\|\s*/).some((part) => /^(?:string|number|boolean|".*")$/.test(part));

const component = (name: string, interfaces: Map<string, Prop[]>) => ({
  name,
  props: propsOf(interfaces, `${name}Props`).filter(isLiteral),
});

/** The components a Markdown issue can write. */
const components = [
  ...["Email", "Section", "Columns", "Column", "Button", "Spacer", "Divider", "Image", "Link"].map(
    (name) => component(name, emailInterfaces),
  ),
  component("BrandLogo", brandInterfaces),
  component("BrandFooter", brandInterfaces),
];

const diagnostics = Object.entries(DIAGNOSTIC_CODES)
  .map(([code, spec]) => ({ code, ...spec }))
  .sort((a, b) => a.code.localeCompare(b.code));
const diagnosticFamilies = Object.entries(DIAGNOSTIC_CODE_FAMILIES).map(([prefix, spec]) => ({
  prefix,
  ...spec,
}));

const contract = {
  contract: 2,
  compiledTemplateVersion: COMPILED_TEMPLATE_VERSION,
  project: {
    files: PROJECT_FILES.map(([path, note]) => ({ path, note })),
    idPattern: TEMPLATE_ID_PATTERN.source,
    ids: "An entry's id is its directory and channel: templates/shipped/email.html is shipped-email.",
    execution:
      "Nothing runs at send time. An entry compiles to a compiled template, and the send path renders it against the input. Locale and time zone are send options.",
  },
  html: { forms: HTML_FORMS, refused: HTML_REFUSED },
  issue: {
    frontmatter: propsOf(frontmatterInterfaces, "IssueFrontmatter"),
    layout:
      "A Markdown issue is laid out in layout.html, a whole HTML email. The issue's title is the subject and its preheader the preview, whatever the layout writes. The tags below stand outside every data-if and data-each, may sit in a component of the layout, and need a closing tag.",
    tags: ISSUE_FORMS,
    components,
  },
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
        "Their defaults sit beneath utilities: a class overrides a default; an attribute is an inline style and overrides both.",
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
    sms: { entry: "sms.txt" },
    whatsapp: {
      categories: WHATSAPP_CATEGORIES,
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
    "Run the check until it reports no errors, then render every example.",
    "Cover every branch with an example: the usual input, missing optional fields, many items.",
    "Look at the render at desktop and mobile widths before finishing.",
    "Compute what a placeholder cannot say in prepare.js, or where the message is sent.",
  ],
};

const table = (headers: string[], rows: string[][]) =>
  [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`),
  ].join("\n");

/** Prose with the tags it names set as code. */
const tagged = (text: string): string =>
  text.replace(/<(?:wa|brand|issue)-[a-z-]+>|<slot><\/slot>|data-bind-<attribute>/g, "`$&`");
const code = (value: string) => (value.includes("`") ? `\`\` ${value} \`\`` : `\`${value}\``);

const reference = `# Template authoring reference

A message is a directory of HTML and text files, one per channel. The compiler reads them and
runs nothing: the compiled template it produces is what every preview and send renders (compiled
template version ${COMPILED_TEMPLATE_VERSION}).

## Files

${table(
  ["File", "Holds"],
  contract.project.files.map((file) => [code(file.path), file.note]),
)}

${contract.project.ids}

## HTML entries

\`email.html\` is a whole document: \`<title>\` is the subject, and
\`<meta name="preheader" content="…">\` the preview text. Lay it out with ordinary HTML and CSS,
flex and grid included; the compiler draws the tables and the Outlook markup.

${table(
  ["Form", "Example", "Notes"],
  HTML_FORMS.map((form) => [form.form, code(form.example), tagged(form.note)]),
)}

A component file of the same name replaces \`<brand-logo>\` or \`<brand-footer>\`. Without one, a build
that has no brand refuses the message.

Refused, each with a diagnostic that names the fix:

${table(
  ["Form", "Example", "Code"],
  HTML_REFUSED.map((form) => [form.form, code(form.example), code(form.code)]),
)}

Compute any other value in \`prepare.js\`, or where the message is sent.

## Markdown issues

${tagged(contract.issue.layout)}

${table(
  ["Tag", "Example", "Notes"],
  ISSUE_FORMS.map((form) => [form.form, code(form.example), form.note]),
)}

Frontmatter fields:

${table(
  ["Field", "Type", "Notes"],
  contract.issue.frontmatter.map((prop) => [
    code(`${prop.name}${prop.optional ? "?" : ""}`),
    code(prop.type),
    prop.description ?? "",
  ]),
)}

An issue is Markdown with these components, whose attributes are literal:

${components
  .map(
    (entry) =>
      `### ${entry.name}\n\n${table(
        ["Attribute", "Type", "Notes"],
        entry.props.map((prop) => [
          code(`${prop.name}${prop.optional ? "?" : ""}`),
          code(prop.type),
          prop.description ?? "",
        ]),
      )}`,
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
- Issue components: ${contract.styles.primitives.defaults} \`Columns\` stacks its cells below
  ${STACK_BREAKPOINT_PX}px unless \`stack="false"\`.
- Contrast: \`email-contrast\` checks every example in light and dark mode. Text below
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

A message family can hold a \`prepare.js\` with one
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
