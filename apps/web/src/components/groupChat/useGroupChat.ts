import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { toastManager } from "../ui/toast";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type GroupChatInput, type GroupChatRoom } from "@t3tools/contracts/groupChat";
import { groupChatKey } from "@t3tools/contracts/groupChat";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useServerConfigs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";

export function useChatEnabled(environmentId: EnvironmentId) {
  const server = useServerConfigs().get(environmentId);
  const permitted = useAtomValue(orchestrationEnvironment.groupChat.permissionAtom(environmentId));
  return (
    permitted &&
    server?.environment.capabilities?.groupChat === true &&
    server.settings.threadGroupsEnabled
  );
}

export function useRoomSnapshot(environmentId: EnvironmentId, key: string) {
  const enabled = useChatEnabled(environmentId);
  const query = useEnvironmentQuery(
    enabled ? orchestrationEnvironment.groupChatHeads({ environmentId, input: {} }) : null,
  );
  const head = query.data?.find((entry) => entry.room === key);
  return { enabled, head, error: query.error };
}

export function useChatHead(environmentId: EnvironmentId, room: GroupChatRoom) {
  const key = groupChatKey(room);
  const { enabled, head, error } = useRoomSnapshot(environmentId, key);
  const [seen, setSeen] = useLocalStorage(
    "group-chat:seen:" + JSON.stringify([environmentId, key]),
    0,
    Schema.Number,
  );
  return { enabled, head, seen, setSeen, unread: (head?.last ?? 0) > seen, error };
}

export function useChatCommand(environmentId: EnvironmentId) {
  const run = useOrchestrationCommand(orchestrationEnvironment.groupChat, { reportFailure: false });
  return async (input: GroupChatInput) => {
    const result = await run({ environmentId, input });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return result.value;
  };
}

export function useOpenConversation() {
  const navigate = useNavigate();
  return (environmentId: EnvironmentId, room: GroupChatRoom) => {
    void navigate({ to: "/group-chat", search: { host: environmentId, room: groupChatKey(room) } });
  };
}

export function useMemberPin(
  environmentId: EnvironmentId,
  groupId: string | null,
  revision: number | undefined,
) {
  const run = useChatCommand(environmentId);
  const [pinBusy, setPinBusy] = useState(false);
  const gt = useGT();
  const m = useMessages();
  const setPin = async (threadId: ThreadId | null) => {
    if (!groupId || pinBusy) return;
    setPinBusy(true);
    try {
      await run({
        room: { groupId },
        action: { type: "work", revision: revision ?? 0, change: { type: "pin", threadId } },
      });
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: thrownErrorMessage(cause, m) ?? gt`Could not update the conversation.`,
      });
    } finally {
      setPinBusy(false);
    }
  };
  return { setPin, pinBusy };
}
