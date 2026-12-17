import type { ChatFavorite, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { StarIcon } from "lucide-react";
import { useState, useEffect, useEffectEvent } from "react";
import { useGT, useMessages } from "gt-react";
import { Dialog, DialogPopup, DialogPanel, DialogTitle, DialogHeader } from "../ui/dialog";
import { Button } from "../ui/button";
import ChatMarkdown from "../ChatMarkdown";
import { GroupImages } from "./ConversationMessage";
import { useSupportsFavorites } from "./FavoriteStar";
import { useChatCommand } from "./useGroupChat";

type Props = { environmentId: EnvironmentId; threadId: ThreadId; version: number };

export function InboxFavorites(props: Props) {
  const supported = useSupportsFavorites(props.environmentId);
  const [open, setOpen] = useState(false);
  const gt = useGT();
  if (!supported) return null;
  return (
    <>
      <Button
        variant="ghost-muted"
        size="sm"
        aria-label={gt`Favorites`}
        title={gt`Favorites`}
        onClick={() => setOpen(true)}
      >
        <StarIcon />
        <span className="hidden sm:inline">{gt`Favorites`}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{gt`Favorites`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>{open && <SavedResponses {...props} key={props.threadId} />}</DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function SavedResponses({ environmentId, threadId, version }: Props) {
  const gt = useGT(),
    m = useMessages();
  const [rows, setRows] = useState<readonly ChatFavorite[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState<{ before: number; version: number }>();

  const run = useChatCommand(environmentId);
  const room = { threadId };
  const fail = (cause: unknown) =>
    setError(thrownErrorMessage(cause, m) ?? gt`Could not update the conversation.`);
  const load = useEffectEvent((cursor: number | undefined) =>
    run({ room, action: { type: "favorites", ...(cursor ? { before: cursor } : {}) } }),
  );
  const onError = useEffectEvent(fail);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The server revision includes agent saves and source rewinds.
  useEffect(() => {
    let active = true;
    const before = page?.version === version ? page.before : undefined;
    void load(before).then(
      (result) => {
        if (!active) return;
        setRows((old) =>
          before ? [...old, ...(result.favorites ?? [])] : (result.favorites ?? []),
        );
        setMore(result.more);
        setLoading(false);
        setError(null);
      },
      (cause) => {
        if (active) {
          setLoading(false);
          onError(cause);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [version, page]);
  async function remove(seq: number) {
    try {
      await run({ room, action: { type: "removeFavorite", seq } });
      setRows((old) => old.filter((r) => r.seq !== seq));
    } catch (cause) {
      fail(cause);
    }
  }
  return (
    <div className="flex flex-col gap-4">
      {error && (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      {!error && !loading && !rows.length && (
        <p className="text-sm text-muted-foreground">{gt`No favorites yet`}</p>
      )}
      {rows.map((row) => (
        <article
          key={row.seq}
          className="space-y-2 rounded-xl border bg-card p-3 text-sm text-card-foreground"
        >
          <div className="flex items-center gap-2 text-xs">
            <strong className="min-w-0 truncate">
              {row.author.threadId ? row.author.title : gt`You`}
            </strong>
            <span className="text-muted-foreground">
              {"groupId" in row.source ? gt`Group chat` : gt`Thread`}
            </span>
            <span className="ms-auto text-muted-foreground">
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
          {row.text && (
            <ChatMarkdown text={row.text} cwd={undefined} lineBreaks parseRawHtml={false} />
          )}
        </article>
      ))}
      {loading ? (
        <p className="text-sm">{gt`Loading…`}</p>
      ) : (
        more && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLoading(true);
              setPage({ before: rows.at(-1)!.seq, version });
            }}
          >{gt`Load more`}</Button>
        )
      )}
    </div>
  );
}
