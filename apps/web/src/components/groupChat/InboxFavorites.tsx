import { type ChatFavorite } from "@t3tools/contracts/groupChat";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { ArrowUpRightIcon, StarIcon } from "lucide-react";
import { Suspense, useState, useEffect, useEffectEvent } from "react";
import { T, useGT } from "gt-react";
import { Button } from "../ui/button";
import ChatMarkdown from "../ChatMarkdown";
import {
  Dialog,
  DialogTrigger,
  DialogPopup,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";
import {
  GroupImages,
  OriginalMessage,
  useOriginalRead,
  type OriginalRead,
} from "./ConversationMessage";
import { groupMessageCaption } from "./groupMessageCaption";
import { VoiceNote } from "./VoiceNote";
import { useSupportsFavorites } from "./FavoriteStar";
import type { useChatCommand } from "./useGroupChat";

// Stars and messages have independent cursors. Keep stars as references: they
// must never count as posts, unread messages or prompts for the thread.
export function useInboxFavorites(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
  version: number,
  run: ReturnType<typeof useChatCommand>,
  failed: (cause: unknown) => string,
) {
  const enabled = useSupportsFavorites(environmentId) && !!threadId;
  const [saved, setSaved] = useState<{
    rows: readonly ChatFavorite[];
    more: boolean;
    version: number;
  }>({ rows: [], more: false, version });
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const read = async (before?: number) => {
    const result = await run({
      room: { threadId: threadId! },
      action: { type: "favorites", ...(before ? { before } : {}) },
    });
    return { rows: result.favorites ?? [], more: result.more };
  };
  // Reconcile the loaded window on a save, removal or source rewind, even
  // when it affects a page above the newest ten items.
  const refresh = useEffectEvent(async (signal: AbortSignal) => {
    const items: ChatFavorite[] = [];
    const oldest = saved.rows.at(-1)?.seq;
    let page;
    do {
      page = await read(items.at(-1)?.seq);
      if (signal.aborted) return;
      items.push(...page.rows);
    } while (page.more && page.rows.length && oldest !== undefined && items.at(-1)!.seq > oldest);
    return { rows: items, more: page.more };
  });
  const onError = useEffectEvent((cause: unknown) => setError(failed(cause)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The inbox head carries independent revisions for agent and user saves.
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void refresh(controller.signal).then(
      (result) => {
        if (!result || controller.signal.aborted) return;
        setSaved({ ...result, version });
        setLoading(false);
        setError(null);
      },
      (cause) => {
        if (controller.signal.aborted) return;
        setLoading(false);
        onError(cause);
      },
    );
    return () => controller.abort();
  }, [enabled, version]);

  async function earlier() {
    const page = await read(saved.rows.at(-1)?.seq);
    setSaved((previous) =>
      previous.version === version
        ? { rows: [...previous.rows, ...page.rows], more: page.more, version }
        : previous,
    );
  }
  async function remove(seq: number) {
    try {
      await run({ room: { threadId: threadId! }, action: { type: "removeFavorite", seq } });
      setSaved((old) => ({ ...old, rows: old.rows.filter((r) => r.seq !== seq) }));
    } catch (cause) {
      setError(failed(cause));
    }
  }
  return {
    rows: enabled ? saved.rows : [],
    more: enabled && saved.more,
    loading: enabled && loading,
    error,
    earlier,
    remove,
  };
}

export function InboxFavorite({
  environmentId,
  row,
  remove,
}: {
  environmentId: EnvironmentId;
  row: ChatFavorite;
  remove: (seq: number) => Promise<void>;
}) {
  const gt = useGT();
  const caption = groupMessageCaption(row);
  return (
    <article className="w-full max-w-2xl min-w-0 space-y-2 self-center rounded-xl border bg-card p-3 text-sm text-card-foreground">
      <div className="flex items-center gap-2 text-xs">
        <strong className="min-w-0 truncate">
          {row.author.threadId ? row.author.title : gt`You`}
        </strong>
        <span className="shrink-0 text-muted-foreground">
          {"groupId" in row.source ? gt`Group chat` : gt`Thread`}
        </span>
        <span className="ms-auto shrink-0 text-muted-foreground">
          {[row.userSaved && gt`You`, row.agentSaved && gt`Agent`].filter(Boolean).join(" + ")}
        </span>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          onClick={() => void remove(row.seq)}
          aria-label={gt`Remove from favorites`}
          title={gt`Remove from favorites`}
        >
          <StarIcon className="fill-current" />
        </Button>
      </div>
      {row.attachments?.length ? (
        <GroupImages environmentId={environmentId} attachments={row.attachments} />
      ) : null}
      {row.voice && <VoiceNote voice={row.voice} />}
      {caption && <ChatMarkdown text={caption} cwd={undefined} lineBreaks parseRawHtml={false} />}
      {"groupId" in row.source && (
        <FavoriteOriginal
          environmentId={environmentId}
          groupId={row.source.groupId}
          messageId={row.messageId}
        />
      )}
    </article>
  );
}

function FavoriteOriginal({
  environmentId,
  groupId,
  messageId,
}: {
  environmentId: EnvironmentId;
  groupId: string;
  messageId: string;
}) {
  const gt = useGT();
  const read = useOriginalRead(environmentId, groupId);
  const [result, setResult] = useState<OriginalRead | null>(null);
  const load = () => setResult(read(messageId));
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) load();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) setResult(null);
      }}
    >
      <DialogTrigger render={<Button variant="outline" size="compact" />}>
        {gt`Open original`}
        <ArrowUpRightIcon />
      </DialogTrigger>
      <DialogPopup className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{gt`Original message`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <Suspense
            fallback={
              <span role="status">
                <T>Loading…</T>
              </span>
            }
          >
            {result && (
              <OriginalMessage
                environmentId={environmentId}
                result={result}
                retry={load}
                showOutput
              />
            )}
          </Suspense>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
