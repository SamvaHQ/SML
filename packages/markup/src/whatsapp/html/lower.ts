import { WHATSAPP_CATEGORIES, WHATSAPP_LIMITS as LIMITS } from "../../channel-specs";
import type { CompiledValue, CompiledWhatsApp } from "../../compiled-template";
import { projectDirectory, resolveFromDirectory } from "../../email/theme-imports";
import type { HtmlFindings } from "../../html/findings";
import { sameLanguage } from "../../html/locale";
import type { HtmlLowerer, Scope } from "../../html/lower";
import {
  literalOf,
  type HtmlAttribute,
  type HtmlDocument,
  type HtmlElement,
} from "../../html/parse";
import { manyLines, oneLine } from "../../html/text";
import { isObject } from "../../internal/guards";
import { deferralOf } from "../deferrals";
import type {
  CompiledWhatsAppAuthenticationMessage,
  CompiledWhatsAppCard,
  CompiledWhatsAppCarousel,
  CompiledWhatsAppHeader,
  CompiledWhatsAppItems,
  CompiledWhatsAppMediaHeader,
  CompiledWhatsAppMessage,
  CompiledWhatsAppMessageButton,
  CompiledWhatsAppProduct,
  CompiledWhatsAppSection,
  CompiledWhatsAppTemplateMessage,
  CompiledWhatsAppText,
  CompiledWhatsAppUrl,
  WhatsAppOtpType,
} from "../message";
import { plainWhatsApp } from "../normalize";
import { registrationOf, type WhatsAppRegistration } from "../registration";
import { reviewExamples, type WhatsAppReviewFile } from "../review";
import {
  AUTHENTICATION_PRESETS,
  characterCount,
  extensionOf,
  FULL_PRESET,
  mediaTypeOf,
  URL_LITERAL,
  URL_PREFIX,
  WHATSAPP_DEFAULT_LABELS,
  WHATSAPP_FIXED_LABELS,
  WHATSAPP_FORM_LIMITS as FORM,
  WHATSAPP_LANGUAGES,
  WHATSAPP_MEDIA_EXTENSIONS,
  WHATSAPP_RULES_SNAPSHOT,
  WHATSAPP_TTL_SECONDS,
  WHATSAPP_VALUE_RULES as RULES,
  type WhatsAppMediaType,
  type WhatsAppValueRule,
} from "../rules";
import { isWhatsAppTag } from "./grammar";
import { WhatsAppReader, type Attributes, type Range } from "./reader";

// Reads `whatsapp.html` into the message Meta registers and a send fills, and checks it against
// what Meta documents. A plain message keeps the fields a TSX template compiles to.

