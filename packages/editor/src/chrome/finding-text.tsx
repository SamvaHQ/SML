import type { TemplateDiagnostic } from "@samva/markup/diagnostics";
import { Fragment } from "react";

import { useEditorStore } from "../state/context";
import type { SourcePlace } from "../state/store";
import { Button } from "../ui/button";

// Findings are written for a terminal, where a name stands between backticks. On screen it is code.

/** The same words where nothing can be styled: a label, or an announcement. */
// oxlint-disable-next-line react/only-export-components -- The two readings of one text belong together.
export const plainFinding = (text: string): string => text.replaceAll(/`([^`]+)`/g, "$1");

/** A finding's words, with the names in it set as code. */
export function FindingText({ text }: { readonly text: string }) {
  return (
    <>
      {text.split(/`([^`]+)`/).map((piece, index) =>
        index % 2 === 0 ? (
          <Fragment key={index}>{piece}</Fragment>
        ) : (
          <code key={index} className="font-mono text-[0.95em] [overflow-wrap:anywhere]">
            {piece}
          </code>
        ),
      )}
    </>
  );
}

/** Opens Source with the text a finding is about selected, where this message reads its file. */
export function ShowSource({
  finding: { origins, span },
  onShown,
}: {
  readonly finding: TemplateDiagnostic;
  readonly onShown?: (() => void) | undefined;
}) {
  const [origin] = origins;
  return origin === undefined || span === undefined ? null : (
    <SourceButton
      place={{ file: origin.fileName, ...span }}
      line={origin.lineNumber}
      onShown={onShown}
    />
  );
}

function SourceButton({
  place,
  line,
  onShown,
}: {
  readonly place: SourcePlace;
  readonly line: number;
  readonly onShown: (() => void) | undefined;
}) {
  const { openSource } = useEditorStore((state) => state.actions);
  const readable = useEditorStore((state) => state.doc?.message?.files[place.file] !== undefined);
  if (!readable) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      data-testid="finding.source"
      data-editor-control=""
      aria-label={`Show source: ${place.file}, line ${line}`}
      onClick={() => {
        openSource(place);
        onShown?.();
      }}
    >
      Show source
    </Button>
  );
}
