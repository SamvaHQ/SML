import type { WhatsAppCategory } from "../channel-specs";

// What Meta documents about message templates, as numbers and names. The compiler, the renderer and
// the registration read this one table, so a rule cannot hold in one of them alone. A claim Meta
// does not state is a warning or a deferral in `./support`, never a limit here.

/** The date Meta's pages were read. A registration names it, so a later reader knows what it met. */
export const WHATSAPP_RULES_SNAPSHOT = "2026-12-28";

/** The limits of single forms and buttons. `WHATSAPP_LIMITS` holds the ones every template shares. */
export const WHATSAPP_FORM_LIMITS = {
  /** A template of nothing but a body, at send. */
  bodyOnlySent: 32_768,
  cardBody: 160,
  cardButtonText: 25,
  cardButtons: 2,
  cardsMin: 2,
  cardsMax: 10,
  productBody: 160,
  offerBody: 600,
  offerText: 16,
  offerCode: 15,
  couponCode: 20,
  copyCodeButtons: 1,
  url: 2000,
  flowText: 25,
  callText: 20,
  callPayload: 512,
  callTtlMinutes: [1440, 43_200],
  authenticationCode: 15,
  otpText: 40,
  /** Meta's Direct Send pages allow less than its template pages do. */
  otpTextEverywhere: 25,
  autofillText: 25,
  expirationMinutes: [1, 90],
  otpApps: 5,
  packageName: 224,
  sections: 10,
  sectionTitle: 24,
  products: 30,
  bookingLocation: 100,
  bookingEmail: 254,
  bookingNotes: 1024,
  bookingNotesUrls: 3,
} as const;

/** `message_send_ttl_seconds` by category. `-1` stands for 30 days where Meta accepts it. */
export const WHATSAPP_TTL_SECONDS: Readonly<
  Record<
    WhatsAppCategory,
    { readonly min: number; readonly max: number; readonly thirtyDays: boolean }
  >
> = {
  authentication: { min: 30, max: 900, thirtyDays: true },
  utility: { min: 30, max: 43_200, thirtyDays: true },
  marketing: { min: 43_200, max: 2_592_000, thirtyDays: false },
};

/** The language codes Meta listed on the snapshot date. The list grows, so another one is a warning. */
export const WHATSAPP_LANGUAGES: ReadonlySet<string> = new Set(
  (
    "af sq ar ar_EG ar_AE ar_LB ar_MA ar_QA az be_BY bn bn_IN bg ca zh_CN zh_HK zh_TW hr cs da " +
    "prs_AF nl nl_BE en en_GB en_US en_AE en_AU en_CA en_GH en_IE en_IN en_JM en_MY en_NZ en_QA " +
    "en_SG en_UG en_ZA et fil fi fr fr_BE fr_CA fr_CH fr_CI fr_MA ka de de_AT de_CH el gu ha he " +
    "hi hu id ga it ja kn kk rw_RW ko ky_KG lo lv lt mk ms ml mr nb ps_AF fa pl pt_BR pt_PT pa " +
    "ro ru sr si_LK sk sl es es_AR es_CL es_CO es_CR es_DO es_EC es_HN es_MX es_PA es_PE es_ES " +
    "es_UY sw sv ta te th tr uk ur uz vi zu"
  ).split(" "),
);

/** The labels WhatsApp writes itself. */
export const WHATSAPP_FIXED_LABELS = {
  "contact-request": "Share Contact Info",
  catalog: "View catalog",
  products: "View items",
  product: "View",
  booking: "View details",
} as const;

/** The label a client shows when the author writes none. */
export const WHATSAPP_DEFAULT_LABELS = {
  "voice-call": "Call Now",
  otp: "Copy Code",
  autofill: "Autofill",
} as const;

interface AuthenticationPreset {
  readonly body: (code: string) => string;
  readonly security?: string;
  readonly expiration?: (minutes: number) => string;
}

/** The language with every wording an authentication message can use. */
export const FULL_PRESET = "en_US";

