import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  compareContracts,
  entryContract,
  inputTypes,
  readContracts,
  type ContractChange,
  type EntryContract,
} from "@samva/markup/compiler";

import { COMPILER } from "./build";
import {
  channelOf,
  legacyNamed,
  matches,
  misconfigured,
  misused,
  noTemplates,
  printed,
  problem,
  reported,
  unknownTemplate,
  type CommandInput,
  type ReportedFinding,
} from "./cli-findings";
import { hasErrors, type CompiledEntry } from "./compile";
import { isObject } from "./internal/guards";
import { UNSERVED } from "./local-assets";
import { loadProject } from "./project";

// `sml types` and `sml contract`: what a template asks of the code that sends it. Both answer only
// for templates that compile, so a file written from their output is never half a project.

interface Selection {
  readonly entries: readonly CompiledEntry[];
  /** What stops an answer: the project's own errors, a template that does not compile, a stray name. */
  readonly findings: readonly ReportedFinding[];
  /** Whether a name matched nothing, which is a mistake in the command rather than in a template. */
  readonly misnamed: boolean;
}

const select = async ({ root, names }: CommandInput): Promise<Selection> => {
  const { catalog, diagnostics } = await loadProject({ root, assetBase: UNSERVED });
  const compiled = [...catalog.templates, ...catalog.issues];
  const failures = catalog.failures.map((entry) => ({
    ...entry,
    channels: [channelOf(entry.entryPath)],
  }));
  const known = [...compiled, ...failures];
  const wanted = (entry: (typeof known)[number]): boolean =>
    names.length === 0 || names.some((name) => matches(name, entry));
  const missing = [
    ...(known.length === 0 && !hasErrors(diagnostics) ? [noTemplates()] : []),
    ...(misconfigured(diagnostics)
      ? []
      : names
          .filter(
            (name) =>
              !known.some((entry) => matches(name, entry)) &&
              legacyNamed(name, known, diagnostics) === undefined,
          )
          .map((name) => unknownTemplate(name, known))),
  ];
  return {
    entries: compiled.filter(wanted),
    findings: [
      ...[...diagnostics, ...failures.filter(wanted).flatMap((entry) => entry.diagnostics)]
        .filter(({ severity }) => severity === "error")
        .map((item) => reported(item)),
      ...missing,
    ],
    misnamed: missing.length > 0,
  };
};

export const types = async (input: CommandInput): Promise<number> => {
  const { entries, findings, misnamed } = await select(input);
  if (findings.length > 0) {
    input.io.err(findings.map(printed).join("\n"));
    return misnamed ? 2 : 1;
  }
  input.io.out(
    inputTypes(
      entries.map(({ id, entryPath, compiled }) => ({
        name: id,
        schema: compiled.schema,
        description: `What ${entryPath} reads.`,
      })),
    ).trimEnd(),
  );
  return 0;
};

/** The contracts of a file `sml contract --json` wrote, or why it holds none. */
const savedContracts = async (path: string): Promise<readonly EntryContract[] | string> => {
  const source = await readFile(path, "utf8").catch(() => undefined);
  if (source === undefined) return `There is no file at ${path}.`;
  let saved: unknown;
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- JSON.parse is the platform's JSON reader; its refusal becomes a finding.
  try {
    saved = JSON.parse(source);
  } catch {
    return `${path} is not JSON.`;
  }
  return (
    readContracts(isObject(saved) ? saved["contracts"] : saved) ??
    `${path} holds no contracts this version of @samva/vite reads.`
  );
};

const REVIEWS: Readonly<Record<ContractChange["review"], string>> = {
  validation: "What a send must hold",
  binding: "What fills each placeholder",
  registration: "What Meta approved",
};

const changesText = (changes: readonly ContractChange[]): string =>
  changes.length === 0
    ? "Nothing changed."
    : Object.entries(REVIEWS)
        .flatMap(([review, title]) => {
          const found = changes.filter((change) => change.review === review);
          return found.length === 0
            ? []
            : [
                title,
                ...found.map(
                  ({ breaking, entry, path, message }) =>
                    `  ${breaking ? "breaking" : "compatible"} ${entry}  ${path}\n    ${message}`,
                ),
              ];
        })
        .join("\n");

const contractText = ({ id, digests }: EntryContract): string =>
  [
    id,
    ...Object.entries(digests).map(([review, digest]) => `  ${review} ${digest.slice(0, 12)}`),
  ].join("\n");

export const contract = async (input: CommandInput): Promise<number> => {
  const { io, root, names, values } = input;
  const { json, against } = values;
  const { entries, findings, misnamed } = await select(input);
  const answer = (body: Readonly<Record<string, unknown>>, ok: boolean): void =>
    io.out(JSON.stringify({ ok, compiler: COMPILER, findings, ...body }, null, 2));
  if (findings.length > 0) {
    if (json === true) answer({ contracts: [] }, false);
    else io.err(findings.map(printed).join("\n"));
    return misnamed ? 2 : 1;
  }
  const contracts = await Promise.all(
    entries.flatMap(({ compiled, registration, locale, channels }) =>
      channels.map((channel) =>
        entryContract({ template: compiled, registration, locale, channel }),
      ),
    ),
  );
  if (against === undefined) {
    if (json === true) answer({ contracts }, true);
    else io.out(contracts.map(contractText).join("\n"));
    return 0;
  }
  const saved = await savedContracts(resolve(root, against));
  if (typeof saved === "string")
    return misused(
      { command: "contract", json, io },
      problem(
        "invalid-arguments",
        saved,
        "Name a file written with sml contract --json, from the version to compare with.",
      ),
    );
  const named = new Set(entries.map(({ id }) => id));
  const changes = compareContracts(
    names.length === 0 ? saved : saved.filter(({ id }) => named.has(id)),
    contracts,
  );
  const ok = changes.every(({ breaking }) => !breaking);
  if (json === true) answer({ changes }, ok);
  else io.out(changesText(changes));
  return ok ? 0 : 1;
};
