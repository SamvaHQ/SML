import { watch } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import { assetUrl } from "@samva/markup/brand";
import type { AssetEntry } from "@samva/markup/brand";
import { TEMPLATE_NAME_PATTERN } from "@samva/markup/compiler";
import type { EmailDiagnostic } from "@samva/markup/diagnostics";

import { finding, hasErrors, renderChannelFixture, renderEmailFixtures } from "./compile";
import { digestOf, digestOfJson } from "./internal/edit-journal";
import { exportFolder, SAMVA_DIR, toPosix } from "./layout";
import { loadProject, projectRoot, type LoadedProject, type ProjectOptions } from "./load";
import { compileBase, restoreBase } from "./local-assets";

// A project is a folder of templates, in one of two profiles. In a TSX project
// every `.tsx` under the templates directory is a candidate entry, and the
// compiler decides which are templates: an entry it reports `no-template` for is
// an ordinary module that other templates import. Identity is what the
// definition declares, never its path. In an HTML project (`sml.json` says so)
// each directory is a message and each `email.html`, `whatsapp.html` or
// `sms.txt` in it is one channel, identified by its path or by a pin in
// `sml.json`. In both, nothing is evaluated and one id naming two templates is a
// reported error.

export * from "./compile";
export type { BrandResolution, BrandResolver, BrandWarning, ResolvedBrand } from "./brand";
export type { IdentifiedEntry } from "./html-profile";
export { loadProject, projectRoot, type LoadedProject, type ProjectOptions } from "./load";
export {
  editHistory,
  editProject,
  redoProjectEdit,
  undoProjectEdit,
  type EditedExample,
  type EditedTemplate,
  type EditHistory,
  type EditOptions,
  type EditWarning,
  type ExampleEdit,
  type FileEdit,
  type ProjectEdit,
  type ProjectEditResult,
  type SourceEdit,
  type StepOptions,
  type UncomparedEntry,
} from "./project-edit";
export type { InputRegression, SenderChange, SenderImpact, SenderWarning } from "./sender-impact";
export type { SenderRepair } from "./sender-repair";
export type { CaseEdit, InputCase } from "./input-cases";
export {
  compareExports,
  type CaptureComparison,
  type CaptureKind,
  type ClientCapture,
  type ExportComparison,
} from "./export-compare";
export {
  compareContent,
  exampleContent,
  type MessageChange,
  type MessageContent,
  type MessageImage,
  type MessageLink,
  type MessagePart,
} from "./message-diff";
export {
  DEFAULT_TEMPLATE_DIRS,
  discoverEntries,
  discoverHtmlEntries,
  discoverIssues,
  PROJECT_CONFIG,
  readProjectFiles,
  SAMVA_DIR,
  templateDirectories,
  type ProjectFiles,
} from "./layout";

/** Paths under these are the tool's own output, not project source. */
const IGNORED_WATCH = [SAMVA_DIR, ".git", "node_modules"];

/** A live project over a directory, reloaded when its source changes. */
export interface ProjectSession {
  readonly load: () => Promise<LoadedProject>;
  readonly current: () => LoadedProject | undefined;
  /** Called with the project-relative path of each changed file; `.samva/` and `node_modules` are ignored. */
  readonly subscribe: (listener: (path: string) => void) => () => void;
  readonly close: () => Promise<void>;
}

/**
 * The authoring loop: one watcher, one brand resolver, a catalog reloaded on
 * demand. Each `load` re-reads the project and recompiles every template, so a
 * partial that changed reaches every template that imports it.
 */
export const createProjectSession = (options: ProjectOptions = {}): ProjectSession => {
  const root = projectRoot(options);
  let latest: LoadedProject | undefined;
  const listeners = new Set<(path: string) => void>();
  const observer = watch(root, { recursive: true }, (_event, name) => {
    const changed = name === null ? "" : toPosix(name.toString());
    if (IGNORED_WATCH.some((ignored) => changed === ignored || changed.startsWith(`${ignored}/`)))
      return;
    if (changed.split("/").includes("node_modules")) return;
    for (const listener of listeners) listener(changed);
  });
  return {
    load: async () => {
      latest = await loadProject(options);
      return latest;
    },
    current: () => latest,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close: async () => {
      observer.close();
      listeners.clear();
    },
  };
};

