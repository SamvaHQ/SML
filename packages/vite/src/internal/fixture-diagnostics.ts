import type { EmailDiagnostic } from "@samva/markup/diagnostics";

import type { CompiledEntry } from "../compile";

/** Separate what is wrong with single fixtures from what is wrong with the template. */
export const byFixture = (
  diagnostics: readonly EmailDiagnostic[],
  fixtures: Readonly<Record<string, unknown>>,
): Pick<CompiledEntry, "diagnostics" | "fixtureDiagnostics"> => {
  const scoped = Object.keys(fixtures).flatMap((name) => {
    const own = diagnostics.filter((item) => item.fixtures?.includes(name) === true);
    return own.length === 0 ? [] : [[name, own] as const];
  });
  if (scoped.length === 0) return { diagnostics };
  const claimed = new Set(scoped.flatMap(([, own]) => own));
  return {
    diagnostics: diagnostics.filter((item) => !claimed.has(item)),
    fixtureDiagnostics: Object.fromEntries(scoped),
  };
};
