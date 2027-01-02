import { Collapsible } from "@base-ui/react/collapsible";
import type { AsyncDesignsApi, DesignChoice, DesignDensity } from "@samva/editor/host";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { useShallow } from "zustand/react/shallow";

import type { DeviceMode } from "../canvas/device";
import { EmailFrame } from "../canvas/email-frame";
import { useEditorStore } from "../state/context";
import { DEVICE_WIDTH, type PreviewScheme } from "../state/store";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { Toggle } from "../ui/toggle";
import {
  ArrowLeft,
  ArrowsExpand,
  ArrowsToCenter,
  Check,
  ChevronDown,
  Image,
  Mobile,
  Monitor,
  Moon,
  Palette,
  Refresh,
  Sliders,
  Sun,
  Xmark,
} from "./editor-icons";
import { Segmented, Tip } from "./ui";
import { cn, fieldClass, focusRing } from "./ui-classes";
import { useExplore, type Explore, type Look } from "./use-explore";
import { usePreviewScheme } from "./use-preview-scheme";

/** How wide an email is drawn inside what holds it, and never larger than it is. */
const useFittedScale = (width: number) => {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const box = ref.current;
    if (box === null || typeof ResizeObserver === "undefined") return;
    const fit = () => setScale(Math.min(1, Math.max(0.2, box.clientWidth / width)));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [width]);
  return { ref, scale };
};

