import { assetUrl } from "@samva/markup/brand";
import { previewEmail, previewPage, type EmailElementSelection } from "@samva/markup/edit";
import type { TemplateTrace } from "@samva/markup/edit";
import type { RenderedWhatsApp } from "@samva/markup/render";

import { renderChannelFixture, type CompiledEntry, type TemplateChannel } from "./compile";
import type { CompiledProject } from "./compile";
import type { ProjectFiles } from "./layout";
import { restoreBase } from "./local-assets";
import { compareContent, exampleContent, nameImages, type MessageChange } from "./message-diff";

// What the local editor shows of one message: its renders with instance paths, the source behind
// an HTML one, and an earlier build of it beside the current one.

/**
 * One render of one declared fixture. `html` carries `data-samva-instance` on every element,
 * which is what an editor resolves a click through; a delivered message never has it.
 * `revision` is the document revision the render was taken at.
 */
export interface EditorEmailRender {
  readonly revision: string;
  readonly subject: string;
  readonly preheader?: string | undefined;
  readonly html: string;
  readonly text: string;
  readonly selections: ReadonlyArray<EmailElementSelection>;
}

/** One render of an SMS or WhatsApp channel for the viewed fixture. */
export type EditorChannelRender =
  | { readonly revision: string; readonly text: string }
  | ({ readonly revision: string } & RenderedWhatsApp);

/** The web page the same body renders as, stamped like the email. */
export interface EditorPageRender {
  readonly kind: "page";
  readonly revision: string;
  readonly html: string;
  readonly selections: ReadonlyArray<EmailElementSelection>;
}

/** The files behind an HTML message, and who else reads each of them. */
export interface EditorMessageSource {
  readonly template: string;
  readonly family?: string | undefined;
  readonly trace: TemplateTrace;
  readonly files: Readonly<Record<string, string>>;
  readonly readers: Readonly<Record<string, readonly string[]>>;
}

export type FileReaders = ReadonlyMap<string, readonly string[]>;

/** The ids of the compiled templates that read each file. */
export const readersOf = (project: Pick<CompiledProject, "templates">): FileReaders => {
  const readers = new Map<string, string[]>();
  for (const { id, trace } of project.templates)
    for (const file of trace?.files ?? []) readers.set(file, [...(readers.get(file) ?? []), id]);
  return readers;
};

export const messageSource = (
  { id, family, trace }: CompiledEntry,
  files: ProjectFiles,
  readers: FileReaders,
): EditorMessageSource | undefined =>
  trace === undefined
    ? undefined
    : {
        template: id,
        ...(family === undefined ? {} : { family }),
        trace,
        files: Object.fromEntries(
          trace.files.flatMap((path) => {
            const source = files[path];
            return typeof source === "string" ? [[path, source]] : [];
          }),
        ),
        readers: Object.fromEntries(trace.files.map((path) => [path, readers.get(path) ?? []])),
      };

const refusedAsNull = <Value>(render: () => Value): Value | null => {
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- Plain library boundary: the renderer signals a refused render by throwing, and the delivered pass already reported why.
  try {
    return render();
  } catch {
    return null;
  }
};

const previewOptions = (entry: CompiledEntry) => ({
  ...(entry.brandPlugin === undefined ? {} : { brandPlugin: entry.brandPlugin }),
  trace: entry.trace,
});

/** One preview render of the viewed fixture, or null when the renderer refuses it. */
export const previewRender = (
  entry: CompiledEntry,
  fixture: string,
  revision: string,
  assetBase: string | undefined,
): EditorEmailRender | null =>
  refusedAsNull(() => {
    const preview = previewEmail(entry.compiled, entry.fixtures[fixture], previewOptions(entry));
    return {
      revision,
      subject: preview.subject,
      ...(preview.preheader === undefined ? {} : { preheader: preview.preheader }),
      html: restoreBase(preview.html, assetBase),
      text: preview.text,
      selections: preview.selections,
    };
  });

export const pageRender = (
  entry: CompiledEntry,
  fixture: string,
  revision: string,
  assetBase: string | undefined,
): EditorPageRender | null =>
  refusedAsNull(() => {
    const page = previewPage(entry.compiled, entry.fixtures[fixture], previewOptions(entry));
    return {
      kind: "page",
      revision,
      html: restoreBase(page.html, assetBase),
      selections: page.selections,
    };
  });

/** What `renderChannelFixture` returned, at a revision and with its media served locally. */
export const channelRender = (
  result: ReturnType<typeof renderChannelFixture>,
  revision: string,
  assetBase: string | undefined,
): EditorChannelRender | null =>
  !result.ok
    ? null
    : result.channel === "sms"
      ? { revision, text: result.text }
      : {
          revision,
          ...(JSON.parse(
            restoreBase(JSON.stringify(result.message), assetBase),
          ) as RenderedWhatsApp),
        };

/** One earlier build of a document, kept while the server runs. */
export interface EarlierBuild {
  readonly revision: string;
  /** When it was first seen, as an ISO time. */
  readonly at: string;
  readonly entry: CompiledEntry;
}

export interface EditorComparison {
  readonly before: EditorEmailRender | EditorChannelRender | null;
  readonly changes: readonly MessageChange[];
}

/** An earlier build and the current one, both given the input the current one is shown with. */
export const compareBuilds = (
  earlier: EarlierBuild,
  current: CompiledEntry,
  channel: TemplateChannel,
  fixture: string,
  assetBase: string | undefined,
  compiledBase: string | undefined,
): EditorComparison => {
  const entry: CompiledEntry = {
    ...earlier.entry,
    fixtures: { [fixture]: current.fixtures[fixture] },
    fixtureDiagnostics: undefined,
  };
  const before =
    channel === "email"
      ? previewRender(entry, fixture, earlier.revision, assetBase)
      : channelRender(renderChannelFixture(entry, channel, fixture), earlier.revision, assetBase);
  const [left, right] = [
    exampleContent(entry, channel, fixture),
    exampleContent(current, channel, fixture),
  ];
  const images = [...entry.assets, ...current.assets].map((asset) => ({
    path: asset.path,
    url: assetUrl(asset, compiledBase ?? ""),
  }));
  return {
    before,
    changes:
      left === undefined || right === undefined
        ? []
        : nameImages(compareContent(left, right), images),
  };
};
