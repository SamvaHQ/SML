// What Meta offers and SML does not write, with the reason. A deferred form is refused where it is
// written instead of being compiled into something Meta would read differently.

export interface WhatsAppDeferral {
  readonly feature: string;
  /** The elements an author is likely to reach for. */
  readonly tags: readonly string[];
  readonly reason: string;
  /** Meta's page about it. */
  readonly source: string;
}

const PAGES = "https://developers.facebook.com/documentation/business-messaging/whatsapp";

export const WHATSAPP_DEFERRALS: readonly WhatsAppDeferral[] = [
  {
    feature: "GIF header",
    tags: [],
    reason:
      "Only the Marketing Messages API accepts it, and Meta documents no parameter for sending one.",
    source: `${PAGES}/templates/components`,
  },
  {
    feature: "Order details and checkout (India)",
    tags: ["wa-order", "wa-order-details", "wa-checkout"],
    reason:
      "A send carries a priced order whose fields Meta defines in its payments integration pages, which are not checked here.",
    source: `${PAGES}/payments/payments-in/orderdetailstemplate`,
  },
  {
    feature: "Order status (India)",
    tags: ["wa-order-status"],
    reason:
      "It continues an order-details payment by its reference, so it follows the support for those.",
    source: `${PAGES}/payments/payments-in/orderstatustemplate`,
  },
  {
    feature: "Order details and payment request (Brazil)",
    tags: ["wa-payment", "wa-payment-request", "wa-pix"],
    reason:
      "Meta's pages contradict each other on the button mix and leave the Pix label and most send parameters unstated.",
    source: `${PAGES}/payments/payments-br/payment-request-cta`,
  },
  {
    feature: "Order details (Mexico), unified catalog and location request templates",
    tags: ["wa-location-request"],
    reason: "Meta's index lists the pages and they do not load, so no rule can be sourced.",
    source: `${PAGES}/templates/overview`,
  },
  {
    feature: "Video call, postback, greeting, album and attachment parts",
    tags: ["wa-video-call", "wa-postback"],
    reason: "The Graph API reference names the types and no guide says how to write or send them.",
    source:
      "https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates",
  },
  {
    feature: "Flow icon and inline Flow JSON",
    tags: [],
    reason:
      "No guide documents the icon, and a flow is its own project file, so <wa-flow> names it by handle.",
    source: `${PAGES}/flows/guides/sendingaflow`,
  },
  {
    feature: "Media by id and a document's file name",
    tags: [],
    reason:
      "A media id belongs to one account, so a host that uploads assets replaces `link` with `id`; the file name is documented for messages and not for templates.",
    source: `${PAGES}/templates/template-media`,
  },
  {
    feature: "Currency and date-time parameters",
    tags: [],
    reason: "Every parameter is sent as text, already formatted for the reader.",
    source: `${PAGES}/templates/template-media`,
  },
];

const byTag = new Map(
  WHATSAPP_DEFERRALS.flatMap((deferral) => deferral.tags.map((tag) => [tag, deferral] as const)),
);

export const deferralOf = (tag: string): WhatsAppDeferral | undefined => byTag.get(tag);
