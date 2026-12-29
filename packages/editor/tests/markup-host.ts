import { contractVersion, type EditableEditorDocument } from "@samva/editor/host";
import type { AsyncEditableEditorHost } from "@samva/editor/host";
import { compileTemplate } from "@samva/markup/compiler";
import { render } from "@samva/markup/render";

/**
 * A controlled host for the SMS and WhatsApp lanes that does what a real host does: it holds the
 * authored file, compiles it, renders the first example from the compiled template, and answers each
 * save with the render of what was saved. Tests drive the editor against it instead of modelling
 * editor state a second time.
 */

export const SMS_TXT = `Hi {{ name }}, your code is {{ code }}.
`;

export const WHATSAPP_HTML = `<wa-template language="en_US" category="utility">
  <wa-header>Order {{ orderId }}</wa-header>
  <wa-body>Hi {{ name }}, your order shipped.</wa-body>
  <wa-url href="https://example.com/track">Track order</wa-url>
  <wa-reply>Stop</wa-reply>
</wa-template>
`;

type MarkupChannel = "sms" | "whatsapp";

/** An entry of a project, whose examples are files beside it. */
export interface HtmlEntryFiles {
  readonly file: string;
  readonly beside?: Readonly<Record<string, string>>;
}

const ENTRIES: Readonly<Record<MarkupChannel, HtmlEntryFiles>> = {
  sms: {
    file: "templates/code/sms.txt",
    beside: { "templates/code/examples/standard.json": `{ "name": "Ada", "code": "123456" }` },
  },
  whatsapp: {
    file: "templates/order/whatsapp.html",
    beside: { "templates/order/examples/standard.json": `{ "name": "Ada", "orderId": "NW-1" }` },
  },
};

const build = async (
  channel: MarkupChannel,
  source: string,
  revision: string,
  { file, beside }: HtmlEntryFiles,
) => {
  const compiled = await compileTemplate({
    files: { ...beside, [file]: source },
    entry: file,
    assetBase: "https://assets.example",
  });
  const fixtures = Object.keys(compiled.fixtures);
  const fixture = fixtures[0] ?? null;
  const input = fixture === null ? undefined : compiled.fixtures[fixture];
  const template = compiled.template;
  const rendered =
    template === undefined || fixture === null
      ? null
      : channel === "sms"
        ? { revision, text: render(template, input, { target: "sms" }).text }
        : { revision, ...render(template, input, { target: "whatsapp" }) };
  return {
    channel,
    preview: { status: "current" as const },
    fixtures,
    fixture,
    render: rendered,
    diagnostics: compiled.diagnostics,
  };
};

export interface MarkupEditor {
  readonly host: AsyncEditableEditorHost;
  /** The authored source of every save, in order. */
  readonly saves: string[];
}

export const markupEditor = (
  channel: MarkupChannel,
  initial?: string,
  entry: HtmlEntryFiles = ENTRIES[channel],
): MarkupEditor => {
  let source = initial ?? (channel === "sms" ? SMS_TXT : WHATSAPP_HTML);
  let counter = 1;
  let publish: ((change: never) => void) | null = null;
  const saves: string[] = [];
  const rev = () => `rev_${counter}`;
  const host: AsyncEditableEditorHost = {
    contractVersion,
    access: "editable",
    sourceAccess: "editable",
    document: {
      open: async (onChange) => {
        publish = onChange as (change: never) => void;
        const content = await build(channel, source, rev(), entry);
        const initialDocument = {
          id: `tpl_${channel}`,
          name: channel === "sms" ? "Verification code" : "Order update",
          rev: rev(),
          origin: { kind: "html", file: entry.file, authoredSource: source },
          access: { kind: "editable" },
          variables: [],
          metadata: {},
          ...content,
        } as EditableEditorDocument;
        return { initial: initialDocument, close: () => {} };
      },
    },
    writer: {
      save: async (update) => {
        if (update.kind !== "authoredSource") return { rev: rev() };
        source = update.authoredSource;
        counter += 1;
        saves.push(source);
        const content = await build(channel, source, rev(), entry);
        // oxlint-disable-next-line samva/no-unsafe-type-assertion -- The double stands in for the host's change stream, which the test feeds a partial change.
        publish?.({ rev: rev(), origin: "self", authoredSource: source, ...content } as never);
        return { rev: rev() };
      },
    },
  };
  return { host, saves };
};
