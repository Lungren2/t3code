import {
  groupChatKey,
  GroupChatError,
  GroupChatMessage,
  type ChatFavorite,
  type GroupChatInput,
  type GroupChatResult,
  type GroupChatRoom,
} from "@t3tools/contracts/groupChat";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

type Sql = SqlClient.SqlClient;
const error = (message: string) => new GroupChatError({ message });
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(GroupChatMessage));

// References are resolved against live projections, never text supplied by an MCP caller.
// Agent and user stars on the same response share one inbox entry but unstar independently.
const bump = Effect.fn("ChatFavorites.changed")(function* (
  sql: Sql,
  inbox: ThreadId,
  source: string,
) {
  for (const room of new Set([groupChatKey({ threadId: inbox }), source])) {
    yield* sql`INSERT INTO group_chat_heads(room,last,version,favorite_version) VALUES(${room},0,0,1)
 ON CONFLICT(room) DO UPDATE SET favorite_version=favorite_version+1`;
  }
});

export const changeFavorite = Effect.fn("ChatFavorites.change")(
  function* (
    sql: Sql,
    room: GroupChatRoom,
    action: Extract<GroupChatInput["action"], { type: "favorite" | "removeFavorite" }>,
    actor?: ThreadId,
  ) {
    const source = groupChatKey(room);
    if (action.type === "removeFavorite") {
      if (actor || !("threadId" in room))
        return yield* error("Only the user can remove an inbox entry.");
      const [removed] = yield* sql<{
        source: string;
      }>`DELETE FROM group_chat_favorites WHERE inbox=${room.threadId} AND seq=${action.seq} RETURNING source`;
      if (removed) yield* bump(sql, room.threadId, removed.source);
      return;
    }
    const { id, saved } = action;
    let inbox: ThreadId;
    let groupSeq: number | null = null;
    if ("groupId" in room) {
      const [row] = yield* sql<{
        seq: number;
        author: string | null;
      }>`SELECT seq,json_extract(payload,'$.author.threadId') AS author FROM group_chat_messages WHERE room=${source} AND id=${id}`;
      if (!row) return yield* error("Message not found in this group.");
      if (!actor && !row.author) return yield* error("This post has no author inbox.");
      inbox = actor ?? ThreadId.make(row.author!);
      groupSeq = row.seq;
      if (saved) {
        const [member] =
          yield* sql`SELECT 1 FROM orchestration_v2_projection_threads WHERE thread_id=${inbox}
      AND archived_at IS NULL AND deleted_at IS NULL AND json_extract(payload_json,'$.group.id')=${room.groupId}`;
        if (!member) return yield* error("The thread is no longer in this group.");
      }
    } else {
      inbox = room.threadId;
      if (saved) {
        const [reply] = yield* sql`SELECT 1 FROM orchestration_v2_projection_messages m
    JOIN orchestration_v2_projection_runs r ON r.thread_id=m.thread_id AND r.run_id=m.run_id
    WHERE m.thread_id=${inbox} AND m.message_id=${id} AND m.role='assistant' AND m.streaming=0 AND r.status<>'rolled_back'`;
        if (!reply) return yield* error("Choose a completed response from this thread.");
      }
    }
    const agent = actor === undefined ? 0 : 1;
    const now = yield* Clock.currentTimeMillis;
    if (saved) {
      const [added] =
        yield* sql`INSERT INTO group_chat_favorites (inbox,source,message_id,group_seq,user_saved,agent_saved,saved_at)
    VALUES(${inbox},${source},${id},${groupSeq},${1 - agent},${agent},${now})
    ON CONFLICT(source,message_id,inbox) DO UPDATE SET
      user_saved=max(user_saved,excluded.user_saved), agent_saved=max(agent_saved,excluded.agent_saved)
    WHERE user_saved<excluded.user_saved OR agent_saved<excluded.agent_saved RETURNING seq`;
      if (!added) return;
    } else {
      const [changed] =
        yield* sql`UPDATE group_chat_favorites SET user_saved=user_saved*${agent},agent_saved=agent_saved*${1 - agent}
    WHERE source=${source} AND message_id=${id} AND inbox=${inbox}
    AND (${agent}=1 AND agent_saved=1 OR ${agent}=0 AND user_saved=1) RETURNING seq`;
      if (!changed) return;
      yield* sql`DELETE FROM group_chat_favorites WHERE source=${source} AND message_id=${id} AND inbox=${inbox} AND user_saved=0 AND agent_saved=0`;
    }
    yield* bump(sql, inbox, source);
  },
  (op, sql) => sql.withTransaction(op),
);

export const listFavorites = Effect.fn("ChatFavorites.list")(function* (
  sql: Sql,
  room: GroupChatRoom,
  action: Extract<GroupChatInput["action"], { type: "favorites" | "favoriteIds" }>,
  actor?: ThreadId,
) {
  if (action.type === "favoriteIds") {
    if (actor) return yield* error("Only the user can read personal stars.");
    const rows = yield* sql<{
      id: string;
    }>`SELECT message_id AS id FROM group_chat_favorites WHERE source=${groupChatKey(room)} AND user_saved=1`;
    return {
      messages: [],
      more: false,
      favoriteIds: rows.map((row) => row.id),
    } satisfies GroupChatResult;
  }
  if (!("threadId" in room)) return yield* error("Choose a thread inbox.");
  const inbox = room.threadId;
  const limit = 10;
  const rows = yield* sql<{
    seq: number;
    source: string;
    message_id: string;
    group_payload: string | null;
    reply: string | null;
    user_saved: number;
    agent_saved: number;
    saved_at: number;
    title: string;
  }>`
 SELECT f.*,g.payload AS group_payload,json_extract(m.payload_json,'$.text') AS reply,json_extract(t.payload_json,'$.title') AS title
 FROM group_chat_favorites f JOIN orchestration_v2_projection_threads t ON t.thread_id=f.inbox
 LEFT JOIN group_chat_messages g ON g.seq=f.group_seq AND g.room=f.source AND g.id=f.message_id
 LEFT JOIN orchestration_v2_projection_messages m ON f.group_seq IS NULL AND m.thread_id=f.inbox AND m.message_id=f.message_id
 LEFT JOIN orchestration_v2_projection_runs r ON r.thread_id=m.thread_id AND r.run_id=m.run_id
 WHERE f.inbox=${inbox} AND f.seq<${action.before ?? Number.MAX_SAFE_INTEGER}
 AND ((g.seq IS NOT NULL AND (${actor === undefined ? 1 : 0}=1 OR f.source='group:'||json_extract(t.payload_json,'$.group.id')))
 OR (m.role='assistant' AND m.streaming=0 AND r.status<>'rolled_back'))
 ORDER BY f.seq DESC LIMIT ${limit + 1}`;
  const favorites: ChatFavorite[] = [];
  for (const row of rows.slice(0, limit)) {
    const message = row.group_payload ? yield* decode(row.group_payload) : undefined;
    favorites.push({
      seq: row.seq,
      source: message ? { groupId: row.source.slice(6) } : room,
      messageId: row.message_id,
      author: message?.author ?? { threadId: inbox, title: row.title },
      text: message?.imageOnly ? "" : (message?.text ?? row.reply ?? ""),
      ...(message?.voice && { voice: message.voice }),
      ...(message?.attachments?.length ? { attachments: message.attachments } : {}),
      userSaved: !!row.user_saved,
      agentSaved: !!row.agent_saved,
      savedAt: row.saved_at,
    });
  }
  return { messages: [], more: rows.length > limit, favorites } satisfies GroupChatResult;
});
