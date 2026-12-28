import { groupChatKey, type GroupChatRoom } from "@t3tools/contracts/groupChat";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { createContext, use, useState, useEffect, useEffectEvent, type ReactNode } from "react";
import { StarIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useServerConfigs } from "../../state/entities";
import { useRoomSnapshot, useChatCommand } from "./useGroupChat";
import { Button } from "../ui/button";
import { MenuItem } from "../ui/menu";
import { toastManager } from "../ui/toast";

const Stars = createContext<{
  ids: ReadonlySet<string>;
  toggle: (id: string) => Promise<void>;
} | null>(null);
export function useSupportsFavorites(environmentId: EnvironmentId) {
  return useServerConfigs().get(environmentId)?.environment.capabilities?.chatFavorites === true;
}

export function ThreadStars({
  thread,
  children,
}: {
  thread: ScopedThreadRef | null;
  children: ReactNode;
}) {
  return thread ? (
    <FavoriteProvider environmentId={thread.environmentId} room={{ threadId: thread.threadId }}>
      {children}
    </FavoriteProvider>
  ) : (
    children
  );
}

// One subscription per conversation, never a query per response.
export function FavoriteProvider({
  environmentId,
  room,
  children,
}: {
  environmentId: EnvironmentId;
  room: GroupChatRoom;
  children: ReactNode;
}) {
  const supported = useSupportsFavorites(environmentId);
  return supported ? (
    <StarIndex
      key={JSON.stringify([environmentId, groupChatKey(room)])}
      environmentId={environmentId}
      room={room}
    >
      {children}
    </StarIndex>
  ) : (
    children
  );
}
function StarIndex({
  environmentId,
  room,
  children,
}: {
  environmentId: EnvironmentId;
  room: GroupChatRoom;
  children: ReactNode;
}) {
  const { enabled, head } = useRoomSnapshot(environmentId, groupChatKey(room));
  const run = useChatCommand(environmentId);
  const gt = useGT(),
    m = useMessages();
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set());
  const version = enabled ? head?.favoriteVersion : undefined;
  const refresh = useEffectEvent(() => run({ room, action: { type: "favoriteIds" } }));
  const report = (err: unknown) =>
    toastManager.add({
      type: "error",
      title: thrownErrorMessage(err, m) ?? gt`Favorites not saved`,
    });
  const failed = useEffectEvent(report);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- An inbox or another client can change the source's stars.
  useEffect(() => {
    if (!version) return;
    let current = true;
    void refresh().then(
      (result) => {
        if (current) setIds(new Set(result.favoriteIds));
      },
      (err) => {
        if (current) failed(err);
      },
    );
    return () => {
      current = false;
    };
  }, [version]);
  const toggle = async (id: string) => {
    const saved = !ids.has(id);
    try {
      await run({ room, action: { type: "favorite", id, saved } });
      setIds((old) => {
        const next = new Set(old);
        if (saved) next.add(id);
        else next.delete(id);
        return next;
      });
    } catch (err) {
      report(err);
    }
  };
  return <Stars value={enabled ? { ids, toggle } : null}>{children}</Stars>;
}

export function FavoriteStar({
  id,
  menu = false,
  indicator = false,
}: {
  id: string;
  menu?: boolean;
  indicator?: boolean;
}) {
  const gt = useGT();
  const state = use(Stars);
  const [busy, setBusy] = useState(false);
  if (!state) return null;
  const saved = state.ids.has(id);
  const label = saved ? gt`Remove from favorites` : gt`Add to favorites`;
  const click = () => {
    setBusy(true);
    void state.toggle(id).finally(() => setBusy(false));
  };
  const icon = <StarIcon className={saved ? "fill-current" : undefined} />;
  if (indicator)
    return saved ? <StarIcon className="size-3 fill-current" aria-label={gt`Favorites`} /> : null;
  return menu ? (
    <MenuItem disabled={busy} onClick={click}>
      {icon}
      {label}
    </MenuItem>
  ) : (
    <Button
      variant="ghost-muted"
      size="icon-xs"
      disabled={busy}
      aria-label={label}
      title={label}
      aria-pressed={saved}
      onClick={click}
    >
      {icon}
    </Button>
  );
}
