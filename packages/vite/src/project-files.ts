/** The project's optional settings, at its root. */
export const PROJECT_CONFIG = "sml.json";

/** A project's files by root-relative POSIX path: text as strings, imported assets as bytes. */
export type ProjectFiles = Readonly<Record<string, string | Uint8Array>>;
