import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, GroupChatInput, GroupChatRoom } from "@t3tools/contracts";
import { groupChatKey } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useServerConfigs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useSidebar } from "../ui/sidebar";

export function useChatEnabled(environmentId: EnvironmentId) {
  const server = useServerConfigs().get(environmentId);
  const permitted = useAtomValue(orchestrationEnvironment.groupChat.permissionAtom(environmentId));
  return (
    permitted &&
    server?.environment.capabilities.groupChat === true &&
    server.settings.threadGroupsEnabled
  );
}

export function useChatHead(environmentId: EnvironmentId, room: GroupChatRoom) {
  const key = groupChatKey(room);
  const enabled = useChatEnabled(environmentId);
  const query = useEnvironmentQuery(
    enabled ? orchestrationEnvironment.groupChatHeads({ environmentId, input: {} }) : null,
  );
  const head = query.data?.find((entry) => entry.room === key);
  const [seen, setSeen] = useLocalStorage(
    "group-chat:seen:" + JSON.stringify([environmentId, key]),
    0,
    Schema.Number,
  );
  return { enabled, head, seen, setSeen, unread: (head?.last ?? 0) > seen, error: query.error };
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
  const { isMobile, setOpenMobile } = useSidebar();
  return (environmentId: EnvironmentId, room: GroupChatRoom) => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/group-chat", search: { host: environmentId, room: groupChatKey(room) } });
  };
}
