import { type GroupChatEditPreview } from "@t3tools/contracts/groupChat";
import { part, plural, T, useGT } from "gt-react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";

export function GroupEditConfirmation({
  preview,
  busy,
  onCancel,
  onConfirm,
}: {
  preview: GroupChatEditPreview | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const gt = useGT();
  const later = preview ? preview.messageCount - 1 : 0;
  const threads = preview?.threads ?? [];
  const rewinds = later > 0 || threads.length > 0;

  return (
    <AlertDialog
      open={preview !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <AlertDialogPopup aria-busy={busy}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Send edited message?</T>
          </AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            <p>
              {later > 0 ? (
                gt`This replaces your message and removes ${plural({ later }, { one: part`${{ later }} later message`, other: part`${{ later }} later messages` })}. Files won’t be reverted.`
              ) : (
                <T>This replaces your message. Files won’t be reverted.</T>
              )}
            </p>
            {threads.length > 0 && (
              <>
                <p className="mt-4 font-medium text-foreground">
                  <T>DM turns to remove</T>
                </p>
                <ul className="mt-2 divide-y rounded-lg border bg-muted/40 text-start">
                  {threads.map(({ threadId, title, turnCount }) => (
                    <li
                      key={threadId}
                      className="flex items-baseline justify-between gap-3 px-3 py-2"
                    >
                      <bdi className="min-w-0 wrap-anywhere text-foreground">{title}</bdi>
                      <span className="shrink-0 tabular-nums">
                        {gt`${plural({ turnCount }, { one: part`${{ turnCount }} turn`, other: part`${{ turnCount }} turns` })}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose disabled={busy} render={<Button variant="outline" />}>
            <T>Keep editing</T>
          </AlertDialogClose>
          <Button
            variant={rewinds ? "destructive" : "default"}
            disabled={busy || !preview}
            onClick={onConfirm}
          >
            {busy ? <T>Sending…</T> : rewinds ? <T>Rewind and send</T> : <T>Send edit</T>}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
