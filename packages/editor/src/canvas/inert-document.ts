/**
 * WebKit runs no listener in a frame that may not run scripts, the editor's own included, so the
 * frame may and this policy, the first thing its parser reads, keeps the message from having any:
 * no script element, no handler attribute, no `javascript:` URL and no frame that brings its own.
 */
const MESSAGE_POLICY =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'none'; object-src 'none'; frame-src 'none'\">";
/**
 * The one thing that may stand before the policy, for the standards mode it selects: a doctype that
 * is itself all the way to its `>`. After anything else, a comment or a stray character included,
 * the parser may already be past the head, where a policy no longer counts.
 */
const DOCTYPE =
  /^[\t\n\f\r ]*<!doctype[\t\n\f\r ]+html(?:[\t\n\f\r ]+(?:public|system)(?:[\t\n\f\r ]+(?:"[^"<>]*"|'[^'<>]*')){1,2})?[\t\n\f\r ]*>/i;

const META = /<meta(?=[\t\n\f\r /])/gi;
/** One attribute as the HTML tokenizer reads it: its name, then its value in one of three forms. */
const ATTRIBUTE =
  /[\t\n\f\r /]*(=?[^\t\n\f\r />=]+|=)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >"'][^\t\n\f\r >]*))?)?/y;
/** Only a numeric reference can spell a letter of `refresh`. */
const NUMERIC_REFERENCE = /&#(?:x([\da-f]+)|(\d+));?/gi;

const decoded = (value: string): string =>
  value.replace(NUMERIC_REFERENCE, (_, hex: string | undefined, decimal: string | undefined) =>
    String.fromCharCode(hex === undefined ? Number(decimal) : Number.parseInt(hex, 16)),
  );

/** Whether the tag whose attributes start at `from` asks for a refresh. */
const refreshes = (html: string, from: number): boolean => {
  ATTRIBUTE.lastIndex = from;
  for (let found = ATTRIBUTE.exec(html); found !== null; found = ATTRIBUTE.exec(html)) {
    const [, name = "", double, single, bare] = found;
    if (name.toLowerCase() === "http-equiv")
      return (
        decoded(double ?? single ?? bare ?? "")
          .trim()
          .toLowerCase() === "refresh"
      );
  }
  return false;
};

/**
 * A frame that may run scripts also honors a timed refresh, which would replace the message. The
 * first of two attributes with one name counts, so a harmless one goes ahead of the message's. It
 * holds no quote, since what reads as a tag here can also be text inside an attribute.
 */
const withoutRefresh = (html: string): string =>
  html.replace(META, (tag, at: number) =>
    refreshes(html, at + tag.length) ? `${tag} http-equiv=x-refresh ` : tag,
  );

/** The document as the frame's parser reads it: the message, unable to run or go anywhere. */
export const inertDocument = (html: string): string => {
  const still = withoutRefresh(html);
  const doctype = DOCTYPE.exec(still)?.[0] ?? "";
  return `${doctype}${MESSAGE_POLICY}${still.slice(doctype.length)}`;
};
