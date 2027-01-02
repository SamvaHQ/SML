import type { SavedSection } from "@samva/editor/host";
import type { SectionInput, SectionValue, SourceRange } from "@samva/markup/edit";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { refusalText } from "../state/project";
import { Button, buttonVariants } from "../ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { NativeSelect, NativeSelectOption } from "../ui/native-select";
import { Bookmark, ChevronRight, Plus, Trash } from "./editor-icons";
import { humanizeName } from "./element-role";
import { fieldPaths, listPaths } from "./message-parts";
import { Tip } from "./ui";
import { cn, revealOnRowHover } from "./ui-classes";
import { usePlaceForPart, type SectionEdits } from "./use-section-edits";

// Sections kept for other messages. What goes in is a copy: it changes on its own from then on, and
// the section it came from stays as it was saved.

/** Give a section a name and keep it. */
export function SaveSectionDialog({
  section,
  name: suggested,
  open,
  onOpenChange,
}: {
  readonly section: SourceRange;
  readonly name: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="save-section">
        {open && (
          <SaveSectionForm
            section={section}
            suggested={suggested}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SaveSectionForm({
  section,
  suggested,
  onDone,
}: {
  readonly section: SourceRange;
  readonly suggested: string;
  readonly onDone: () => void;
}) {
  const id = useId();
  const { saveSection } = useEditorStore((state) => state.actions);
  const [name, setName] = useState(suggested);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setProblem(null);
    void saveSection(section, name.trim()).then((result) => {
      setSaving(false);
      if (result.ok) onDone();
      else setProblem(result.reason);
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Save this block</DialogTitle>
        <DialogDescription>
          Add a copy of it to any message. Each copy is edited on its own, and plain text can take
          on that message’s styling.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <label htmlFor={id} className="text-xs font-medium">
          Name
        </label>
        <Input
          id={id}
          value={name}
          autoFocus
          maxLength={80}
          data-testid="save-section.name"
          aria-invalid={problem !== null}
          onChange={(event) => setName(event.target.value)}
        />
        {problem !== null && (
          <p role="alert" className="text-status-error text-xs">
            {problem}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={saving || name.trim() === ""}
          data-testid="save-section.save"
        >
          {saving ? "Saving…" : "Save block"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** What a field of a saved section can show here: a field of this message, or words. */
const WORDS = "\u0000words";

const takesWords = ({ uses }: SectionInput): boolean =>
  uses.every((use) => use === "text" || use === "attribute");

function FieldChoice({
  input,
  options,
  value,
  onChange,
}: {
  readonly input: SectionInput;
  readonly options: ReadonlyArray<string>;
  readonly value: SectionValue | undefined;
  readonly onChange: (value: SectionValue | undefined) => void;
}) {
  const id = useId();
  const words = value !== undefined && "text" in value ? value.text : null;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-xs font-medium">
        {humanizeName(input.path.split(".").at(-1) ?? input.path)}{" "}
        <code className="text-muted-foreground font-mono text-[11px] font-normal">
          {input.path}
        </code>
      </label>
      <NativeSelect
        id={id}
        className="w-full"
        data-testid={`map-field.${input.path}`}
        value={words !== null ? WORDS : value !== undefined && "path" in value ? value.path : ""}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next === "" ? undefined : next === WORDS ? { text: "" } : { path: next });
        }}
      >
        <NativeSelectOption value="">
          {input.uses.includes("list") ? "Choose a list" : "Choose a field"}
        </NativeSelectOption>
        {options.map((path) => (
          <NativeSelectOption key={path} value={path}>
            {path}
          </NativeSelectOption>
        ))}
        {takesWords(input) && <NativeSelectOption value={WORDS}>Write it here</NativeSelectOption>}
      </NativeSelect>
      {words !== null && (
        <Input
          aria-label={`Text for ${input.path}`}
          data-testid={`map-field.${input.path}.text`}
          value={words}
          onChange={(event) => onChange({ text: event.target.value })}
        />
      )}
    </div>
  );
}

function MapFields({
  section,
  missing,
  edits,
  place,
  onDone,
}: {
  readonly section: SavedSection;
  readonly missing: ReadonlyArray<SectionInput>;
  readonly edits: SectionEdits;
  readonly place: SourceRange;
  readonly onDone: () => void;
}) {
  const { insertSection } = useEditorStore((state) => state.actions);
  const { message } = edits;
  const [fields, lists] = useMemo(() => [fieldPaths(message), listPaths(message)], [message]);
  const [inputs, setInputs] = useState<Readonly<Record<string, SectionValue>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const answered = missing.every(({ path }) => {
    const value = inputs[path];
    return value !== undefined && ("path" in value || value.text.trim() !== "");
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void insertSection({
      id: section.id,
      template: message.template,
      revision: message.trace.revision,
      file: message.trace.entry,
      beside: place,
      side: "after",
      inputs,
    }).then((result) => {
      if (result.ok) onDone();
      else setProblem(refusalText(result));
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Fields in “{section.name}”</DialogTitle>
        <DialogDescription>
          This message doesn’t have {missing.length === 1 ? "this field" : "these fields"}. Choose
          what to show instead.
        </DialogDescription>
      </DialogHeader>
      <div className="grid max-h-[50vh] gap-3 overflow-y-auto">
        {missing.map((input) => (
          <FieldChoice
            key={input.path}
            input={input}
            options={input.uses.includes("list") ? lists : fields}
            value={inputs[input.path]}
            onChange={(value) =>
              setInputs((now) => {
                const { [input.path]: _, ...others } = now;
                return value === undefined ? others : { ...others, [input.path]: value };
              })
            }
          />
        ))}
      </div>
      {problem !== null && (
        <p role="alert" data-testid="map-field.problem" className="text-status-error text-xs">
          {problem}
        </p>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!answered || edits.blocked !== null || edits.busy}
          data-testid="map-field.add"
        >
          Add block
        </Button>
      </DialogFooter>
    </form>
  );
}

function SavedList({
  saved,
  edits,
  removes,
  onRemove,
}: {
  readonly saved: ReadonlyArray<SavedSection>;
  readonly edits: SectionEdits;
  readonly removes: boolean;
  /** A row is about to go, with the button that held the keyboard. */
  readonly onRemove: (id: string, at: number) => void;
}) {
  const place = usePlaceForPart(edits)?.section.target;
  const { planSection, insertSection, removeSection } = useEditorStore((state) => state.actions);
  const [asking, setAsking] = useState<{
    readonly section: SavedSection;
    readonly missing: ReadonlyArray<SectionInput>;
  } | null>(null);
  const add = async (section: SavedSection) => {
    if (place === undefined) return;
    const { message } = edits;
    const placement = {
      id: section.id,
      template: message.template,
      revision: message.trace.revision,
      file: message.trace.entry,
      beside: place,
      side: "after" as const,
    };
    const plan = await planSection(placement);
    if (!plan.ok && plan.kind === "inputs") setAsking({ section, missing: plan.missing });
    // A refusal is said where every other one is, so the host is asked either way.
    else await insertSection(placement);
  };
  return (
    <>
      <ul className="m-0 list-none p-0">
        {saved.map((section, at) => (
          <li
            key={section.id}
            className="group/row hover:bg-muted/60 flex min-h-[38px] items-center gap-1 rounded-md px-2"
          >
            <div className="min-w-0 flex-1 py-1">
              <p className="truncate text-[12.5px]">{section.name}</p>
              {(section.from ?? section.excerpt) !== undefined && (
                <p className="text-muted-foreground truncate text-[11px]">
                  {section.from === undefined ? section.excerpt : `From ${section.from}`}
                </p>
              )}
            </div>
            {removes && (
              <Tip label="Remove" side="top">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Remove ${section.name} from saved blocks`}
                  data-testid={`saved-sections.remove.${section.id}`}
                  data-editor-control=""
                  data-remove-section=""
                  onClick={() => {
                    onRemove(section.id, at);
                    void removeSection(section.id);
                  }}
                  className={cn("text-muted-foreground", revealOnRowHover)}
                >
                  <Trash />
                </Button>
              </Tip>
            )}
            <Tip label="Add to this message" side="top">
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Add ${section.name} to this message`}
                data-testid={`saved-sections.add.${section.id}`}
                data-editor-control=""
                disabled={place === undefined || edits.blocked !== null || edits.busy}
                focusableWhenDisabled
                className="data-disabled:opacity-40"
                onClick={() => void add(section)}
              >
                <Plus />
              </Button>
            </Tip>
          </li>
        ))}
      </ul>
      <Dialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <DialogContent data-testid="map-fields">
          {asking !== null && place !== undefined && (
            <MapFields {...asking} edits={edits} place={place} onDone={() => setAsking(null)} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The sections kept for other messages. Nothing at all for a host that keeps none. */
export function SavedSections({ edits }: { readonly edits: SectionEdits }) {
  const { capability, saved } = useEditorStore(
    useShallow((state) => ({ capability: state.sectionsCapability, saved: state.savedSections })),
  );
  const { listSections } = useEditorStore((state) => state.actions);
  const ready = capability?.status === "ready";
  const [open, setOpen] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  const removed = useRef<{ readonly id: string; readonly at: number } | null>(null);
  useEffect(() => {
    if (removed.current === null || saved === null || saved === "failed") return;
    const { id, at } = removed.current;
    if (saved.some((section) => section.id === id)) return;
    removed.current = null;
    if (document.activeElement !== document.body) return;
    // The button went with its row, so the keyboard goes to the row that took its place.
    const rows = region.current?.querySelectorAll<HTMLElement>("[data-remove-section]") ?? [];
    (rows[at] ?? rows[rows.length - 1] ?? region.current?.querySelector("button"))?.focus();
  }, [saved]);
  useEffect(() => {
    if (ready && open) listSections();
  }, [ready, open, listSections]);
  if (capability === undefined) return null;
  return (
    <Collapsible
      ref={region}
      open={open}
      onOpenChange={setOpen}
      role="group"
      aria-label="Saved blocks"
      data-slot="editor-saved-sections"
      data-testid="saved-sections"
      className="border-border-subtle mt-3 border-t pt-2"
    >
      <CollapsibleTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            data-testid="saved-sections.toggle"
            data-editor-control=""
            className="group/saved h-9 w-full justify-start gap-2.5 rounded-lg px-2.5 text-[13px] font-normal"
          />
        }
      >
        <Bookmark className="text-muted-foreground size-4" />
        <span className="flex-1 text-left">Saved blocks</span>
        <ChevronRight className="text-muted-foreground transition-transform group-aria-expanded/saved:rotate-90 motion-reduce:transition-none" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        {capability.status === "locked" ? (
          <div className="grid gap-2 px-2 pt-1">
            <p className="text-muted-foreground text-xs">{capability.upsell.reason}</p>
            <a
              href={capability.upsell.cta.href}
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "justify-self-start",
              )}
            >
              {capability.upsell.cta.label}
            </a>
          </div>
        ) : saved === "failed" ? (
          <div className="grid gap-2 px-2 pt-1">
            <p role="alert" className="text-muted-foreground text-xs">
              Your saved blocks could not be loaded.
            </p>
            <Button
              variant="outline"
              size="sm"
              data-editor-control=""
              onClick={listSections}
              className="justify-self-start"
            >
              Try again
            </Button>
          </div>
        ) : saved === null ? (
          <p className="text-muted-foreground px-2 pt-1 text-xs">Loading…</p>
        ) : saved.length === 0 ? (
          <p className="text-muted-foreground px-2 pt-1 text-xs">
            Save a block to reuse a copy in another message.
          </p>
        ) : (
          <SavedList
            saved={saved}
            edits={edits}
            removes={capability.api.remove !== undefined}
            onRemove={(id, at) => {
              removed.current = { id, at };
            }}
          />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
