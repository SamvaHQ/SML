import { useEffect, useRef, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import type { GeneratedCase, RenderTarget } from "../host/types";
import { cn } from "../lib/utils";
import { useEditorStore } from "../state/context";
import { DEVICE_WIDTH } from "../state/store";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "../ui/native-select";
import { Toggle } from "../ui/toggle";
import { earlierName } from "./compare-pane";
import { EditorCanvasModeSwitch } from "./design-controls";
import {
  Compare,
  Files,
  Mobile,
  Monitor,
  Moon,
  MoreHorizontal,
  OpenExternal,
  PaintBrush,
  Refresh,
  Sun,
} from "./editor-icons";
import { useEmailDifferences } from "./email-differences";
import { usePart, type PartProps } from "./part";
import { usePreviewChrome } from "./preview-context";
import { RailToggle } from "./rail-toggle";
import { Segmented, Tip } from "./ui";
import { railHeaderClass } from "./ui-classes";
import { usePreviewScheme } from "./use-preview-scheme";
import { VersionPicker } from "./version-picker";

/** A stable empty list, so a document with no fixtures never mints a fresh snapshot. */
const NO_FIXTURES: ReadonlyArray<string> = [];

/**
 * The generated inputs to offer. The one on show is always among them: the list is made again after
 * an edit, and what the author is looking at must not leave the picker while it is.
 */
// oxlint-disable-next-line react/only-export-components -- Whoever shows the picker asks whether it has a choice to offer.
export const useGeneratedCases = (): ReadonlyArray<GeneratedCase> => {
  const { listed, shown } = useEditorStore(
    useShallow((state) => ({ listed: state.generatedCases, shown: state.doc?.generated })),
  );
  return shown === undefined || listed.some(({ id }) => id === shown.id)
    ? listed
    : [shown, ...listed];
};

/** `of` is the example it came from, where there is more than one it could have. */
const caseName = ({ label, example, outcome }: GeneratedCase, of: boolean): string =>
  `${label}${of ? ` · ${example}` : ""}${outcome === "rendered" ? "" : outcome === "refused" ? " · not accepted" : " · fails"}`;

/**
 * Which input the preview shows: an example the author wrote, or one generated from an example.
 * Switching shows the same draft with other sample
 * data, so it changes what is on screen and never the template. Hidden when the host cannot
 * switch or there is one input to show. The email preview bar carries it; the message
 * channels show it in the toolbar, as an icon where the bar has no room for a name.
 */
export function FixtureSelect({
  testId,
  iconOnly = false,
  className,
}: {
  readonly testId: string;
  readonly iconOnly?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const { fixtures, fixture, busy, available } = useEditorStore(
    useShallow((state) => ({
      fixtures: state.doc?.fixtures ?? NO_FIXTURES,
      fixture: state.doc?.fixture ?? null,
      busy: state.fixtureBusy,
      available: state.fixtureCapability?.status === "ready",
    })),
  );
  const { viewFixture } = useEditorStore((state) => state.actions);
  const cases = useGeneratedCases();
  if (!available || fixture === null || fixtures.length + cases.length < 2) return null;
  const examples = fixtures.map((name) => (
    <NativeSelectOption key={name} value={name}>
      {name}
    </NativeSelectOption>
  ));
  return (
    <Tip label="The example the preview shows">
      {/* A select draws no ::after, so its wrapper carries the touch target. */}
      <span data-editor-control="" className={cn("relative inline-flex min-w-0", className)}>
        {iconOnly && (
          <Files className="text-muted-foreground pointer-events-none absolute inset-0 m-auto size-4" />
        )}
        <NativeSelect
          size="sm"
          aria-label="Example"
          data-slot="editor-fixture-select"
          data-testid={testId}
          value={fixture}
          disabled={busy}
          onChange={(event) => viewFixture(event.target.value)}
          className={
            iconOnly
              ? // The select is all there, value and list; only its words are not drawn.
                "size-7 [&_[data-slot=native-select-icon]]:hidden [&_select]:cursor-pointer [&_select]:border-transparent [&_select]:p-0 [&_select]:text-transparent"
              : "max-w-40 min-w-0 flex-1 [&_select]:text-xs [&_select]:font-medium"
          }
        >
          {cases.length === 0 ? (
            examples
          ) : (
            <>
              <NativeSelectOptGroup label="Authored">{examples}</NativeSelectOptGroup>
              <NativeSelectOptGroup label="Generated">
                {cases.map((item) => (
                  <NativeSelectOption key={item.id} value={item.id}>
                    {caseName(item, fixtures.length > 1)}
                  </NativeSelectOption>
                ))}
              </NativeSelectOptGroup>
            </>
          )}
        </NativeSelect>
      </span>
    </Tip>
  );
}

/**
 * The size of what the author is looking at. A host that knows the size of the email as sent
 * reports it; without one, the readout says it measures the preview, which can be larger.
 */
function useSizeReadout(): { readonly text: string; readonly help: string } {
  const { sizeKb, sizeSource, deviceWidth, rendered } = useEditorStore(
    useShallow((state) => ({
      sizeKb: state.sizeKb,
      sizeSource: state.sizeSource,
      deviceWidth: DEVICE_WIDTH[state.previewDevice],
      rendered: state.render !== null,
    })),
  );
  // Without a preview there is nothing to weigh; a 0 KB readout would read as an empty email.
  if (!rendered) return { text: `${deviceWidth} px`, help: "Width shown" };
  return sizeSource === "sent"
    ? {
        text: `${deviceWidth} px · ${sizeKb} KB`,
        help: "Width shown, and the size of the email as sent",
      }
    : {
        text: `${deviceWidth} px · ${sizeKb} KB preview`,
        help: "Width shown, and the size of this preview. The email as sent can be smaller.",
      };
}

/** Light or dark, as the reader's device asks for it. */
function AppearanceToggle() {
  const scheme = usePreviewScheme();
  const { setPreviewScheme } = useEditorStore((state) => state.actions);
  const dark = scheme === "dark";
  return (
    <Tip label={dark ? "Show in light mode" : "Show in dark mode"}>
      <Toggle
        size="sm"
        aria-label="Dark mode"
        pressed={dark}
        onPressedChange={(pressed) => setPreviewScheme(pressed ? "dark" : "light")}
        data-testid="preview-bar.dark"
        data-editor-control=""
        className="text-muted-foreground aria-pressed:text-foreground px-1.5"
      >
        {dark ? <Moon /> : <Sun />}
      </Toggle>
    </Tip>
  );
}

/** Pick an earlier state of the message to compare with, once there is one. */
function CompareMenu() {
  const { earlier, comparing } = useEditorStore(
    useShallow((state) => ({
      earlier: state.earlierMessages,
      comparing: state.comparison?.revision ?? null,
    })),
  );
  const { compareWith } = useEditorStore((state) => state.actions);
  const trigger = useRef<HTMLButtonElement>(null);
  const compared = useRef(comparing);
  useEffect(() => {
    // The comparison's own button leaves with it, so the keyboard comes back to where it began.
    const ended = compared.current !== null && comparing === null;
    compared.current = comparing;
    if (ended && document.activeElement === document.body) trigger.current?.focus();
  }, [comparing]);
  if (earlier.length === 0 && comparing === null) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            ref={trigger}
            variant="ghost"
            size="sm"
            data-testid="preview-bar.compare"
            data-editor-control=""
            data-active={comparing !== null || undefined}
            aria-label="Compare with an earlier message"
            className="text-muted-foreground data-active:bg-muted data-active:text-foreground shrink-0 gap-1.5 px-2"
          />
        }
      >
        <Compare />
        <span className="@max-[40rem]/preview-bar:hidden">Compare</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Compare with</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={comparing ?? ""}
            onValueChange={(revision: string) => compareWith(revision)}
          >
            {earlier.map((message, index) => (
              <DropdownMenuRadioItem
                key={message.revision}
                value={message.revision}
                closeOnClick
                data-testid={`preview-bar.compare.${index}`}
                data-editor-control=""
              >
                {earlierName(earlier, index)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {comparing !== null && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              data-testid="preview-bar.compare.stop"
              data-editor-control=""
              onClick={() => compareWith(null)}
            >
              Stop comparing
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The state an `EditorPreviewBar` exposes. */
export interface PreviewBarState extends Record<string, unknown> {
  /** A new preview is on its way: the host is working, an edit is unanswered, or a refresh. */
  readonly busy: boolean;
}

/**
 * The bar above the email canvas: which version and sample data the preview shows, at which
 * width, how large it is, and the controls to open or refresh it, on one row of 28px controls.
 * A thin line runs along its bottom while a new preview is on its way. Below 28rem of pane width
 * it folds the size readout and Open in a new tab into its menu; `viewMenu` adds menu rows (the
 * work pane's views, on a phone).
 */
export function EditorPreviewBar({
  viewMenu,
  ...props
}: PartProps<"div", PreviewBarState> & {
  /** Extra rows for the bar's menu, which then shows at every width. */
  readonly viewMenu?: ReactNode | undefined;
}) {
  const { device, target, pageAvailable, working, canRefresh, traced, canvasMode } = useEditorStore(
    useShallow((state) => ({
      // The inspector edits a traced message value by value, so its bar keeps to what is on show.
      traced: state.projectHistory !== null && state.doc?.message !== undefined,
      canvasMode: state.canvasMode,
      device: state.previewDevice,
      pageAvailable: state.pageAvailable,
      target: state.pageAvailable ? state.previewTarget : "email",
      working: state.fixtureBusy || state.pendingAuthoredSource !== null || state.previewRefreshing,
      canRefresh:
        state.doc !== null &&
        state.pendingAuthoredSource === null &&
        !state.metadataSaving &&
        !state.conflict &&
        !state.lifecycleBusy,
    })),
  );
  const { setPreviewDevice, setPreviewTarget, refreshPreview, openWorkTab, setCanvasMode } =
    useEditorStore((state) => state.actions);
  const { hostBusy, openInNewTab: emailOpenInNewTab } = usePreviewChrome();
  // Open, the size readout and the Design and Pin switches are about the delivered email.
  const onWeb = target === "web";
  const openInNewTab = onWeb ? undefined : emailOpenInNewTab;
  const differing = useEmailDifferences().length;
  const size = useSizeReadout();
  const busy = working || hostBusy;
  const refreshItem = (
    <DropdownMenuItem
      data-testid="preview-bar.refresh"
      data-editor-control=""
      disabled={!canRefresh}
      onClick={refreshPreview}
    >
      <Refresh />
      Refresh the preview
    </DropdownMenuItem>
  );

  return usePart<PreviewBarState>(
    "editor-preview-bar",
    { "data-testid": "preview-bar", ...props },
    {
      state: { busy },
      className: cn(railHeaderClass, "bg-background @container/preview-bar relative gap-1.5 px-2"),
      props: {
        children: (
          <>
            <RailToggle side="left" />
            <VersionPicker />
            <div
              data-slot="editor-preview-bar-center"
              className="flex min-w-0 flex-1 items-center justify-center gap-1.5"
            >
              {pageAvailable && (
                <span
                  data-slot="editor-preview-bar-target"
                  className="inline-flex @max-[28rem]/preview-bar:hidden"
                >
                  <Segmented<RenderTarget>
                    ariaLabel="Preview as"
                    value={target}
                    onChange={setPreviewTarget}
                    size="sm"
                    options={[
                      { value: "email", testId: "preview-bar.target.email", label: "Email" },
                      { value: "web", testId: "preview-bar.target.web", label: "Web" },
                    ]}
                  />
                </span>
              )}
              <Segmented
                ariaLabel="Preview width"
                value={device}
                onChange={setPreviewDevice}
                size="sm"
                options={[
                  {
                    value: "desktop",
                    title: "Desktop width",
                    testId: "canvas.device.desktop",
                    label: <Monitor className="size-3.5" />,
                  },
                  {
                    value: "mobile",
                    title: "Phone width",
                    testId: "canvas.device.mobile",
                    label: <Mobile className="size-3.5" />,
                  },
                ]}
              />
              <AppearanceToggle />
              <FixtureSelect testId="preview-bar.fixture" />
              {onWeb && differing > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  data-slot="editor-preview-bar-differences"
                  data-testid="preview-bar.differences"
                  data-editor-control=""
                  onClick={() => openWorkTab("checks")}
                  className="text-muted-foreground shrink-0 @max-[28rem]/preview-bar:hidden"
                >
                  {differing} differ in email
                </Button>
              )}
            </div>
            <CompareMenu />
            {!onWeb && !traced && <EditorCanvasModeSwitch />}
            {!onWeb && !traced && (
              <Tip label={size.help}>
                <span
                  tabIndex={0}
                  data-slot="editor-preview-bar-size"
                  data-testid="preview-bar.size"
                  className="text-muted-foreground focus-visible:ring-ring/50 shrink-0 rounded-md px-1.5 text-xs leading-7 tabular-nums outline-none focus-visible:ring-3 @max-[28rem]/preview-bar:hidden"
                >
                  {size.text}
                </span>
              </Tip>
            )}
            {openInNewTab !== undefined && (
              <span className="inline-flex @max-[28rem]/preview-bar:hidden">
                <Tip label="Open in a new tab">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Open in a new tab"
                    data-testid="preview-bar.open"
                    data-editor-control=""
                    onClick={openInNewTab}
                    className="text-muted-foreground"
                  >
                    <OpenExternal />
                  </Button>
                </Tip>
              </span>
            )}
            {!traced && (
              <Tip
                label={canRefresh ? "Refresh the preview" : "Refresh waits for your latest edit"}
              >
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Refresh the preview"
                  data-testid="preview-bar.refresh"
                  data-editor-control=""
                  disabled={!canRefresh}
                  onClick={refreshPreview}
                  className="text-muted-foreground"
                >
                  <Refresh />
                </Button>
              </Tip>
            )}
            {/* Display lives on a wrapper: the button recipe sets its own. */}
            <span
              className={cn(
                "inline-flex",
                viewMenu === undefined && !traced && "hidden @max-[28rem]/preview-bar:inline-flex",
              )}
            >
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="More preview options"
                      data-testid="preview-bar.more"
                      data-editor-control=""
                      className="text-muted-foreground"
                    />
                  }
                >
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  {pageAvailable && (
                    <>
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>Preview as</DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          value={target}
                          onValueChange={(value) => {
                            if (value === "email" || value === "web") setPreviewTarget(value);
                          }}
                        >
                          <DropdownMenuRadioItem value="email" data-editor-control="">
                            Email
                          </DropdownMenuRadioItem>
                          <DropdownMenuRadioItem value="web" data-editor-control="">
                            Web
                          </DropdownMenuRadioItem>
                        </DropdownMenuRadioGroup>
                        {onWeb && differing > 0 && (
                          <DropdownMenuItem
                            data-editor-control=""
                            onClick={() => openWorkTab("checks")}
                          >
                            {differing} differ in email
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuGroup>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  {!onWeb && (
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Preview</DropdownMenuLabel>
                      <div className="text-muted-foreground px-1.5 pb-1.5 text-xs tabular-nums">
                        {size.text}
                      </div>
                      {traced && (
                        <>
                          {refreshItem}
                          <DropdownMenuItem
                            data-testid="preview-bar.design"
                            data-editor-control=""
                            onClick={() =>
                              setCanvasMode(canvasMode === "design" ? "point" : "design")
                            }
                          >
                            <PaintBrush />
                            {canvasMode === "design"
                              ? "Hide the style toolbar"
                              : "Show the style toolbar"}
                          </DropdownMenuItem>
                        </>
                      )}
                      {openInNewTab !== undefined && (
                        <DropdownMenuItem data-editor-control="" onClick={openInNewTab}>
                          <OpenExternal />
                          Open in a new tab
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuGroup>
                  )}
                  {onWeb && traced && refreshItem}
                  {viewMenu !== undefined && (
                    <>
                      <DropdownMenuSeparator />
                      {viewMenu}
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
            <RailToggle side="right" />
            {busy && (
              <span
                role="progressbar"
                aria-label="Updating the preview"
                data-slot="editor-preview-bar-progress"
                data-testid="preview-bar.progress"
                className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 overflow-hidden"
              >
                <span className="samva-editor-progress bg-primary absolute inset-y-0 w-2/5" />
              </span>
            )}
          </>
        ),
      },
    },
  );
}

/**
 * One line under the preview bar when the preview on screen is not the latest draft: the last
 * preview that worked is kept, and the reason sits beside a way to the checks.
 */
export function PreviewNotice() {
  const { stale, fixtureError } = useEditorStore(
    useShallow((state) => ({
      stale:
        state.doc?.channel === "email" && state.doc.preview.status === "stale"
          ? state.doc.preview.reason
          : null,
      fixtureError: state.fixtureError,
    })),
  );
  const { showChecks } = usePreviewChrome();
  const message =
    stale !== null
      ? `Showing the last preview that worked. Your latest edit has a problem: ${stale}`
      : fixtureError;
  if (message === null) return null;
  return (
    <div
      role="status"
      data-slot="editor-preview-notice"
      data-testid={stale !== null ? "canvas.preview-stale" : "canvas.fixture-error"}
      className="border-status-warning/35 bg-status-warning/10 text-foreground flex min-h-9 shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs"
    >
      <span className="bg-status-warning size-1.5 shrink-0 rounded-full" />
      <span className="min-w-0 flex-1">{message}</span>
      {stale !== null && showChecks !== undefined && (
        <Button
          variant="outline"
          size="sm"
          onClick={showChecks}
          data-testid="canvas.preview-stale.checks"
          data-editor-control=""
          className="bg-background shrink-0"
        >
          Show checks
        </Button>
      )}
    </div>
  );
}
