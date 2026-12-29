import { countOf } from "../state/project";
import { messageName } from "./message-values";
import type { Check } from "./use-check";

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
  const changed = check.result.templates.filter((entry) => entry.examples.length > 0);
  return (
    <p role="status" data-testid="message-value.reach" className="text-foreground text-xs">
      {changed.length === 0
        ? "No example shows a difference."
        : `Changes ${changed.length === 1 ? messageName(changed[0]!.id) : `${countOf(changed.length, "message")}: ${changed.map(({ id }) => messageName(id)).join(", ")}`}.`}
    </p>
  );
}
