/**
 * The naming contract for an example: a letter, a digit or `_` first, then those plus `.`, `_` and
 * `-`. The name is written into file paths (a local export writes one page at
 * `templates/<id>/<example>.html`), so it has to be a single plain path segment. Code that builds a
 * path from it imports this pattern instead of restating it.
 */
export const TEMPLATE_NAME_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

/**
 * The naming contract for a template id: lowercase kebab-case, the same rule as the CLI and API
 * slug, so the id a project's paths imply is the handle a caller sends by.
 */
export const TEMPLATE_ID_PATTERN = /^(?=.{1,100}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
