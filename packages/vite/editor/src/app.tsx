import { toAsyncHost } from "@samva/editor/host/effect";
import {
  EditorGlyph,
  EditorMessageSwitch,
  EditorProvider,
  EditorShell,
  LockedAction,
  useEditorLeave,
  type EditorIconName,
} from "@samva/editor/shell";
import { useEffect, useMemo, useRef, useState } from "react";

import { chooseExample, createFileHost } from "./host";
import { useOpenMessage, type OpenMessage } from "./open-message";

type TemplateChannel = "email" | "sms" | "whatsapp";

interface TemplateEntry {
  readonly id: string;
  readonly name: string;
  readonly channel: TemplateChannel;
  readonly sourceKind: "tsx" | "html";
  /** The message this is one channel of, and its language, for an HTML project. */
  readonly family?: string | undefined;
  readonly locale?: string | undefined;
}

interface CatalogDiagnostic {
  readonly file: string;
  readonly severity: "info" | "warning" | "error";
  readonly code: string;
  readonly message: string;
}

interface CatalogPayload {
  readonly templates: ReadonlyArray<TemplateEntry>;
  readonly diagnostics: ReadonlyArray<CatalogDiagnostic>;
}

const apiUrl = (path: string): string => new URL(`api/${path}`, window.location.href).toString();

const fetchJson = async <A,>(path: string): Promise<A> => {
  const response = await fetch(apiUrl(path));
  if (!response.ok) {
    // oxlint-disable-next-line samva/no-try-catch-or-throw, samva/no-error-constructor -- browser transport boundary
    throw new Error(`${path} failed (${response.status})`);
  }
  return response.json() as Promise<A>;
};

const useDarkMode = (): readonly [dark: boolean, toggle: () => void] => {
  const [dark, setDark] = useState(
    () =>
      typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  return [dark, () => setDark((value) => !value)];
};

const ThemeIcon = ({ dark }: { readonly dark: boolean }) => (
  <EditorGlyph name={dark ? "sun" : "moon"} className="size-4" />
);

interface EditorAffordances {
  readonly publishingInstructions?:
    | {
        readonly reason: string;
        readonly cta: { readonly label: string; readonly href: string };
      }
    | undefined;
  readonly authenticatedLabel: string;
  readonly authenticatedTitle: string;
}

const DEFAULT_AFFORDANCES: EditorAffordances = {
  authenticatedLabel: "Authenticated",
  authenticatedTitle: "The host provides authenticated capabilities.",
};

/** A session on one file, and the example it has on screen. */
const openFile = (
  id: string,
  sourceKind: TemplateEntry["sourceKind"],
  channel: TemplateChannel,
) => {
  let shown: string | undefined;
  const onExample = (name: string): void => {
    shown = name;
  };
  return {
    host: toAsyncHost(createFileHost({ id, sourceKind, channel, onExample })),
    example: () => shown,
  };
};

/** Puts the browser's own navigation behind the question the editor's Back asks. */
function NavigationGuard({ guard }: { readonly guard: OpenMessage["guard"] }) {
  const leave = useEditorLeave();
  useEffect(() => guard(leave), [guard, leave]);
  return null;
}

function EditorView({
  template,
  siblings,
  authenticated,
  editorAffordances,
  guard,
  onOpen,
  onBack,
}: {
  template: TemplateEntry;
  /** Every channel and language of the same message, this one included. */
  siblings: ReadonlyArray<TemplateEntry>;
  authenticated: boolean;
  editorAffordances: EditorAffordances;
  guard: OpenMessage["guard"];
  onOpen: (id: string) => void;
  onBack: () => void;
}) {
  const publishingInstructions = editorAffordances.publishingInstructions;
  // The catalog hands out new entries as the project changes; the session is the document's.
  const { id, sourceKind, channel } = template;
  const { host, example } = useMemo(
    () => openFile(id, sourceKind, channel),
    [id, sourceKind, channel],
  );
  // The channels of a message share its examples, so the one on screen comes along.
  const openSibling = (next: string) => {
    const shown = example();
    void (shown === undefined ? Promise.resolve() : chooseExample(next, shown)).then(() =>
      onOpen(next),
    );
  };
  return (
    <EditorProvider key={`${template.id}:${template.channel}`} host={host}>
      <NavigationGuard guard={guard} />
      <div className="relative h-dvh">
        <EditorShell
          contributions={[
            ...(siblings.length > 1
              ? [
                  {
                    slot: "document.switcher" as const,
                    id: "message",
                    render: () => (
                      <EditorMessageSwitch variants={siblings} value={id} onSelect={openSibling} />
                    ),
                  },
                ]
              : []),
            // Test-send stays locked even with an API key: a send addresses a published template
            // by id, and a local file has none until it is published. The lock names that path
            // instead of faking the affordance.
            ...(authenticated && publishingInstructions !== undefined
              ? [
                  {
                    slot: "toolbar.actions" as const,
                    id: "send",
                    render: () => (
                      <LockedAction
                        label="Send"
                        title={`Send “${template.name}”`}
                        upsell={publishingInstructions}
                        testId="vite-editor.send"
                      />
                    ),
                  },
                ]
              : []),
          ]}
          onBack={onBack}
          renameEnabled={false}
        />
      </div>
    </EditorProvider>
  );
}

const CHANNEL_META: Readonly<
  Record<TemplateChannel, { readonly icon: EditorIconName; readonly label: string }>
> = {
  email: { icon: "envelope", label: "Email" },
  sms: { icon: "message", label: "SMS" },
  whatsapp: { icon: "chatBubble", label: "WhatsApp" },
};

/** Messages in the order the project lists them, each with its channels and languages. */
const families = (
  templates: ReadonlyArray<TemplateEntry>,
): ReadonlyArray<readonly [name: string, entries: ReadonlyArray<TemplateEntry>]> => {
  const groups = new Map<string, TemplateEntry[]>();
  for (const template of templates) {
    const key = template.family ?? template.id;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [template]);
    else group.push(template);
  }
  const rank = { email: 0, sms: 1, whatsapp: 2 } as const;
  return [...groups].map(([key, entries]) => [
    key,
    entries.toSorted(
      (left, right) =>
        rank[left.channel] - rank[right.channel] ||
        // The language the others fall back to comes first.
        (left.locale ?? "").localeCompare(right.locale ?? ""),
    ),
  ]);
};

