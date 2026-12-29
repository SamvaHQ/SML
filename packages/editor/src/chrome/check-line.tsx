import type { SenderWarning } from "@samva/editor/host";

import { countOf } from "../state/project";
import { FindingText } from "./finding-text";
import { messageName } from "./message-values";
import type { Check } from "./use-check";

/** One thing senders have to change, with every message that asks for it. */
interface SharedWarning {
  readonly warning: SenderWarning;
  readonly templates: ReadonlyArray<string>;
}

/** Messages that ask the same of their senders for the same reason are told as one. */
const shared = (warnings: ReadonlyArray<SenderWarning>): ReadonlyArray<SharedWarning> =>
  [
    ...Map.groupBy(warnings, ({ message, notes, fix }) => JSON.stringify([message, notes, fix])),
  ].map(([, same]) => ({
    warning: same[0]!,
    templates: [...new Set(same.map(({ template }) => template))],
  }));

/** What an edit asks of the code that sends the messages. The reason and a way out wait inside. */
function SenderWarnings({
  warnings,
  named,
}: {
  readonly warnings: ReadonlyArray<SenderWarning>;
  /** Whether to say which message each is about, for an edit that reaches several. */
  readonly named: boolean;
}) {
  return (
    <ul className="m-0 grid list-none gap-1.5 p-0">
      {shared(warnings).map(({ warning, templates }) => (
        <li
          key={JSON.stringify([templates, warning.path, warning.message])}
          className="flex min-w-0 items-baseline gap-1.5"
        >
          <span aria-hidden className="bg-status-warning size-1.5 shrink-0 rounded-full" />
          <div className="min-w-0 break-words">
            <p data-testid="message-value.warning">
              <FindingText text={warning.message} />
            </p>
            {named && (
              <p className="text-muted-foreground">{templates.map(messageName).join(", ")}</p>
            )}
            {(warning.notes !== undefined || warning.fix !== undefined) && (
              <details className="text-muted-foreground">
                <summary
                  data-testid="message-value.why"
                  className="focus-visible:ring-ring/50 w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-3"
                >
                  Why, and what to do
                </summary>
                {warning.notes !== undefined && (
                  <p className="mt-1">
                    <FindingText text={warning.notes} />
                  </p>
                )}
                {warning.fix !== undefined && (
                  <p className="mt-1">
                    <FindingText text={warning.fix} />
                  </p>
                )}
              </details>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** What the check of a change came to: its reach, or the reason it cannot be made. */
export function CheckLine({
  check,
  invalid,
}: {
  readonly check: Check;
  /** Why the text cannot be written at all, found without asking the project. */
  readonly invalid: string | null;
}) {
  if (invalid !== null || (check.status === "answered" && !check.result.ok)) {
    const refusal =
      invalid ??
      (check.status === "answered" && !check.result.ok
        ? check.result.diagnostics[0]?.message
        : undefined);
    return (
      <p role="alert" data-testid="message-value.refusal" className="text-status-error text-xs">
        {refusal ?? "This change cannot be made."}
      </p>
    );
  }
  if (check.status === "none") return null;
  if (check.status === "checking")
    return (
      <p role="status" className="text-muted-foreground text-xs">
        Checking what this changes…
      </p>
    );
  if (!check.result.ok) return null;
  const { warnings = [], templates } = check.result;
  const changed = templates.filter((entry) => entry.examples.length > 0);
  return (
    // Many messages can share a file. What is said about them scrolls, so the way to save stays.
    <div
      role="status"
      className="text-foreground samva-editor-scroll grid max-h-40 gap-1.5 overflow-y-auto text-xs"
    >
      <p data-testid="message-value.reach">
        {changed.length === 0
          ? "No example shows a difference."
          : `Changes ${changed.length === 1 ? messageName(changed[0]!.id) : `${countOf(changed.length, "message")}: ${changed.map(({ id }) => messageName(id)).join(", ")}`}.`}
      </p>
      {warnings.length > 0 && <SenderWarnings warnings={warnings} named={templates.length > 1} />}
    </div>
  );
}
