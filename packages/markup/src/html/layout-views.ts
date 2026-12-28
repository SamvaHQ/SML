import type { CompiledElement, CompiledNode } from "../compiled-template";
import type { CssRule, Stylesheet } from "../email/css";
import { DESKTOP, holdsAt, PHONE } from "../email/viewport";
import { mapEmailPresentation } from "../ir/email-presentation";
import { readDeclarations, splitTop, type Declarations } from "./declarations";

// The author's styles as a browser would resolve them, at the width of a desktop reading pane and
// of a phone.

/** What lays out what a container holds. */
export const ARRANGES =
  /^(?:flex-direction|flex-wrap|flex-flow|align-items|align-content|justify-content|justify-items|place-(?:items|content)|gap|row-gap|column-gap|grid(?:-(?!column|row|area).+)?)$/;
/** What places an element in the container that holds it. */
export const ITEM =
  /^(?:flex|flex-grow|flex-shrink|flex-basis|align-self|justify-self|place-self|order|grid-(?:column|row|area)(?:-.+)?)$/;
const EXTENT = /^(?:position|margin(?:-.+)?|(?:(?:min|max)-)?(?:width|height))$/;

const isLayoutRule = (rule: CssRule): boolean =>
  rule.declarations.some(
    ({ property }) =>
      property === "display" ||
      ARRANGES.test(property) ||
      ITEM.test(property) ||
      EXTENT.test(property),
  );

const hides = (rule: CssRule): boolean =>
  rule.declarations.some(({ property, value }) => property === "display" && value === "none");

/** The stylesheet with the rules it holds under a condition kept, for good, or left out. */
const settled = (sheet: Stylesheet, applies: (rule: CssRule) => boolean): Stylesheet => ({
  ...sheet,
  rules: sheet.rules.flatMap((rule): CssRule[] => {
    if (rule.conditions.length === 0) return [rule];
    if (!applies(rule)) return [];
    const opaque = rule.matcher?.parts.some((part) => part.compound.opaque) ?? true;
    return [{ ...rule, conditions: [], inlinable: !opaque }];
  }),
});

const PLACE: Readonly<Record<string, readonly [block: string, inline: string]>> = {
  "place-items": ["align-items", "justify-items"],
  "place-content": ["align-content", "justify-content"],
  "place-self": ["align-self", "justify-self"],
};

/** The declarations of an element, with the shorthands that place things written out. */
const viewOf = (style: unknown): Declarations =>
  new Map(
    [...readDeclarations(style)].flatMap(([property, value]) => {
      const names = PLACE[property];
      if (names === undefined) return [[property, value]];
      const [block = value, inline = block] = splitTop(value, /\s/);
      return [
        [property, value],
        [names[0], block],
        [names[1], inline],
      ];
    }),
  );

export interface Views {
  /** As inlined, before any media query. */
  readonly base: Declarations;
  readonly desktop: Declarations;
  readonly phone: Declarations;
  /** It shows, and some condition, such as a dark theme, hides it. */
  readonly swapped: boolean;
}

/** How every element of a message is styled, by the element. */
export const viewsOf = (
  styled: CompiledNode,
  sheet: Stylesheet,
  resolve: (sheet: Stylesheet) => CompiledNode,
): ReadonlyMap<CompiledElement, Views> => {
  const conditional = sheet.rules.filter((rule) => rule.conditions.length > 0);
  const read = (applies: (rule: CssRule) => boolean): readonly Declarations[] => {
    const list: Declarations[] = [];
    mapEmailPresentation([resolve(settled(sheet, applies))], (node, ordinal) => {
      if ("el" in (node as CompiledElement))
        list[ordinal] = viewOf((node as CompiledElement).style);
      return node;
    });
    return list;
  };
  const responsive = conditional.some(
    (rule) =>
      isLayoutRule(rule) &&
      rule.conditions.every((condition) => holdsAt(condition, DESKTOP) !== undefined),
  );
  const at = (width: number) =>
    responsive
      ? read((rule) => rule.conditions.every((condition) => holdsAt(condition, width) === true))
      : undefined;
  const desktop = at(DESKTOP);
  const phone = at(PHONE);
  const hidden = conditional.some(hides) ? read(hides) : undefined;
  const views = new Map<CompiledElement, Views>();
  mapEmailPresentation([styled], (node, ordinal) => {
    const element = node as CompiledElement;
    const base = viewOf(element.style);
    views.set(element, {
      base,
      desktop: desktop?.[ordinal] ?? base,
      phone: phone?.[ordinal] ?? base,
      swapped: base.get("display") !== "none" && hidden?.[ordinal]?.get("display") === "none",
    });
    return node;
  });
  return views;
};
