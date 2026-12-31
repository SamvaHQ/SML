import { useEffect, useMemo, useState } from "react";

import type { ThemeFontToken } from "../host/types";
import { useEditorStore } from "../state/context";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import { NativeSelect, NativeSelectOption } from "../ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { Spinner } from "./color-field";
import { Check, ChevronRight } from "./editor-icons";
import { fixedStack } from "./selected-content";
import { fontFamilyName, matchFont } from "./theme-tokens";
import {
  fixedTypefaces,
  hasFace,
  specimenFonts,
  specimenStack,
  standIn,
  themeTypefaces,
  type Typeface,
} from "./typefaces";
import { cn, focusRing } from "./ui-classes";

// The typeface of a part, each choice set in its own face. A theme role follows the theme wherever
// it is used; a fixed one is written on this part alone, with what to show without it.

/** What a sample can say besides the part's own words. */
const SAMPLES = {
  long: "Unforgettable neighbourhood announcements & 1,234,567.89",
  scripts: "Žluťoučký · Ελληνικά · Русский · हिन्दी · 日本語 · العربية",
} as const;

const INHERITED = "inherited";

function Choice({
  face,
  sample,
  loaded,
  testId,
  disabled,
}: {
  readonly face: Typeface;
  readonly sample: string;
  readonly loaded: ReadonlySet<string>;
  readonly testId: string;
  readonly disabled: boolean;
}) {
  return (
    <ToggleGroupItem
      value={face.key}
      disabled={disabled}
      data-testid={`${testId}.${face.key}`}
      data-editor-control=""
      className="border-border aria-pressed:border-foreground/60 group/face h-auto w-full flex-col items-stretch gap-0.5 border px-2.5 py-2 text-left font-normal"
    >
      <span className="text-muted-foreground flex items-center justify-between gap-2 text-[11px]">
        <span className="truncate">{face.label}</span>
        <Check className="size-3 shrink-0 opacity-0 group-aria-pressed/face:opacity-100" />
      </span>
      <span
        dir="auto"
        aria-hidden="true"
        className="text-foreground line-clamp-2 text-base leading-6 break-words whitespace-normal"
        style={{ fontFamily: specimenStack(face.stack, loaded) }}
      >
        {sample}
      </span>
    </ToggleGroupItem>
  );
}

export function TypefaceField({
  fonts,
  classes,
  role,
  rendered,
  words,
  disabled,
  pending,
  onChoose,
}: {
  readonly fonts: ReadonlyArray<ThemeFontToken>;
  /** The classes the part itself has. */
  readonly classes: ReadonlyArray<string>;
  /** The theme role one of them names. */
  readonly role: string | undefined;
  /** The stack the part shows in, when the preview can tell. */
  readonly rendered: string | null;
  /** What the part says, which is the first sample. */
  readonly words: string;
  readonly disabled: boolean;
  readonly pending: boolean;
  /** Write a typeface's class on the part, or null to leave it to the text around. */
  readonly onChoose: (token: string | null) => void;
}) {
  const html = useEditorStore((state) => state.render?.html ?? "");
  const { css, families: loaded } = useMemo(() => specimenFonts(html), [html]);
  const fixed = classes.find((token) => fixedStack(token) !== undefined);
  const [sample, setSample] = useState<"own" | keyof typeof SAMPLES>("own");
  const text = sample === "own" ? words : SAMPLES[sample];
  const around = rendered === null ? undefined : matchFont(fonts, rendered);
  const own = fixed === undefined && role === undefined ? rendered : null;
  const theme: ReadonlyArray<Typeface> = [
    {
      key: INHERITED,
      label:
        own === null
          ? "Same as the text around it"
          : `Same as the text around it · ${fontFamilyName(around?.family ?? own)}`,
      family: "",
      stack: own ?? fonts.find(({ name }) => name === "sans")?.family ?? "inherit",
      token: null,
    },
    ...themeTypefaces(fonts),
  ];
  const pinned = fixedTypefaces(fonts, fixed);
  const current = fixed ?? (role === undefined ? INHERITED : `font-${role}`);
  const shown = [...theme, ...pinned].find(({ key }) => key === current);
  const stack = shown?.token == null ? (rendered ?? undefined) : shown.stack;
  const family = stack === undefined ? undefined : fontFamilyName(stack);
  const [missing, setMissing] = useState<string | null>(null);
  useEffect(() => {
    if (family === undefined || loaded.has(family.toLowerCase())) return;
    const frame = requestAnimationFrame(() =>
      setMissing(hasFace(family) === false ? family : null),
    );
    return () => cancelAnimationFrame(frame);
  }, [family, loaded]);
  const instead = stack === undefined ? undefined : standIn(stack);
  const choices = (label: string, faces: ReadonlyArray<Typeface>) => (
    <ToggleGroup
      aria-label={label}
      orientation="vertical"
      spacing={1.5}
      value={[current]}
      onValueChange={(values) => {
        const face = faces.find(({ key }) => key === values[0]);
        if (face !== undefined) onChoose(face.token);
      }}
      className="w-full flex-col items-stretch"
    >
      {faces.map((face) => (
        <Choice
          key={face.key}
          face={face}
          sample={text}
          loaded={loaded}
          testId="typeface"
          disabled={disabled}
        />
      ))}
    </ToggleGroup>
  );
  return (
    <div data-slot="editor-typeface-field" className="grid gap-2">
      {css !== "" && <style>{css}</style>}
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
          Typeface
          {pending && <Spinner />}
        </span>
        <NativeSelect
          size="sm"
          aria-label="Sample text"
          data-testid="typeface.sample"
          data-editor-control=""
          value={sample}
          onChange={(event) =>
            setSample(
              event.target.value === "long" || event.target.value === "scripts"
                ? event.target.value
                : "own",
            )
          }
        >
          <NativeSelectOption value="own">This text</NativeSelectOption>
          <NativeSelectOption value="long">Long words</NativeSelectOption>
          <NativeSelectOption value="scripts">Other scripts</NativeSelectOption>
        </NativeSelect>
      </div>
      {choices("Theme typefaces", theme)}
      <Collapsible defaultOpen={fixed !== undefined}>
        <CollapsibleTrigger
          data-testid="typeface.fixed"
          data-editor-control=""
          className={cn(
            "text-muted-foreground hover:text-foreground group/fixed flex w-full items-center gap-1.5 rounded py-1 text-left text-xs",
            focusRing,
          )}
        >
          <ChevronRight className="size-3 transition-transform group-data-[panel-open]/fixed:rotate-90" />
          Fixed typefaces
        </CollapsibleTrigger>
        <CollapsibleContent className="grid gap-2 pt-1">
          <p className="text-muted-foreground text-[11px]">
            Stays the same when the theme changes.
          </p>
          {choices("Fixed typefaces", pinned)}
        </CollapsibleContent>
      </Collapsible>
      {instead !== undefined && family !== undefined && (
        <p
          data-testid="typeface.fallback"
          className="text-muted-foreground text-[11px] text-pretty"
        >
          {missing === family && `${family} is not on this device, so the sample is not exact. `}
          Mail apps without {family} show {instead}.
        </p>
      )}
    </div>
  );
}
