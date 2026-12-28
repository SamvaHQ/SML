import type { EditorDocument, ProjectEdit } from "@samva/editor/host";
import {
  applySourceReplacements,
  classNameEdit,
  expressionReplacement,
  inspectSourceFixtures,
  structuralReplacements,
  inspectSourceElement,
  literalReplacement,
  type ProfileGuard,
  type SourceProperty,
  type SourceReplacement,
} from "@samva/markup/edit";
import type { EmailElementSelection } from "@samva/markup/edit";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { entryGuard } from "../state/derive";
import { refusalText, undoAvailable } from "../state/project";
import { pendingDesignEdit } from "../state/store";
import { useHeldText } from "../state/use-leaving";
import { fieldText, typedInto } from "../state/value-drafts";
import { Button } from "../ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import { CheckLine } from "./check-line";
import { useContribution } from "./contributions";
import { DesignProperties } from "./design-properties";
import { ChevronRight } from "./editor-icons";
import { formatOrigin } from "./email-outline";
import { friendlyName } from "./friendly";
import { MarkdownControls } from "./markdown-controls";
import { scopeOf } from "./message-values";
import { GroupLabel } from "./ui";
import { cn, focusRing } from "./ui-classes";
import { useCheck } from "./use-check";

const inputClass = cn(
  "border-border bg-background text-foreground w-full rounded border px-2 py-1.5 text-xs",
  focusRing,
);
const buttonClass = cn(
  "border-border hover:bg-muted rounded border px-2 py-1 text-xs disabled:opacity-50",
  focusRing,
);

function PropertyControl({
  field,
  source,
  propose,
  apply,
}: {
  readonly field: SourceProperty;
  readonly source: string;
  readonly propose: (edit: SourceReplacement) => void;
  readonly apply: (edit: SourceReplacement, label: string) => void;
}) {
  const label = `Edit ${propertyLabel(field.name).toLowerCase()}`;
  const stage = () => {
    const edit = literalReplacement(source, field, value);
    if (edit !== null) apply(edit, label);
  };
  const [value, setValue] = useState(field.value);
  const written =
    field.kind === "literal" && field.literalType === "string"
      ? JSON.stringify(field.value)
      : field.value;
  const [expression, setExpression] = useState(written);
  useHeldText(value !== field.value || expression !== written);
  return (
    <div className="mt-3 space-y-1.5">
      <label className="block text-xs">
        {propertyLabel(field.name)} · {field.kind}
        {field.kind === "literal" ? (
          <input
            aria-label={`${field.name} literal`}
            data-testid={`source.property.${field.name}.literal`}
            type={field.literalType === "number" ? "number" : "text"}
            className={inputClass}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") stage();
            }}
          />
        ) : (
          <code className="bg-muted mt-1 block rounded p-2 break-all">{field.value}</code>
        )}
      </label>
      {field.kind === "literal" && (
        <button
          data-testid={`source.property.${field.name}.apply`}
          type="button"
          className={buttonClass}
          disabled={literalReplacement(source, field, value) === null}
          onClick={stage}
        >
          Update
        </button>
      )}
      <details>
        <summary
          data-testid={`source.property.${field.name}.expression-toggle`}
          className="cursor-pointer text-xs"
        >
          {field.kind === "literal"
            ? "Change to a binding or expression"
            : "Review a binding or expression change"}
        </summary>
        <p className="text-muted-foreground my-1 text-xs">
          This changes template logic. Fixture values are edited separately.
        </p>
        <textarea
          aria-label={`${field.name} expression`}
          data-testid={`source.property.${field.name}.expression`}
          className={inputClass}
          value={expression}
          onChange={(event) => setExpression(event.target.value)}
        />
        <button
          data-testid={`source.property.${field.name}.review`}
          type="button"
          className={buttonClass}
          onClick={() => propose(expressionReplacement(source, field, expression))}
        >
          Review expression diff
        </button>
      </details>
    </div>
  );
}

/** What the insert field offers before the author writes their own. */
const NEW_CONTENT = "<p>New content</p>";

