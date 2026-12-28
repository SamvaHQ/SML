/**
 * WebKit runs no listener in a frame that may not run scripts, the editor's own included, so the
 * frame may and this policy, the first thing its parser reads, keeps the message from having any:
 * no script element, no handler attribute, no `javascript:` URL and no frame that brings its own.
 */
const MESSAGE_POLICY =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'none'; object-src 'none'; frame-src 'none'\">";
/** Whatever may come before a document's content without leaving standards mode. */
const DOCTYPE = /^(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i;
/** A frame that may run scripts also honors a timed refresh, which would replace the message. */
const TIMED_REFRESH = /(<meta\b(?:"[^"]*"|'[^']*'|[^"'>])*?\bhttp-equiv\s*=\s*["']?\s*)refresh/gi;

/** The document as the frame's parser reads it: the message, unable to run or go anywhere. */
export const inertDocument = (html: string): string => {
  const still = html.replace(TIMED_REFRESH, "$1x-refresh");
  const doctype = DOCTYPE.exec(still)?.[0] ?? "";
  return `${doctype}${MESSAGE_POLICY}${still.slice(doctype.length)}`;
};