function VariantButton({
  template,
  onOpen,
}: {
  readonly template: TemplateEntry;
  readonly onOpen: (id: string) => void;
}) {
  const meta = CHANNEL_META[template.channel];
  return (
    <button
      type="button"
      onClick={() => onOpen(template.id)}
      data-testid={`template-card.${template.id}`}
      aria-label={`${template.name}, ${meta.label}`}
      title={template.id}
      className="border-border hover:bg-muted focus-visible:ring-ring/50 text-foreground flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[13px] outline-none focus-visible:ring-3 pointer-coarse:min-h-11"
    >
      <EditorGlyph name={meta.icon} className="text-muted-foreground size-3.5" />
      {meta.label}
      {template.locale === undefined ? null : (
        <span className="text-muted-foreground text-xs">{template.locale}</span>
      )}
    </button>
  );
}

function Picker({
  catalog,
  authenticated,
  editorAffordances,
  dark,
  onOpen,
  onToggleTheme,
}: {
  catalog: CatalogPayload;
  authenticated: boolean;
  editorAffordances: EditorAffordances;
  dark: boolean;
  onOpen: (id: string) => void;
  onToggleTheme: () => void;
}) {
  const themeLabel = dark ? "Light editor" : "Dark editor";
  return (
    <main className="bg-background h-dvh overflow-y-auto">
      <div className="mx-auto max-w-[720px] px-5 py-12 sm:py-16">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-foreground text-lg font-semibold">Templates</h1>
            <p className="text-muted-foreground mt-1 text-[13px]">
              Open one to see it and change it. Edits save to the files in your project.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {authenticated ? (
              <span
                className="bg-status-success/12 text-status-success rounded-full px-2.5 py-1 text-[11px] font-medium"
                title={editorAffordances.authenticatedTitle}
              >
                {editorAffordances.authenticatedLabel}
              </span>
            ) : null}
            <button
              type="button"
              title={themeLabel}
              aria-label={themeLabel}
              onClick={onToggleTheme}
              className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring/50 grid size-8 place-items-center rounded-lg outline-none focus-visible:ring-3 pointer-coarse:size-11"
            >
              <ThemeIcon dark={dark} />
            </button>
          </div>
        </div>

        {catalog.diagnostics.length > 0 ? (
          <section
            aria-label="Problems in this project"
            className="border-border mt-6 overflow-hidden rounded-xl border"
          >
            {catalog.diagnostics.map((item, index) => (
              <div
                key={`${item.file}:${item.code}:${index}`}
                className={
                  "px-4 py-3 text-[12px]" + (index > 0 ? " border-border-subtle border-t" : "")
                }
              >
                <p
                  className={
                    item.severity === "error" ? "text-status-error" : "text-status-warning"
                  }
                >
                  {item.file} · {item.code}
                </p>
                <p className="text-foreground mt-0.5">{item.message}</p>
              </div>
            ))}
          </section>
        ) : null}

        <ul className="divide-border-subtle border-border-subtle m-0 mt-8 list-none divide-y border-y p-0">
          {catalog.templates.length === 0 ? (
            <li className="text-muted-foreground py-10 text-center text-[13px]">
              No templates yet. Add{" "}
              <code className="text-foreground">templates/welcome/email.html</code> to an HTML
              project, or a <code className="text-foreground">.tsx</code> template.
            </li>
          ) : null}
          {families(catalog.templates).map(([key, entries]) => (
            <li
              key={key}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="min-w-0">
                <span className="text-foreground block truncate text-sm font-medium">
                  {entries[0]!.name}
                </span>
                <span className="text-muted-foreground block truncate font-mono text-[11px]">
                  {entries[0]!.family === undefined ? key : `templates/${key}`}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                {entries.map((template) => (
                  <VariantButton key={template.id} template={template} onOpen={onOpen} />
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}

export function App() {
  const [dark, toggleTheme] = useDarkMode();
  const [authenticated, setAuthenticated] = useState(false);
  const [editorAffordances, setEditorAffordances] = useState(DEFAULT_AFFORDANCES);
  const [catalog, setCatalog] = useState<CatalogPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { id: selectedId, open, unsaved, guard } = useOpenMessage();
  /** The open template after its file went, kept on screen for the edits it still holds. */
  const [kept, setKept] = useState<TemplateEntry | null>(null);
  const opened = useRef<TemplateEntry | null>(null);

  useEffect(() => {
    let live = true;
    const loadCatalog = () =>
      fetchJson<CatalogPayload>("templates").then((payload) => {
        if (live) {
          const entry = opened.current;
          const gone = !payload.templates.some((template) => template.id === entry?.id);
          setKept(gone && unsaved() ? entry : null);
          setCatalog(payload);
          setError(null);
        }
      });
    void Promise.all([
      fetchJson<{
        readonly authenticated: boolean;
        readonly editorAffordances?: EditorAffordances;
      }>("capabilities").then((caps) => {
        if (live) {
          setAuthenticated(Boolean(caps.authenticated));
          setEditorAffordances(caps.editorAffordances ?? DEFAULT_AFFORDANCES);
        }
      }),
      loadCatalog(),
    ]).catch((cause: unknown) => {
      if (live) setError(String(cause));
    });

    const events = new EventSource(apiUrl("catalog-events"));
    events.addEventListener("samva:catalog", () => {
      void loadCatalog().catch((cause: unknown) => {
        if (live) setError(String(cause));
      });
    });
    return () => {
      live = false;
      events.close();
    };
  }, [unsaved]);

  const selected =
    catalog?.templates.find((template) => template.id === selectedId) ??
    (kept?.id === selectedId ? kept : null);
  useEffect(() => {
    opened.current = selected;
  }, [selected]);

  // An open message stays through a dropped connection; its own controls say what they could not do.
  if (error !== null && selected === null) {
    return (
      <div className="text-status-error grid h-dvh place-items-center px-6 text-center text-[13px]">
        Couldn’t reach the Samva editor dev server: {error}
      </div>
    );
  }
  if (catalog === null) {
    return (
      <div className="text-muted-foreground grid h-dvh place-items-center text-[13px]">
        Loading templates…
      </div>
    );
  }
  if (selected !== null) {
    return (
      <EditorView
        template={selected}
        siblings={catalog.templates.filter((template) =>
          selected.family === undefined
            ? template.id === selected.id
            : template.family === selected.family,
        )}
        authenticated={authenticated}
        editorAffordances={editorAffordances}
        guard={guard}
        onOpen={open}
        onBack={() => open(null)}
      />
    );
  }
  return (
    <Picker
      catalog={catalog}
      authenticated={authenticated}
      editorAffordances={editorAffordances}
      dark={dark}
      onOpen={open}
      onToggleTheme={toggleTheme}
    />
  );
}
