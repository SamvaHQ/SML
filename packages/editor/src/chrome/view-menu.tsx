import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { zoomInFrom, zoomOutFrom } from "../canvas/zoom";
import { useEditorStore } from "../state/context";
import { ZOOM_MAX, ZOOM_MIN } from "../state/store";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { earlierName } from "./compare-pane";
import {
  ChevronDown,
  Compare,
  Files,
  Frame,
  Minus,
  Mobile,
  Monitor,
  Moon,
  OpenExternal,
  PaintBrush,
  Plus,
  Refresh,
  Sun,
} from "./editor-icons";
import { usePreviewChrome } from "./preview-context";
import { useCompareFocus } from "./use-compare-focus";
import { useExamples, useSizeReadout } from "./use-preview-facts";
import { usePreviewScheme } from "./use-preview-scheme";

/** A choice between a few ways to show the message. */
function Choice<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: Value;
  readonly options: ReadonlyArray<{
    readonly value: Value;
    readonly label: string;
    readonly testId: string;
    readonly icon?: ReactNode | undefined;
  }>;
  readonly onChange: (value: Value) => void;
}) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{label}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={value}
        onValueChange={(next: string) => {
          const chosen = options.find((option) => option.value === next);
          if (chosen !== undefined) onChange(chosen.value);
        }}
      >
        {options.map((option) => (
          <DropdownMenuRadioItem
            key={option.value}
            value={option.value}
            data-testid={option.testId}
            data-editor-control=""
          >
            {option.icon}
            {option.label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  );
}

/** Put the message beside an earlier state of itself. */
function CompareItems() {
  const { earlier, comparing } = useEditorStore(
    useShallow((state) => ({
      earlier: state.earlierMessages,
      comparing: state.comparison?.revision ?? null,
    })),
  );
  const { compareWith } = useEditorStore((state) => state.actions);
  if (earlier.length === 0 && comparing === null) return null;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid="preview-bar.compare" data-editor-control="">
        <Compare />
        Compare with
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-56">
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
        {comparing !== null && (
          <DropdownMenuItem
            data-testid="preview-bar.compare.stop"
            data-editor-control=""
            onClick={() => compareWith(null)}
          >
            Stop comparing
          </DropdownMenuItem>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** Which input the message is shown with, where there is a choice. */
function ExampleItems() {
  const { examples, generated, shown, choose } = useExamples();
  if (examples.length + generated.length < 2) return null;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid="view-menu.example" data-editor-control="">
        <Files />
        Example
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-56">
        <DropdownMenuRadioGroup value={shown} onValueChange={(next: string) => choose(next)}>
          {[...examples, ...generated].map((one) => (
            <DropdownMenuRadioItem key={one.value} value={one.value} data-editor-control="">
              {one.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** The canvas's size on screen. A phone's fits it, and is pinched. */
function ZoomItems({ percent }: { readonly percent: number }) {
  const fit = useEditorStore((state) => state.canvasZoom === "fit");
  const { setCanvasZoom } = useEditorStore((state) => state.actions);
  const shown = Math.round(percent);
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel className="tabular-nums">{`Zoom ${shown}%`}</DropdownMenuLabel>
      <DropdownMenuCheckboxItem
        checked={fit}
        data-testid="canvas.zoom"
        data-editor-control=""
        onCheckedChange={(checked: boolean) => setCanvasZoom(checked ? "fit" : 100)}
      >
        Fit the space
      </DropdownMenuCheckboxItem>
      <DropdownMenuItem
        closeOnClick={false}
        disabled={shown >= ZOOM_MAX}
        data-testid="canvas.zoom-in"
        data-editor-control=""
        onClick={() => setCanvasZoom(zoomInFrom(percent))}
      >
        <Plus />
        Larger
      </DropdownMenuItem>
      <DropdownMenuItem
        closeOnClick={false}
        disabled={shown <= ZOOM_MIN}
        data-testid="canvas.zoom-out"
        data-editor-control=""
        onClick={() => setCanvasZoom(zoomOutFrom(percent))}
      >
        <Minus />
        Smaller
      </DropdownMenuItem>
      <DropdownMenuItem
        data-testid="canvas.zoom-value"
        data-editor-control=""
        onClick={() => setCanvasZoom(100)}
      >
        <Frame />
        Actual size
      </DropdownMenuItem>
    </DropdownMenuGroup>
  );
}

/** Nothing beside the message, and back. */
function FocusItem() {
  const { left, right, wide } = useEditorStore(
    useShallow((state) => ({
      left: !state.leftCollapsed,
      right: !state.rightCollapsed,
      wide: state.layoutMode === "wide",
    })),
  );
  const { toggleLeft, toggleRight } = useEditorStore((state) => state.actions);
  const alone = !left && !right;
  return (
    <DropdownMenuCheckboxItem
      checked={alone}
      closeOnClick
      data-testid="view-menu.focus"
      data-editor-control=""
      onCheckedChange={() => {
        if (alone ? wide : left) toggleLeft();
        if (alone || right) toggleRight();
      }}
    >
      Only the message
    </DropdownMenuCheckboxItem>
  );
}

/** How the message is shown, and never what it is: every row leaves the draft as it was. */
export function ViewItems({ percent }: { readonly percent?: number | undefined }) {
  const { device, target, pageAvailable, canRefresh, styling, writing } = useEditorStore(
    useShallow((state) => ({
      device: state.previewDevice,
      pageAvailable: state.pageAvailable,
      target: state.pageAvailable ? state.previewTarget : ("email" as const),
      styling: state.canvasMode === "design",
      writing: state.workspaceView === "write",
      canRefresh:
        state.doc !== null &&
        state.pendingAuthoredSource === null &&
        !state.metadataSaving &&
        !state.conflict &&
        !state.lifecycleBusy,
    })),
  );
  const scheme = usePreviewScheme();
  const { setPreviewDevice, setPreviewTarget, setPreviewScheme, refreshPreview, setCanvasMode } =
    useEditorStore((state) => state.actions);
  const { openInNewTab } = usePreviewChrome();
  const size = useSizeReadout();
  const desk = percent !== undefined;
  return (
    <>
      {pageAvailable && (
        <>
          <Choice
            label="Show as"
            value={target}
            onChange={setPreviewTarget}
            options={[
              { value: "email", label: "Email", testId: "preview-bar.target.email" },
              { value: "web", label: "Web page", testId: "preview-bar.target.web" },
            ]}
          />
          <DropdownMenuSeparator />
        </>
      )}
      <Choice
        label="Width"
        value={device}
        onChange={setPreviewDevice}
        options={[
          {
            value: "desktop",
            label: "Desktop",
            testId: "canvas.device.desktop",
            icon: <Monitor />,
          },
          { value: "mobile", label: "Phone", testId: "canvas.device.mobile", icon: <Mobile /> },
        ]}
      />
      <DropdownMenuSeparator />
      <Choice
        label="Appearance"
        value={scheme}
        onChange={setPreviewScheme}
        options={[
          { value: "light", label: "Light", testId: "preview-bar.light", icon: <Sun /> },
          { value: "dark", label: "Dark", testId: "preview-bar.dark", icon: <Moon /> },
        ]}
      />
      <DropdownMenuSeparator />
      {percent !== undefined && (
        <>
          <ZoomItems percent={percent} />
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuGroup>
        {desk && !writing && <FocusItem />}
        <ExampleItems />
        <CompareItems />
        {desk && target === "email" && !writing && (
          <DropdownMenuItem
            data-testid="preview-bar.design"
            data-editor-control=""
            onClick={() => setCanvasMode(styling ? "point" : "design")}
          >
            <PaintBrush />
            {styling ? "Hide the style toolbar" : "Show the style toolbar"}
          </DropdownMenuItem>
        )}
        {openInNewTab !== undefined && target === "email" && (
          <DropdownMenuItem
            data-testid="preview-bar.open"
            data-editor-control=""
            onClick={openInNewTab}
          >
            <OpenExternal />
            Open in a new tab
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          data-testid="preview-bar.refresh"
          data-editor-control=""
          disabled={!canRefresh}
          onClick={refreshPreview}
        >
          <Refresh />
          Refresh the preview
        </DropdownMenuItem>
      </DropdownMenuGroup>
      {target === "email" && (
        <p
          data-testid="preview-bar.size"
          className="text-muted-foreground m-0 px-1.5 pt-1 pb-1.5 text-xs tabular-nums"
        >
          {size.text}
        </p>
      )}
    </>
  );
}

/** The one menu for how the canvas shows the message. */
export function ViewMenu({ percent }: { readonly percent: number }) {
  const mobile = useEditorStore((state) => state.previewDevice === "mobile");
  const trigger = useCompareFocus();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            ref={trigger}
            variant="ghost"
            size="sm"
            data-testid="canvas-bar.view"
            data-editor-control=""
            className="shrink-0"
          />
        }
      >
        {mobile ? <Mobile /> : <Monitor />}
        View
        <ChevronDown className="text-muted-foreground size-3.5!" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <ViewItems percent={percent} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
