/** A language, with a script and a region where they matter, as in zh-Hant-TW. */
const LANGUAGE_TAG = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/;

export const isLanguageTag = (value: unknown): value is string =>
  typeof value === "string" && LANGUAGE_TAG.test(value);

/** Style bindings carry one complete value. A missing or empty value leaves the cascade alone. */
const LIMITS = { "border-width": 32, "border-radius": 256 } as const;
export const BOUND_STYLES = [
  "color",
  "background-color",
  "border-color",
  "border-width",
  "border-radius",
  "border-style",
] as const;
export type BoundStyle = (typeof BOUND_STYLES)[number];

export const isBoundStyle = (property: unknown): property is BoundStyle =>
  BOUND_STYLES.some((name) => name === property);

export const styleExpectation = (property: BoundStyle): string => {
  switch (property) {
    case "border-width":
    case "border-radius":
      return `a size from 0 to ${LIMITS[property]} pixels`;
    case "border-style":
      return "none, solid, dashed, dotted or double";
    default:
      return "a three- or six-digit hex color such as #14532d";
  }
};

export const acceptsStyle = (property: BoundStyle, value: unknown): boolean => {
  if (value === undefined || value === null || value === "") return true;
  switch (property) {
    case "border-width":
    case "border-radius": {
      const size =
        typeof value === "string" && /^(?:0|[0-9]{1,3}(?:\.[0-9]{1,3})?px)$/.test(value)
          ? Number(value.replace(/px$/, ""))
          : value;
      return typeof size === "number" && size >= 0 && size <= LIMITS[property];
    }
    case "border-style":
      return typeof value === "string" && /^(?:none|solid|dashed|dotted|double)$/.test(value);
    default:
      return typeof value === "string" && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(value);
  }
};