/** One side of the comparison, at the same width and appearance as the other. */
function Side({
  kind,
  name,
  html,
  device,
  scheme,
  enlarged,
  onEnlarge,
  children,
}: {
  readonly kind: "draft" | "alternative";
  readonly name: string;
  /** Null while there is nothing to show, which `children` explains. */
  readonly html: string | null;
  readonly device: DeviceMode;
  readonly scheme: PreviewScheme;
  readonly enlarged: boolean;
  /** Left out where it already has the width to itself. */
  readonly onEnlarge?: (() => void) | undefined;
  readonly children?: ReactNode | undefined;
}) {
  const width = DEVICE_WIDTH[device];
  const { ref, scale } = useFittedScale(width);
  const label = enlarged ? "Show both" : `Show ${name} on its own`;
  return (
    <section
      aria-label={kind === "draft" ? "Your draft" : `Alternative: ${name}`}
      data-testid={`explore.${kind}`}
      className="flex min-w-0 flex-1 flex-col"
    >
      <div className="mb-3 flex min-h-9 items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="text-muted-foreground m-0 font-mono text-[10.5px] font-medium tracking-[0.08em] uppercase">
            {kind === "draft" ? "Your draft" : "Alternative"}
          </p>
          <h3 className="m-0 truncate text-lg leading-6 font-semibold tracking-[-0.01em]">
            {name}
          </h3>
        </div>
        {onEnlarge !== undefined && (
          <Tip label={label}>
            <Button
              variant="outline"
              size="icon"
              aria-label={label}
              aria-pressed={enlarged}
              data-testid={`explore.enlarge.${kind}`}
              data-editor-control=""
              onClick={onEnlarge}
              className="shrink-0"
            >
              {enlarged ? <ArrowsToCenter /> : <ArrowsExpand />}
            </Button>
          </Tip>
        )}
      </div>
      <div ref={ref} className="min-w-0">
        {html === null ? (
          children
        ) : (
          <div
            className="mx-auto overflow-hidden rounded-sm shadow-[var(--shadow-sm)]"
            style={{ width: width * scale }}
          >
            <div style={{ width, zoom: scale }}>
              <EmailFrame
                html={html}
                width={width}
                forceColorScheme={scheme}
                title={kind === "draft" ? "Your draft" : name}
                testId={`explore.frame.${kind}`}
              />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

const PICTURE_WIDTH = 76;

/** A small picture of an alternative, once it has been drawn. */
function Picture({ look, scheme }: { readonly look: Look; readonly scheme: PreviewScheme }) {
  return (
    <span
      aria-hidden
      className="bg-surface-inset border-border-subtle pointer-events-none block h-14 w-full overflow-hidden rounded-md border"
    >
      {look.status === "shown" && (
        <span
          inert
          className="mx-auto block"
          style={{ width: DEVICE_WIDTH.desktop, zoom: PICTURE_WIDTH / DEVICE_WIDTH.desktop }}
        >
          <EmailFrame
            html={look.html}
            width={DEVICE_WIDTH.desktop}
            forceColorScheme={scheme}
            title=""
            testId="explore.picture"
          />
        </span>
      )}
    </span>
  );
}

function Alternatives({
  explore,
  scheme,
}: {
  readonly explore: Explore;
  readonly scheme: PreviewScheme;
}) {
  const { choices, chosen, choose, lookOf } = explore;
  return (
    <div role="radiogroup" aria-label="Alternative" className="grid grid-cols-3 gap-1.5">
      {choices.map((choice, at) => {
        const picked = choice === chosen;
        return (
          <button
            key={choice.id}
            type="button"
            role="radio"
            aria-checked={picked}
            tabIndex={picked ? 0 : -1}
            data-testid={`explore.choice.${choice.id}`}
            data-editor-control=""
            title={choice.summary}
            onClick={() => choose(choice.id)}
            onKeyDown={(event) => {
              const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
              if (step === undefined) return;
              event.preventDefault();
              const next = choices.at((at + step) % choices.length);
              if (next === undefined) return;
              choose(next.id);
              const shown =
                event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]');
              shown?.item(choices.indexOf(next)).focus();
            }}
            className={cn(
              "border-border bg-background hover:bg-muted/60 relative grid min-w-0 gap-1.5 rounded-lg border p-1 pb-1.5 text-center text-xs font-medium transition-colors",
              picked && "border-primary bg-muted ring-primary ring-1",
              focusRing,
            )}
          >
            <Picture look={lookOf(choice)} scheme={scheme} />
            <span className="truncate px-0.5">{choice.name}</span>
            {picked && (
              <span className="bg-primary text-primary-foreground absolute top-2 right-2 grid size-4 place-items-center rounded-full">
                <Check className="size-3" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Keep({
  label,
  testId,
  icon,
  checked,
  onChange,
}: {
  readonly label: string;
  readonly testId: string;
  readonly icon: ReactNode;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-10 items-center gap-2.5">
      <span aria-hidden className="text-muted-foreground flex [&_svg]:size-4">
        {icon}
      </span>
      <label htmlFor={id} className="min-w-0 flex-1 text-[13px] font-medium">
        {label}
      </label>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        data-testid={testId}
        data-editor-control=""
      />
    </div>
  );
}

/** Asking in words. Who does it and what it may cost stand there before anything can be pressed. */
function AskForDesign({
  refine,
  explore,
}: {
  readonly refine: NonNullable<AsyncDesignsApi["refine"]>;
  readonly explore: Explore;
}) {
  const [direction, setDirection] = useState("");
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const { asking, ask, cancel } = explore;
  const words = direction.trim();
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (words !== "" && !asking) ask(words);
      }}
    >
      <label htmlFor={id} className="text-[13px] font-medium">
        Something else in mind?
      </label>
      <textarea
        ref={field}
        id={id}
        rows={2}
        value={direction}
        readOnly={asking}
        aria-describedby={`${id}-who`}
        placeholder="A narrower picture beside the words"
        data-testid="explore.direction"
        onChange={(event) => setDirection(event.target.value)}
        className={cn(fieldClass, "field-sizing-content resize-none text-[13px] leading-5")}
      />
      <p
        id={`${id}-who`}
        data-testid="explore.refine-note"
        className="text-muted-foreground m-0 text-xs"
      >
        {`Made by ${refine.actor}.${refine.usage === undefined ? "" : ` ${refine.usage}`}`}
      </p>
      {asking ? (
        <div className="flex items-center justify-between gap-2">
          <span role="status" className="text-muted-foreground text-xs">
            Making designs…
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="explore.cancel"
            data-editor-control=""
            onClick={() => {
              // This button leaves with the request.
              field.current?.focus();
              cancel();
            }}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={words === ""}
          data-testid="explore.ask"
          data-editor-control=""
          className="justify-self-start"
        >
          Make designs
        </Button>
      )}
    </form>
  );
}

const DENSITIES: ReadonlyArray<{
  readonly value: DesignDensity | "asIs";
  readonly label: string;
  readonly testId: string;
}> = [
  { value: "asIs", label: "As is", testId: "explore.density.as-is" },
  { value: "airy", label: "Airy", testId: "explore.density.airy" },
  { value: "compact", label: "Compact", testId: "explore.density.compact" },
  { value: "bold", label: "Bold", testId: "explore.density.bold" },
];

/** What may change and how. Every control but the one for words shows its result at once. */
function DesignControls({
  explore,
  scheme,
  refine,
}: {
  readonly explore: Explore;
  readonly scheme: PreviewScheme;
  readonly refine: AsyncDesignsApi["refine"];
}) {
  const { settings, change, chosen } = explore;
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <p className="text-muted-foreground m-0 font-mono text-[10.5px] font-medium tracking-[0.08em] uppercase">
          Alternative
        </p>
        <Alternatives explore={explore} scheme={scheme} />
        {chosen !== undefined && chosen.changes.length > 0 && <Changes choice={chosen} />}
      </div>
      <div className="border-border border-y py-2">
        <Keep
          label="Keep colours and type"
          testId="explore.keep-style"
          icon={<Palette />}
          checked={settings.style}
          onChange={(style) => change({ style })}
        />
        <Keep
          label="Keep my artwork"
          testId="explore.keep-artwork"
          icon={<Image />}
          checked={settings.artwork}
          onChange={(artwork) => change({ artwork })}
        />
      </div>
      <Collapsible.Root>
        <Collapsible.Trigger
          data-testid="explore.fine-tune"
          data-editor-control=""
          render={
            <Button
              variant="ghost"
              size="sm"
              className="group/tune -ml-2 justify-start text-[13px]"
            />
          }
        >
          <ChevronDown className="transition-transform group-data-[panel-open]/tune:rotate-180 motion-reduce:transition-none" />
          Fine-tune layout
        </Collapsible.Trigger>
        <Collapsible.Panel className="grid gap-4 pt-2">
          <Segmented
            ariaLabel="Spacing"
            value={settings.density ?? "asIs"}
            options={DENSITIES}
            onChange={(density) => change({ density: density === "asIs" ? undefined : density })}
            className="w-full [&>*]:flex-1"
          />
          {refine !== undefined && <AskForDesign refine={refine} explore={explore} />}
        </Collapsible.Panel>
      </Collapsible.Root>
      <p className="text-muted-foreground m-0 text-xs">Your wording stays the same.</p>
    </div>
  );
}

function Changes({ choice }: { readonly choice: DesignChoice }) {
  return (
    <ul
      aria-label={`What ${choice.name} changes`}
      data-testid="explore.changes"
      className="text-muted-foreground m-0 grid list-none gap-0.5 p-0 text-xs leading-4.5"
    >
      {choice.changes.map((change) => (
        <li key={change}>{change}</li>
      ))}
    </ul>
  );
}

/** Why there is no alternative to look at, and what to do about it. */
function NoAlternative({ explore }: { readonly explore: Explore }) {
  const { list, look, chosen, refresh } = explore;
  const waiting = list.status === "looking" || (chosen !== undefined && look.status === "waiting");
  const reason =
    list.status === "failed" ? list.reason : look.status === "failed" ? look.reason : undefined;
  return (
    <div
      role={reason === undefined ? "status" : "alert"}
      data-testid="explore.none"
      className="border-border bg-background text-muted-foreground grid min-h-64 place-content-center justify-items-center gap-3 rounded-lg border border-dashed p-6 text-center text-sm text-balance"
    >
      {waiting
        ? list.status === "looking"
          ? "Looking for designs that fit…"
          : `Showing ${chosen?.name ?? "the design"}…`
        : (reason ??
          "No other design fits this message as it is. Let more of it change to see some.")}
      {!waiting && reason !== undefined && (
        <Button
          variant="outline"
          size="sm"
          data-testid="explore.retry"
          data-editor-control=""
          onClick={refresh}
        >
          Try again
        </Button>
      )}
    </div>
  );
}

/** The message changed underneath: nothing can be applied until the designs are for it as it is. */
function Outdated({ explore }: { readonly explore: Explore }) {
  const { stale, problem, refresh, applying } = explore;
  if (applying || (!stale && problem === null)) return null;
  return (
    <div
      role="alert"
      data-testid="explore.outdated"
      className="border-status-warning/35 bg-status-warning/10 flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2 text-[13px]"
    >
      <span className="min-w-0 flex-1">
        {stale ? "The message changed since these designs were made." : problem}
      </span>
      <Button
        variant="outline"
        size="sm"
        data-testid="explore.refresh"
        data-editor-control=""
        onClick={refresh}
        className="bg-background"
      >
        <Refresh />
        Refresh
      </Button>
    </div>
  );
}

/** Keep the keyboard inside, and give it back to what opened this. */
const useTakenFocus = () => {
  const first = useRef<HTMLButtonElement>(null);
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    first.current?.focus();
    return () => {
      requestAnimationFrame(() => {
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
      });
    };
  }, [opener]);
  return first;
};

function Explorer({ api }: { readonly api: AsyncDesignsApi }) {
  const { html, phone, paired, device } = useEditorStore(
    useShallow((state) => ({
      html: state.render?.html ?? null,
      phone: state.layoutMode === "phone",
      // Below this there is room beside the settings for one message, so the two take turns.
      paired: state.layoutMode === "wide" || state.layoutMode === "standard",
      device: state.previewDevice,
    })),
  );
  const { setExploring } = useEditorStore((state) => state.actions);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const explore = useExplore(api, !phone || settingsOpen);
  const { chosen, choices, choose, look, ready, applying, apply } = explore;
  const own = usePreviewScheme();
  // Looking at a design in the dark says nothing about how the editor shows the draft.
  const [scheme, setScheme] = useState<PreviewScheme>(own);
  const [width, setWidth] = useState<DeviceMode>(phone ? "mobile" : device);
  const [alone, setAlone] = useState<"draft" | "alternative" | null>(null);
  const [turn, setTurn] = useState<"draft" | "alternative">("alternative");
  const first = useTakenFocus();
  const settingsButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const close = () => setExploring(false);
  const leave = () => {
    if (phone && settingsOpen) {
      setSettingsOpen(false);
      requestAnimationFrame(() => settingsButton.current?.focus());
    } else if (alone === null) close();
    else setAlone(null);
  };
  useHotkeys("escape", leave, { enableOnFormTags: true });
  const only = paired ? alone : turn;
  const name = chosen?.name ?? "Another design";
  const shownHtml = look.status === "shown" ? look.html : null;
  const appliable = ready && only !== "draft";
  const toggle = (side: "draft" | "alternative") =>
    paired ? () => setAlone(alone === side ? null : side) : undefined;
  const dark = scheme === "dark";
  const controls = <DesignControls explore={explore} scheme={scheme} refine={api.refine} />;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-slot="editor-explore"
      data-testid="explore"
      data-paired={paired || undefined}
      className="bg-background absolute inset-0 z-40 flex flex-col"
    >
      <header className="border-border flex h-12 shrink-0 items-center gap-1.5 border-b px-2.5">
        <Button
          ref={first}
          variant="ghost"
          size={phone ? "icon" : "sm"}
          aria-label="Back to editor"
          data-testid="explore.back"
          data-editor-control=""
          onClick={close}
        >
          <ArrowLeft />
          {phone ? null : "Back to editor"}
        </Button>
        <h2 id={titleId} className="m-0 min-w-0 flex-1 truncate text-[15px] font-semibold">
          Explore designs
        </h2>
        {!phone && (
          <Segmented<DeviceMode>
            ariaLabel="Width"
            value={width}
            onChange={setWidth}
            size="sm"
            options={[
              {
                value: "desktop",
                title: "Desktop width",
                testId: "explore.width.desktop",
                label: <Monitor className="size-3.5" />,
              },
              {
                value: "mobile",
                title: "Phone width",
                testId: "explore.width.mobile",
                label: <Mobile className="size-3.5" />,
              },
            ]}
          />
        )}
        <Tip label={dark ? "Show in light mode" : "Show in dark mode"}>
          <Toggle
            size="sm"
            aria-label="Dark mode"
            pressed={dark}
            onPressedChange={(pressed) => setScheme(pressed ? "dark" : "light")}
            data-testid="explore.dark"
            data-editor-control=""
            className="text-muted-foreground aria-pressed:text-foreground px-1.5"
          >
            {dark ? <Moon /> : <Sun />}
          </Toggle>
        </Tip>
        {(!phone || turn === "alternative") && (
          <Button
            size={phone ? "default" : "sm"}
            disabled={!appliable}
            focusableWhenDisabled
            data-testid="explore.apply"
            data-editor-control=""
            onClick={() =>
              void apply().then((done) => {
                if (done) close();
              })
            }
            className="ml-1 max-w-56 min-w-0 data-disabled:opacity-50"
          >
            <Check />
            <span className="truncate">
              {applying ? "Applying…" : phone ? "Apply" : `Apply ${name}`}
            </span>
          </Button>
        )}
      </header>
      <Outdated explore={explore} />
      {!paired && (
        <div className="border-border shrink-0 border-b p-2">
          <Segmented<"draft" | "alternative">
            ariaLabel="Design on show"
            value={turn}
            onChange={setTurn}
            options={[
              { value: "draft", label: "Your draft", testId: "explore.turn.draft" },
              { value: "alternative", label: name, testId: "explore.turn.alternative" },
            ]}
            className="h-10 w-full [&>*]:flex-1 [&>*]:text-[13px]"
          />
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {!phone && (
          <aside
            aria-label="Design settings"
            className="border-border samva-editor-scroll w-70 shrink-0 overflow-y-auto border-r p-4"
          >
            {controls}
          </aside>
        )}
        {/* One scroller holds both, so the same part of each is beside the other. */}
        <div
          data-testid="explore.comparison"
          className="samva-editor-workspace samva-editor-scroll min-h-0 min-w-0 flex-1 overflow-y-auto p-4 pb-16"
        >
          <div className="mx-auto flex max-w-[80rem] items-start gap-7">
            {only !== "alternative" && (
              <Side
                kind="draft"
                name="As it is now"
                html={html}
                device={width}
                scheme={scheme}
                enlarged={alone === "draft"}
                onEnlarge={toggle("draft")}
              />
            )}
            {only !== "draft" && (
              <Side
                kind="alternative"
                name={name}
                html={shownHtml}
                device={width}
                scheme={scheme}
                enlarged={alone === "alternative"}
                onEnlarge={toggle("alternative")}
              >
                <NoAlternative explore={explore} />
              </Side>
            )}
          </div>
        </div>
      </div>
      {phone && (
        <>
          <section
            aria-label="Design settings"
            hidden={!settingsOpen}
            data-testid="explore.settings"
            className={cn(
              "border-border bg-background absolute inset-x-0 bottom-0 z-10 flex max-h-[80%] flex-col rounded-t-2xl border-t shadow-[var(--shadow-floating)]",
              !settingsOpen && "hidden",
            )}
          >
            <div className="border-border flex h-12 shrink-0 items-center border-b pr-2 pl-4">
              <h3 className="m-0 flex-1 text-sm font-semibold">Design settings</h3>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close"
                data-testid="explore.settings.close"
                data-editor-control=""
                onClick={leave}
              >
                <Xmark />
              </Button>
            </div>
            <div className="samva-editor-scroll min-h-0 flex-1 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {controls}
            </div>
          </section>
          <footer className="border-border bg-background flex min-h-14 shrink-0 items-center gap-2 border-t px-3 pb-[env(safe-area-inset-bottom)]">
            <Button
              ref={settingsButton}
              variant="outline"
              aria-expanded={settingsOpen}
              data-testid="explore.settings.open"
              data-editor-control=""
              onClick={() => setSettingsOpen(true)}
              className="flex-1"
            >
              <Sliders />
              Design settings
            </Button>
            <Button
              variant="ghost"
              disabled={choices.length < 2}
              data-testid="explore.another"
              data-editor-control=""
              onClick={() => {
                const at = choices.findIndex((choice) => choice === chosen);
                const next = choices[(at + 1) % choices.length];
                if (next === undefined) return;
                choose(next.id);
                setTurn("alternative");
              }}
              className="flex-1"
            >
              <Refresh />
              Try another
            </Button>
          </footer>
        </>
      )}
    </div>
  );
}

/** Other designs of the open message, over the editor, which stays as it was left underneath. */
export function ExploreDesigns() {
  const designs = useEditorStore((state) => state.designsCapability);
  return designs?.status === "ready" ? <Explorer api={designs.api} /> : null;
}