/**
 * Meta writes an authentication message itself. These are the wordings its pages show; another
 * language is previewed in English and marked as approximate rather than translated here.
 */
export const AUTHENTICATION_PRESETS: Readonly<Record<string, AuthenticationPreset>> = {
  en_US: {
    body: (code) => `*${code}* is your verification code.`,
    security: " For your security, do not share this code.",
    expiration: (minutes) => `This code expires in ${minutes} minutes.`,
  },
  es_ES: {
    body: (code) => `Tu código de verificación es *${code}*.`,
    security: " Por tu seguridad, no lo compartas.",
  },
};

/** File extensions of the review samples Meta's pages name for a header, by kind. */
export const WHATSAPP_MEDIA_EXTENSIONS = {
  image: ["jpg", "jpeg", "png"],
  video: ["mp4", "3gp", "3gpp"],
  document: ["pdf"],
} as const;
export type WhatsAppMediaType = keyof typeof WHATSAPP_MEDIA_EXTENSIONS;

const mediaType = new Map<string, WhatsAppMediaType>(
  Object.entries(WHATSAPP_MEDIA_EXTENSIONS).flatMap(([type, extensions]) =>
    extensions.map((extension) => [extension, type as WhatsAppMediaType] as const),
  ),
);

/** The extension a reference's path ends in, lowercase. */
export const extensionOf = (reference: string): string | undefined =>
  /\.([a-z0-9]+)$/i.exec(reference.replace(/[?#].*$/, ""))?.[1]?.toLowerCase();

/** The header kind a file's extension belongs to, when it belongs to one. */
export const mediaTypeOf = (reference: string): WhatsAppMediaType | undefined => {
  const extension = extensionOf(reference);
  return extension === undefined ? undefined : mediaType.get(extension);
};

/** A literal https address. */
export const URL_LITERAL = /^https:\/\/[^/?#\s{}@\\]+(?:[/?#]\S*)?$/;
/** A literal https site whose host has ended, so that a variable after it cannot move it. */
export const URL_PREFIX = /^https:\/\/[^/?#\s{}@\\]+[/?#]\S*$/;

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/**
 * The end of an address as a send appends it, or `undefined` for text that is not well formed. Meta
 * takes it as it stands and asks for it percent-encoded.
 */
export const encodedSuffix = (text: string): string | undefined =>
  LONE_SURROGATE.test(text) ? undefined : encodeURIComponent(text);

/** Characters as a reader counts them: an emoji outside the basic plane is one. */
export const characterCount = (text: string): number => Array.from(text).length;

/** A date and time with its zone, as ISO 8601 writes it. */
const ZONED_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const DEGREES = /^-?\d{1,3}(?:\.\d+)?$/;
const degrees = (limit: number): WhatsAppValueRule => ({
  accepts: (text) => DEGREES.test(text) && Math.abs(Number(text)) <= limit,
  requires: `a number of degrees between -${limit} and ${limit}`,
});
const atMost = (limit: number): WhatsAppValueRule => ({
  accepts: (text) => characterCount(text) <= limit,
  requires: `at most ${limit} characters`,
});

/** What one value has to be, whether the template fixes it or the input brings it. */
export interface WhatsAppValueRule {
  readonly accepts: (text: string) => boolean;
  /** The words after "must be". */
  readonly requires: string;
}

/** The rules of the values whose form Meta states. */
export const WHATSAPP_VALUE_RULES = {
  latitude: degrees(90),
  longitude: degrees(180),
  instant: {
    accepts: (text) => ZONED_DATE_TIME.test(text) && !Number.isNaN(Date.parse(text)),
    requires: "an ISO 8601 date and time with its zone",
  },
  bookingLocation: atMost(WHATSAPP_FORM_LIMITS.bookingLocation),
  bookingEmail: atMost(WHATSAPP_FORM_LIMITS.bookingEmail),
  callPayload: atMost(WHATSAPP_FORM_LIMITS.callPayload),
} as const satisfies Readonly<Record<string, WhatsAppValueRule>>;
