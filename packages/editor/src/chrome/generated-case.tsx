import type { ProjectEditResult, ShownCase } from "@samva/editor/host";
import { useEffect, useId, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { FindingText, ShowSource } from "./finding-text";

// An input no example holds, made by the host from one that does. The preview can show it, the
// author can keep it as an example, and until then nothing on disk or in an export knows of it.

const PLAN_MS = 350;

/** What keeping the input under one name comes to, or why it cannot be done. */
type Plan =
  | { readonly key: string; readonly content: string }
  | { readonly key: string; readonly problem: string };

const planOf = (key: string, result: ProjectEditResult): Plan =>
  result.ok
    ? { key, content: result.content ?? "" }
    : { key, problem: result.diagnostics[0]?.message ?? "This example cannot be added." };

/** The name and content of the example a generated input becomes, before it is written. */
function KeepForm({ shown, onDone }: { readonly shown: ShownCase; readonly onDone: () => void }) {
  const { planExample, keepExample } = useEditorStore((state) => state.actions);
  const { busy, revision } = useEditorStore(
    useShallow((state) => ({ busy: state.projectBusy, revision: state.doc?.rev ?? "" })),
  );
  const [name, setName] = useState("");
  const [answer, setAnswer] = useState<Plan | null>(null);
  const field = useId();
  const wanted = name.trim();
  // An answer is about one name, input and revision, and says nothing about any other.
  const key = JSON.stringify([wanted, shown.id, revision]);
  useEffect(() => {
    if (wanted === "") return;
    let stopped = false;
    const timer = setTimeout(() => {
      void planExample(wanted).then((result) => {
        if (!stopped) setAnswer(planOf(key, result));
      });
    }, PLAN_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [planExample, wanted, key]);
  const plan = answer?.key === key ? answer : null;
  const problem = plan !== null && "problem" in plan ? plan.problem : null;
  const ready = plan !== null && "content" in plan && !busy;
  return (
    <form
      className="grid gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        void keepExample(wanted).then((result) => {
          if (result.ok) onDone();
          else setAnswer(planOf(key, result));
        });
      }}
    >
      <PopoverTitle className="text-[13px]">Keep as an example</PopoverTitle>
      <div className="grid gap-1">
        <label htmlFor={field} className="text-muted-foreground text-xs">
          Name
        </label>
        <Input
          id={field}
          value={name}
          autoComplete="off"
          spellCheck={false}
          placeholder="no-meeting-point"
          data-testid="generated.keep.name"
          aria-invalid={problem !== null || undefined}
          aria-describedby={`${field}-answer`}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div id={`${field}-answer`} role="status" className="min-w-0 text-xs">
        {problem !== null ? (
          <p data-testid="generated.keep.problem" className="text-status-error break-words">
            <FindingText text={problem} />
          </p>
        ) : (
          <p className="text-muted-foreground">
            {wanted === ""
              ? "It becomes a file beside the other examples. Undo takes it back."
              : plan === null
                ? "Checking every message that reads it…"
                : "Every message that reads it can show it."}
          </p>
        )}
      </div>
      {plan !== null && "content" in plan && (
        <pre
          tabIndex={0}
          aria-label="What the file will hold"
          data-testid="generated.keep.content"
          className="bg-muted samva-editor-scroll focus-visible:ring-ring/50 m-0 max-h-48 overflow-auto rounded-md p-2 font-mono text-[11.5px] outline-none focus-visible:ring-3"
        >
          {plan.content}
        </pre>
      )}
      <Button
        type="submit"
        size="sm"
        disabled={!ready}
        data-testid="generated.keep.save"
        data-editor-control=""
        className="justify-self-end"
      >
        {busy ? "Adding…" : "Add example"}
      </Button>
    </form>
  );
}

