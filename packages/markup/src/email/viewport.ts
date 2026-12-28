import { pixels } from "../html/declarations";

// The two widths a message is read at while it is compiled: a desktop's reading pane and a phone.

export const DESKTOP = 1024;
export const PHONE = 375;

/** Whether a media query on the width of the screen holds at one width; `undefined` for others. */
export const holdsAt = (condition: string, width: number): boolean | undefined => {
  if (!/^@media\b/i.test(condition)) return undefined;
  const query = condition
    .replace(/^@media\s*/i, "")
    .replace(/\b(?:only\s+)?(?:screen|all)\b(?:\s+and\b)?/gi, "");
  if (query.includes(",") || /\bnot\b|\bor\b/i.test(query)) return undefined;
  const tests = query.match(/\([^()]*\)/g) ?? [];
  let holds = true;
  for (const test of tests) {
    const match =
      /^\(\s*(?:(min|max)-width\s*:|width\s*(>=|<=|>|<))\s*([\d.]+(?:px|rem|em))\s*\)$/i.exec(test);
    const length = pixels(match?.[3]?.replace(/(?<!r)em$/i, "rem"));
    if (match === null || length === undefined) return undefined;
    const bound = match[1]?.toLowerCase() ?? match[2]!;
    holds &&=
      bound === "min" || bound === ">="
        ? width >= length
        : bound === "max" || bound === "<="
          ? width <= length
          : bound === ">"
            ? width > length
            : width < length;
  }
  return tests.length === 0 ? undefined : holds;
};