const LANGUAGE = /^[a-z]{2,3}(?:_[A-Z][A-Za-z]{1,3})?$/;
const PHONE = /^\+[1-9]\d{6,14}$/;
const FLOW_HANDLE = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FLOW_SCREEN = /^(?!SUCCESS$)[A-Za-z_]{1,100}$/;
const DATA_NAME = /^[A-Za-z_]\w*$/;
const PACKAGE = /^(?=.{1,224}$)[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/;
const SIGNATURE = /^[A-Za-z0-9+/=]{11}$/;
const APP_ID = /^[1-9]\d{0,14}$/;
const DEEP_LINK = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;
const MARKDOWN = /[*_~`]+/;

const ROOTS: ReadonlySet<string> = new Set(["wa-template", "wa-authentication"]);
const BUTTONS: ReadonlySet<string> = new Set([
  "wa-url",
  "wa-reply",
  "wa-phone",
  "wa-copy-code",
  "wa-flow",
  "wa-call",
  "wa-contact-request",
  "wa-booking",
  "wa-catalog",
  "wa-products",
]);
const CARD_BUTTONS: ReadonlySet<string> = new Set(["wa-url", "wa-reply", "wa-phone"]);
/** Forms whose wording and buttons Meta fixes to one shape, by the button that makes them. */
const CATALOG_FORMS: ReadonlySet<string> = new Set(["catalog", "products", "product"]);

export interface WhatsAppInput {
  readonly lowerer: HtmlLowerer;
  readonly findings: HtmlFindings;
  readonly scope: Scope;
  /** The language the project says the message is in. */
  readonly locale?: string | undefined;
}

/** What a compile knows of the project beyond the entry. A structural check has none of it. */
export interface WhatsAppProject {
  /** `whatsapp.review.json` beside the entry: its path, and its text when the project has it. */
  readonly review: WhatsAppReviewFile;
  /** Whether the project has a file at a path. */
  readonly has?: ((path: string) => boolean) | undefined;
}

/** A WhatsApp entry: what a send renders, and what Meta reviews. */
export interface LoweredWhatsApp {
  readonly channel: CompiledWhatsApp;
  readonly registration: WhatsAppRegistration | undefined;
  /** Input paths whose value must be text, as `order.items.*.sku`: codes and ids. */
  readonly strings: readonly string[];
  /** The project files the registration was read from. */
  readonly files: readonly string[];
}

interface Button {
  readonly element: HtmlElement;
  readonly button: CompiledWhatsAppMessageButton;
}

class WhatsAppLowering {
  private readonly read: WhatsAppReader;
  private readonly samples = new Map<object, string>();
  private readonly extras = new Map<object, Readonly<Record<string, unknown>>>();
  private readonly files = new Set<string>();

  constructor(
    private readonly input: WhatsAppInput,
    private readonly document: HtmlDocument,
    private readonly project: WhatsAppProject | undefined,
  ) {
    this.read = new WhatsAppReader(input.lowerer, input.findings, document);
  }

  run(): LoweredWhatsApp | undefined {
    const { read, document } = this;
    const roots = read.elements(
      document.children,
      "outside <wa-template>",
      "Move it into <wa-body>.",
    );
    const root = roots.find((element) => ROOTS.has(element.tag));
    for (const other of roots)
      if (other !== root)
        read.error(
          read.opening(other),
          "whatsapp-structure",
          ROOTS.has(other.tag)
            ? "whatsapp.html holds one WhatsApp template."
            : `<${other.tag}> cannot sit outside <${root?.tag ?? "wa-template"}>.`,
          `Keep one <${root?.tag ?? "wa-template"}>, with everything inside it.`,
        );
    if (root === undefined) {
      if (roots.length === 0)
        read.error(
          { start: 0, end: document.source.length },
          "whatsapp-body-required",
          "This file has no <wa-template>.",
          'Write <wa-template language="en_US" category="utility"><wa-body>…</wa-body></wa-template>.',
        );
      return undefined;
    }
    const settings = read.attributes(root);
    const language = this.language(settings);
    this.registered = language;
    const authentication = root.tag === "wa-authentication";
    const chosen = authentication ? undefined : this.category(settings);
    const category = authentication ? "authentication" : chosen;
    if (settings.has("parameters"))
      read.mode =
        read.fixed(
          settings.get("parameters"),
          (value) => value === "positional" || value === "named",
          'Write parameters="named", or leave it out for numbered variables.',
        ) === "named"
          ? "named"
          : "positional";
    const ttlSeconds = category === undefined ? undefined : this.ttl(settings, category);
    const message = authentication
      ? this.authentication(root, settings, language)
      : this.template(root, chosen);
    if (language === undefined || category === undefined || message === undefined) return undefined;
    const plain = plainWhatsApp(message);
    return {
      channel: { category, language, ...(plain ?? { body: [], message }) },
      registration: this.registration(message, language, category, ttlSeconds),
      strings: [...read.strings],
      files: [...this.files],
    };
  }

  // ── Settings ───────────────────────────────────────────────────────────────

  private language(settings: Attributes): string | undefined {
    const attribute = settings.get("language");
    const language = this.read.fixed(
      attribute,
      (value) => LANGUAGE.test(value),
      'Write language="en_US", as Meta spells it.',
    );
    const { locale } = this.input;
    if (language !== undefined && locale !== undefined && !sameLanguage(language, locale))
      this.read.error(
        attribute!,
        "invalid-locale",
        `This template registers \`${language}\`, and ${this.document.file} is the message in \`${locale}\`.`,
        `Write language="${locale.replaceAll("-", "_")}".`,
      );
    if (language !== undefined && !WHATSAPP_LANGUAGES.has(language))
      this.read.warn(
        attribute!,
        "invalid-attribute",
        `\`${language}\` was not one of Meta's template languages on ${WHATSAPP_RULES_SNAPSHOT}.`,
        "Check it against Meta's list of supported languages.",
      );
    return language;
  }

  private category(settings: Attributes): "utility" | "marketing" | undefined {
    const supported = WHATSAPP_CATEGORIES.filter((item) => item !== "authentication");
    const attribute = settings.get("category");
    return this.read.fixed(
      attribute,
      (value) => (supported as readonly string[]).includes(value),
      attribute !== undefined && literalOf(attribute) === "authentication"
        ? 'Write a one-time code as <wa-authentication language="en_US" code="{{ code }}">.'
        : `Use ${supported.map((item) => `category="${item}"`).join(" or ")}.`,
    ) as "utility" | "marketing" | undefined;
  }

  private ttl(
    settings: Attributes,
    category: keyof typeof WHATSAPP_TTL_SECONDS,
  ): number | undefined {
    const { min, max, thirtyDays } = WHATSAPP_TTL_SECONDS[category];
    return this.read.integer(settings.get("ttl-seconds"), [min, max], thirtyDays ? [-1] : []);
  }

  /** Report a form Meta keeps to one category. */
  private only(
    category: string | undefined,
    needed: "marketing" | "utility",
    range: Range,
    what: string,
  ): void {
    if (category !== undefined && category !== needed)
      this.read.error(
        range,
        "whatsapp-category",
        `Meta accepts ${what} in the ${needed} category alone.`,
        `Set category="${needed}", or remove this.`,
      );
  }

  // ── Headers ────────────────────────────────────────────────────────────────

  private header(
    element: HtmlElement,
    allowed: readonly string[],
  ): CompiledWhatsAppHeader | undefined {
    const { read } = this;
    const { scope } = this.input;
    const attributes = read.attributes(element);
    const written = attributes.get("type");
    if (written !== undefined && literalOf(written) === "gif")
      return read.error(
        written,
        "whatsapp-unsupported",
        "Only Meta's Marketing Messages API accepts a GIF, and Meta documents no parameter for sending one.",
        'Use type="video" with an mp4.',
      );
    const type =
      written === undefined
        ? "text"
        : read.fixed(
            written,
            (value) => allowed.includes(value),
            `Use one of ${allowed.join(", ")}.`,
          );
    if (type === undefined) return undefined;
    if (!allowed.includes(type))
      return read.error(
        read.opening(element),
        "whatsapp-card-shape",
        "The header of a card is an image or a video.",
        'Write <wa-header type="image" src="…" sample="…"></wa-header>.',
      );
    const takes =
      type === "text"
        ? ["type"]
        : type === "location"
          ? ["type", "latitude", "longitude", "name", "address"]
          : ["type", "src", "sample"];
    for (const [name, attribute] of attributes)
      if (!takes.includes(name))
        read.error(
          attribute,
          "unknown-attribute",
          `A ${type} header does not take \`${name}\`.`,
          `It takes ${
            takes
              .slice(1)
              .map((item) => `\`${item}\``)
              .join(", ") || "no attribute"
          }.`,
        );
    if (type === "text") return this.textHeader(element);
    read.empty(element);
    if (type !== "location")
      return this.mediaHeader(element, type as WhatsAppMediaType, attributes);
    for (const name of ["latitude", "longitude"])
      if (!attributes.has(name))
        read.error(
          read.opening(element),
          "missing-attribute",
          `A location header needs \`${name}\`.`,
          `Write ${name}="{{ place.${name} }}".`,
        );
    const value = (name: string, rule?: WhatsAppValueRule): CompiledValue | undefined =>
      read.value(scope, attributes.get(name), "header", false, rule);
    const latitude = value("latitude", RULES.latitude);
    const longitude = value("longitude", RULES.longitude);
    const name = value("name");
    const address = value("address");
    return latitude === undefined || longitude === undefined
      ? undefined
      : {
          type: "location",
          latitude,
          longitude,
          ...(name === undefined ? {} : { name }),
          ...(address === undefined ? {} : { address }),
        };
  }

  private textHeader(element: HtmlElement): CompiledWhatsAppHeader | undefined {
    const { read, document } = this;
    const { text, variables } = read.text(this.input.scope, element, "header", oneLine);
    read.measured(element, "header", text, LIMITS.header);
    if (variables > 1)
      read.error(
        element,
        "whatsapp-header-variables",
        "A WhatsApp header takes at most one variable.",
        "Keep one placeholder and move the rest to <wa-body>.",
      );
    for (const node of element.children) {
      if (node.kind !== "text") continue;
      for (const part of node.parts) {
        const found =
          part.kind === "text"
            ? MARKDOWN.exec(
                part.translation === undefined
                  ? document.source.slice(part.start, part.end)
                  : part.text,
              )
            : undefined;
        if (!found) continue;
        const start = part.start + found.index;
        read.error(
          part.kind === "text" && part.translation !== undefined
            ? part
            : { start, end: start + found[0].length },
          "whatsapp-header-markdown",
          "Meta accepts no formatting characters in a text header.",
          "Remove them, or move the words to <wa-body>.",
        );
      }
    }
    return text.length === 0 ? undefined : { type: "text", text };
  }

  private mediaHeader(
    element: HtmlElement,
    type: WhatsAppMediaType,
    attributes: Attributes,
  ): CompiledWhatsAppMediaHeader | undefined {
    const { read } = this;
    const src = attributes.get("src");
    const url = read.value(this.input.scope, src, "header");
    const fix = `Write src="{{ order.${type}Url }}", or an https address.`;
    if (src === undefined)
      read.error(
        read.opening(element),
        "missing-attribute",
        `A ${type} header needs \`src\`, the asset a send delivers.`,
        fix,
      );
    else {
      const [first] = src.parts;
      const last = src.parts.at(-1);
      const literal = literalOf(src);
      if (
        first?.kind === "text" &&
        (literal === undefined ? !first.text.startsWith("https://") : !URL_LITERAL.test(literal))
      )
        read.error(
          src,
          "whatsapp-header-media",
          "Meta fetches a header's asset from an https address.",
          fix,
        );
      else if (last?.kind === "text") {
        const extension = extensionOf(last.text);
        if (extension !== undefined && !this.isKind(type, last.text) && extension !== "webp")
          read.error(
            src,
            "whatsapp-header-media",
            `A .${extension} file is not one Meta accepts for ${type === "image" ? "an" : "a"} ${type} header.`,
            `Name a ${WHATSAPP_MEDIA_EXTENSIONS[type].map((item) => `.${item}`).join(", ")} file, or change \`type\`.`,
          );
      }
    }
    const sample = this.sample(element, type, attributes.get("sample"));
    if (url === undefined) return undefined;
    const header: CompiledWhatsAppMediaHeader = { type, url };
    if (sample !== undefined) this.samples.set(header, sample);
    return header;
  }

  private isKind(type: WhatsAppMediaType, reference: string): boolean {
    return mediaTypeOf(reference) === type;
  }

  /** The asset Meta reviews: a project path, or an https URL. */
  private sample(
    element: HtmlElement,
    type: WhatsAppMediaType,
    attribute: HtmlAttribute | undefined,
  ): string | undefined {
    const { read } = this;
    const extensions = WHATSAPP_MEDIA_EXTENSIONS[type].map((item) => `.${item}`).join(", ");
    const fix = `Write sample="./assets/sample${WHATSAPP_MEDIA_EXTENSIONS[type].map((item) => `.${item}`)[0]}", a file that holds nobody's data.`;
    if (attribute === undefined) {
      read.warn(
        read.opening(element),
        "whatsapp-review-asset",
        `Meta reviews a sample of every ${type} header, and this one has none.`,
        fix,
      );
      return undefined;
    }
    const written = read.fixed(attribute, (value) => value !== "", fix);
    if (written === undefined) return undefined;
    const remote = /^[a-z][a-z0-9+.-]*:|^\/\//i.test(written);
    const path = remote
      ? undefined
      : resolveFromDirectory(projectDirectory(this.document.file), written);
    if (remote ? !URL_LITERAL.test(written) : path === undefined)
      return read.error(
        attribute,
        "whatsapp-review-asset",
        "A review sample is a project file or an https address.",
        fix,
      );
    if (path !== undefined && this.project?.has !== undefined && !this.project.has(path))
      return read.error(
        attribute,
        "whatsapp-review-asset",
        `The project has no file ${path}.`,
        "Add it, or name another by its path from this file.",
      );
    const extension = extensionOf(written);
    if (extension === undefined || (type === "image" && extension === "webp"))
      read.warn(
        attribute,
        "whatsapp-review-asset",
        extension === undefined
          ? "Nothing in this address says what kind of file it is."
          : "Meta does not say whether a WebP file can be a review sample.",
        `Name a ${extensions} file.`,
      );
    else if (!this.isKind(type, written))
      return read.error(
        attribute,
        "whatsapp-review-asset",
        `The sample is a .${extension} file, and this is ${type === "image" ? "an" : "a"} ${type} header.`,
        `Name a ${extensions} file, or change \`type\`.`,
      );
    if (path !== undefined) this.files.add(path);
    return path ?? written;
  }

  private product(
    scope: Scope,
    element: HtmlElement,
    field: "header" | "button",
  ): CompiledWhatsAppProduct | undefined {
    const { read } = this;
    const attributes = read.attributes(element);
    read.empty(element);
    const sku = read.value(scope, attributes.get("sku"), field, true);
    const catalog = read.value(scope, attributes.get("catalog"), field, true);
    if (!attributes.has("catalog"))
      read.error(
        read.opening(element),
        "whatsapp-product",
        "Meta looks this product up in a catalog, and none is named.",
        'Add catalog="{{ store.catalogId }}".',
      );
    return sku === undefined || catalog === undefined ? undefined : { sku, catalog };
  }

  // ── Text ───────────────────────────────────────────────────────────────────

  private body(
    element: HtmlElement,
    limit: number,
    what: string,
  ): CompiledWhatsAppText | undefined {
    const { read } = this;
    read.attributes(element);
    const { text, edge } = read.text(this.input.scope, element, "body", manyLines);
    read.measured(element, what, text, limit);
    if (text.length === 0)
      return read.error(
        element,
        "whatsapp-body-required",
        "The WhatsApp body is empty.",
        "Write the message.",
      );
    if (edge !== undefined)
      read.error(
        edge,
        "whatsapp-variable-edge",
        `Meta rejects a ${what} that starts or ends with a variable.`,
        "Write words, or a full stop, on the outer side of this placeholder.",
      );
    return text;
  }

  private footer(element: HtmlElement): string | undefined {
    const { read } = this;
    read.attributes(element);
    const { text, variables } = read.text(this.input.scope, element, "footer", oneLine);
    read.measured(element, "footer", text, LIMITS.footer);
    if (variables > 0)
      return read.error(
        element,
        "whatsapp-structure",
        "A WhatsApp footer is fixed text; Meta accepts no variable in it.",
        "Move the placeholder to <wa-body>.",
      );
    return text.length === 0 ? undefined : text.join("");
  }

  // ── Buttons ────────────────────────────────────────────────────────────────

  private url(attribute: HtmlAttribute | undefined): CompiledWhatsAppUrl | undefined {
    if (attribute === undefined) return undefined;
    const { read } = this;
    const { scope } = this.input;
    const fix =
      'Write the site literally and end with one variable: href="https://example.com/t/{{ order.trackingId }}".';
    const literal = literalOf(attribute);
    if (literal !== undefined) {
      if (!URL_LITERAL.test(literal))
        return read.error(attribute, "unsafe-url", "A button opens an https address.", fix);
      if (literal.length > FORM.url)
        return read.error(
          attribute,
          "whatsapp-length",
          `The address is ${literal.length} characters, and Meta allows ${FORM.url}.`,
          "Shorten the address.",
        );
      read.value(scope, attribute, "button");
      return { url: literal };
    }
    const [site, variable, ...rest] = attribute.parts;
    if (
      rest.length > 0 ||
      site?.kind !== "text" ||
      variable?.kind !== "path" ||
      !URL_PREFIX.test(site.text)
    )
      return read.error(
        attribute,
        "whatsapp-url-variable",
        "Meta accepts one variable in a button URL, at its very end, after a literal https site.",
        fix,
      );
    const value = read.value(scope, attribute, "button");
    // The one placeholder is the last piece of the value.
    if (!isObject(value) || !("concat" in value)) return undefined;
    const suffix = value.concat.at(-1)!;
    read.locate(suffix, variable);
    return { url: site.text, suffix };
  }

  /** A button's label, measured against what Meta allows for its kind. */
  private label(
    element: HtmlElement,
    limit: number,
    options: { readonly skipped?: ReadonlySet<string>; readonly fallback?: string } = {},
  ): string {
    const { read } = this;
    const before = this.input.findings.items.length;
    const label = read.label(this.input.scope, element, options.skipped);
    if (label === undefined) {
      if (options.fallback === undefined && this.input.findings.items.length === before)
        read.error(
          element,
          "whatsapp-button-text",
          `<${element.tag}> needs its label.`,
          "Write the label between the tags.",
        );
      return options.fallback ?? "";
    }
    read.measured(element, "button label", [label], limit);
    return label;
  }

  private deepLink(attributes: Attributes, category: string | undefined, element: HtmlElement) {
    const { read } = this;
    const names = ["meta-app-id", "android-href", "android-store-href"] as const;
    const present = names.flatMap((name) => attributes.get(name) ?? []);
    const [first] = present;
    if (first === undefined) return undefined;
    this.only(category, "marketing", first, "an app deep link");
    for (const name of ["meta-app-id", "android-href"])
      if (!attributes.has(name))
        read.error(
          read.opening(element),
          "missing-attribute",
          `An app deep link needs \`${name}\`.`,
          'Write meta-app-id="…" and android-href="example://…" together.',
        );
    const id = read.fixed(
      attributes.get("meta-app-id"),
      (value) => APP_ID.test(value),
      "Write the app's number.",
    );
    const link = read.fixed(
      attributes.get("android-href"),
      (value) => DEEP_LINK.test(value),
      'Write a link with its scheme, such as android-href="example://deals".',
    );
    const store = read.fixed(
      attributes.get("android-store-href"),
      (value) => URL_LITERAL.test(value),
      "Write the https address of the app's store page.",
    );
    return id === undefined || link === undefined
      ? undefined
      : {
          app_deep_link: {
            meta_app_id: Number(id),
            android_deep_link: link,
            ...(store === undefined ? {} : { android_fallback_playstore_url: store }),
          },
        };
  }

  private button(
    element: HtmlElement,
    category: string | undefined,
    labelLimit: number = LIMITS.buttonText,
  ): CompiledWhatsAppMessageButton | undefined {
    const { read } = this;
    const { scope } = this.input;
    const attributes = read.attributes(element);
    const value = (name: string, exact = false): CompiledValue | undefined =>
      read.value(scope, attributes.get(name), "button", exact);
    switch (element.tag) {
      case "wa-url": {
        const target = this.url(attributes.get("href"));
        const text = this.label(element, labelLimit);
        const tapTarget = value("tap-target");
        const extra = this.deepLink(attributes, category, element);
        if (target === undefined) return undefined;
        const button: CompiledWhatsAppMessageButton = {
          type: "url",
          text,
          ...target,
          ...(tapTarget === undefined ? {} : { tapTarget }),
        };
        if (extra !== undefined) this.extras.set(button, extra);
        return button;
      }
      case "wa-reply": {
        const payload = value("payload");
        return {
          type: "quick-reply",
          text: this.label(element, labelLimit),
          ...(payload === undefined ? {} : { payload }),
        };
      }
      case "wa-phone": {
        const text = this.label(element, labelLimit);
        const phone = read.fixed(
          attributes.get("number"),
          (number) => PHONE.test(number),
          'Write number="+15550100123", with the country code and no spaces.',
        );
        return phone === undefined ? undefined : { type: "phone", text, phone };
      }
      case "wa-copy-code": {
        const code = read.whole(scope, element, "button");
        return code === undefined
          ? read.error(
              element,
              "whatsapp-button-text",
              "<wa-copy-code> needs its code.",
              "Write the code between the tags.",
            )
          : { type: "copy-code", code };
      }
      case "wa-flow":
        return this.flow(element, attributes);
      case "wa-call": {
        const ttl = read.integer(attributes.get("ttl-minutes"), FORM.callTtlMinutes);
        const payload = read.value(
          scope,
          attributes.get("payload"),
          "button",
          false,
          RULES.callPayload,
        );
        const button: CompiledWhatsAppMessageButton = {
          type: "voice-call",
          text: this.label(element, FORM.callText, {
            fallback: WHATSAPP_DEFAULT_LABELS["voice-call"],
          }),
          ...(payload === undefined ? {} : { payload }),
        };
        if (ttl !== undefined) this.extras.set(button, { ttl_minutes: ttl });
        return button;
      }
      case "wa-contact-request": {
        const fixed = WHATSAPP_FIXED_LABELS["contact-request"];
        const label = read.label(scope, element);
        if (label !== undefined && label !== fixed)
          read.error(
            read.inside(element),
            "whatsapp-button-text",
            `WhatsApp labels this button "${fixed}", and Meta refuses any other label.`,
            "Leave the element empty.",
          );
        return { type: "contact-request" };
      }
      case "wa-booking":
        return this.booking(element, attributes);
      case "wa-catalog": {
        read.empty(element);
        const thumbnail = value("thumbnail", true);
        return { type: "catalog", ...(thumbnail === undefined ? {} : { thumbnail }) };
      }
      case "wa-products": {
        const thumbnail = value("thumbnail", true);
        return {
          type: "products",
          ...(thumbnail === undefined ? {} : { thumbnail }),
          sections: this.sections(element),
        };
      }
      default:
        return undefined;
    }
  }

  private flow(
    element: HtmlElement,
    attributes: Attributes,
  ): CompiledWhatsAppMessageButton | undefined {
    const { read } = this;
    const { scope } = this.input;
    const text = this.label(element, FORM.flowText, { skipped: new Set(["wa-data"]) });
    const flow = read.fixed(
      attributes.get("flow"),
      (value) => FLOW_HANDLE.test(value),
      "Use the flow's lowercase kebab-case handle, at most 64 characters.",
    );
    const written = attributes.get("action");
    const action =
      written === undefined
        ? "navigate"
        : read.fixed(
            written,
            (value) => value === "navigate" || value === "data-exchange",
            'Use action="navigate" or action="data-exchange".',
          );
    const screen = attributes.get("screen");
    const opened = read.fixed(
      screen,
      (value) => FLOW_SCREEN.test(value),
      "Use the screen's id: letters and underscores, at most 100 characters, and not SUCCESS.",
    );
    if (action === "data-exchange" && screen !== undefined)
      read.error(
        screen,
        "whatsapp-flow",
        "The endpoint of a data-exchange flow chooses the first screen, so none can be named.",
        'Remove `screen`, or use action="navigate".',
      );
    if (action === "navigate" && screen === undefined)
      read.error(
        read.opening(element),
        "whatsapp-flow",
        "A navigate flow opens on a named screen, and this one names none.",
        'Add screen="WELCOME", or use action="data-exchange".',
      );
    const token = read.value(scope, attributes.get("token"), "button");
    const data: Record<string, CompiledValue> = {};
    for (const child of element.children) {
      if (child.kind !== "element" || child.tag !== "wa-data") continue;
      const item = read.attributes(child);
      read.empty(child);
      const named = item.get("name");
      const name = read.fixed(
        named,
        (value) => DATA_NAME.test(value) && !Object.hasOwn(data, value) && value !== "__proto__",
        "Use a name of letters, digits and underscores that no other <wa-data> has.",
      );
      const value = read.value(scope, item.get("value"), "button");
      if (name !== undefined && value !== undefined) data[name] = value;
    }
    return flow === undefined || action === undefined
      ? undefined
      : {
          type: "flow",
          text,
          flow,
          action: action === "navigate" ? "navigate" : "data_exchange",
          ...(opened === undefined ? {} : { screen: opened }),
          ...(token === undefined ? {} : { token }),
          ...(Object.keys(data).length === 0 ? {} : { data }),
        };
  }

  private booking(
    element: HtmlElement,
    attributes: Attributes,
  ): CompiledWhatsAppMessageButton | undefined {
    const { read } = this;
    const { scope } = this.input;
    const value = (name: string, rule?: WhatsAppValueRule): CompiledValue | undefined =>
      read.value(scope, attributes.get(name), "button", false, rule);
    const start = value("start", RULES.instant);
    const location = value("location", RULES.bookingLocation);
    const phone = value("phone");
    const email = value("email", RULES.bookingEmail);
    const bookingUrl = this.url(attributes.get("href"));
    const manage = attributes.get("manage-href");
    if (manage !== undefined && literalOf(manage) === undefined)
      read.error(
        manage,
        "whatsapp-unsupported",
        "Meta documents no parameter that fills a booking's management URL at send.",
        "Write a fixed https address.",
      );
    const manageUrl =
      manage === undefined || literalOf(manage) === undefined ? undefined : this.url(manage)?.url;
    if (!["location", "phone"].some((name) => attributes.has(name))) {
      const href = attributes.get("href");
      if (href === undefined || literalOf(href) !== undefined)
        read.error(
          read.opening(element),
          "whatsapp-combination",
          "Every booking is sent with a place, a phone number or an address of its own.",
          'Add location="…", phone="…" or href="https://example.com/j/{{ visit.room }}".',
        );
    }
    const { text: notes, variables } = read.text(scope, element, "button", manyLines);
    read.measured(element, "booking notes", notes, FORM.bookingNotes);
    if (variables > 0 && read.mode === "positional")
      read.error(
        read.inside(element),
        "whatsapp-variable-name",
        "Meta fills the notes of a booking by the names of their variables.",
        'Write parameters="named" on <wa-template>.',
      );
    const urls = notes
      .filter((piece) => typeof piece === "string")
      .join(" ")
      .match(/https?:\/\//g);
    if ((urls?.length ?? 0) > FORM.bookingNotesUrls)
      read.error(
        read.inside(element),
        "whatsapp-length",
        `The booking notes hold ${urls!.length} addresses, and Meta allows ${FORM.bookingNotesUrls}.`,
        "Keep the ones the reader needs.",
      );
    return start === undefined
      ? undefined
      : {
          type: "booking",
          start,
          ...(location === undefined ? {} : { location }),
          ...(phone === undefined ? {} : { phone }),
          ...(email === undefined ? {} : { email }),
          ...(bookingUrl === undefined ? {} : { bookingUrl }),
          ...(manageUrl === undefined ? {} : { manageUrl }),
          ...(notes.length === 0 ? {} : { notes }),
        };
  }

  // ── Products and cards ─────────────────────────────────────────────────────

  private sections(root: HtmlElement): CompiledWhatsAppItems<CompiledWhatsAppSection> {
    const { read } = this;
    let sections = 0;
    let products = 0;
    const out: CompiledWhatsAppItems<CompiledWhatsAppSection>[number][] = [];
    const children = read.elements(
      root.children,
      "in <wa-products>",
      "Put it in a section's title.",
    );
    for (const element of children) {
      if (element.tag !== "wa-section") {
        read.error(
          read.opening(element),
          "whatsapp-product",
          `<wa-products> holds <wa-section>, not <${element.tag}>.`,
          'Write <wa-section title="…"><wa-product sku="…"></wa-product></wa-section>.',
        );
        continue;
      }
      const attributes = read.attributes(element);
      const outer = read.rows(this.input.scope, attributes.get("data-each"));
      if (outer === undefined) continue;
      if (outer.each === undefined && ++sections > FORM.sections)
        read.error(
          read.opening(element),
          "whatsapp-product",
          `Meta allows ${FORM.sections} sections, and this is one more.`,
          "Join it with another section.",
        );
      const titled = attributes.get("title");
      const title = read.value(outer.scope, titled, "button");
      if (typeof title === "string" && characterCount(title) > FORM.sectionTitle)
        read.error(
          titled!,
          "whatsapp-length",
          `The title is ${characterCount(title)} characters, and Meta allows ${FORM.sectionTitle}.`,
          "Shorten the title.",
        );
      const listed: CompiledWhatsAppItems<CompiledValue>[number][] = [];
      const items = read.elements(element.children, "in <wa-section>", "Put it in `title`.");
      for (const item of items) {
        if (item.tag !== "wa-product") {
          read.error(
            read.opening(item),
            "whatsapp-product",
            `<wa-section> holds <wa-product>, not <${item.tag}>.`,
            'Write <wa-product sku="…"></wa-product>.',
          );
          continue;
        }
        const named = read.attributes(item);
        read.empty(item);
        const inner = read.rows(outer.scope, named.get("data-each"));
        if (inner === undefined) continue;
        if (named.has("catalog"))
          read.error(
            named.get("catalog")!,
            "whatsapp-product",
            "The products of a list all come from the account's own catalog, so none names one.",
            "Remove `catalog`.",
          );
        if (inner.each === undefined && ++products > FORM.products)
          read.error(
            read.opening(item),
            "whatsapp-product",
            `Meta allows ${FORM.products} products, and this is one more.`,
            "Remove it.",
          );
        const sku = read.value(inner.scope, named.get("sku"), "button", true);
        if (sku !== undefined)
          listed.push(
            inner.each === undefined ? sku : { each: inner.each, as: inner.as!, item: sku },
          );
      }
      if (items.length === 0)
        read.error(
          read.opening(element),
          "whatsapp-product",
          "This section lists no product.",
          'Add <wa-product sku="…"></wa-product>.',
        );
      if (title === undefined) continue;
      const section: CompiledWhatsAppSection = { title, products: listed };
      out.push(
        outer.each === undefined ? section : { each: outer.each, as: outer.as!, item: section },
      );
    }
    if (children.length === 0)
      read.error(
        read.opening(root),
        "whatsapp-product",
        "This list has no section.",
        'Add <wa-section title="…"><wa-product sku="…"></wa-product></wa-section>.',
      );
    return out;
  }

  private carousel(
    root: HtmlElement,
    category: string | undefined,
  ): CompiledWhatsAppCarousel | undefined {
    const { read } = this;
    read.attributes(root);
    this.only(category, "marketing", read.opening(root), "a carousel");
    const cards = read
      .elements(root.children, "in <wa-carousel>", "Put it in a card's <wa-body>.")
      .filter((element) => {
        if (element.tag === "wa-card") return true;
        read.error(
          read.opening(element),
          "whatsapp-structure",
          `<wa-carousel> holds <wa-card>, not <${element.tag}>.`,
          "Move it into a card, or beside the carousel.",
        );
        return false;
      });
    const repeated = cards.some((card) =>
      card.attributes.some((item) => item.name === "data-each"),
    );
    const extra = cards[FORM.cardsMax];
    if (extra !== undefined || (cards.length < FORM.cardsMin && !repeated))
      read.error(
        read.opening(extra ?? root),
        "whatsapp-card-count",
        `A carousel has ${FORM.cardsMin} to ${FORM.cardsMax} cards, and this one has ${cards.length}.`,
        extra === undefined ? "Add a card." : "Remove this one.",
      );
    const parts = cards.map((card) =>
      read.elements(card.children, "in <wa-card>", "Move it into the card's <wa-body>."),
    );
    if (parts[0]?.some((element) => element.tag === "wa-product"))
      return this.productCards(cards, parts);
    const lowered: { readonly element: HtmlElement; readonly card: CompiledWhatsAppCard }[] = [];
    for (const [index, element] of cards.entries()) {
      const each = read.attributes(element).get("data-each");
      if (each !== undefined)
        read.error(
          each,
          "whatsapp-card-shape",
          "Meta registers every card of a media carousel, so their number cannot come from the input.",
          "Write each card, with its own `src`.",
        );
      const card = this.mediaCard(element, parts[index]!, category);
      if (card !== undefined) lowered.push({ element, card });
    }
    const shape = ({ header, body, buttons }: CompiledWhatsAppCard): string =>
      [
        `${header.type} header`,
        ...(body === undefined ? [] : ["body"]),
        ...buttons.map((button) => `${button.type} button`),
      ].join(", ");
    const [first] = lowered;
    for (const { element, card } of lowered)
      if (first !== undefined && shape(card) !== shape(first.card))
        read.error(
          read.opening(element),
          "whatsapp-card-shape",
          `Every card has the same parts: the first has ${shape(first.card)}, and this one ${shape(card)}.`,
          "Give each card the same header type, body and buttons, in the same order.",
        );
    return { type: "media", cards: lowered.map(({ card }) => card) };
  }

  /** Refuse the tap target of a card's button. */
  private untargeted(part: HtmlElement, button: CompiledWhatsAppMessageButton | undefined): void {
    if (button?.type === "url" && button.tapTarget !== undefined)
      this.read.error(
        part.attributes.find((item) => item.name === "tap-target")!,
        "whatsapp-combination",
        "A tap target belongs to a message with one address, not to a card.",
        "Remove `tap-target`.",
      );
  }

  private mediaCard(
    element: HtmlElement,
    parts: readonly HtmlElement[],
    category: string | undefined,
  ): CompiledWhatsAppCard | undefined {
    const { read } = this;
    let header: CompiledWhatsAppHeader | undefined;
    let headed = false;
    let body: CompiledWhatsAppText | undefined;
    const buttons: CompiledWhatsAppMessageButton[] = [];
    let count = 0;
    for (const part of parts) {
      if (part.tag === "wa-header" && !headed) {
        headed = true;
        header = this.header(part, ["image", "video"]);
      } else if (part.tag === "wa-body" && body === undefined)
        body = this.body(part, FORM.cardBody, "card body");
      else if (CARD_BUTTONS.has(part.tag)) {
        if (++count > FORM.cardButtons)
          read.error(
            part,
            "whatsapp-button-limit",
            `A card allows ${FORM.cardButtons} buttons.`,
            "Remove this one.",
          );
        const button = this.input.lowerer.action(() =>
          this.button(part, category, FORM.cardButtonText),
        );
        this.untargeted(part, button);
        if (button !== undefined) buttons.push(button);
      } else if (!this.deferred(part))
        read.error(
          read.opening(part),
          "whatsapp-card-shape",
          `A card has one media header, one body and its buttons, and no <${part.tag}> here.`,
          "Use <wa-header>, <wa-body>, <wa-url>, <wa-reply> and <wa-phone>.",
        );
    }
    if (!headed)
      read.error(
        read.opening(element),
        "whatsapp-card-shape",
        "A card needs an image or a video header.",
        'Add <wa-header type="image" src="…" sample="…"></wa-header>.',
      );
    if (count === 0)
      read.error(
        read.opening(element),
        "whatsapp-card-shape",
        "A card needs at least one button.",
        "Add a <wa-url>, <wa-reply> or <wa-phone>.",
      );
    return header === undefined || (header.type !== "image" && header.type !== "video")
      ? undefined
      : { header, ...(body === undefined ? {} : { body }), buttons };
  }

  private productCards(
    cards: readonly HtmlElement[],
    parts: readonly (readonly HtmlElement[])[],
  ): CompiledWhatsAppCarousel {
    const { read } = this;
    const products: CompiledWhatsAppItems<CompiledWhatsAppProduct>[number][] = [];
    let shared:
      | { readonly key: string; readonly button: CompiledWhatsAppMessageButton }
      | undefined;
    for (const [index, card] of cards.entries()) {
      const rows = read.rows(this.input.scope, read.attributes(card).get("data-each"));
      if (rows === undefined) continue;
      let product: CompiledWhatsAppProduct | undefined;
      let seen = false;
      let button: CompiledWhatsAppMessageButton = { type: "product" };
      for (const part of parts[index]!) {
        if (part.tag === "wa-product" && !seen) {
          seen = true;
          const each = part.attributes.find((item) => item.name === "data-each");
          if (each !== undefined)
            read.error(
              each,
              "whatsapp-product",
              "A card shows one product, so the card repeats and not the product in it.",
              "Move `data-each` to <wa-card>.",
            );
          product = this.product(rows.scope, part, "header");
        } else if (part.tag === "wa-url" && button.type === "product") {
          const href = part.attributes.find((item) => item.name === "href");
          if (href !== undefined && literalOf(href) === undefined)
            read.error(
              href,
              "whatsapp-unsupported",
              "Meta does not document how a send fills the address of a product card's button.",
              "Write a fixed address, or leave the button out for Meta's own.",
            );
          else {
            const written = this.input.lowerer.action(() =>
              this.button(part, undefined, FORM.cardButtonText),
            );
            this.untargeted(part, written);
            button = written ?? button;
          }
        } else
          read.error(
            read.opening(part),
            "whatsapp-card-shape",
            `A product card has one <wa-product> and at most one <wa-url>, and no <${part.tag}> here.`,
            "Remove it.",
          );
      }
      if (!seen)
        read.error(
          read.opening(card),
          "whatsapp-card-shape",
          "Every card has the same parts: the first shows a product, and this one does not.",
          'Add <wa-product sku="…" catalog="…"></wa-product>.',
        );
      const key = JSON.stringify([button, this.extras.get(button)]);
      if (shared !== undefined && shared.key !== key)
        read.error(
          read.opening(card),
          "whatsapp-card-shape",
          "Meta registers one button for every product card, and this card's differs.",
          "Give every card the same button.",
        );
      shared ??= { key, button };
      if (product !== undefined)
        products.push(
          rows.each === undefined ? product : { each: rows.each, as: rows.as!, item: product },
        );
    }
    return { type: "product", button: shared?.button ?? { type: "product" }, cards: products };
  }

  /** Report an element Meta has a form for and SML does not. */
  private deferred(element: HtmlElement): boolean {
    const deferral = deferralOf(element.tag);
    if (deferral === undefined) return false;
    this.read.error(
      this.read.opening(element),
      "whatsapp-unsupported",
      `${deferral.feature} is not supported yet. ${deferral.reason}`,
      `Remove <${element.tag}>.`,
    );
    return true;
  }

  // ── The message ────────────────────────────────────────────────────────────

  private template(
    root: HtmlElement,
    category: "utility" | "marketing" | undefined,
  ): CompiledWhatsAppTemplateMessage | undefined {
    const { read } = this;
    const { scope, lowerer } = this.input;
    const children = read.elements(root.children, "in <wa-template>", "Move it into <wa-body>.");
    const seen = new Map<string, HtmlElement>();
    const has = (tag: string): boolean => children.some((element) => element.tag === tag);
    let header: CompiledWhatsAppHeader | undefined;
    let body: CompiledWhatsAppText | undefined;
    let footer: string | undefined;
    let offer: CompiledWhatsAppTemplateMessage["offer"];
    let carousel: CompiledWhatsAppCarousel | undefined;
    const buttons: Button[] = [];
    for (const element of children) {
      const { tag } = element;
      if (BUTTONS.has(tag)) {
        const button = lowerer.action(() => this.button(element, category));
        if (button !== undefined) buttons.push({ element, button });
        continue;
      }
      if (this.deferred(element)) continue;
      if (seen.has(tag))
        read.error(
          read.opening(element),
          "whatsapp-structure",
          `<${tag}> appears twice.`,
          "A WhatsApp template has at most one of each part.",
        );
      seen.set(tag, element);
      switch (tag) {
        case "wa-header":
          header = this.header(element, ["text", "image", "video", "document", "location"]);
          break;
        case "wa-body": {
          const limit = has("wa-offer")
            ? FORM.offerBody
            : has("wa-product")
              ? FORM.productBody
              : LIMITS.body;
          body = this.body(element, limit, "body") ?? [];
          break;
        }
        case "wa-footer":
          footer = this.footer(element);
          break;
        case "wa-offer": {
          const expires = read.value(
            scope,
            read.attributes(element).get("expires"),
            "body",
            false,
            RULES.instant,
          );
          const text = this.label(element, FORM.offerText);
          offer = { text, ...(expires === undefined ? {} : { expires }) };
          break;
        }
        case "wa-product": {
          const product = this.product(scope, element, "header");
          if (product !== undefined) {
            header = { type: "product", ...product };
            buttons.push({ element, button: { type: "product" } });
          }
          break;
        }
        case "wa-carousel":
          carousel = this.carousel(element, category);
          break;
        case "wa-call-permission":
          read.attributes(element);
          read.empty(element);
          break;
        default:
          read.error(
            read.opening(element),
            "whatsapp-structure",
            `<${tag}> is not a part of a WhatsApp template.`,
            isWhatsAppTag(tag)
              ? "Write it inside the part it belongs to."
              : "The parts are <wa-header>, <wa-body>, <wa-footer> and the buttons, such as <wa-url> and <wa-reply>.",
          );
      }
    }
    if (body === undefined)
      read.error(
        read.opening(root),
        "whatsapp-body-required",
        "A WhatsApp template needs a body.",
        "Add <wa-body>…</wa-body>.",
      );
    this.limits(buttons);
    this.order(buttons, offer !== undefined);
    this.forms(root, seen, buttons, header, category);
    if (body === undefined) return undefined;
    return {
      type: "template",
      parameters: read.mode,
      ...(header === undefined ? {} : { header }),
      ...(offer === undefined ? {} : { offer }),
      body,
      ...(footer === undefined ? {} : { footer }),
      ...(buttons.length === 0 ? {} : { buttons: buttons.map(({ button }) => button) }),
      ...(carousel === undefined ? {} : { carousel }),
      ...(seen.has("wa-call-permission") ? { callPermission: true } : {}),
    };
  }

  /** How many buttons of each kind Meta allows. */
  private limits(buttons: readonly Button[]): void {
    const { read } = this;
    const limit = (
      kind: string,
      allowed: number,
      matches: (button: CompiledWhatsAppMessageButton) => boolean,
    ): void => {
      const over = buttons.filter(({ button }) => matches(button))[allowed];
      if (over !== undefined)
        read.error(
          over.element,
          "whatsapp-button-limit",
          `A WhatsApp template allows ${allowed} ${kind}.`,
          "Remove this one.",
        );
    };
    limit("buttons that open a URL", LIMITS.urlButtons, ({ type }) => type === "url");
    limit("button that calls a number", LIMITS.phoneButtons, ({ type }) => type === "phone");
    limit("button that copies a code", FORM.copyCodeButtons, ({ type }) => type === "copy-code");
    limit("buttons", LIMITS.buttons, () => true);
    for (const kind of ["flow", "voice-call", "contact-request"] as const) {
      const second = buttons.filter(({ button }) => button.type === kind)[1];
      if (second !== undefined)
        read.warn(
          second.element,
          "whatsapp-unverified",
          `Meta does not say whether a template may have two <${second.element.tag}> buttons.`,
          "Keep one.",
        );
    }
  }

  /** Quick replies form one group and the other buttons the other; an offer copies before it links. */
  private order(buttons: readonly Button[], offered: boolean): void {
    const { read } = this;
    const isReply = ({ button }: Button): boolean => button.type === "quick-reply";
    const turns = buttons.filter(
      (button, index) => index === 0 || isReply(button) !== isReply(buttons[index - 1]!),
    );
    if (turns[2] !== undefined)
      read.error(
        turns[2].element,
        "whatsapp-button-order",
        "Meta takes the quick replies as one group and the other buttons as another, and this starts a third.",
        "Move the quick replies together, before or after every other button.",
      );
    const copies = buttons.findIndex(({ button }) => button.type === "copy-code");
    const opens = buttons.findIndex(({ button }) => button.type === "url");
    if (offered && opens >= 0 && copies > opens)
      read.error(
        buttons[copies]!.element,
        "whatsapp-button-order",
        "The code of an offer comes before its address.",
        "Move <wa-copy-code> above <wa-url>.",
      );
  }

  /** What each form allows beside it, and the category Meta keeps it to. */
  private forms(
    root: HtmlElement,
    seen: ReadonlyMap<string, HtmlElement>,
    buttons: readonly Button[],
    header: CompiledWhatsAppHeader | undefined,
    category: "utility" | "marketing" | undefined,
  ): void {
    const { read } = this;
    const of = (type: CompiledWhatsAppMessageButton["type"]): Button | undefined =>
      buttons.find(({ button }) => button.type === type);
    const apart = (range: Range, message: string, fix: string): void =>
      read.error(range, "whatsapp-combination", message, fix);
    const unsettled = (element: HtmlElement, form: string): void =>
      read.warn(
        read.opening(element),
        "whatsapp-unverified",
        `Meta's pages show ${form} without a <${element.tag}>, and do not say whether it may have one.`,
        "Leave it out, or test it on one account first.",
      );
    const headed = seen.get("wa-header");
    const footed = seen.get("wa-footer");

    const carousel = seen.get("wa-carousel");
    if (carousel !== undefined)
      for (const element of [headed, footed, ...buttons.map((button) => button.element)])
        if (element !== undefined) unsettled(element, "a carousel");

    const permission = seen.get("wa-call-permission");
    if (permission !== undefined) {
      const [beside] = [
        ...buttons.map((button) => button.element),
        ...(carousel ? [carousel] : []),
      ];
      if (beside !== undefined)
        apart(
          read.opening(beside),
          "Meta accepts no other interactive part beside a call permission request.",
          "Remove this, or ask for permission in a separate family.",
        );
      for (const element of [headed, footed])
        if (element !== undefined) unsettled(element, "a call permission request");
    }

    const offer = seen.get("wa-offer");
    if (offer !== undefined) {
      this.only(category, "marketing", read.opening(offer), "a limited-time offer");
      if (footed !== undefined)
        apart(
          read.opening(footed),
          "Meta accepts no footer in a limited-time offer.",
          "Move the words to <wa-body>.",
        );
      if (header !== undefined && header.type !== "image" && header.type !== "video")
        apart(
          read.opening(headed ?? offer),
          "The header of a limited-time offer is an image or a video.",
          "Change its `type`, or remove it.",
        );
      if (of("url") === undefined)
        apart(
          read.opening(offer),
          "A limited-time offer needs a button that opens an address.",
          'Add <wa-url href="https://example.com/offers">Shop now</wa-url>.',
        );
      for (const { element, button } of buttons)
        if (button.type !== "url" && button.type !== "copy-code") unsettled(element, "an offer");
    }

    const copied = of("copy-code");
    if (copied !== undefined && copied.button.type === "copy-code") {
      const { code } = copied.button;
      const limit = offer === undefined ? FORM.couponCode : FORM.offerCode;
      const shown = this.example(code);
      const literal = typeof code === "string" ? code : shown;
      if (literal !== undefined && characterCount(literal) > limit)
        read.error(
          read.inside(copied.element),
          "whatsapp-length",
          `The code ${typeof code === "string" ? "" : "submitted for review "}is ${characterCount(literal)} characters, and Meta allows ${limit}.`,
          "Shorten the code.",
        );
      if (category === "utility")
        read.warn(
          read.opening(copied.element),
          "whatsapp-unverified",
          "Meta files coupon codes under marketing, and may move this template there.",
          'Set category="marketing" if the code is an offer.',
        );
    }

    for (const type of ["catalog", "products", "product"] as const) {
      const form = of(type);
      if (form === undefined) continue;
      const name = `<${form.element.tag}>`;
      this.only(category, "marketing", read.opening(form.element), `${name}`);
      for (const { element, button } of buttons)
        if (button !== form.button) {
          if (CATALOG_FORMS.has(button.type))
            apart(
              read.opening(element),
              "A message opens one catalog, one list or one product.",
              "Keep one of them.",
            );
          else unsettled(element, name);
        }
      if (type === "catalog" && headed !== undefined) unsettled(headed, name);
      if (type === "product" && headed !== undefined)
        apart(
          read.opening(headed),
          "The product is the header of its message.",
          "Remove <wa-header>.",
        );
      if (type === "products" && header?.type !== "text")
        apart(
          read.opening(headed ?? form.element),
          "A list of products has a text header.",
          "Add <wa-header> with one line of text.",
        );
    }

    const booking = of("booking");
    if (booking !== undefined) {
      this.only(category, "utility", read.opening(booking.element), "a booking");
      for (const { element } of buttons)
        if (element !== booking.element)
          apart(
            read.opening(element),
            "A booking is the only button of its message.",
            "Remove this one.",
          );
      if (header?.type !== "text")
        apart(
          read.opening(headed ?? booking.element),
          "A booking has a text header.",
          "Add <wa-header> with what is booked.",
        );
    }

    const tapped = buttons.filter(
      ({ button }) => button.type === "url" && button.tapTarget !== undefined,
    );
    for (const { element } of tapped) {
      const attribute = element.attributes.find((item) => item.name === "tap-target")!;
      if (element !== of("url")?.element)
        apart(
          attribute,
          "Tapping the message opens its first address, and this is not the first.",
          "Move `tap-target` to the first <wa-url>.",
        );
      else if (header !== undefined && header.type !== "text" && header.type !== "image")
        apart(
          attribute,
          `A tap target works with a text or image header, or none, and not with a ${header.type} one.`,
          "Remove `tap-target`.",
        );
    }

    if (read.mode === "named" && !this.hasVariables(seen))
      read.warn(
        read.opening(root),
        "whatsapp-variable-name",
        "This template names its variables and has none.",
        'Remove parameters="named".',
      );
  }

  private hasVariables(seen: ReadonlyMap<string, HtmlElement>): boolean {
    const holds = (nodes: HtmlElement["children"]): boolean =>
      nodes.some((node) =>
        node.kind === "text"
          ? node.parts.some((part) => part.kind === "path")
          : node.attributes.some((item) => item.parts.some((part) => part.kind === "path")) ||
            holds(node.children),
      );
    return [...seen.values()].some((element) => holds([element])) || holds(this.document.children);
  }

  // ── Authentication ─────────────────────────────────────────────────────────

  private authentication(
    root: HtmlElement,
    settings: Attributes,
    language: string | undefined,
  ): CompiledWhatsAppAuthenticationMessage | undefined {
    const { read } = this;
    const { scope, lowerer } = this.input;
    const attribute = settings.get("code");
    const [part, ...more] = attribute?.parts ?? [];
    let code: CompiledValue | undefined;
    if (attribute !== undefined) {
      if (part?.kind !== "path" || more.length > 0)
        read.error(
          attribute,
          "whatsapp-authentication-code",
          "The code is one value of the input, and nothing is written around it.",
          'Write code="{{ code }}".',
        );
      else code = read.value(scope, attribute, "body", true);
    }
    const securityRecommendation = read.flag(settings.get("security-recommendation"));
    const expirationMinutes = read.integer(
      settings.get("expiration-minutes"),
      FORM.expirationMinutes,
    );
    const fix =
      "Meta writes the text of an authentication message. Choose what it says with security-recommendation and expiration-minutes.";
    let button: HtmlElement | undefined;
    for (const node of root.children) {
      if (node.kind === "text") {
        if (node.parts.some((item) => item.kind === "path" || item.text.trim() !== ""))
          read.error(
            node,
            "whatsapp-authentication-content",
            "An authentication message has no wording of its own.",
            fix,
          );
      } else if (node.tag !== "wa-otp")
        read.error(
          read.opening(node),
          "whatsapp-authentication-content",
          `A <wa-authentication> holds a <wa-otp>, not <${node.tag}>.`,
          fix,
        );
      else if (button !== undefined)
        read.error(
          read.opening(node),
          "whatsapp-authentication-content",
          "An authentication message has one <wa-otp>.",
          "Keep one; one-tap and zero-tap fall back to copying the code.",
        );
      else button = node;
    }
    if (button === undefined) {
      read.error(
        read.opening(root),
        "whatsapp-authentication-content",
        "An authentication message needs the button that copies its code.",
        'Add <wa-otp type="copy-code"></wa-otp>.',
      );
      return undefined;
    }
    const otp = lowerer.action(() => this.otp(button));
    if (code === undefined || otp === undefined) return undefined;
    const preset =
      language !== undefined && Object.hasOwn(AUTHENTICATION_PRESETS, language)
        ? AUTHENTICATION_PRESETS[language]!
        : undefined;
    const known =
      preset !== undefined &&
      (!securityRecommendation || preset.security !== undefined) &&
      (expirationMinutes === undefined || preset.expiration !== undefined);
    const message: CompiledWhatsAppAuthenticationMessage = {
      type: "authentication",
      code,
      securityRecommendation,
      ...(expirationMinutes === undefined ? {} : { expirationMinutes }),
      preview: known ? language! : FULL_PRESET,
      otp: otp.otp,
    };
    this.extras.set(message, otp.registered);
    return message;
  }

  private otp(element: HtmlElement):
    | {
        readonly otp: CompiledWhatsAppAuthenticationMessage["otp"];
        readonly registered: Readonly<Record<string, unknown>>;
      }
    | undefined {
    const { read } = this;
    const attributes = read.attributes(element);
    const written = attributes.get("type");
    const type = read.fixed(
      written,
      (value) => ["copy-code", "one-tap", "zero-tap"].includes(value),
      "Use copy-code, one-tap or zero-tap.",
    ) as WhatsAppOtpType | undefined;
    const elements = element.children.filter((node) => node.kind === "element");
    const text = read.label(this.input.scope, element, new Set(["wa-app"]));
    if (text !== undefined) {
      read.measured(element, "button label", [text], FORM.otpText);
      const length = characterCount(text);
      if (length > FORM.otpTextEverywhere && length <= FORM.otpText)
        read.warn(
          read.inside(element),
          "whatsapp-length",
          `The label is ${length} characters. Meta's template pages allow ${FORM.otpText}, and its Direct Send pages ${FORM.otpTextEverywhere}.`,
          `Keep it to ${FORM.otpTextEverywhere}.`,
        );
    }
    const autofill = attributes.get("autofill-label");
    const autofillText = read.fixed(
      autofill,
      (value) => value.trim() !== "" && characterCount(value) <= FORM.autofillText,
      `Write at most ${FORM.autofillText} characters.`,
    );
    const terms = attributes.get("terms-accepted");
    const accepted = read.flag(terms);
    const apps: { readonly package_name: string; readonly signature_hash: string }[] = [];
    let count = 0;
    for (const app of elements) {
      if (app.tag !== "wa-app") continue;
      const named = read.attributes(app);
      read.empty(app);
      const name = read.fixed(
        named.get("package"),
        (value) => PACKAGE.test(value),
        'Write the whole package name, such as package="com.example.app".',
      );
      const signature = read.fixed(
        named.get("signature"),
        (value) => SIGNATURE.test(value),
        "Write the 11 character hash Google's tool prints.",
      );
      if (type === "copy-code")
        read.error(
          read.opening(app),
          "whatsapp-otp-app",
          "A copy-code button opens no app.",
          'Remove <wa-app>, or use type="one-tap".',
        );
      else if (++count > FORM.otpApps)
        read.error(
          read.opening(app),
          "whatsapp-otp-app",
          `Meta allows ${FORM.otpApps} apps, and this is one more.`,
          "Remove it.",
        );
      if (name !== undefined && signature !== undefined)
        apps.push({ package_name: name, signature_hash: signature });
    }
    if (type === undefined) return undefined;
    if (type === "copy-code" && autofill !== undefined)
      read.error(
        autofill,
        "whatsapp-otp-app",
        "A copy-code button fills no app, so it has no autofill label.",
        "Remove `autofill-label`.",
      );
    if (type !== "copy-code" && count === 0)
      read.error(
        read.opening(element),
        "whatsapp-otp-app",
        `A ${type} button hands the code to an app, and none is named.`,
        'Add <wa-app package="com.example.app" signature="K8a/AINcGX7"></wa-app>.',
      );
    if (type === "zero-tap" ? !accepted : terms !== undefined)
      read.error(
        type === "zero-tap" ? (terms ?? read.opening(element)) : terms!,
        "whatsapp-otp-app",
        type === "zero-tap"
          ? "Meta creates a zero-tap template only for someone who accepted its terms."
          : "Only a zero-tap button has terms to accept.",
        type === "zero-tap"
          ? "Read Meta's zero-tap terms, then add `terms-accepted`."
          : "Remove `terms-accepted`.",
      );
    return {
      otp: {
        type,
        ...(text === undefined ? {} : { text }),
        ...(autofillText === undefined ? {} : { autofillText }),
      },
      registered: {
        ...(apps.length === 0 ? {} : { supported_apps: apps }),
        ...(type === "zero-tap" ? { zero_tap_terms_accepted: true } : {}),
      },
    };
  }

  // ── Review ─────────────────────────────────────────────────────────────────

  private examples: ReturnType<typeof reviewExamples> | undefined;
  /** The language the template is registered in. */
  private registered: string | undefined;

  /** What the family submits for a value. */
  private example(value: CompiledValue): string | undefined {
    if (this.project === undefined) return typeof value === "string" ? value : undefined;
    const { read, project } = this;
    this.examples ??= reviewExamples(project.review, this.registered, (range, message, fix) => {
      const { path, text = "" } = project.review;
      this.input.findings.add(range(path, text), "whatsapp-review-file", message, fix);
    });
    return this.examples(value, read.strings);
  }

  private registration(
    message: CompiledWhatsAppMessage,
    language: string,
    category: string,
    ttlSeconds: number | undefined,
  ): WhatsAppRegistration {
    const { read, project } = this;
    const registration = registrationOf({
      message,
      language,
      category,
      ttlSeconds,
      example: (value) => this.example(value),
      source: (value) => read.source(value),
      samples: this.samples,
      extras: this.extras,
    });
    if (project !== undefined) {
      if (project.review.text !== undefined) this.files.add(project.review.path);
      for (const { inputs, source } of registration.missing)
        if (source !== undefined)
          this.input.findings.add(
            source,
            "whatsapp-review-example",
            `Meta reviews an example of \`${inputs.join("`, `")}\`, and the family submits none.`,
            `Add ${inputs.join(" and ")} to ${project.review.path}, shaped like the input and holding nobody's data.`,
            { severity: "warning" },
          );
    }
    return registration;
  }
}

/**
 * Lower a WhatsApp entry. With the project's review file and paths it also says what Meta's review
 * still lacks; without them, as in a structural check, it reports only what the entry itself owns.
 */
export const lowerWhatsApp = (
  input: WhatsAppInput,
  document: HtmlDocument,
  project?: WhatsAppProject,
): LoweredWhatsApp | undefined => new WhatsAppLowering(input, document, project).run();
