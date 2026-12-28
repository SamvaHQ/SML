import { WHATSAPP_CATEGORIES, WHATSAPP_LIMITS, type WhatsAppCategory } from "../channel-specs";
import type {
  CompiledSms,
  CompiledValue,
  CompiledWhatsApp,
  CompiledWhatsAppButton,
} from "../compiled-template";
import type { DiagnosticCode } from "../diagnostic-codes";
import { staticLength } from "../sml/static-length";
import { whatsappTemplate } from "../whatsapp-template";
import type { WhatsAppRegistration } from "../whatsapp/registration";
import type { HtmlFindings } from "./findings";
import type { HtmlLowerer, Scope } from "./lower";
import {
  literalOf,
  plainText,
  readParts,
  type HtmlAttribute,
  type HtmlDocument,
  type HtmlElement,
} from "./parse";
import { joinPieces, manyLines, oneLine } from "./text";
import type { TraceField } from "./trace";

// Reads `whatsapp.html` and `sms.txt`. Both end in the channel IR a TSX template compiles to, so
// what a send renders does not depend on the file the message was written in.

interface ChannelInput {
  readonly lowerer: HtmlLowerer;
  readonly findings: HtmlFindings;
  readonly scope: Scope;
}

/** `sms.txt`: the message, character for character, with placeholders. */
export const lowerSms = (
  { lowerer, findings, scope }: ChannelInput,
  document: HtmlDocument,
): CompiledSms | undefined => {
  const { source } = document;
  // The newline an editor adds at the end of a file is not part of the message.
  const end = source.trimEnd().length;
  const parts = readParts(source, 0, end, plainText, (finding) =>
    findings.add(document.at(finding), finding.code, finding.message, finding.fix),
  );
  if (parts.length === 0) {
    findings.add(
      document.at({ start: 0, end: source.length }),
      "missing-body",
      "The SMS has no text.",
      "Write the message as it should arrive.",
    );
    return undefined;
  }
  return { body: lowerer.parts(scope, parts, { field: "body" }) };
};

