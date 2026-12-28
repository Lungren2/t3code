import { groupChatKey } from "@t3tools/contracts/groupChat";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { dmNameFor } from "../../orchestration-v2/DmIdentity.ts";
import { assertSameLink, fencingLinkOrigin } from "../linkOrigin.ts";
import { assertTargetWithinLimits, readCaller, unavailable } from "../threadAccess.ts";
import { privateReplyAddress } from "./conversationContext.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

// Resolve only explicit addresses, never names in prose. Reading the room to
// find a recipient would also mark the caller's unread messages as seen.
export const memberAddresses = Effect.fn("mcp.memberAddresses")(function* (
  addresses: readonly ThreadId[],
  destination: { room: "private" } | { room: "group"; replyTo?: string | undefined },
) {
  if (!addresses.some((address) => address.startsWith("@"))) return addresses;
  const context = yield* readCaller();
  const { caller, scope, threads, limits } = context;
  if (
    !caller?.group ||
    caller.archivedAt !== null ||
    scope.client ||
    !scope.threadGroups ||
    fencingLinkOrigin(context)
  )
    return yield* invalid(
      "Named recipients require an active local conversation. Use a thread ID instead.",
    );
  const sql = yield* SqlClient.SqlClient;
  const groupId = caller.group.id;
  const members = yield* sql<{ id: ThreadId; name: string | null }>`
    SELECT thread_id AS id, json_extract(payload_json,'$.dmName') AS name
    FROM orchestration_v2_projection_threads
    WHERE archived_at IS NULL AND deleted_at IS NULL AND json_valid(payload_json)
    AND json_extract(payload_json,'$.group.id')=${groupId}`.pipe(Effect.mapError(unavailable));
  if (!members.some((member) => member.id === caller.id))
    return yield* invalid("Membership changed. Check the conversation.");
  const resolved = new Set<ThreadId>();
  for (const address of addresses) {
    if (!address.startsWith("@")) {
      resolved.add(address);
      continue;
    }
    let id: ThreadId | undefined;
    const privateReply = address.startsWith("@reply:");
    if (privateReply) {
      if (destination.room !== "private")
        return yield* invalid("A private reply address cannot be used in a public post.");
      const matches = members.filter(
        (member) => privateReplyAddress(caller.id, member.id) === address,
      );
      if (matches.length !== 1)
        return yield* invalid("That private reply address is no longer available.");
      id = matches[0]?.id;
    } else if (address === "@author" && destination.room === "group" && destination.replyTo) {
      const [post] = yield* sql<{ author: ThreadId | null }>`
        SELECT json_extract(payload,'$.author.threadId') AS author FROM group_chat_messages
        WHERE room=${groupChatKey({ groupId })} AND id=${destination.replyTo}`.pipe(
        Effect.mapError(unavailable),
      );
      if (!post?.author)
        return yield* invalid("No member authored that post here. Reply without a mention.");
      id = post.author;
    } else {
      const name = address.slice(1).trim().toLowerCase();
      const matches = members.filter((m) => (m.name ?? dmNameFor(m.id)).toLowerCase() === name);
      if (matches.length !== 1)
        return yield* invalid(
          "No unique member by that name. Read the room and use the member's ID.",
        );
      id = matches[0]?.id;
    }
    if (!id || id === caller.id) return yield* invalid("Choose another member.");
    // writesThreads checks literal IDs before this handler. Apply the same
    // limits to the actual target before posting or attempting a private send.
    const target = yield* threads.getThreadShell(id).pipe(Effect.mapError(unavailable));
    if (
      !target ||
      target.archivedAt !== null ||
      target.deletedAt !== null ||
      target.group?.id !== groupId ||
      (!privateReply &&
        address !== "@author" &&
        (target.dmName ?? dmNameFor(id)).toLowerCase() !== address.slice(1).trim().toLowerCase())
    )
      return yield* invalid("Recipient changed. Read the room before sending.");
    yield* assertTargetWithinLimits(limits, target, scope.client);
    yield* assertSameLink(context, target);
    resolved.add(id);
  }
  return [...resolved];
});
