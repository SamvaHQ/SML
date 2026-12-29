import {
  editSmsChannel,
  readSmsChannel,
  type ChannelSegment,
  type SmsChannelForm,
} from "@samva/markup/edit";
import { useMemo, useRef } from "react";

import { AssistantRail } from "../chrome/assistant-rail";
import { CaseNotice, CaseRefusal } from "../chrome/generated-case";
import { fieldClass } from "../chrome/ui-classes";
import { useEditorStore } from "../state/context";
import { SourceWorkspace } from "./source-workspace";
import { useChannelEdit } from "./use-channel-edit";
import {
  Diagnostics,
  EditRefusal,
  LockedRegion,
  SmsCounter,
  VariableList,
  WorkspacePanel,
} from "./workspace-ui";

type SmsChange = Parameters<typeof editSmsChannel>[1];

function SmsPreviewEditor({
  segments,
  editable,
  onChange,
}: {
  readonly segments: ReadonlyArray<ChannelSegment>;
  readonly editable: boolean;
  readonly onChange: (segment: number, text: string) => void;
}) {
  const composing = useRef(false);

  return (
    <div className="bg-muted text-foreground rounded-[18px] px-4 py-3 text-[14px] whitespace-pre-wrap">
      {segments.map((segment, index) =>
        segment.kind === "locked" ? (
          <span
            key={`locked-${index}`}
            contentEditable={false}
            title="Locked structure — edit in Source"
            data-testid="sms-workspace.locked-segment"
            className="border-border bg-surface-inset text-muted-foreground mx-0.5 inline-flex rounded-md border border-dashed px-1.5 py-0.5 font-mono text-[11.5px]"
          >
            {segment.summary}
          </span>
        ) : (
          <span
            key={`text-${index}`}
            role="textbox"
            aria-label={`SMS message preview segment ${index + 1}`}
            data-testid={`sms-workspace.preview-segment.${index + 1}`}
            aria-multiline="true"
            contentEditable={editable ? "plaintext-only" : false}
            suppressContentEditableWarning
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={(event) => {
              composing.current = false;
              onChange(index, event.currentTarget.textContent ?? "");
            }}
            onInput={(event) => {
              if (!composing.current) onChange(index, event.currentTarget.textContent ?? "");
            }}
            className="focus:bg-background focus-visible:ring-ring/50 rounded-sm outline-none focus-visible:ring-[3px]"
          >
            {segment.text}
          </span>
        ),
      )}
    </div>
  );
}

function SmsForm({
  form,
  editable,
  onEdit,
}: {
  readonly form: SmsChannelForm;
  readonly editable: boolean;
  readonly onEdit: (change: SmsChange, key?: string) => void;
}) {
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <span className="text-[12.5px] font-medium">Message body</span>
        {form.segments.map((segment, index) =>
          segment.kind === "locked" ? (
            <LockedRegion key={`locked-${index}`} summary={segment.summary} />
          ) : (
            <textarea
              key={`text-${index}`}
              aria-label={`Message body segment ${index + 1}`}
              data-testid={`sms-workspace.body-segment.${index + 1}`}
              value={segment.text}
              disabled={!editable}
              onChange={(event) =>
                onEdit({ kind: "text", segment: index, text: event.target.value }, `sms-${index}`)
              }
              rows={5}
              className={`${fieldClass} resize-y py-2`}
            />
          ),
        )}
      </div>
      <VariableList variables={form.variables} />
    </div>
  );
}

/** Shared SMS form, build diagnostics, segment preview, and raw source surface. */
export function SmsWorkspace() {
  const doc = useEditorStore((state) => state.doc);
  const editable = useEditorStore((state) => state.sourceEditable);
  const refusal = useEditorStore((state) => state.sourceEditError);
  const view = useEditorStore((state) => state.workspaceView);
  const edit = useChannelEdit(editSmsChannel);
  const authoredSource = doc?.origin.authoredSource ?? "";
  const form = useMemo(() => readSmsChannel(authoredSource), [authoredSource]);
  const render = doc?.channel === "sms" ? doc.render : null;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <WorkspacePanel>
        {view === "source" ? (
          <SourceWorkspace />
        ) : (
          <>
            <CaseNotice />
            <div className="flex min-h-0 min-w-0 flex-1">
              <aside className="samva-editor-scroll border-border bg-background w-[380px] shrink-0 overflow-y-auto border-r p-4">
                <div className="grid gap-4">
                  <Diagnostics diagnostics={doc?.diagnostics ?? []} />
                  <EditRefusal reason={refusal} />
                  <SmsForm form={form} editable={editable} onEdit={edit} />
                </div>
              </aside>
              <main className="samva-editor-workspace samva-editor-scroll min-w-0 flex-1 overflow-auto p-8">
                {doc?.generated !== undefined && render === null ? (
                  <div className="mx-auto max-w-[420px]">
                    <CaseRefusal shown={doc.generated} />
                  </div>
                ) : (
                  <div className="border-border bg-background mx-auto max-w-[420px] rounded-[28px] border p-5 shadow-[var(--shadow-lg)]">
                    <div
                      data-testid="sms-workspace.preview-heading"
                      className="border-border-subtle text-muted-foreground mb-5 border-b pb-3 text-center text-[12px] font-medium"
                    >
                      SMS preview
                    </div>
                    <SmsPreviewEditor
                      segments={form.segments}
                      editable={editable}
                      onChange={(segment, text) =>
                        edit({ kind: "text", segment, text }, `sms-${segment}`)
                      }
                    />
                    {render !== null && (
                      <SmsCounter text={render.text} className="mt-4 text-center text-[11.5px]" />
                    )}
                  </div>
                )}
              </main>
              <AssistantRail />
            </div>
          </>
        )}
      </WorkspacePanel>
    </div>
  );
}