export interface ExportedFixture {
  readonly fixture: string;
  readonly subject?: string | undefined;
  readonly preheader?: string | undefined;
  readonly html?: string | undefined;
  readonly text?: string | undefined;
  readonly sms?: string | undefined;
  readonly whatsapp?: string | undefined;
  /** SHA-256 of each file named above, so a later reader can tell it is still the one written. */
  readonly digests: Readonly<Record<string, string>>;
  /**
   * SHA-256 of the example's data. Two exports of one example say whether they were given the same
   * input without holding values no message shows.
   */
  readonly input: string;
}

export interface ProjectExportReceipt {
  readonly templates: readonly {
    readonly id: string;
    readonly entryPath: string;
    /** The revision of the files an HTML template was read from. */
    readonly revision?: string | undefined;
    readonly fixtures: readonly ExportedFixture[];
  }[];
  readonly assets: { readonly base: string; readonly assets: readonly AssetEntry[] };
  readonly diagnostics: readonly EmailDiagnostic[];
  /**
   * The entries an error kept from being written in full, so that a message missing here is not
   * read as one the project no longer has. Absent when an error is about the project as a whole.
   */
  readonly incomplete?: readonly string[] | undefined;
}

/**
 * Where an export serves its assets from when the caller names no origin.
 *
 * An export writes one page at `templates/<id>/<fixture>.html` and every asset
 * once at `assets/<content address>`, so the base a page resolves against is
 * the path from its own directory back to that one. A template id is one path
 * segment, so every page sits at the same depth and one base serves them all.
 */
export const DEFAULT_EXPORT_ASSET_BASE = "../../assets";

/**
 * The path an export writes, or `undefined` when a name would leave the root.
 * The compiler already refuses an id or a fixture key that is not one path
 * segment, so this is the guard rather than the contract: the same pattern,
 * plus a containment check, so a name that reaches `join` can never address a
 * file the export does not own.
 */
const exportPath = (out: string, ...segments: readonly string[]): string | undefined => {
  if (!segments.every((segment) => TEMPLATE_NAME_PATTERN.test(segment))) return undefined;
  const path = join(out, ...segments);
  const inside = relative(out, path);
  return inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)
    ? undefined
    : path;
};

const unsafeExportName = (kind: string, value: string): EmailDiagnostic =>
  finding(
    "unsafe-export-name",
    "error",
    `${kind} ${JSON.stringify(value)} is not one path segment, so an export cannot write a file for it. Use letters, digits, ".", "_" and "-", starting with a letter, digit or "_".`,
  );

/**
 * Render every template's fixtures to files beside the bytes of every asset they
 * reference, with the manifest that maps each address to its file. Email
 * fixtures write `<fixture>.html` and `<fixture>.txt`; a template's SMS and
 * WhatsApp channels write `<fixture>.sms.txt` and `<fixture>.whatsapp.json`.
 *
 * A relative `assetBase` is accepted, and the written page resolves its images
 * from the directory it sits in. Delivery keeps refusing relative references,
 * because an inbox has no directory to resolve one against, so an export
 * destined for sending names the https origin it will be served from instead.
 */
