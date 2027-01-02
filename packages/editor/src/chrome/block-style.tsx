import {
  COLUMN_RATIOS,
  PHONE_STYLES_BELOW,
  planDesign,
  STYLE_LIMITS,
  type DesignOperation,
  type DesignScope,
  type DesignTarget,
  type PartSurface,
  type PhoneLayout,
  type ShownOn,
  type StyleChange,
} from "@samva/markup/edit";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  canvasElement,
  propertiesSetBy,
  stylesheetsOf,
  useRenderedStyle,
  type RenderedStyle,
} from "../canvas/rendered-style";
import { useEditorStore, useEditorStoreApi } from "../state/context";
import { useHeldText } from "../state/use-leaving";
import { Button } from "../ui/button";
import { ArrowLeft, ChevronDown, ChevronUp, Mobile, Monitor, Refresh, Undo } from "./editor-icons";
import { GroupLabel, Segmented, Tip } from "./ui";
import { cn } from "./ui-classes";
import { usePreviewScheme } from "./use-preview-scheme";
import type { OwnBlock, SectionEdits } from "./use-section-edits";

// What a block's author can set beyond its words: its room, its surface, how two columns share the
// page and where it shows. A value the block sets itself is told apart from one it takes from the
// theme or from what holds it, and each can be given back on its own.

/** A field with a number, which is every one a stepper changes. */
type Measure = keyof typeof STYLE_LIMITS;

const MEASURE_NAMES: Readonly<Record<Measure, string>> = {
  padding: "Padding",
  inset: "Side inset",
  above: "Space above",
  below: "Space below",
  radius: "Corners",
  border: "Border",
  fontSize: "Font size",
  lineHeight: "Line height",
};

/** The CSS a project can set on the same element, which a class then has to outrank. */
const MEASURE_CSS: Readonly<Record<Measure | "surface", RegExp>> = {
  padding: /^padding-(?:top|bottom|block)/,
  inset: /^padding-(?:left|right|inline)/,
  above: /^margin-(?:top|block-start)/,
  below: /^margin-(?:bottom|block-end)/,
  radius: /^border-.+-radius$/,
  border: /^border-(?:top|right|bottom|left)-(?:width|style)$/,
  fontSize: /^font-size$/,
  lineHeight: /^line-height$/,
  surface: /^(?:background-color|color)$/,
};

const renderedMeasure = (style: RenderedStyle | null, field: Measure): number | undefined =>
  style === null ? undefined : field === "fontSize" ? Math.round(style.fontSize) : style.box[field];

/** The next value a stepper stops at, on the grid its field keeps to. */
// oxlint-disable-next-line react/only-export-components -- The arithmetic of the stepper below, tested on its own.
export const stepped = (field: Measure, from: number, direction: 1 | -1): number => {
  const { min, max, step } = STYLE_LIMITS[field];
  const next =
    direction === 1 ? Math.floor(from / step) * step + step : Math.ceil(from / step) * step - step;
  return Math.min(max, Math.max(min, next));
};

/** How long a run of presses goes on before it is one change. */
const SETTLE_MS = 300;

