import type { MessageSource } from "@samva/editor/host";

import { useEditorStore } from "../state/context";
import { countOf } from "../state/project";
import { Button } from "../ui/button";
import { exampleFile } from "./message-values";
import { GroupLabel } from "./ui";

/** A file the message reads, and how many messages read it. */
function FileRow({ message, file }: { readonly message: MessageSource; readonly file: string }) {
  const { openSource } = useEditorStore((state) => state.actions);
  const readers = message.readers[file]?.length ?? 1;
  return (
    <li>
      <Button
        variant="ghost"
        size="sm"
        data-testid={`message-files.${file}`}
        data-editor-control=""
        title={`Show ${file}`}
        onClick={() => openSource({ file, start: 0, end: 0 })}
        className="h-7 w-full justify-between gap-3 px-1.5 text-left font-normal"
      >
        <span className="min-w-0 truncate font-mono text-[11.5px]">
          {file.split("/").slice(-2).join("/")}
        </span>
        {readers > 1 && (
          <span className="text-muted-foreground shrink-0 text-[11px]">
            {countOf(readers, "message")}
          </span>
        )}
      </Button>
    </li>
  );
}

function FileGroup({
  title,
  note,
  message,
  files,
}: {
  readonly title: string;
  readonly note: string;
  readonly message: MessageSource;
  readonly files: ReadonlyArray<string>;
}) {
  if (files.length === 0) return null;
  return (
    <section aria-label={title} className="border-border-subtle border-b py-3 last:border-b-0">
      <GroupLabel>{title}</GroupLabel>
      <p className="text-muted-foreground mb-1.5 text-xs">{note}</p>
      <ul className="-mx-1.5 my-0 list-none p-0">
        {files.map((file) => (
          <FileRow key={file} message={message} file={file} />
        ))}
      </ul>
    </section>
  );
}

/** What an HTML message is made of: its own file, the parts and look it shares, and its example. */
export function MessageFiles({ message }: { readonly message: MessageSource }) {
  // A generated input is in no file; the example it was made from is.
  const example = useEditorStore(
    (state) => state.doc?.generated?.example ?? state.doc?.fixture ?? null,
  );
  const { entry } = message.trace;
  const shown = exampleFile(message, example);
  const text = Object.keys(message.files);
  return (
    <>
      <p
        data-testid="inspector.document.hint"
        className="border-border-subtle text-muted-foreground border-b py-3 text-xs"
      >
        Select any part of the message to see where it comes from and change it.
      </p>
      <FileGroup
        title="This message"
        note="Edit the text and structure here."
        message={message}
        files={[entry, ...text.filter((file) => file.endsWith("/prepare.js"))]}
      />
      <FileGroup
        title="Shared"
        note="Changes here affect every message that uses these files."
        message={message}
        files={text.filter((file) => file.endsWith(".css") || file.startsWith("components/"))}
      />
      <FileGroup
        title="Example"
        note="Sample data from your app."
        message={message}
        files={shown === undefined ? [] : [shown]}
      />
    </>
  );
}
