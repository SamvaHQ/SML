// Whether an issue shows the brand, without the Markdown parser. `./compiler` answers this for
// hosts, and the parser would add its libraries to that entry, one of which needs a DOM when it is
// bundled for a browser. `tests/shown-brand.test.ts` holds this scan to what `parseIssue` finds.

/**
 * Read left to right, so whichever construct opens first claims its text: the frontmatter, an
 * escaped character, a fence (in a quote or a list too, and to the end of the file when nothing
 * closes it), a code span within its paragraph, backticks that open nothing, and last a brand tag.
 */
const BRAND_OR_CODE = new RegExp(
  [
    /(?<![\s\S])\uFEFF?---[ \t]*[\r\n][\s\S]*?^---[ \t]*$/,
    /\\[\s\S]/,
    /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?<fence>`{3,}|~{3,})[^`\r\n]*$(?:[\s\S]*?^[ \t>]*\k<fence>[`~]*[ \t]*$|[\s\S]*)/,
    /(?<ticks>`+)(?!`)(?:(?!(?:\r\n|\n|\r)[ \t]*[\r\n])[\s\S])*?(?<!`)\k<ticks>(?!`)/,
    /`+/,
    /<(?<brand>BrandLogo|BrandFooter)(?=[\s/>])/,
  ]
    .map((part) => part.source)
    .join("|"),
  "gm",
);

/**
 * True when an issue has a `<BrandLogo>` or `<BrandFooter>` outside its code. An example that is
 * indented instead of fenced counts as shown, because telling it from a tag in a list needs the
 * parser. A caller that has the parser passes `issueShowsBrand` to `projectBrandSpecifier`.
 */
export const showsBrand = (source: string): boolean =>
  [...source.matchAll(BRAND_OR_CODE)].some((match) => match.groups?.brand !== undefined);