function Stepper({
  field,
  own,
  inherited,
  waiting,
  disabled,
  onCommit,
}: {
  readonly field: Measure;
  /** What the block sets; undefined when it takes the value from elsewhere. */
  readonly own: number | undefined;
  readonly inherited: number;
  /** Another change is on its way, so this one is held until it has landed. */
  readonly waiting: boolean;
  readonly disabled: boolean;
  /** Whether it was made. */
  readonly onCommit: (value: number | null) => Promise<boolean>;
}) {
  const name = MEASURE_NAMES[field];
  const { min, max } = STYLE_LIMITS[field];
  const [pressed, setPressed] = useState<number | null>(null);
  const wanted = pressed !== null && pressed !== own ? pressed : null;
  const shown = wanted ?? own ?? inherited;
  /** What was asked for last, so one value is asked for once however long its preview takes. */
  const sent = useRef<number | null>(null);
  const commit = useRef<(value: number) => void>(() => {});
  useEffect(() => {
    commit.current = (value) => {
      if (sent.current === value) return;
      sent.current = value;
      void onCommit(value).then((made) => {
        sent.current = made ? value : null;
        if (!made) setPressed(null);
      });
    };
  });
  useEffect(() => {
    if (wanted === null) {
      sent.current = null;
      return;
    }
    if (waiting) return;
    const timer = setTimeout(() => commit.current(wanted), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [wanted, waiting]);
  useHeldText(wanted !== null, () => {
    if (wanted !== null) commit.current(wanted);
  });
  const unit = field === "lineHeight" ? "%" : "px";
  const press = (direction: 1 | -1) => setPressed(stepped(field, shown, direction));
  const explicit = wanted !== null || own !== undefined;
  return (
    <div
      role="group"
      aria-label={name}
      data-slot="editor-style-field"
      data-field={field}
      data-set={explicit || undefined}
      className="flex min-h-8 items-center gap-1"
    >
      <span className="min-w-0 flex-1 truncate text-[13px]">{name}</span>
      {own !== undefined && (
        <Tip label={`Reset ${name.toLowerCase()}`}>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Reset ${name.toLowerCase()}`}
            data-testid={`block-style.${field}.reset`}
            data-editor-control=""
            disabled={disabled || waiting}
            focusableWhenDisabled
            onClick={() => {
              setPressed(null);
              void onCommit(null);
            }}
            className="text-muted-foreground"
          >
            <Undo />
          </Button>
        </Tip>
      )}
      <Button
        variant="outline"
        size="icon"
        aria-label={`Decrease ${name.toLowerCase()}`}
        data-testid={`block-style.${field}.less`}
        data-editor-control=""
        disabled={disabled || shown <= min}
        focusableWhenDisabled
        onClick={() => press(-1)}
        className="data-disabled:opacity-40"
      >
        <ChevronDown />
      </Button>
      <output
        aria-live="polite"
        data-testid={`block-style.${field}`}
        title={explicit ? undefined : "From the theme or the block around it"}
        className={cn(
          "w-13 text-center font-mono text-xs tabular-nums",
          !explicit && "text-muted-foreground",
        )}
      >
        {shown}
        {unit}
      </output>
      <Button
        variant="outline"
        size="icon"
        aria-label={`Increase ${name.toLowerCase()}`}
        data-testid={`block-style.${field}.more`}
        data-editor-control=""
        disabled={disabled || shown >= max}
        focusableWhenDisabled
        onClick={() => press(1)}
        className="data-disabled:opacity-40"
      >
        <ChevronUp />
      </Button>
    </div>
  );
}

function Group({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="border-border-subtle grid gap-2.5 border-b py-3.5 last:border-b-0"
    >
      <GroupLabel>{title}</GroupLabel>
      {children}
    </section>
  );
}

const WIDE = "w-full [&>*]:flex-1";

/** Everything the block sets itself in one scope, given back. */
const cleared = (style: OwnBlock["section"]["style"][DesignScope]): StyleChange =>
  Object.fromEntries(Object.keys(style).map((field) => [field, null]));

/** What resetting a block gives back: its own styles at every width, and where it shows. */
const resetOf = ({ style, show }: OwnBlock["section"], target: DesignTarget): DesignOperation[] => [
  ...(["base", "phone"] as const).flatMap((scope): DesignOperation[] =>
    Object.keys(style[scope]).length === 0
      ? []
      : [{ op: "style", target, scope, set: cleared(style[scope]) }],
  ),
  ...(show === "both" ? [] : [{ op: "show", target, on: "both" } as const]),
];

/** Advanced styling of one block. */
export function BlockStyle({
  edits,
  block,
  onBack,
}: {
  readonly edits: SectionEdits;
  readonly block: OwnBlock;
  readonly onBack: () => void;
}) {
  const { section } = block;
  const store = useEditorStoreApi();
  const scheme = usePreviewScheme();
  const anchor = useRef<HTMLDivElement>(null);
  const rendered = useRenderedStyle(anchor, block.instancePath);
  const { setPreviewDevice } = useEditorStore((state) => state.actions);
  const [scope, setScope] = useState<DesignScope>(() =>
    store.getState().previewDevice === "mobile" ? "phone" : "base",
  );
  const [everyRow, setEveryRow] = useState(false);
  const target: DesignTarget = useMemo(
    () => (everyRow ? { ...section.target, rows: "all" } : section.target),
    [everyRow, section.target],
  );
  const { files, trace } = edits.message;
  /** Why this block takes no style at all, such as a part other messages share. */
  const refusal = useMemo(() => {
    const trial = planDesign({
      files,
      entry: trace.entry,
      operations: [
        { op: "style", target: { ...section.target, rows: "all" }, set: { padding: 4 } },
      ],
    });
    return trial.ok || trial.kind === "stale" ? null : trial.reason;
  }, [files, trace.entry, section.target]);

  const run = (operations: ReadonlyArray<DesignOperation>): Promise<boolean> =>
    edits.run(operations).then((result) => result?.ok === true);
  /** A class gives way to the project's own CSS, so where that sets the property it is marked. */
  const outranks = (field: Measure | "surface"): boolean => {
    const element =
      anchor.current === null ? null : canvasElement(anchor.current, block.instancePath);
    return (
      element !== null &&
      [...propertiesSetBy(stylesheetsOf(files), element, scheme)].some((property) =>
        MEASURE_CSS[field].test(property),
      )
    );
  };
  const style = (field: Measure | "surface", set: StyleChange, at: DesignScope = scope) =>
    run([
      { op: "style", target, scope: at, set, ...(outranks(field) ? { force: true as const } : {}) },
    ]);

  const locked = edits.blocked !== null && !edits.busy;
  const repeats = section.repeats === true && !everyRow;
  const disabled = repeats || refusal !== null;
  const waiting = edits.busy || edits.blocked !== null;
  const { base, phone } = section.style;
  const stepper = (field: Measure, at: DesignScope) => (
    <Stepper
      key={`${at}.${field}`}
      field={field}
      own={section.style[at][field]}
      inherited={
        (at === "phone" ? base[field] : undefined) ?? renderedMeasure(rendered, field) ?? 0
      }
      waiting={waiting}
      disabled={disabled}
      onCommit={(value) => style(field, { [field]: value }, at)}
    />
  );
  const reset = resetOf(section, target);
  const worded = block.role !== "artwork" && block.role !== "divider";
  const choose = (operations: ReadonlyArray<DesignOperation>) => {
    if (!disabled && !waiting) void run(operations);
  };

  return (
    <div ref={anchor} data-slot="editor-block-style" data-testid="block-style">
      <div className="flex min-h-12 items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          data-testid="block-style.back"
          data-panel-start=""
          data-editor-control=""
          onClick={onBack}
          className="-ml-2 min-w-0"
        >
          <ArrowLeft />
          <span className="truncate">{block.kind}</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          data-testid="block-style.reset"
          data-editor-control=""
          disabled={disabled || waiting || reset.length === 0}
          focusableWhenDisabled
          onClick={() => void run(reset)}
          className="-mr-2 data-disabled:opacity-40"
        >
          <Refresh />
          Reset
        </Button>
      </div>
      {locked && (
        <p role="status" className="text-muted-foreground pb-3 text-xs">
          {edits.blocked}
        </p>
      )}
      {refusal !== null ? (
        <p data-testid="block-style.refusal" className="text-muted-foreground pb-3 text-xs">
          {refusal}
        </p>
      ) : (
        repeats && (
          <div
            data-testid="block-style.repeats"
            className="border-border bg-muted/50 mb-1 grid gap-2 rounded-lg border p-3 text-xs"
          >
            <p>This shows once for each item of a list, so a change here shows in every row.</p>
            <Button
              variant="outline"
              size="sm"
              data-testid="block-style.every-row"
              data-editor-control=""
              onClick={() => setEveryRow(true)}
              className="bg-background justify-self-start"
            >
              Change every row
            </Button>
          </div>
        )
      )}
      <fieldset disabled={disabled} className={cn("min-w-0", disabled && "opacity-50")}>
        {section.columns !== undefined && (
          <>
            <Group title="Column width">
              <Segmented
                ariaLabel="Column width"
                testId="block-style.ratio"
                className={WIDE}
                value={String(section.columns.ratio)}
                onChange={(ratio) => choose([{ op: "arrange", target, ratio: Number(ratio) }])}
                options={COLUMN_RATIOS.map((ratio) => ({
                  value: String(ratio),
                  label: ratio === 50 ? "Equal" : `${ratio} / ${100 - ratio}`,
                }))}
              />
            </Group>
            <Group title="Phone layout">
              <Segmented<PhoneLayout>
                ariaLabel="Phone layout"
                testId="block-style.phone-layout"
                className={WIDE}
                value={section.columns.phone}
                onChange={(layout) => choose([{ op: "arrange", target, phone: layout }])}
                options={[
                  { value: "stack", label: "Stack" },
                  { value: "reverse", label: "Reverse" },
                  { value: "side", label: "Side by side" },
                ]}
              />
            </Group>
          </>
        )}
        <Group title="Spacing & size">
          <Segmented<DesignScope>
            ariaLabel="Width these settings are for"
            testId="block-style.scope"
            className={WIDE}
            value={scope}
            onChange={(next) => {
              setScope(next);
              // What is set shows where it applies. A phone keeps showing the message as a phone does.
              if (store.getState().layoutMode !== "phone")
                setPreviewDevice(next === "phone" ? "mobile" : "desktop");
            }}
            options={[
              {
                value: "base",
                testId: "block-style.scope.base",
                label: (
                  <>
                    <Monitor className="size-3.5" /> Base
                  </>
                ),
              },
              {
                value: "phone",
                testId: "block-style.scope.phone",
                label: (
                  <>
                    <Mobile className="size-3.5" /> Phone
                  </>
                ),
              },
            ]}
          />
          {scope === "phone" ? (
            <>
              <p className="text-muted-foreground text-xs">
                Overrides apply below {PHONE_STYLES_BELOW} px.
              </p>
              {stepper("padding", "phone")}
              {stepper("inset", "phone")}
              {stepper("above", "phone")}
              {worded && stepper("fontSize", "phone")}
              <Button
                variant="outline"
                data-testid="block-style.use-base"
                data-editor-control=""
                disabled={waiting || Object.keys(phone).length === 0}
                focusableWhenDisabled
                onClick={() =>
                  void run([{ op: "style", target, scope: "phone", set: cleared(phone) }])
                }
                className="w-full data-disabled:opacity-50"
              >
                <Undo />
                Use base settings
              </Button>
            </>
          ) : (
            <>
              {stepper("padding", "base")}
              {stepper("inset", "base")}
              {stepper("above", "base")}
              {stepper("below", "base")}
              {worded && stepper("lineHeight", "base")}
            </>
          )}
        </Group>
        <Group title="Block surface">
          <Segmented<PartSurface | "none">
            ariaLabel="Block surface"
            testId="block-style.surface"
            className={WIDE}
            value={base.surface ?? "none"}
            onChange={(surface) => {
              if (!disabled && !waiting)
                void style("surface", { surface: surface === "none" ? null : surface }, "base");
            }}
            options={[
              { value: "none", label: "None", testId: "block-style.surface.none" },
              { value: "tint", label: "Tint", testId: "block-style.surface.tint" },
              { value: "solid", label: "Solid", testId: "block-style.surface.solid" },
            ]}
          />
          {stepper("border", "base")}
          {stepper("radius", "base")}
        </Group>
        <Group title="Show on">
          <Segmented<ShownOn>
            ariaLabel="Show on"
            testId="block-style.show"
            className={WIDE}
            value={section.show}
            onChange={(on) => choose([{ op: "show", target, on }])}
            options={[
              { value: "both", label: "Both", testId: "block-style.show.both" },
              { value: "desktop", label: "Desktop", testId: "block-style.show.desktop" },
              { value: "phone", label: "Phone", testId: "block-style.show.phone" },
            ]}
          />
          <p className="text-muted-foreground text-xs">
            Hidden blocks are marked while editing. Check the recipient preview to see the result.
          </p>
        </Group>
      </fieldset>
    </div>
  );
}