export const exportProject = async (
  input: ProjectOptions & { readonly out: string },
): Promise<ProjectExportReceipt> => {
  const out = resolve(input.out);
  const base = input.assetBase ?? DEFAULT_EXPORT_ASSET_BASE;
  const project = await loadProject({ ...input, assetBase: compileBase(base) });
  const { catalog } = project;
  const diagnostics: EmailDiagnostic[] = [
    ...project.diagnostics,
    ...catalog.failures.flatMap((failure) => failure.diagnostics),
    ...[...catalog.templates, ...catalog.issues].flatMap((entry) => entry.diagnostics),
  ];
  const templates: ProjectExportReceipt["templates"][number][] = [];
  const incomplete = catalog.failures.map((failure) => failure.entryPath);
  // oxlint-disable no-await-in-loop -- A few small writes per template; sequential keeps the receipt in catalog order.
  for (const entry of [...catalog.templates, ...catalog.issues]) {
    const found = diagnostics.length;
    const folder = exportFolder(entry.entryPath);
    const directory = exportPath(out, folder, entry.id);
    if (directory === undefined) {
      diagnostics.push(unsafeExportName("Template id", entry.id));
      incomplete.push(entry.entryPath);
      continue;
    }
    await mkdir(directory, { recursive: true });
    const rendered = entry.channels.includes("email") ? renderEmailFixtures(entry) : [];
    const exported: ExportedFixture[] = [];
    for (const fixture of Object.keys(entry.fixtures)) {
      const digests: Record<string, string> = {};
      const write = async (name: string, content: string): Promise<string | undefined> => {
        const path = exportPath(out, folder, entry.id, name);
        if (path === undefined) {
          diagnostics.push(unsafeExportName("Fixture name", fixture));
          return undefined;
        }
        await writeFile(path, content, "utf8");
        const written = toPosix(relative(out, path));
        digests[written] = digestOf(content);
        return written;
      };
      const email = rendered.find((result) => result.fixture === fixture);
      diagnostics.push(...(email?.diagnostics ?? []));
      const sms = entry.channels.includes("sms")
        ? renderChannelFixture(entry, "sms", fixture)
        : undefined;
      const whatsapp = entry.channels.includes("whatsapp")
        ? renderChannelFixture(entry, "whatsapp", fixture)
        : undefined;
      for (const result of [sms, whatsapp])
        if (result?.ok === false) diagnostics.push(...result.diagnostics);
      exported.push({
        fixture,
        ...(email?.rendered === undefined
          ? {}
          : {
              subject: email.rendered.subject,
              ...(email.rendered.preheader === undefined
                ? {}
                : { preheader: email.rendered.preheader }),
              html: await write(`${fixture}.html`, restoreBase(email.rendered.html, base)),
              text: await write(`${fixture}.txt`, email.rendered.text),
            }),
        ...(sms?.ok === true && sms.channel === "sms"
          ? { sms: await write(`${fixture}.sms.txt`, sms.text) }
          : {}),
        ...(whatsapp?.ok === true && whatsapp.channel === "whatsapp"
          ? {
              whatsapp: await write(
                `${fixture}.whatsapp.json`,
                restoreBase(JSON.stringify(whatsapp.message, null, 2), base),
              ),
            }
          : {}),
        digests,
        input: digestOfJson(entry.fixtures[fixture]),
      });
    }
    if (hasErrors([...entry.diagnostics, ...diagnostics.slice(found)]))
      incomplete.push(entry.entryPath);
    templates.push({
      id: entry.id,
      entryPath: entry.entryPath,
      ...(entry.trace === undefined ? {} : { revision: entry.trace.revision }),
      fixtures: exported,
    });
  }
  // oxlint-enable no-await-in-loop

  // The address is the file name, so the manifest is the whole mapping an
  // exported page needs: `<base>/<fileName>` is the URL the compiler wrote.
  const assetDirectory = join(out, "assets");
  if (catalog.assets.length > 0) await mkdir(assetDirectory, { recursive: true });
  await Promise.all(
    catalog.assets.map((asset) => {
      const bytes = project.files[asset.path];
      return bytes === undefined || typeof bytes === "string"
        ? Promise.resolve()
        : writeFile(join(assetDirectory, asset.fileName), bytes);
    }),
  );
  const receipt: ProjectExportReceipt = {
    templates,
    assets: { base, assets: catalog.assets },
    diagnostics,
    ...(hasErrors(project.diagnostics) ? {} : { incomplete }),
  };
  await mkdir(out, { recursive: true });
  await writeFile(
    join(out, "catalog.json"),
    `${JSON.stringify(
      {
        ...receipt,
        assets: {
          base,
          assets: catalog.assets.map((asset) => ({ ...asset, url: assetUrl(asset, base) })),
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  return receipt;
};
