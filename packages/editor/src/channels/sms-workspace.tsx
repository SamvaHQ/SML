import { editSmsChannel, readSmsChannel, type SmsChannelForm } from "@samva/markup/edit";
import { useMemo } from "react";

import { CaseNotice, CaseRefusal } from "../chrome/generated-case";
import { fieldClass } from "../chrome/ui-classes";
import { useEditorStore } from "../state/context";
import { ChannelPanes } from "./channel-panes";
import { MessageText, SegmentField } from "./message-text";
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
            <SegmentField
              key={`text-${index}`}
              text={segment.text}
              last={index === form.segments.length - 1}
              label={`Message body segment ${index + 1}`}
              testId={`sms-workspace.body-segment.${index + 1}`}
              editable={editable}
              rows={5}
              onChange={(text) => onEdit({ kind: "text", segment: index, text }, `sms-${index}`)}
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
            <ChannelPanes
              formClassName="w-[380px]"
              form={
                <div className="grid gap-4">
                  <Diagnostics diagnostics={doc?.diagnostics ?? []} />
                  <EditRefusal reason={refusal} />
                  <SmsForm form={form} editable={editable} onEdit={edit} />
                </div>
              }
              preview={
                doc?.generated !== undefined && render === null ? (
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
                    <MessageText
                      segments={form.segments}
                      editable={editable}
                      label={(index) => `SMS message preview segment ${index + 1}`}
                      testId={(index) => `sms-workspace.preview-segment.${index + 1}`}
                      lockedTestId="sms-workspace.locked-segment"
                      placeholder="Write your message"
                      onChange={(segment, text) =>
                        edit({ kind: "text", segment, text }, `sms-${segment}`)
                      }
                      className="bg-muted text-foreground rounded-[18px] px-4 py-3 text-[14px]"
                    />
                    {render !== null && (
                      <SmsCounter text={render.text} className="mt-4 text-center text-[11.5px]" />
                    )}
                  </div>
                )
              }
            />
          </>
        )}
      </WorkspacePanel>
    </div>
  );
}
