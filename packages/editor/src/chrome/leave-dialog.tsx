import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";

import { useEditorStore } from "../state/context";
import { unsavedDrafts } from "../state/value-drafts";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";

/** Asks before text that is not in any file yet is given up by opening something else. */
export function LeaveDialog() {
  const { leaving, texts } = useEditorStore(
    useShallow((state) => ({ leaving: state.leaving, texts: state.valueDrafts })),
  );
  const { stay } = useEditorStore((state) => state.actions);
  const unsaved = unsavedDrafts(texts);
  const holding = unsaved.length > 0;
  useEffect(() => {
    if (!holding) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [holding]);
  return (
    <AlertDialog
      open={leaving !== null}
      onOpenChange={(open) => {
        if (!open) stay();
      }}
    >
      <AlertDialogContent data-testid="editor.leave-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
          <AlertDialogDescription>
            {unsaved.length === 1 && unsaved[0]!.text.length <= 80
              ? `You typed “${unsaved[0]!.text}” and have not saved it.`
              : "You have changes that are not saved."}{" "}
            Leaving this message drops them.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="editor.leave-dialog.stay">Keep editing</AlertDialogCancel>
          <Button
            variant="destructive"
            data-testid="editor.leave-dialog.leave"
            onClick={() => {
              stay();
              leaving?.();
            }}
          >
            Leave
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
