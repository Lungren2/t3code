import type {
  GroupChatMessage,
  GroupChatRoom,
  GroupWork,
  GroupWorkItem,
  GroupWorkChange,
  ThreadId,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";
import type { useChatCommand } from "./useGroupChat";

type WorkView =
  | { type: "list" }
  | { type: "create"; source?: GroupChatMessage }
  | { type: "edit"; item: GroupWorkItem };

export function useGroupWork(
  room: GroupChatRoom,
  run: ReturnType<typeof useChatCommand>,
  revision: number | undefined,
  members: ReadonlyMap<ThreadId, unknown>,
  enabled: boolean,
) {
  const gt = useGT();
  const m = useMessages();
  const [work, setWork] = useState<GroupWork>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<WorkView | null>(null);
  const coordinator = work?.coordinatorId;
  const missing = !!coordinator && !members.has(coordinator);

  // The timeline read and work-only subscription can resolve in either order.
  function receive(next: GroupWork | undefined) {
    if (next) setWork((old) => (!old || old.revision < next.revision ? next : old));
  }
  const refresh = useEffectEvent(() => run({ room, action: { type: "work" } }));
  const onRefresh = useEffectEvent(receive);
  const failed = (cause: unknown) =>
    thrownErrorMessage(cause, m) ?? gt`Could not update group work.`;
  const onError = useEffectEvent((cause: unknown) => setError(failed(cause)));
  const current = work?.revision;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reconcile changes from other clients without rereading messages or affecting scroll.
  useEffect(() => {
    if (
      !enabled ||
      current === undefined ||
      (!missing && (revision === undefined || revision <= current))
    )
      return;
    let active = true;
    void refresh().then(
      (result) => {
        if (active) onRefresh(result.work);
      },
      (cause) => {
        if (active) onError(cause);
      },
    );
    return () => {
      active = false;
    };
  }, [revision, current, missing, enabled]);

  async function save(change?: GroupWorkChange) {
    if (busy || !work) return false;
    setBusy(true);
    setError(null);
    try {
      const result = await run({
        room,
        action: change ? { type: "work", revision: work.revision, change } : { type: "work" },
      });
      if (!result.work) throw new Error(gt`Group work is unavailable.`);
      receive(result.work);
      return true;
    } catch (cause) {
      setError(failed(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }
  function show(next: WorkView | null) {
    setError(null);
    setView(next);
  }
  return {
    work,
    receive,
    save,
    busy,
    error,
    view,
    show,
    activeCoordinator: work?.paused || missing ? null : coordinator,
  };
}
