import { Collapsible } from "@base-ui/react/collapsible";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { isDesignable } from "../state/store";
import { Button } from "../ui/button";
import { ChevronDown, Pen } from "./editor-icons";
import { cn, focusRing } from "./ui-classes";

const fromLabel = (from: { email: string; name?: string | undefined } | undefined): string =>
  from === undefined
    ? "No default sender"
    : from.name
      ? `${from.name} <${from.email}>`
      : from.email;

function SenderRow({
  label,
  value,
  testId,
}: {
  readonly label: string;
  readonly value: string;
  readonly testId: string;
}) {
  return (
    <div data-testid={testId} className="flex min-w-0 gap-3 text-xs">
      <dt className="text-muted-foreground w-14 shrink-0">{label}</dt>
      <dd className="text-foreground m-0 min-w-0 break-words">{value}</dd>
    </div>
  );
}

/**
 * What an inbox shows before the message is opened: the subject and the preview text, above the
 * rendered email. Selecting it opens them in the inspector. The sender is a default each send can
 * replace, so it stays closed, and is left out where the template holds none and none can be set.
 */
export function EnvelopeCard() {
  const { doc, render, selected, metadataEditable, designable } = useEditorStore(
    useShallow((state) => ({
      doc: state.doc,
      render: state.render,
      selected: state.selection.kind === "envelope",
      metadataEditable: state.metadataEditable,
      designable: isDesignable(state),
    })),
  );
  const { selectEnvelope } = useEditorStore((state) => state.actions);
  const from = doc?.metadata.fromDefault;
  const replyTo = doc?.metadata.replyToDefault ?? [];
  const subject = render?.subject ?? "";
  const preheader = render?.preheader ?? "";
  const hasSender = metadataEditable || from !== undefined || replyTo.length > 0;

  return (
    <Collapsible.Root
      data-slot="editor-envelope"
      onClick={(event) => {
        event.stopPropagation();
        selectEnvelope();
      }}
      className={cn(
        "bg-card text-card-foreground mb-3 cursor-pointer rounded-lg border transition-[border-color,box-shadow]",
        selected
          ? "border-accent-email shadow-[0_0_0_1px_var(--accent-email)]"
          : "border-border hover:border-sel-mid",
      )}
    >
      <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
        <button
          type="button"
          aria-label="Edit the subject and preview text"
          data-testid="envelope.select"
          onClick={(event) => {
            event.stopPropagation();
            selectEnvelope();
          }}
          className={cn("min-w-0 flex-1 rounded-sm text-left", focusRing)}
        >
          <span
            data-testid="envelope.subject-value"
            className={cn(
              "block text-[13px] leading-5 font-medium break-words",
              subject === "" && "text-placeholder font-normal",
            )}
          >
            {subject === "" ? "No subject" : subject}
          </span>
          <span
            data-testid="envelope.preview-value"
            className={cn(
              "text-muted-foreground block text-xs leading-[18px] break-words",
              preheader === "" && "text-placeholder",
            )}
          >
            {preheader === "" ? "No preview text" : preheader}
          </span>
        </button>
        {hasSender && (
          <Collapsible.Trigger
            data-testid="envelope.expand"
            data-editor-control=""
            onClick={(event) => event.stopPropagation()}
            render={
              <Button
                variant="ghost"
                size="xs"
                className="text-muted-foreground group/sender shrink-0 font-normal"
              />
            }
          >
            Sender
            <ChevronDown className="transition-transform group-data-[panel-open]/sender:rotate-180" />
          </Collapsible.Trigger>
        )}
        {designable && <Pen className="text-muted-foreground mx-2 size-3.5 shrink-0" />}
      </div>
      <Collapsible.Panel>
        <dl className="border-border-subtle m-0 grid gap-1 border-t px-3 py-2">
          <SenderRow label="From" value={fromLabel(from)} testId="envelope.from-row" />
          <SenderRow
            label="Reply-To"
            value={replyTo.length > 0 ? replyTo.join(", ") : "None"}
            testId="envelope.reply-to-row"
          />
        </dl>
        <p className="text-muted-foreground m-0 px-3 pb-2 text-xs">Each send can replace these.</p>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
