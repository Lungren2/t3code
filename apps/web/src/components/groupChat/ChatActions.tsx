import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type GroupChatMessage, type GroupChatRoom } from "@t3tools/contracts/groupChat";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { groupChatKey } from "@t3tools/contracts/groupChat";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { ForwardIcon, InboxIcon, MessagesSquareIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { randomUUID } from "../../lib/utils";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { useChatEnabled, useChatCommand, useOpenConversation, useChatHead } from "./useGroupChat";
import { VoiceNoteLabel } from "./VoiceNote";
import { groupMessageCaption } from "./groupMessageCaption";

type ForwardSource =
  | { room: GroupChatRoom; message: GroupChatMessage }
  | { threadRef: ScopedThreadRef; messageId: string; text: string; user: boolean };

export function ThreadInboxButton({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const { threadId, environmentId } = threadRef;
  const { enabled, unread } = useChatHead(environmentId, { threadId });
  const open = useOpenConversation();
  const label = unread ? gt`Unread messages in thread inbox` : gt`Thread inbox`;
  if (!enabled) return null;
  return (
    <div className="relative [-webkit-app-region:no-drag]">
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={label}
        title={label}
        onClick={() => open(environmentId, { threadId })}
      >
        <InboxIcon />
      </Button>
      {unread && (
        <span className="pointer-events-none absolute end-0 top-0 size-2 rounded-full bg-info" />
      )}
    </div>
  );
}

export function ForwardText(source: Extract<ForwardSource, { threadRef: ScopedThreadRef }>) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { environmentId } = source.threadRef;
  const enabled = useChatEnabled(environmentId);
  if (!enabled) return null;
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Forward message`}
        title={gt`Forward message`}
        onClick={() => setOpen(true)}
      >
        <ForwardIcon />
      </Button>
      {open && (
        <ForwardDialog environmentId={environmentId} source={source} close={() => setOpen(false)} />
      )}
    </>
  );
}

export function ForwardDialog({
  environmentId,
  source,
  close,
}: {
  environmentId: EnvironmentId;
  source: ForwardSource;
  close: () => void;
}) {
  const gt = useGT();
  const threads = useVisibleThreadShells().filter(
    (t) => t.environmentId === environmentId && t.archivedAt === null,
  );
  const m = useMessages();
  const projects = useProjects();
  const run = useChatCommand(environmentId);
  const [filter, setFilter] = useState("");
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(randomUUID);
  const [failure, setFailure] = useState<string | null>(null);
  const skip = "room" in source ? groupChatKey(source.room) : null;
  const groups = new Map(
    threads.flatMap((t) => (t.group ? [[t.group.id, t.group.name] as const] : [])),
  );
  const projectTitles = new Map(
    projects.filter((p) => p.environmentId === environmentId).map((p) => [p.id, p.title]),
  );
  const choices = [
    ...Array.from(groups, ([groupId, title]) => ({
      room: { groupId },
      title,
      detail: gt`Group chat`,
    })),
    ...threads.map((t) => ({
      room: { threadId: t.id },
      title: t.dmName ?? t.title,
      detail: projectTitles.get(t.projectId) ?? gt`Thread`,
    })),
  ].filter((choice) => groupChatKey(choice.room) !== skip);
  const chosen = choices.find((c) => groupChatKey(c.room) === target);
  const body = "room" in source ? groupMessageCaption(source.message) : source.text;
  const voice = "room" in source ? source.message.voice : undefined;
  const images = "room" in source ? source.message.attachments : undefined;
  const [excerpt, setExcerpt] = useState(body);
  const send = async () => {
    if (!chosen || busy) return;
    setBusy(true);
    try {
      await run({
        room: chosen.room,
        action:
          "room" in source
            ? {
                type: "forward",
                id: requestId,
                source: { room: source.room, id: source.message.id },
                ...(images?.length ? { includeImages: true as const } : {}),
                ...(voice ? { includeVoice: true as const } : {}),
              }
            : {
                type: "share",
                id: requestId,
                threadId: source.threadRef.threadId,
                messageId: source.messageId,
                text: excerpt,
                user: source.user,
              },
      });
      toastManager.add({ type: "success", title: gt`Forwarded to ${{ title: chosen.title }}` });
      close();
    } catch (error) {
      setFailure(thrownErrorMessage(error, m) ?? gt`Forward failed.`);
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) close();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Forward message</T>
          </DialogTitle>
          <DialogDescription>
            {voice ? (
              <T>This forwards the recording and its transcript.</T>
            ) : images?.length ? (
              <>
                {gt`Attached images`}: {images.length}
              </>
            ) : (
              <T>
                Only this text and its author. No attachments, surrounding messages or notifications
                to mentioned threads.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {"room" in source ? (
            <div
              dir="auto"
              className="mb-3 max-h-36 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm wrap-anywhere"
            >
              {voice && (
                <div className="mb-1 font-medium">
                  <VoiceNoteLabel durationMs={voice.durationMs} />
                </div>
              )}
              {!source.message.imageOnly && body}
              {voice && (
                <p dir="auto" className="mt-1 text-muted-foreground">
                  {voice.transcript}
                </p>
              )}
              {images?.map((image) => (
                <div key={image.id}>
                  📷 <bdi>{image.name}</bdi>
                </div>
              ))}
            </div>
          ) : (
            <>
              <textarea
                className="w-full resize-y rounded-lg border bg-muted p-3 text-sm"
                rows={4}
                aria-label={gt`Text to forward`}
                value={excerpt}
                onChange={(e) => setExcerpt(e.target.value)}
                disabled={busy}
              />
              {excerpt.length > 8000 && (
                <p className="text-sm text-destructive-foreground">
                  <T>Choose an excerpt of up to 8,000 characters.</T>
                </p>
              )}
            </>
          )}
          <Input
            placeholder={gt`Find a group or thread`}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setTarget(null);
            }}
          />
          <div className="mt-2 max-h-56 overflow-y-auto overscroll-contain">
            {choices
              .filter((c) =>
                (c.title + " " + c.detail).toLowerCase().includes(filter.trim().toLowerCase()),
              )
              .slice(0, 80)
              .map((c) => (
                <button
                  key={groupChatKey(c.room)}
                  type="button"
                  disabled={busy}
                  aria-pressed={target === groupChatKey(c.room)}
                  onClick={() => setTarget(groupChatKey(c.room))}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-start text-sm hover:bg-accent aria-pressed:bg-accent"
                >
                  {"groupId" in c.room ? (
                    <MessagesSquareIcon className="size-4 shrink-0" />
                  ) : (
                    <InboxIcon className="size-4 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  <span className="max-w-32 truncate text-xs text-muted-foreground">
                    {c.detail}
                  </span>
                </button>
              ))}
          </div>
          {failure && <p role="alert">{failure}</p>}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={
              busy ||
              !chosen ||
              (!excerpt.trim() && !images?.length && !voice) ||
              excerpt.length > 8000
            }
            onClick={() => void send()}
          >
            {chosen ? gt`Forward to ${{ name: chosen.title.slice(0, 22) }}` : gt`Forward`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
