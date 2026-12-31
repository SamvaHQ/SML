import type { AddedFile, MessageSource, ProjectEdit } from "@samva/editor/host";
import {
  conditionEdit,
  fallbackWordEdit,
  textEdit,
  withFallback,
  type SourceRange,
  type SourceReplacement,
} from "@samva/markup/edit";
import { useId, useState, type RefObject } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { countOf } from "../state/project";
import { useHeldText } from "../state/use-leaving";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { NativeSelect, NativeSelectOption } from "../ui/native-select";
import { DataField, Eye } from "./editor-icons";
import {
  elementAt,
  fieldPaths,
  textFields,
  type AuthoredElement,
  type TextField,
} from "./message-parts";

// What a part shows for each recipient: the fields among its words, what stands in for one that is
// missing, and whether the part is there at all. Each is written in the message as an author would.

/** Put a field where the cursor is in a text. */
export function InsertField({
  message,
  target,
  text,
  onChange,
  disabled,
}: {
  readonly message: MessageSource;
  readonly target: RefObject<(HTMLInputElement & HTMLTextAreaElement) | null>;
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly disabled: boolean;
}) {
  const paths = fieldPaths(message);
  if (paths.length === 0) return null;
  const insert = (path: string) => {
    const control = target.current;
    const [from, to] = [
      control?.selectionStart ?? text.length,
      control?.selectionEnd ?? text.length,
    ];
    const [before, after] = [text.slice(0, from), text.slice(to)];
    const field = `{{ ${path} }}`;
    const lead = before === "" || /\s$/.test(before) || from !== to ? before : `${before} `;
    onChange(`${lead}${field}${after}`);
    // The menu gives focus back to its button as it closes; the text is where the author goes on.
    requestAnimationFrame(() => {
      control?.focus();
      const at = lead.length + field.length;
      control?.setSelectionRange(at, at);
    });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            disabled={disabled}
            data-testid="insert-field"
            data-editor-control=""
            className="text-muted-foreground -ml-1.5"
          />
        }
      >
        <DataField />
        Insert field
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 w-60 overflow-y-auto">
        {paths.map((path) => (
          <DropdownMenuItem
            key={path}
            data-testid={`insert-field.${path}`}
            data-editor-control=""
            onClick={() => insert(path)}
            className="font-mono text-xs"
          >
            {path}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const conditionOf = (source: string, file: string, { start }: Pick<SourceRange, "start">) => {
  const written = elementAt(source, file, start)?.properties.find(({ name }) => name === "data-if");
  return written?.kind === "literal" ? written.value : null;
};

/** Show the message as it is without one field, where the host can make that input. */
function SeeWithout({ path }: { readonly path: string }) {
  const { made, shown, example } = useEditorStore(
    useShallow((state) => ({
      made: state.generatedCases.find(({ label }) => label === `Without ${path}`),
      shown: state.doc?.generated?.label === `Without ${path}`,
      example: state.doc?.generated?.example,
    })),
  );
  const { viewFixture } = useEditorStore((state) => state.actions);
  if (shown && example !== undefined)
    return (
      <Button
        variant="link"
        size="xs"
        data-testid="when-missing.back"
        data-editor-control=""
        onClick={() => viewFixture(example)}
        className="h-auto justify-self-start px-0 font-normal"
      >
        Back to {example}
      </Button>
    );
  if (made === undefined) return null;
  return (
    <Button
      variant="link"
      size="xs"
      data-testid="when-missing.see"
      data-editor-control=""
      onClick={() => viewFixture(made.id)}
      className="h-auto justify-self-start px-0 font-normal"
    >
      <Eye />
      Preview without it
    </Button>
  );
}

type Missing = "none" | "word" | "leave-out";

function MissingField({
  message,
  element,
  text,
  field,
  section,
  blocked,
}: {
  readonly message: MessageSource;
  readonly element: AuthoredElement;
  readonly text: string;
  readonly field: TextField;
  readonly section: SourceRange | undefined;
  readonly blocked: boolean;
}) {
  const id = useId();
  const { applyProjectEdit } = useEditorStore((state) => state.actions);
  const takesFiles = useEditorStore((state) => state.projectAddsFiles);
  const outcome = useEditorStore(
    (state) => state.generatedCases.find(({ label }) => label === `Without ${field.path}`)?.outcome,
  );
  const { template, trace, files, readers } = message;
  const { file, source } = element;
  const { path, name, fallback } = field;
  const entrySource = files[trace.entry] ?? "";
  // The section is left out as a whole, so an ancestor that is left out already covers this text.
  const shownWhen = section === undefined ? null : conditionOf(entrySource, trace.entry, section);
  const conditional = shownWhen === path;
  const own = conditionOf(source, file, element) === path;
  // A part that is left out shows no words, whichever ones its text would have read.
  const now: Missing = conditional || own ? "leave-out" : fallback !== undefined ? "word" : "none";
  const [asked, setAsked] = useState<"word" | null>(null);
  const [word, setWord] = useState(fallback?.word ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const planned = withFallback({ files, trace, path, word: word.trim() || "word" });
  const offersWord =
    fallback === undefined
      ? file === trace.entry && planned.ok && (planned.adds.length === 0 || takesFiles)
      : // One edit is of one file, so a condition in another keeps the part left out.
        !conditional || file === trace.entry;
  // A section has one condition, and another one stays as its author wrote it.
  const offersLeaving = own || conditional || (section !== undefined && shownWhen === null);
  const shown = asked ?? now;
  const changed = shown === "word" && word !== (fallback?.word ?? "");
  useHeldText(changed);

  const apply = (
    edit: { readonly file: string; readonly replacements: ReadonlyArray<SourceReplacement> } & Pick<
      Extract<ProjectEdit, { readonly replacements: unknown }>,
      "adds"
    >,
  ) => {
    setProblem(null);
    void applyProjectEdit({ template, revision: trace.revision, ...edit }).then((result) => {
      if (result.ok) setAsked(null);
      else setProblem(result.diagnostics[0]?.message ?? "This could not be changed.");
    });
  };
  /** The text with this field read another way. */
  const rewritten = (next: string) => {
    const result = textEdit(
      source,
      file,
      element,
      text.replaceAll(/\{\{\s*([\w.-]+)\s*\}\}/g, (whole, read: string) =>
        read === name ? `{{ ${next} }}` : whole,
      ),
    );
    if (!result.ok) setProblem(result.reason);
    return result.ok ? result.edits : null;
  };
  /** Other words show only in a part that is not left out for the same field. */
  const uncovered = (): ReadonlyArray<SourceReplacement> =>
    [
      ...new Set([
        ...(own ? [element.start] : []),
        ...(conditional && section !== undefined && file === trace.entry ? [section.start] : []),
      ]),
    ].flatMap((start) => {
      const result = conditionEdit(source, file, { start }, null);
      return result.ok ? result.edits : [];
    });
  const showWords = (
    replacements: ReadonlyArray<SourceReplacement>,
    adds: ReadonlyArray<AddedFile> = [],
  ) =>
    apply({
      file,
      replacements: [...uncovered(), ...replacements].toSorted(
        (left, right) => left.start - right.start,
      ),
      ...(adds.length === 0 ? {} : { adds }),
    });
  const saveWord = () => {
    if (fallback !== undefined) {
      const preparation = files[fallback.file];
      if (preparation !== undefined)
        apply({
          file: fallback.file,
          replacements: [fallbackWordEdit(preparation, fallback, word.trim())],
        });
      return;
    }
    const made = withFallback({ files, trace, path, word: word.trim() });
    if (!made.ok) return setProblem(made.reason);
    const replacements = rewritten(made.view);
    if (replacements === null) return;
    showWords(replacements, made.adds);
  };
  const condition = (value: string | null) => {
    const at = own && !conditional ? { file, source, start: element.start } : null;
    const target =
      at ?? (section === undefined ? null : { file: trace.entry, source: entrySource, ...section });
    if (target === null) return;
    const result = conditionEdit(target.source, target.file, target, value);
    if (!result.ok) return setProblem(result.reason);
    // A part that is left out needs no other words, so its text reads the field itself again.
    const plain = fallback !== undefined && target.file === file ? (rewritten(path) ?? []) : [];
    apply({
      file: target.file,
      replacements: [...result.edits, ...plain].toSorted((left, right) => left.start - right.start),
    });
  };
  const choose = (next: string) => {
    setProblem(null);
    if (next === "word") {
      // A default the preparation states already is used as it stands; a new one waits for its word.
      if (fallback !== undefined) showWords([]);
      else if (planned.ok && planned.adds.length === 0) {
        const replacements = rewritten(planned.view);
        if (replacements !== null) showWords(replacements);
      } else setAsked("word");
      return;
    }
    setAsked(null);
    if (next === "leave-out") condition(path);
    else if (now === "leave-out") condition(null);
    else if (now === "word") {
      const replacements = rewritten(path);
      if (replacements !== null) apply({ file, replacements });
    }
  };
  const others = fallback === undefined ? 0 : (readers[fallback.file] ?? []).length - 1;
  return (
    <div className="grid gap-1.5" data-testid={`when-missing.${path}`}>
      <label htmlFor={id} className="text-xs">
        When <code className="font-mono text-[11.5px]">{path}</code> is missing
      </label>
      <NativeSelect
        id={id}
        size="sm"
        className="w-full"
        disabled={blocked}
        data-testid="when-missing.choice"
        value={shown}
        onChange={(event) => choose(event.target.value)}
      >
        <NativeSelectOption value="none">
          {outcome === "rendered" ? "Show nothing" : "Don’t send the message"}
        </NativeSelectOption>
        {offersWord && <NativeSelectOption value="word">Show other words</NativeSelectOption>}
        {offersLeaving && (
          <NativeSelectOption value="leave-out">Leave this part out</NativeSelectOption>
        )}
      </NativeSelect>
      {shown === "word" && (
        <form
          className="flex gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (changed && word.trim() !== "") saveWord();
          }}
        >
          <Input
            aria-label={`Words to show when ${path} is missing`}
            data-testid="when-missing.word"
            value={word}
            placeholder="there"
            disabled={blocked}
            onChange={(event) => setWord(event.target.value)}
            className="h-7 text-[13px] md:text-[13px]"
          />
          <Button
            type="submit"
            size="sm"
            data-testid="when-missing.save"
            data-editor-control=""
            disabled={blocked || !changed || word.trim() === ""}
          >
            Save
          </Button>
        </form>
      )}
      {!offersWord && !planned.ok && (
        <p data-testid="when-missing.limit" className="text-muted-foreground text-xs">
          {planned.reason}
        </p>
      )}
      {!offersLeaving && shownWhen !== null && (
        <p data-testid="when-missing.condition" className="text-muted-foreground text-xs">
          This section is already left out when {shownWhen} has no value.
        </p>
      )}
      {others > 0 && (
        <p className="text-muted-foreground text-xs">
          {countOf(others + 1, "message")} show these words.
        </p>
      )}
      {problem !== null && (
        <p role="alert" className="text-status-error text-xs">
          {problem}
        </p>
      )}
      <SeeWithout path={path} />
    </div>
  );
}

/** What stands in for each field of a text when somebody has no value for it. */
export function WhenMissing({
  message,
  element,
  text,
  section,
  blocked,
}: {
  readonly message: MessageSource;
  readonly element: AuthoredElement;
  /** The text as it is written, not as somebody is changing it. */
  readonly text: string;
  readonly section: SourceRange | undefined;
  readonly blocked: boolean;
}) {
  return textFields(message, text)
    .filter(({ path }) => fieldPaths(message).includes(path))
    .map((field) => (
      <MissingField
        key={`${field.path}:${field.fallback?.word}`}
        message={message}
        element={element}
        text={text}
        field={field}
        section={section}
        blocked={blocked}
      />
    ));
}

/** Who sees a section: everybody, or those with a value for one field. */
export function ShowWhen({
  message,
  section,
  blocked,
}: {
  readonly message: MessageSource;
  readonly section: SourceRange;
  readonly blocked: boolean;
}) {
  const id = useId();
  const { applyProjectEdit } = useEditorStore((state) => state.actions);
  const { template, trace, files } = message;
  const source = files[trace.entry] ?? "";
  const now = conditionOf(source, trace.entry, section);
  const paths = fieldPaths(message);
  if (paths.length === 0 && now === null) return null;
  const options = now === null || paths.includes(now) ? paths : [now, ...paths];
  return (
    <section
      aria-label="Show this section"
      className="border-border/70 grid gap-1.5 border-b py-3.5"
    >
      <label htmlFor={id} className="text-xs font-medium">
        Show this section
      </label>
      <NativeSelect
        id={id}
        size="sm"
        className="w-full"
        disabled={blocked}
        data-testid="show-when"
        value={now ?? ""}
        onChange={(event) => {
          const path = event.target.value;
          const result = conditionEdit(source, trace.entry, section, path === "" ? null : path);
          if (result.ok && result.edits.length > 0)
            void applyProjectEdit({
              template,
              revision: trace.revision,
              file: trace.entry,
              replacements: result.edits,
            });
        }}
      >
        <NativeSelectOption value="">Always</NativeSelectOption>
        {options.map((path) => (
          <NativeSelectOption key={path} value={path}>
            When {path} has a value
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </section>
  );
}
