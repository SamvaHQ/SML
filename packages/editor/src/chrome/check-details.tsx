import type { ReactNode } from "react";

import { useEditorStore } from "../state/context";
import type { CheckItem, CheckPlace } from "../state/types";
import { Button } from "../ui/button";
import { assessmentLabels } from "./assessment-labels";
import { ChevronRight } from "./editor-icons";
import { formatOrigin } from "./email-outline";
import { FindingText, ShowSource } from "./finding-text";

/** The elements a check is about, each a way to the one it names. */
function CheckPlaces({
  places,
  onShown,
}: {
  readonly places: ReadonlyArray<CheckPlace>;
  readonly onShown?: (() => void) | undefined;
}) {
  const { select, showPanel } = useEditorStore((state) => state.actions);
  return (
    <ul className="m-0 mt-1.5 grid list-none gap-1 p-0">
      {places.map(({ instancePath, label, value }) => (
        <li key={instancePath}>
          <Button
            variant="outline"
            data-testid="check.place"
            data-editor-control=""
            onClick={() => {
              select(instancePath);
              showPanel("edit");
              onShown?.();
            }}
            className="h-auto w-full justify-between gap-2 px-2.5 py-1.5 text-left"
          >
            <span className="grid min-w-0">
              <span className="truncate text-[12.5px]">{label}</span>
              <span className="text-muted-foreground font-mono text-[11px] font-normal break-all whitespace-normal">
                {value === "" ? "No address" : value}
              </span>
            </span>
            <ChevronRight className="text-muted-foreground shrink-0" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** The same expandable evidence in the inspector, status popover and preview. */
export function CheckDetails({
  check,
  actions,
  onShown,
}: {
  readonly check: CheckItem;
  readonly actions?: ReactNode;
  /** Told when a finding's source was opened, by what would stay in front of it. */
  readonly onShown?: (() => void) | undefined;
}) {
  if (check.diagnostics === undefined)
    return (
      <div>
        <p className="text-foreground text-[12.5px]">{check.label}</p>
        <p className="text-muted-foreground text-[11.5px]">{check.detail}</p>
        {check.places !== undefined && <CheckPlaces places={check.places} onShown={onShown} />}
      </div>
    );
  return (
    <details className="min-w-0 flex-1" data-testid={`check.${check.id}`}>
      <summary className="text-foreground cursor-pointer text-[12.5px] break-words">
        <FindingText text={check.label} />
        <span className="text-muted-foreground mt-0.5 block text-[11.5px]">{check.detail}</span>
      </summary>
      <div className="mt-2 space-y-3 text-[11.5px] break-words">
        {check.diagnostics.map((diagnostic, index) => (
          <div key={index} className="border-border-subtle border-l pl-2">
            {diagnostic.compatibility !== undefined && (
              <p className="mb-1 font-medium">
                {diagnostic.compatibility.title} ·{" "}
                {assessmentLabels[diagnostic.compatibility.assessment]}
              </p>
            )}
            {/* A lone finding can be the summary itself. */}
            {diagnostic.message !== check.label && (
              <p>
                <FindingText text={diagnostic.message} />
              </p>
            )}
            {diagnostic.clients !== undefined &&
              !diagnostic.clients.every((client) => diagnostic.message.includes(client)) && (
                <p className="mt-1">Clients: {diagnostic.clients.join(", ")}</p>
              )}
            {diagnostic.notes !== undefined && (
              <p className="text-muted-foreground mt-1">
                <FindingText text={diagnostic.notes} />
              </p>
            )}
            {diagnostic.fix !== undefined && (
              <p className="mt-1">
                <FindingText text={diagnostic.fix} />
              </p>
            )}
            {(diagnostic.fixtures?.length ?? 0) > 0 && (
              <p className="mt-1">Fixtures: {diagnostic.fixtures!.join(", ")}</p>
            )}
            {(diagnostic.occurrences ?? [diagnostic.origins]).map((origins, occurrence) =>
              origins.length === 0 ? null : (
                <p key={occurrence} className="text-muted-foreground mt-1 break-all">
                  {origins.map(formatOrigin).join(" → ")}
                </p>
              ),
            )}
            {diagnostic.provenance !== undefined && (
              <p className="text-muted-foreground mt-1">{diagnostic.provenance}</p>
            )}
            <div className="mt-1.5 empty:hidden">
              <ShowSource finding={diagnostic} onShown={onShown} />
            </div>
          </div>
        ))}
        <p className="text-muted-foreground font-mono break-all">{check.diagnostics[0]?.code}</p>
        {actions}
      </div>
    </details>
  );
}
