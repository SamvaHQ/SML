import type { CompiledNode } from "../compiled-template";
import type { EmailLayoutCell } from "../ir/nodes";
import { splitTop, type Declarations, type Direction } from "./declarations";

// What the words of flex, grid and alignment mean for a text direction.

export const VERTICAL: Readonly<Record<string, EmailLayoutCell["valign"]>> = {
  center: "middle",
  end: "bottom",
  "flex-end": "bottom",
  "self-end": "bottom",
  baseline: "top",
  start: "top",
  "flex-start": "top",
};

export type Side = "start" | "center" | "end";
export type Aligned = "left" | "center" | "right";

/** Which side a word of `justify-*`, `align-*` or `text-align` names, for a text direction. */
export const sideOf = (value: string | undefined, direction: Direction): Side | undefined => {
  switch (value) {
    case "center":
      return "center";
    case "end":
    case "flex-end":
    case "self-end":
      return "end";
    case "start":
    case "flex-start":
    case "self-start":
      return "start";
    case "right":
    case "left":
      return (value === "right") === (direction === "ltr") ? "end" : "start";
    default:
      return undefined;
  }
};

export const physical = (side: Side, direction: Direction): Aligned =>
  side === "center" ? "center" : (side === "end") === (direction === "ltr") ? "right" : "left";

export const isStretched = (value: string | undefined): boolean =>
  value === undefined || value === "normal" || value === "stretch" || value === "auto";

export const selfOr = (
  value: string | undefined,
  inherited: string | undefined,
): string | undefined => (value === undefined || value === "auto" ? inherited : value);

export const flowOf = (style: Declarations): string =>
  style.get("flex-direction") ?? splitTop(style.get("flex-flow") ?? "", /\s/)[0] ?? "row";
/** The direction items follow each other in, which a reversed row turns around. */
export const mainOf = (style: Declarations, direction: Direction): Direction =>
  flowOf(style) === "row-reverse" ? (direction === "ltr" ? "rtl" : "ltr") : direction;
export const wrapOf = (style: Declarations): string =>
  style.get("flex-wrap") ?? splitTop(style.get("flex-flow") ?? "", /\s/)[1] ?? "nowrap";
export const isFlex = (style: Declarations): boolean =>
  /^(?:inline-)?flex$/.test(style.get("display") ?? "");
export const isGrid = (style: Declarations): boolean =>
  /^(?:inline-)?grid$/.test(style.get("display") ?? "");
export const isInline = (style: Declarations): boolean =>
  (style.get("display") ?? "").startsWith("inline");
export const isBlank = (node: CompiledNode): boolean =>
  typeof node === "string" && node.trim() === "";
export const isHidden = (style: Declarations): boolean => style.get("display") === "none";
