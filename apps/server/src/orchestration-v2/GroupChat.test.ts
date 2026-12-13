import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId, type GroupChatInput } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import migration from "../persistence/Migrations/136_GroupChat.ts";
import { groupChat } from "./GroupChat.ts";

it.effect(
  "keeps private context out of the group and bounds mention fan-out without losing messages",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* migration;
      yield* sql`CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT, payload_json TEXT, updated_at TEXT, archived_at TEXT, deleted_at TEXT)`;
      const a = ThreadId.make("a"),
        b = ThreadId.make("b"),
        outside = ThreadId.make("other");
      const wakes: ThreadId[] = [];
      const threads = {
        getThreadShell: (id: ThreadId) =>
          Effect.succeed({
            id,
            title: id,
            projectId: "example",
            group: { id: id === outside ? "other" : "room" },
            archivedAt: null,
            deletedAt: null,
          }),
        sendToThread: ({ threadId }: { threadId: ThreadId }) =>
          Effect.sync(() => {
            wakes.push(threadId);
          }),
      } as unknown as Parameters<typeof groupChat>[1];
      for (const id of [a, b, outside]) {
        const shell = yield* threads.getThreadShell(id);
        yield* sql`INSERT INTO orchestration_v2_projection_threads (thread_id,payload_json) VALUES(${id},${JSON.stringify(shell)})`;
      }
      const room = { groupId: "room" };
      const act = (action: GroupChatInput["action"], caller?: ThreadId) =>
        groupChat(sql, threads, { room, action }, caller);
      yield* act({ type: "post", id: "passive", text: "Note", mentions: [] });
      expect(wakes).toEqual([]);
      const ask = { type: "post", id: "ask", text: "Check this", mentions: [a, a] } as const;
      yield* act(ask);
      yield* act(ask);
      yield* act(
        {
          type: "post",
          id: "reply",
          text: "Another view?",
          reply: { room, id: "ask" },
          mentions: [b],
        },
        a,
      );
      yield* act({ type: "post", id: "response", text: "Yes", mentions: [a] }, b);
      yield* act({ type: "react", id: "reply", emoji: "👍" }, b);
      yield* act({ type: "react", id: "reply", emoji: "👀" }, b);
      expect(wakes).toEqual([a, b]);
      const history = yield* act({ type: "read" });
      expect(history.messages.map((m) => m.id)).toEqual(["passive", "ask", "reply", "response"]);
      expect(history.messages[2]?.reactions.map((r) => r.emoji)).toEqual(["👀"]);
      expect(history.messages[3]?.undelivered).toEqual([a]);
      const inbox = { threadId: b };
      yield* groupChat(
        sql,
        threads,
        { room: inbox, action: { type: "forward", source: { room, id: "reply" }, id: "copy" } },
        a,
      );
      const delivered = yield* groupChat(
        sql,
        threads,
        { room: inbox, action: { type: "read" } },
        b,
      );
      expect(delivered.messages[0]).toMatchObject({
        text: "Another view?",
        forwarded: { id: "reply" },
        mentions: [],
        reactions: [],
      });
      expect(delivered.messages[0]?.reply).toBeUndefined();
      expect(
        yield* Effect.isFailure(
          groupChat(sql, threads, { room: inbox, action: { type: "read" } }, a),
        ),
      ).toBe(true);
      expect(yield* Effect.isFailure(act({ type: "read" }, outside))).toBe(true);
      expect(yield* Effect.isFailure(act({ ...ask, id: "blocked", mentions: [outside] }))).toBe(
        true,
      );
      expect(wakes).toEqual([a, b]);
      const ping = { type: "post", id: "ping", text: "", mentions: [a, b, a] } as const;
      expect(yield* Effect.isFailure(act({ ...ping, mentions: [] }))).toBe(true);
      yield* act(ping);
      yield* act(ping);
      const reloaded = yield* act({ type: "read" });
      expect(reloaded.messages.at(-1)).toMatchObject({
        mentionOnly: true,
        mentions: [a, b],
        text: "@a @b",
        undelivered: [],
      });
      const forwarded = yield* groupChat(sql, threads, {
        room: inbox,
        action: { type: "forward", source: { room, id: ping.id }, id: "forward-ping" },
      });
      expect(forwarded.messages[0]).toMatchObject({ text: "@a @b", mentions: [] });
      expect(forwarded.messages[0]?.mentionOnly).toBeUndefined();
      expect(wakes).toEqual([a, b, a, b]);
    }).pipe(
      Effect.provide(
        NodeSqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(NodeServices.layer)),
      ),
    ),
);