const LANGUAGE = /^[a-z]{2,3}(?:_[A-Z][A-Za-z]{1,3})?$/;
/** A literal https site with a path, up to the one variable Meta allows at the end. */
const URL_PREFIX = /^https:\/\/[^/?#\s{}]+[/?#]\S*$/;
const URL_LITERAL = /^https:\/\/[^/?#\s{}]+(?:[/?#]\S*)?$/;
const PHONE = /^\+[1-9]\d{6,14}$/;
const BUTTONS: ReadonlySet<string> = new Set(["wa-url", "wa-reply", "wa-phone", "wa-copy-code"]);

/** What Meta accepts where an email would hold a link or an element. */
const FORMATTING: Readonly<Record<string, string>> = {
  b: "Write *bold* in the text.",
  strong: "Write *bold* in the text.",
  i: "Write _italic_ in the text.",
  em: "Write _italic_ in the text.",
  s: "Write ~struck~ in the text.",
  code: "Write ```code``` in the text.",
  br: "Break the line in the file; line breaks are kept.",
  a: "Use <wa-url> for a link, or write the address as text.",
};

/** A WhatsApp entry: what a send renders, and what Meta reviews. */
export interface LoweredWhatsApp {
  readonly channel: CompiledWhatsApp;
  readonly registration: WhatsAppRegistration | undefined;
}

export const lowerWhatsApp = (
  { lowerer, findings, scope }: ChannelInput,
  document: HtmlDocument,
): LoweredWhatsApp | undefined => {
  type Range = { readonly start: number; readonly end: number };
  const error = (
    range: Range,
    code: DiagnosticCode,
    message: string,
    fix: string,
    severity: "error" | "warning" = "error",
  ): void => findings.add(document.at(range), code, message, fix, { severity });
  const opening = (element: HtmlElement): Range => ({
    start: element.start,
    end: element.openEnd,
  });

  const stray = (nodes: HtmlDocument["children"], where: string): readonly HtmlElement[] =>
    nodes.flatMap((node) => {
      if (node.kind === "element") return [node];
      if (node.parts.some((part) => part.kind === "path" || part.text.trim() !== ""))
        error(
          node,
          "whatsapp-structure",
          `Text cannot sit directly ${where}.`,
          "Move it into <wa-body>.",
        );
      return [];
    });

  const roots = stray(document.children, "outside <wa-template>");
  const root = roots.find((element) => element.tag === "wa-template");
  for (const other of roots)
    if (other !== root)
      error(
        opening(other),
        "whatsapp-structure",
        other.tag === "wa-template"
          ? "whatsapp.html holds one WhatsApp template."
          : `<${other.tag}> cannot sit outside <wa-template>.`,
        "Keep one <wa-template>, with everything inside it.",
      );
  if (root === undefined) {
    if (roots.length === 0)
      error(
        { start: 0, end: document.source.length },
        "whatsapp-body-required",
        "This file has no <wa-template>.",
        'Write <wa-template language="en_US" category="utility"><wa-body>…</wa-body></wa-template>.',
      );
    return undefined;
  }

  /** The attributes of an element, after refusing the ones it does not take. */
  const attributes = (
    element: HtmlElement,
    allowed: readonly string[],
  ): ReadonlyMap<string, HtmlAttribute> => {
    const known = new Map<string, HtmlAttribute>();
    for (const attribute of element.attributes) {
      const { name } = attribute;
      if (allowed.includes(name)) known.set(name, attribute);
      else if (name === "data-if" || name === "data-each")
        error(
          attribute,
          "whatsapp-conditional",
          `<${element.tag}> cannot use \`${name}\`: Meta registers the template once, with everything in it.`,
          "Choose the wording in the input, or write a separate family.",
        );
      else if (element.tag === "wa-template" && name === "name")
        error(
          attribute,
          "whatsapp-template-name",
          "Meta's name for a WhatsApp template comes from the template's handle, not from this file.",
          "Remove `name`.",
        );
      else
        error(
          attribute,
          "unknown-attribute",
          `\`${name}\` is not an attribute of <${element.tag}>.`,
          allowed.length === 0
            ? "Remove it."
            : `The attributes are ${allowed.map((item) => `\`${item}\``).join(", ")}.`,
        );
    }
    return known;
  };

  const settings = attributes(root, ["language", "category"]);
  /** A setting fixed when the template is registered. */
  const setting = (
    name: "language" | "category",
    valid: (value: string) => boolean,
    expected: string,
  ): string | undefined => {
    const attribute = settings.get(name);
    const value = attribute === undefined ? undefined : literalOf(attribute);
    if (attribute === undefined)
      error(opening(root), "missing-attribute", `<wa-template> needs \`${name}\`.`, expected);
    else if (value === undefined || !valid(value))
      error(
        attribute,
        "invalid-attribute",
        value === undefined
          ? `\`${name}\` is fixed when Meta registers the template, so it cannot read the input.`
          : `\`${value}\` is not a ${name} this supports.`,
        expected,
      );
    else return value;
    return undefined;
  };
  const language = setting(
    "language",
    (value) => LANGUAGE.test(value),
    'Write language="en_US", as Meta spells it.',
  );
  const supported = WHATSAPP_CATEGORIES.filter((item) => item !== "authentication");
  const category = setting(
    "category",
    (value) => supported.includes(value as Exclude<WhatsAppCategory, "authentication">),
    `Use ${supported.map((item) => `category="${item}"`).join(" or ")}.`,
  );

  /** The text and placeholders inside a part; an element in them is reported. */
  const pieces = (element: HtmlElement, field: TraceField): CompiledValue[] =>
    element.children.flatMap((node): CompiledValue[] => {
      if (node.kind === "text") return lowerer.parts(scope, node.parts, { field });
      error(
        opening(node),
        "whatsapp-structure",
        `<${element.tag}> holds text and placeholders, not <${node.tag}>.`,
        FORMATTING[node.tag] ?? "Write its text here instead.",
      );
      return [];
    });
  const measured = (
    element: HtmlElement,
    what: string,
    values: readonly CompiledValue[],
    limit: number,
  ): void => {
    const length = staticLength(joinPieces(values));
    if (length > limit)
      error(
        { start: element.openEnd, end: element.contentEnd ?? element.openEnd },
        "whatsapp-length",
        `The ${what} is at least ${length} characters, and Meta allows ${limit}.`,
        `Shorten the ${what}.`,
        "warning",
      );
  };
  const label = (element: HtmlElement, what: string): CompiledValue => {
    const values = oneLine(pieces(element, "button"));
    if (values.length === 0)
      error(
        element,
        "whatsapp-button-text",
        `<${element.tag}> needs its ${what}.`,
        `Write the ${what} between the tags.`,
      );
    if (what === "label") measured(element, "button label", values, WHATSAPP_LIMITS.buttonText);
    return joinPieces(values);
  };

  const url = (element: HtmlElement): CompiledValue | undefined => {
    const href = attributes(element, ["href", "data-bind-href"]);
    const bound = href.get("data-bind-href");
    const fix =
      'Write the site literally and end with one variable: href="https://example.com/t/{{ order.trackingId }}".';
    if (bound !== undefined) {
      error(
        bound,
        "whatsapp-url-variable",
        "Meta registers the site of a button URL, so the whole URL cannot come from the input.",
        fix,
      );
      return undefined;
    }
    const attribute = href.get("href");
    if (attribute === undefined) {
      error(opening(element), "missing-attribute", "<wa-url> needs `href`.", fix);
      return undefined;
    }
    const literal = literalOf(attribute);
    if (literal !== undefined) {
      if (URL_LITERAL.test(literal))
        return lowerer.value(scope, attribute.parts, { field: "button", attribute: "href" });
      error(attribute, "unsafe-url", "A button opens an https address.", fix);
      return undefined;
    }
    const [site, variable, ...rest] = attribute.parts;
    if (
      rest.length > 0 ||
      site?.kind !== "text" ||
      variable?.kind !== "path" ||
      !URL_PREFIX.test(site.text)
    ) {
      error(
        attribute,
        "whatsapp-url-variable",
        "Meta accepts one variable in a button URL, at its very end, after a literal https site.",
        fix,
      );
      return undefined;
    }
    return lowerer.value(scope, attribute.parts, { field: "button", attribute: "href" });
  };

  let header: CompiledValue[] | undefined;
  let body: CompiledValue[] | undefined;
  let footer: CompiledValue[] | undefined;
  const buttons: { readonly element: HtmlElement; readonly button: CompiledWhatsAppButton }[] = [];
  const once = (element: HtmlElement, earlier: unknown): void => {
    if (earlier !== undefined)
      error(
        opening(element),
        "whatsapp-structure",
        `<${element.tag}> appears twice.`,
        "A WhatsApp template has at most one of each part.",
      );
  };
  const part = (element: HtmlElement): void => {
    switch (element.tag) {
      case "wa-header":
        attributes(element, []);
        once(element, header);
        header = oneLine(pieces(element, "header"));
        measured(element, "header", header, WHATSAPP_LIMITS.header);
        if (whatsappTemplate(header).params.length > 1)
          error(
            element,
            "whatsapp-header-variables",
            "A WhatsApp header takes at most one variable.",
            "Keep one placeholder and move the rest to <wa-body>.",
          );
        break;
      case "wa-body":
        attributes(element, []);
        once(element, body);
        body = manyLines(pieces(element, "body"));
        measured(element, "body", body, WHATSAPP_LIMITS.body);
        if (body.length === 0)
          error(
            element,
            "whatsapp-body-required",
            "The WhatsApp body is empty.",
            "Write the message.",
          );
        break;
      case "wa-footer":
        attributes(element, []);
        once(element, footer);
        footer = oneLine(pieces(element, "footer"));
        measured(element, "footer", footer, WHATSAPP_LIMITS.footer);
        if (footer.some((piece) => typeof piece !== "string"))
          error(
            element,
            "whatsapp-structure",
            "A WhatsApp footer is fixed text; Meta accepts no variable in it.",
            "Move the placeholder to <wa-body>.",
          );
        break;
      case "wa-url": {
        const target = url(element);
        const text = label(element, "label");
        if (target !== undefined)
          buttons.push({ element, button: { type: "url", text, url: target } });
        break;
      }
      case "wa-reply":
        attributes(element, []);
        buttons.push({ element, button: { type: "quick-reply", text: label(element, "label") } });
        break;
      case "wa-phone": {
        const number = attributes(element, ["number"]).get("number");
        const phone = number === undefined ? undefined : literalOf(number);
        const text = label(element, "label");
        if (phone !== undefined && PHONE.test(phone))
          buttons.push({ element, button: { type: "phone", text, phone } });
        else
          error(
            number ?? opening(element),
            number === undefined ? "missing-attribute" : "invalid-attribute",
            "<wa-phone> needs the number it calls, which Meta registers with the template.",
            'Write number="+15550100", with the country code and no spaces.',
          );
        break;
      }
      case "wa-copy-code":
        attributes(element, []);
        buttons.push({ element, button: { type: "copy-code", code: label(element, "code") } });
        break;
      default:
        error(
          opening(element),
          "whatsapp-structure",
          `<${element.tag}> is not a part of a WhatsApp template.`,
          "The parts are <wa-header>, <wa-body>, <wa-footer>, <wa-url>, <wa-reply>, <wa-phone> and <wa-copy-code>.",
        );
    }
  };
  for (const element of stray(root.children, "in <wa-template>")) {
    if (BUTTONS.has(element.tag)) lowerer.action(() => part(element));
    else part(element);
  }
  if (body === undefined)
    error(
      opening(root),
      "whatsapp-body-required",
      "A WhatsApp template needs a body.",
      "Add <wa-body>…</wa-body>.",
    );
  const limit = (
    kind: string,
    allowed: number,
    matches: (button: CompiledWhatsAppButton) => boolean,
  ): void => {
    const over = buttons.filter(({ button }) => matches(button))[allowed];
    if (over !== undefined)
      error(
        over.element,
        "whatsapp-button-limit",
        `A WhatsApp template allows ${allowed} ${kind}.`,
        "Remove this one.",
      );
  };
  limit("buttons that open a URL", WHATSAPP_LIMITS.urlButtons, (item) => item.type === "url");
  limit(
    "button that calls a number",
    WHATSAPP_LIMITS.phoneButtons,
    (item) => item.type === "phone",
  );
  limit("buttons", WHATSAPP_LIMITS.buttons, () => true);

  if (language === undefined || category === undefined || body === undefined) return undefined;
  const channel: CompiledWhatsApp = {
    category,
    language,
    ...(header === undefined || header.length === 0
      ? {}
      : { header: { type: "text", content: header } }),
    body,
    ...(footer === undefined || footer.length === 0 ? {} : { footer }),
    ...(buttons.length === 0 ? {} : { buttons: buttons.map(({ button }) => button) }),
  };
  return { channel, registration: undefined };
};
