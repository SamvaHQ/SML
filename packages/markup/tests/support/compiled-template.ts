import { readFileSync } from "node:fs";

import type { CompiledTemplate } from "../../src/compiled-template";

// Compiled templates of an earlier release, each with the inputs it was checked with. Published
// templates stay in this form, so tests of the renderer read them as they were written; the files
// are never rewritten to make a change pass.

export interface FrozenTemplate {
  readonly template: CompiledTemplate;
  readonly inputs: Readonly<Record<string, unknown>>;
}

const read = (path: string): FrozenTemplate =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/${path}.golden`, import.meta.url), "utf8"),
  ) as FrozenTemplate;

/** A template of one renderer case. */
export const compiledTemplate = (name: string): FrozenTemplate =>
  read(`compiled-templates/${name}`);

/** A project of the rendered email baseline; together they use every built-in component. */
export const baselineTemplate = (name: string): FrozenTemplate =>
  read(`rendered-email-baseline/${name}.compiled`);

/** A project whose depth or partially drawn cells are pinned. */
export const regressionTemplate = (name: string): FrozenTemplate =>
  read(`compiled-email-regressions/${name}`);
