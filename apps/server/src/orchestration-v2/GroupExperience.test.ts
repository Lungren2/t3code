import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import chat from "../persistence/Migrations/136_GroupChat.ts";
import introductions from "../persistence/Migrations/172_GroupIntroductions.ts";
import { memberExperience } from "./GroupExperience.ts";

it.effect(
  "recalls only linked public feedback while the exchange still belongs to the member",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* chat;
      yield* sql`CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT,payload_json TEXT,archived_at TEXT,deleted_at TEXT)`;
      yield* introductions;
      yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES('a','{"group":{"id":"g"}}',NULL,NULL)`;
      const room = "group:g";
      const recall = memberExperience(sql, room, ThreadId.make("a"));
      const post = (id: string, author: string | null, text: string, parent?: string, key = room) =>
        sql`INSERT INTO group_chat_messages(room,id,payload,from_user) VALUES(${key},${id},${JSON.stringify(
          {
            author: { threadId: author, title: "Member" },
            text,
            ...(parent
              ? { reply: { id: parent } }
              : { introduction: { threadId: "a", status: "guided" } }),
          },
        )},${author === null ? 1 : 0})`;
      yield* post("intro", null, "Review assignments");
      yield* post("idea", "a", "Open the board", "intro");
      yield* sql`INSERT INTO group_introductions VALUES(1,'group:g','a',NULL,2,'auto','default',NULL)`;
      yield* post("dm", null, "private", "idea", "thread:a");
      yield* post("other", null, "unrelated", "intro");
      expect(yield* recall).toBeUndefined();
      yield* post("feedback", null, "Assignments happened in chat", "idea");
      yield* post("revision", "a", "Start from the message", "feedback");
      yield* post("peer1", "b", "Earlier suggestion", "idea");
      yield* post("peer2", "c", "x".repeat(4000), "idea");
      const result = yield* recall;
      expect(result).toContain("Assignments happened in chat");
      expect(result).toContain("Start from the message");
      expect(result).toContain('"replyTo":"feedback"');
      expect(result).toContain('"truncated":true');
      expect(result).not.toMatch(/private|unrelated|Earlier suggestion/);
      yield* sql`DELETE FROM group_chat_messages WHERE seq>=5`;
      expect(yield* recall).toBeUndefined();
      yield* post("replacement", null, "Another observation", "idea");
      expect(yield* recall).toContain("Another observation");
      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at='now'`;
      expect(yield* recall).toBeUndefined();
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
