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

/** Asks before an edit that is in no file yet is given up by opening something else. */
export function LeaveDialog() {
  const { leaving, texts, images } = useEditorStore(
    useShallow((state) => ({
      leaving: state.leaving,
      texts: state.valueDrafts,
      images: state.pickedImages.size,
    })),
  );
  const { stay, unsaved: dropsEdits, flushSaves } = useEditorStore((state) => state.actions);
  const unsaved = unsavedDrafts(texts);
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => {
      if (!dropsEdits()) return;
      event.preventDefault();
      // An edit still on its way is stored while the author answers. A failed write shows itself.
      void flushSaves().catch(() => {});
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dropsEdits, flushSaves]);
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
            {images === 0 && unsaved.length === 1 && unsaved[0]!.text.length <= 80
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