function KeepExample({ shown }: { readonly shown: ShownCase }) {
  const [open, setOpen] = useState(false);
  const { offered, blocked } = useEditorStore(
    useShallow((state) => ({
      offered:
        state.sourceEditable &&
        state.projectCapability?.status === "ready" &&
        state.projectCapability.api.keep !== undefined,
      blocked: state.doc?.preview.status === "stale" || state.conflict,
    })),
  );
  if (!offered || shown.outcome !== "rendered") return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            disabled={blocked}
            data-testid="generated.keep"
            data-editor-control=""
            className="bg-background shrink-0"
          />
        }
      >
        Keep as example
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1.5rem)] p-3">
        <KeepForm shown={shown} onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** Shows the example a generated input was made from, which is always there to go back to. */
function BackToExample({ shown }: { readonly shown: ShownCase }) {
  const { viewFixture } = useEditorStore((state) => state.actions);
  const busy = useEditorStore((state) => state.fixtureBusy);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      data-testid="generated.back"
      data-editor-control=""
      onClick={() => viewFixture(shown.example)}
      className="bg-background shrink-0"
    >
      Show {shown.example}
    </Button>
  );
}

/**
 * One line that says the preview shows a generated input, which change of which example it is, and
 * what can be done with it. It also says when that input stopped being one.
 */
export function CaseNotice() {
  const { shown, note, stale, busy } = useEditorStore(
    useShallow((state) => ({
      shown: state.doc?.generated,
      busy: state.fixtureBusy,
      note: state.caseNote,
      stale: state.doc?.preview.status === "stale",
    })),
  );
  const line = useRef<HTMLDivElement>(null);
  const had = useRef(shown?.id);
  useEffect(() => {
    // The strip's own buttons leave with it, so the keyboard goes to the picker that chose the input,
    // which takes it once it can be used again.
    if (busy) return;
    const left = had.current !== undefined && shown === undefined;
    had.current = shown?.id;
    if (left && document.activeElement === document.body)
      line.current
        ?.closest("[data-samva-editor-theme]")
        ?.querySelector<HTMLElement>('select[data-slot="editor-fixture-select"]')
        ?.focus();
  }, [shown, busy]);
  const visible = shown !== undefined || note !== null;
  return (
    <div
      ref={line}
      data-slot="editor-case-notice"
      data-testid="generated.notice"
      data-outcome={shown?.outcome}
      className={
        visible
          ? "border-border bg-muted/50 text-foreground flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-1.5 text-xs"
          : "contents"
      }
    >
      <p role="status" className={visible ? "min-w-40 flex-1" : "sr-only"}>
        {shown === undefined ? (
          note
        ) : (
          <>
            <span className="font-medium">{shown.label}</span>
            <span className="text-muted-foreground">
              {" "}
              · Generated from {shown.example}. It is not saved or exported.
            </span>
          </>
        )}
      </p>
      {shown !== undefined && (
        <div className="flex flex-wrap gap-1.5">
          {shown.outcome === "rendered" && <BackToExample shown={shown} />}
          {!stale && <KeepExample shown={shown} />}
        </div>
      )}
    </div>
  );
}

/** Stands where the message would be when it does not show the generated input. */
export function CaseRefusal({ shown }: { readonly shown: ShownCase }) {
  const refused = shown.outcome === "refused";
  return (
    <section
      aria-label="Why there is no preview"
      data-testid="generated.refusal"
      data-outcome={shown.outcome}
      className="border-border bg-background text-foreground grid gap-3 rounded-xl border p-5 text-[12.5px]"
    >
      <div>
        <h2 className="text-[13px] font-semibold">
          {refused ? "This message doesn’t take this input" : "This message can’t show this input"}
        </h2>
        <p className="text-muted-foreground mt-1">
          {refused
            ? "Samva would refuse a send like this, so there is nothing to preview."
            : "It accepts the input and then fails, so a send like this would not go out."}
        </p>
      </div>
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {shown.findings.map((finding, index) => (
          <li key={index} className="grid justify-items-start gap-1.5">
            <p className="min-w-0 break-words">
              <FindingText text={finding.message} />
            </p>
            {finding.fix !== undefined && (
              <p className="text-muted-foreground min-w-0 break-words">
                <FindingText text={finding.fix} />
              </p>
            )}
            <ShowSource finding={finding} />
          </li>
        ))}
      </ul>
      <div>
        <BackToExample shown={shown} />
      </div>
    </section>
  );
}
