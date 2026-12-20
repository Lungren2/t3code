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
            ...(parent && { reply: { id: parent } }),
            ...(id.startsWith("intro") && { introduction: { threadId: "a", status: "guided" } }),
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
      yield* post("peer2", "c", "x".repeat(4000) + "Actually, I changed my mind.", "idea");
      const result = yield* recall;
      expect(result).toContain("Assignments happened in chat");
      expect(result).toContain("Start from the message");
      expect(result).toContain('"replyTo":"feedback"');
      expect(result).toContain('"truncated":true');
      expect(result).toContain("Actually, I changed my mind.");
      expect(result).not.toMatch(/private|unrelated|Earlier suggestion/);
      yield* sql`DELETE FROM group_chat_messages WHERE seq>=5`;
      expect(yield* recall).toBeUndefined();
      yield* post("replacement", null, "Another observation", "idea");
      expect(yield* recall).toContain("Another observation");
      yield* post("release", "a", "Use the launcher to test the update");
      yield* post("friction", null, "Why must I choose a provider?", "release");
      yield* post("change", "a", "Moved the choice into Desktop", "friction");
      yield* post("late", "b", "Welcome aboard", "idea");
      yield* post("private-source", "a", "Private draft", undefined, "thread:a");
      yield* post("cross-room", null, "Wrong room", "private-source");
      const later = yield* recall;
      expect(later).toContain("Use the launcher");
      expect(later).toContain("Why must I choose a provider?");
      expect(later).toContain("Moved the choice into Desktop");
      expect(later).toContain('"replyTo":"friction"');
      expect(later).not.toMatch(/Welcome aboard|Another observation|Private draft|Wrong room/);
      yield* sql`DELETE FROM group_chat_messages WHERE seq>=(SELECT seq FROM group_chat_messages WHERE id='friction')`;
      expect(yield* recall).toContain("Another observation");
      yield* post("intro2", null, "Review delivery");
      yield* sql`INSERT INTO group_introductions SELECT seq,'group:g','a',NULL,NULL,'auto','default',NULL
        FROM group_chat_messages WHERE id='intro2'`;
      yield* post("old", null, "Feedback from an earlier responsibility", "release");
      expect(yield* recall).toBeUndefined();
      yield* post("second", "a", "Try the preview");
      yield* post("objection", "b", "It obscures the conversation", "second");
      yield* post("fix", "a", "Kept the conversation visible", "objection");
      yield* post("peer3", "c", "Another comment", "second");
      yield* post("peer4", "d", "Latest comment", "second");
      const exchange = yield* recall;
      expect(exchange).toContain("It obscures the conversation");
      expect(exchange).toContain("Kept the conversation visible");
      expect(exchange).toContain("Latest comment");
      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at='now'`;
      expect(yield* recall).toBeUndefined();
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