interface Reviewed {
  readonly edits: readonly SourceReplacement[];
  /** What the change does, as the staged edit names it. */
  readonly label: string;
  /** Why the change cannot be applied; the diff is still shown so the author can see it. */
  readonly refusal: string | null;
  /**
   * The change keeps the element where it starts (its props, classes or children, or a copy
   * after it). A delete or a move puts a neighbour there, so the next edit waits for the preview.
   */
  readonly inPlace: boolean;
  /** The project's edit, bound to the message as it was reviewed. */
  readonly project: ProjectEdit | undefined;
}

/**
 * The exact change under review and the button that makes it. Where the element belongs to a
 * project, the project says which messages the change reaches, or why it is refused, first.
 */
function ReviewedChange({
  reviewed,
  label,
  intro,
  testIds,
  busy,
  onUse,
  onCancel,
}: {
  readonly reviewed: Reviewed;
  readonly label: string;
  readonly intro?: string | undefined;
  readonly testIds: { readonly refusal: string; readonly use: string };
  readonly busy: boolean;
  readonly onUse: () => void;
  readonly onCancel: () => void;
}) {
  const asked = reviewed.refusal === null ? (reviewed.project ?? null) : null;
  const check = useCheck(asked, JSON.stringify(asked));
  const usable =
    reviewed.refusal === null &&
    !busy &&
    (asked === null || (check.status === "answered" && check.result.ok));
  return (
    <div role="region" aria-label={label} className="mt-3 space-y-2">
      {intro !== undefined && <p className="text-xs">{intro}</p>}
      <pre className="bg-muted overflow-auto p-2 text-xs">
        {reviewed.edits.map((item) => `- ${item.before}\n+ ${item.after}`).join("\n")}
      </pre>
      {reviewed.refusal !== null && (
        <p data-testid={testIds.refusal} className="text-status-error text-xs">
          {reviewed.refusal}
        </p>
      )}
      <CheckLine check={check} invalid={null} />
      <button
        data-testid={testIds.use}
        type="button"
        className={buttonClass}
        disabled={!usable}
        onClick={onUse}
      >
        Use this change
      </button>{" "}
      <button type="button" className={buttonClass} onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

const propertyLabel = (name: string): string =>
  name === "children" || name.startsWith("text.")
    ? "Text"
    : name === "className"
      ? "Style classes"
      : name;

const errorText = (cause: unknown): string =>
  cause instanceof Error && cause.message !== "" ? cause.message : "The host could not save this.";

/** The project's other files, read once when the selected element lives outside the entry. */
function useProjectFiles(path: string | null) {
  const capability = useEditorStore((state) => state.lifecycleCapability);
  const { flushSaves } = useEditorStore((state) => state.actions);
  const [loaded, setLoaded] = useState<Readonly<Record<string, string>> | "failed" | null>(null);
  useEffect(() => {
    if (path === null || capability?.status !== "ready") return;
    let cancelled = false;
    void flushSaves()
      .then(() => capability.api.inspect())
      .then((state) => {
        if (cancelled) return;
        const files: Record<string, string> = {};
        for (const file of state.files)
          if (file.binary !== true && file.status !== "deleted" && file.content !== null)
            files[file.path] = file.content;
        setLoaded(files);
      })
      .catch(() => {
        if (!cancelled) setLoaded("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [path, capability, flushSaves]);
  if (path === null) return { status: "entry" as const };
  if (capability?.status !== "ready") return { status: "unavailable" as const };
  if (loaded === null) return { status: "loading" as const };
  if (loaded === "failed") return { status: "unavailable" as const };
  return { status: "ready" as const, files: loaded, api: capability.api };
}

/**
 * Why the controls show nothing to edit: an assistant turn, a file this host cannot read, an
 * element the source does not hold yet, or a read-only template. An edit on its way to the
 * preview never hides them.
 */
function unavailableReason(input: {
  readonly assistant: boolean;
  readonly editable: boolean;
  readonly file: string | null;
  readonly project: "entry" | "loading" | "unavailable" | "ready";
  readonly behind: boolean;
}): string {
  if (input.assistant) return "Edits wait for the assistant to finish.";
  if (!input.editable) return "This source is read-only.";
  if (input.file !== null && input.project === "loading") return `Reading ${input.file}.`;
  if (input.file !== null && input.project === "unavailable")
    return `This element is written in ${input.file}, outside the template entry, and this host cannot edit project files from here. Open Source or ask the agent.`;
  if (input.behind) return "Waiting for the preview to catch up.";
  return "This origin cannot be resolved in its file. Open its source or ask the agent.";
}

/** How many rendered copies one edit changes, and where the edited source is shared. */
function scopeNote(selection: EmailElementSelection, shared: boolean): string {
  const copies =
    selection.occurrences > 1
      ? `This element renders ${selection.occurrences} times here (a loop or a repeated component), so one edit changes all ${selection.occurrences}.`
      : "This changes this element.";
  return `${copies}${shared ? " It is written in a partial, so every template that uses the partial changes too." : ""} Fixture items remain separate data.`;
}

/**
 * The origin the controls open on. An HTML component is shared and its caller writes what it says,
 * so an element a component renders opens where this message uses the component, when that place
 * has something to change. The component itself stays one choice away in Edit scope.
 */
const openingScope = (
  selection: EmailElementSelection,
  origin: EditorDocument["origin"],
): number =>
  origin.kind !== "html"
    ? 0
    : Math.max(
        0,
        selection.origins.findIndex(
          (candidate) =>
            (inspectSourceElement(origin.authoredSource, origin.file, candidate)?.properties
              .length ?? 0) > 0,
        ),
      );

/** Properties operate on an explicit authoring origin, never an inferred rendered value. */
function SourceControlsSession({ selection }: { readonly selection: EmailElementSelection }) {
  const {
    doc,
    pending,
    pendingEdit,
    revision,
    editable,
    storeError,
    lifecycleBusy,
    hostBusy,
    canUndo,
    message,
    projectBusy,
  } = useEditorStore(
    useShallow((state) => ({
      doc: state.doc,
      message: state.projectHistory === null ? undefined : state.doc?.message,
      projectBusy: state.projectBusy,
      pending: state.pendingAuthoredSource,
      pendingEdit: pendingDesignEdit(state),
      revision: state.render?.revision,
      editable: state.sourceEditable,
      storeError: state.sourceEditError,
      lifecycleBusy: state.lifecycleBusy,
      hostBusy: state.hostBusy,
      canUndo: undoAvailable(state),
    })),
  );
  const {
    applySourceEdit,
    applyProjectEdit,
    openSource,
    requestSourceAssistance,
    beginLifecycle,
    endLifecycle,
    undo,
  } = useEditorStore((state) => state.actions);
  const { flushSaves } = useEditorStore((state) => state.actions);
  const assistantDocked = useContribution("rail.assistant") !== undefined;
  const [scope, setScope] = useState(() =>
    doc === null ? 0 : openingScope(selection, doc.origin),
  );
  const [structureError, setStructureError] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [classes, setClasses] = useState("");
  const [insert, setInsert] = useState(NEW_CONTENT);
  useHeldText(classes.trim() !== "" || insert !== NEW_CONTENT);
  const [destination, setDestination] = useState("");
  const [structuralProposal, setStructuralProposal] = useState<Reviewed | null>(null);
  const [proposal, setProposal] = useState<Reviewed | null>(null);
  const origin = selection.origins[scope];
  const entryFile = doc?.origin.file;
  const foreign = origin !== undefined && origin.fileName !== entryFile;
  const lifecycle = useProjectFiles(foreign && message === undefined ? origin.fileName : null);
  /** The field whose edit the project is making. */
  const [writing, setWriting] = useState<string | null>(null);
  if (doc === null || entryFile === undefined) return null;
  const entrySource = doc.origin.authoredSource;
  // A message carries every text file it reads, so a part it shares is at hand without the host.
  const files = message?.files ?? (lifecycle.status === "ready" ? lifecycle.files : {});
  const source = foreign && origin !== undefined ? (files[origin.fileName] ?? null) : entrySource;
  const target =
    origin === undefined || source === null
      ? null
      : inspectSourceElement(source, origin.fileName, origin);
  const guard: ProfileGuard = foreign
    ? {
        entry: entryFile,
        file: origin.fileName,
        files: { ...files, [entryFile]: entrySource },
      }
    : entryGuard(doc);
  // The render on screen shows the source the editor holds, so its origins point into it.
  const current = pending === null && revision === doc.rev;
  // This element's own last edit is still on its way: its start has not moved, so further edits
  // to it are computed against the source the editor holds.
  const pendingHere =
    pendingEdit !== null &&
    pendingEdit.instancePath === selection.instancePath &&
    pendingEdit.originIndex === scope;
  const shown = editable && !hostBusy && target !== null && source !== null;
  const available = shown && !lifecycleBusy && !saving && (current || (!foreign && pendingHere));
  /** The edit as the project that owns the file takes it, when there is one. */
  const projectEdit = (edits: readonly SourceReplacement[]): ProjectEdit | undefined =>
    message === undefined || origin === undefined
      ? undefined
      : {
          template: message.template,
          revision: message.trace.revision,
          file: origin.fileName,
          replacements: edits,
        };
  const check = (edits: readonly SourceReplacement[], label: string, inPlace = true): Reviewed => {
    const result = applySourceReplacements(source ?? "", edits, { profile: guard });
    return {
      edits,
      label,
      refusal: result.ok ? null : result.reason,
      inPlace,
      project: projectEdit(edits),
    };
  };
  /**
   * Make a message's edit through its project, which checks every message that reads the file.
   * Elsewhere, stage an entry edit as a Design edit, or save a partial's change through the host's
   * project files: a partial is shared by other templates, so it is not part of this template's
   * draft. `made` runs once the edit is on its way, or for a project's once it is made, so what
   * was typed for a refused edit stays.
   */
  const commit = (
    edits: readonly SourceReplacement[],
    label: string,
    field?: string,
    {
      inPlace = true,
      made,
      wanted = projectEdit(edits),
    }: {
      readonly inPlace?: boolean;
      readonly made?: () => void;
      readonly wanted?: ProjectEdit | undefined;
    } = {},
  ) => {
    if (source === null) return;
    setLocalError(null);
    setStructureError(null);
    if (wanted !== undefined) {
      const guarded = applySourceReplacements(source, edits, { profile: guard });
      if (!guarded.ok) return setLocalError(guarded.reason);
      if (guarded.source === source) return made?.();
      setWriting(field ?? null);
      void applyProjectEdit(wanted).then((result) => {
        setWriting(null);
        if (result.ok) made?.();
        else setLocalError(refusalText(result));
      });
      return;
    }
    made?.();
    if (!foreign) {
      applySourceEdit({
        revision: revision ?? "",
        source,
        edits,
        design: { label, field },
        // Only an edit that leaves the element where it starts lets the next one follow it
        // before the preview catches up; after a delete or a move, a neighbour starts there.
        ...(inPlace
          ? { target: { instancePath: selection.instancePath, originIndex: scope } }
          : {}),
      });
      return;
    }
    const result = applySourceReplacements(source, edits, { profile: guard });
    if (!result.ok) {
      setLocalError(result.reason);
      return;
    }
    if (lifecycle.status !== "ready" || !beginLifecycle()) return;
    setSaving(true);
    void flushSaves()
      .then((baseRev) =>
        lifecycle.api.updateFile({ path: origin.fileName, baseRev, content: result.source }),
      )
      .catch((cause: unknown) => setLocalError(errorText(cause)))
      .finally(() => {
        endLifecycle();
        setSaving(false);
      });
  };
  const apply = (edit: SourceReplacement, label: string) => {
    commit([edit], label, undefined, { made: () => setProposal(null) });
  };
  const shownError = localError ?? storeError;
  const className = target?.properties.find((field) => field.name === "className");
  const classRefusal =
    target === null || source === null || className?.kind === "literal"
      ? null
      : (() => {
          const attempt = classNameEdit(source, target, { kind: "add", tokens: "x" });
          return attempt.ok ? null : attempt.reason;
        })();
  const scoped = selection.origins.length > 1;
  return (
    <div data-slot="editor-element-controls" className="pb-3">
      {foreign && (
        <p
          data-testid="source.partial-warning"
          className="border-border bg-muted text-foreground mt-3 rounded-lg border p-2.5 text-xs"
        >
          This is written in a shared part ({origin.fileName}). Edits here save straight away
          {message === undefined
            ? " and change every template that uses it."
            : `. ${scopeOf(message, origin.fileName, "written")}`}
        </p>
      )}
      {(selection.occurrences > 1 || (scoped && scope > 0)) && (
        <p data-testid="source.scope-note" className="text-muted-foreground mt-3 text-xs">
          {scoped && scope > 0
            ? "Changes this call site, including every loop iteration it produces. Fixture items remain separate data."
            : scopeNote(selection, foreign)}
        </p>
      )}
      {!shown ? (
        <p data-testid="source.unavailable" className="text-muted-foreground mt-3 text-xs">
          {unavailableReason({
            assistant: hostBusy,
            editable,
            file: foreign ? origin.fileName : null,
            project: message === undefined ? lifecycle.status : "unavailable",
            behind: !current,
          })}
        </p>
      ) : (
        <DesignProperties
          key={`${scope}`}
          source={source}
          entrySource={entrySource}
          target={target}
          instancePath={selection.instancePath}
          pendingField={pendingHere && pendingEdit !== null ? pendingEdit.field : writing}
          available={available}
          commit={commit}
          onRefused={setLocalError}
        />
      )}
      <Collapsible data-testid="source.advanced" className="border-border/70 border-b">
        <CollapsibleTrigger
          data-testid="source.advanced-toggle"
          className="text-muted-foreground hover:text-foreground group/advanced flex w-full items-center gap-1.5 py-3 font-mono text-[10.5px] font-medium tracking-[0.08em] uppercase outline-none"
        >
          <ChevronRight className="size-3 transition-transform group-data-[panel-open]/advanced:rotate-90" />
          Advanced
        </CollapsibleTrigger>
        <CollapsibleContent keepMounted className="pb-3 data-[closed]:hidden">
          <p className="text-muted-foreground mb-2 text-xs">
            The element's raw props and classes. The whole template is in Source.
          </p>
          {scoped && (
            <label className="block text-xs">
              Edit scope
              <select
                aria-label="Edit scope"
                data-testid="source.scope"
                className={inputClass}
                value={scope}
                onChange={(event) => {
                  setScope(Number(event.target.value));
                  setProposal(null);
                }}
              >
                {selection.origins.map((entry, index) => (
                  <option key={index} value={index}>
                    {index === 0 ? "Element" : `Call site ${index}`} · {formatOrigin(entry)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!shown ? null : (
            <fieldset disabled={!available} className="contents">
              {target.properties.length === 0 && (
                <p className="text-muted-foreground mt-2 text-xs">
                  No unambiguous scalar properties here. Use source or the agent for this shape.
                </p>
              )}
              {target.hasSpread && (
                <p className="text-muted-foreground mt-2 text-xs">
                  Spread properties can override attributes here. Edit attributes in Source or ask
                  the agent.
                </p>
              )}
              {target.properties
                .filter((field) => !target.hasSpread || field.syntax === "child")
                .map((field) => (
                  <PropertyControl
                    key={`${doc.rev}:${source}:${scope}:${field.name}`}
                    field={field}
                    source={source}
                    apply={apply}
                    propose={(edit) =>
                      setProposal(
                        check([edit], `Edit ${propertyLabel(field.name).toLowerCase()} expression`),
                      )
                    }
                  />
                ))}
              {classRefusal !== null && (
                <p
                  data-testid="source.class-refusal"
                  className="text-muted-foreground mt-3 text-xs"
                >
                  {classRefusal}
                </p>
              )}
              {classRefusal === null && (
                <div className="mt-3">
                  <label className="block text-xs">
                    {className === undefined ? "Style classes · literal" : "Add style classes"}
                    <input
                      aria-label="Style classes"
                      data-testid="source.classes"
                      className={inputClass}
                      value={classes}
                      onChange={(event) => setClasses(event.target.value)}
                    />
                  </label>
                  <button
                    data-testid="source.classes-add"
                    type="button"
                    className={buttonClass}
                    disabled={classes.trim() === ""}
                    onClick={() => {
                      const edit = classNameEdit(source, target, { kind: "add", tokens: classes });
                      if (edit.ok)
                        commit(edit.edits, "Add style classes", undefined, {
                          made: () => setClasses(""),
                        });
                      else setLocalError(edit.reason);
                    }}
                  >
                    {className === undefined ? "Add styles" : "Add classes"}
                  </button>
                </div>
              )}
              <details className="mt-3">
                <summary data-testid="source.structure-toggle" className="cursor-pointer text-xs">
                  Structure · authored block
                </summary>
                {/* A block change moves what sits around it, so it waits for the preview. */}
                <fieldset disabled={!current} className="contents">
                  <p className="text-muted-foreground my-2 text-xs">
                    This changes the whole source block at the scope above. A rendered loop instance
                    has no independent source block. Change fixture items separately; edit loop or
                    conditional logic in Source.
                  </p>
                  <textarea
                    aria-label={target.language === "html" ? "Insert HTML" : "Insert TSX"}
                    data-testid="source.insert"
                    value={insert}
                    className={inputClass}
                    onChange={(event) => setInsert(event.target.value)}
                  />
                  <button
                    data-testid={"source.review-insert"}
                    type="button"
                    className={buttonClass}
                    disabled={target.contentEnd === null}
                    onClick={() => {
                      const edits = structuralReplacements(source, target, {
                        kind: "insert",
                        tsx: insert,
                      });
                      setStructuralProposal(edits === null ? null : check(edits, "Insert content"));
                    }}
                  >
                    Review insert
                  </button>{" "}
                  <button
                    data-testid={"source.review-delete"}
                    type="button"
                    className={buttonClass}
                    disabled={!target.structural}
                    onClick={() => {
                      const edits = structuralReplacements(source, target, { kind: "delete" });
                      setStructuralProposal(
                        edits === null ? null : check(edits, "Delete block", false),
                      );
                    }}
                  >
                    Review delete
                  </button>{" "}
                  <button
                    data-testid={"source.review-duplicate"}
                    type="button"
                    className={buttonClass}
                    disabled={!target.structural}
                    onClick={() => {
                      const edits = structuralReplacements(source, target, { kind: "duplicate" });
                      setStructuralProposal(
                        edits === null ? null : check(edits, "Duplicate block"),
                      );
                    }}
                  >
                    Review duplicate
                  </button>{" "}
                  <button
                    data-testid={"source.review-move-up"}
                    type="button"
                    className={buttonClass}
                    disabled={target.previous === null}
                    onClick={() => {
                      const edits = structuralReplacements(source, target, {
                        kind: "reorder",
                        direction: "before",
                      });
                      setStructuralProposal(
                        edits === null ? null : check(edits, "Move block earlier", false),
                      );
                    }}
                  >
                    Move earlier
                  </button>{" "}
                  <button
                    data-testid={"source.review-move-down"}
                    type="button"
                    className={buttonClass}
                    disabled={target.next === null}
                    onClick={() => {
                      const edits = structuralReplacements(source, target, {
                        kind: "reorder",
                        direction: "after",
                      });
                      setStructuralProposal(
                        edits === null ? null : check(edits, "Move block later", false),
                      );
                    }}
                  >
                    Move later
                  </button>
                  {!foreign && (
                    <>
                      <label className="mt-2 block text-xs">
                        Move into shared source container
                        <select
                          aria-label="Move destination"
                          data-testid="source.destination"
                          value={destination}
                          className={inputClass}
                          onChange={(event) => setDestination(event.target.value)}
                        >
                          <option value="">Choose destination</option>
                          {doc.channel === "email" &&
                            doc.render?.selections
                              .filter((entry) => entry.authored && entry.tag !== "html")
                              .map((entry) => (
                                <option key={entry.instancePath} value={entry.instancePath}>
                                  {friendlyName(entry, entrySource)}
                                  {entry.origins[0] === undefined
                                    ? ""
                                    : ` · line ${entry.origins[0].lineNumber}`}
                                </option>
                              ))}
                        </select>
                      </label>
                      <button
                        data-testid={"source.review-move"}
                        type="button"
                        className={buttonClass}
                        disabled={!target.structural || destination === ""}
                        onClick={() => {
                          const entry =
                            doc.channel === "email"
                              ? doc.render?.selections.find(
                                  (candidate) => candidate.instancePath === destination,
                                )
                              : undefined;
                          const location = entry?.origins[0];
                          const container =
                            location === undefined
                              ? null
                              : inspectSourceElement(source, entryFile, location);
                          const edits =
                            container === null
                              ? null
                              : structuralReplacements(source, target, {
                                  kind: "move",
                                  destination: container,
                                });
                          setStructuralProposal(
                            edits === null ? null : check(edits, "Move block", false),
                          );
                          setStructureError(
                            edits !== null
                              ? null
                              : location !== undefined && location.fileName !== entryFile
                                ? `This destination is written in ${location.fileName}, not in this message. Choose a container the message writes itself, or use Source.`
                                : "This destination cannot accept the selected block. Choose another source container or use Source.",
                          );
                        }}
                      >
                        Review move
                      </button>
                    </>
                  )}
                  {structureError !== null && (
                    <p role="alert" className="text-status-error text-xs">
                      {structureError}
                    </p>
                  )}
                  {structuralProposal !== null && (
                    <ReviewedChange
                      reviewed={structuralProposal}
                      label="Structural source diff"
                      testIds={{
                        refusal: "source.structure-refusal",
                        use: "source.apply-structure",
                      }}
                      busy={projectBusy}
                      onUse={() =>
                        commit(structuralProposal.edits, structuralProposal.label, undefined, {
                          inPlace: structuralProposal.inPlace,
                          wanted: structuralProposal.project,
                          made: () => {
                            setStructuralProposal(null);
                            setInsert(NEW_CONTENT);
                          },
                        })
                      }
                      onCancel={() => setStructuralProposal(null)}
                    />
                  )}
                </fieldset>
              </details>
              {proposal !== null && (
                <ReviewedChange
                  reviewed={proposal}
                  label="Proposed source diff"
                  intro="Review the exact source change"
                  testIds={{ refusal: "source.proposal-refusal", use: "source.apply-reviewed" }}
                  busy={projectBusy}
                  onUse={() =>
                    commit(proposal.edits, proposal.label, undefined, {
                      wanted: proposal.project,
                      made: () => setProposal(null),
                    })
                  }
                  onCancel={() => setProposal(null)}
                />
              )}
            </fieldset>
          )}
        </CollapsibleContent>
      </Collapsible>
      {shownError !== null && (
        <div
          role="alert"
          data-testid="source.edit-error"
          className="text-status-error mt-2 flex items-start gap-2 text-xs"
        >
          <p className="min-w-0 flex-1">{shownError}</p>
          {/* A project makes no edit it refuses, so there is nothing of this one to take back. */}
          {canUndo && message === undefined && (
            <Button
              variant="outline"
              size="sm"
              data-testid="source.edit-error-undo"
              data-editor-control=""
              onClick={undo}
              className="bg-background shrink-0"
            >
              Undo
            </Button>
          )}
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <button type="button" className={buttonClass} onClick={() => openSource()}>
          Open source
        </button>
        {assistantDocked && (
          <button
            type="button"
            data-testid="source.ask-agent"
            className={buttonClass}
            onClick={() => requestSourceAssistance(scope)}
          >
            Ask agent about this
          </button>
        )}
      </div>
    </div>
  );
}

/** Editing a declared fixture changes example input, never the render function. */
function FixtureSourceSession() {
  const doc = useEditorStore((state) => state.doc);
  const pending = useEditorStore((state) => state.pendingAuthoredSource);
  const editable = useEditorStore((state) => state.sourceEditable);
  const { applySourceEdit, openSource } = useEditorStore((state) => state.actions);
  const [draft, setDraft] = useState<string | null>(null);
  useHeldText(draft !== null);
  const [review, setReview] = useState(false);
  // Fixtures are declared in the TSX entry; a Markdown document has none to edit here.
  if (doc?.channel !== "email" || doc.origin.kind !== "tsx") return null;
  const fixture = inspectSourceFixtures(doc.origin.authoredSource).find(
    (entry) => entry.name === doc.fixture,
  );
  return (
    <div className="border-border-subtle border-b py-3">
      <GroupLabel>Fixture data · {doc.fixture}</GroupLabel>
      <p className="text-muted-foreground text-xs">
        Example input for this fixture. Changes do not replace template bindings or change other
        fixtures.
      </p>
      {fixture === undefined ? (
        <button type="button" className={buttonClass} onClick={() => openSource()}>
          Open fixture source
        </button>
      ) : (
        <>
          <textarea
            aria-label="Fixture data source"
            data-testid="source.fixture-data"
            className={inputClass}
            value={fieldText(draft ?? fixture.source)}
            onChange={(event) => {
              setDraft(typedInto(draft ?? fixture.source, event.target.value));
              setReview(false);
            }}
            disabled={!editable || pending !== null}
          />
          <button
            data-testid={"source.fixture-review"}
            type="button"
            className={buttonClass}
            disabled={!editable || pending !== null || draft === null}
            onClick={() => setReview(true)}
          >
            Review fixture change
          </button>
          {review && draft !== null && (
            <div>
              <pre className="bg-muted overflow-auto p-2 text-xs">{`- ${fixture.source}\n+ ${draft}`}</pre>
              <button
                data-testid={"source.fixture-apply"}
                type="button"
                className={buttonClass}
                onClick={() => {
                  applySourceEdit({
                    revision: doc.rev,
                    source: doc.origin.authoredSource,
                    edits: [
                      {
                        start: fixture.start,
                        end: fixture.end,
                        before: fixture.source,
                        after: draft,
                      },
                    ],
                    design: { label: "Edit fixture data" },
                  });
                  setDraft(null);
                  setReview(false);
                }}
              >
                Use this change
              </button>{" "}
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  setDraft(null);
                  setReview(false);
                }}
              >
                Cancel
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function SourceControls({ selection }: { readonly selection: EmailElementSelection }) {
  // A review or a draft value taken from one source must not apply to the next; a revision that
  // moves without the source changing keeps them.
  const identity = useEditorStore(
    (state) =>
      `${state.doc?.origin.authoredSource}:${state.doc?.channel === "email" ? state.doc.fixture : ""}`,
  );
  const markdownEntry = useEditorStore((state) =>
    state.doc?.origin.kind === "markdown" ? state.doc.origin.file : null,
  );
  const first = selection.origins[0]?.fileName;
  // Text written in a Markdown issue is edited as text; the element's TSX props and classes
  // do not exist there. In a Markdown document nothing else is editable: its layout is TSX the
  // issue does not own, so the TSX transforms are never offered.
  if (markdownEntry !== null) {
    return first === markdownEntry ? (
      <MarkdownControls key={selection.instancePath} selection={selection} />
    ) : (
      <p data-testid="source.layout-readonly" className="text-muted-foreground mt-3 pb-3 text-xs">
        {first === undefined
          ? "This part is generated, so there is nothing to edit here."
          : `This part comes from the layout (${first}). Open the layout separately or ask the agent.`}
      </p>
    );
  }
  if (first?.endsWith(".md") === true) {
    return <MarkdownControls key={selection.instancePath} selection={selection} />;
  }
  return <SourceControlsSession key={identity} selection={selection} />;
}

export function FixtureSourceControls() {
  const identity = useEditorStore(
    (state) =>
      `${state.doc?.rev}:${state.doc?.origin.authoredSource}:${state.doc?.channel === "email" ? state.doc.fixture : ""}`,
  );
  return <FixtureSourceSession key={identity} />;
}
