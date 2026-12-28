import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { createFileRoute } from "@tanstack/react-router";
import { GroupChatPage } from "../components/groupChat/GroupChatPage";

export const Route = createFileRoute("/_chat/group-chat")({
  validateSearch: (search: Record<string, unknown>) => ({
    host: typeof search.host === "string" ? search.host : "",
    room: typeof search.room === "string" ? search.room : "",
  }),
  component: Conversation,
});
function Conversation() {
  const { host, room } = Route.useSearch();
  if (!host || !/^((group|thread):.+)$/.test(room)) return null;
  const target = room.startsWith("group:")
    ? { groupId: room.slice(6) }
    : { threadId: ThreadId.make(room.slice(7)) };
  return (
    <GroupChatPage
      key={JSON.stringify([host, room])}
      environmentId={EnvironmentId.make(host)}
      room={target}
    />
  );
}
