import { generate, parse } from "css-tree";

import type { CompiledStyle } from "../compiled-template";

/** The property as a style object spells it: `padding-left` is `paddingLeft`. */
const camel = (property: string): string =>
  property.startsWith("--")
    ? property
    : property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** Read a `style` attribute as declarations. */
export const readInlineStyle = (
  css: string,
  refuse: (message: string) => void,
): CompiledStyle | undefined => {
  let failed = false;
  const list = parse(css, {
    context: "declarationList",
    parseValue: false,
    parseCustomProperty: false,
    onParseError: (error) => {
      failed = true;
      refuse(`This style is not a list of declarations: ${error.message}.`);
    },
  });
  if (failed || list.type !== "DeclarationList") return undefined;
  const entries = [...list.children].flatMap((node): (readonly [string, string])[] =>
    node.type === "Declaration"
      ? [
          [
            camel(node.property.startsWith("--") ? node.property : node.property.toLowerCase()),
            `${generate(node.value).trim()}${node.important === false ? "" : " !important"}`,
          ],
        ]
      : [],
  );
  return entries.length === 0 ? undefined : entries;
};
