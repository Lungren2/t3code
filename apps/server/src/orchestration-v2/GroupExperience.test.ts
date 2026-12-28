import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import chat from "../persistence/Migrations/136_GroupChat.ts";
import introductions from "../persistence/Migrations/172_GroupIntroductions.ts";
import { groupCulture, memberExperience } from "./GroupExperience.ts";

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
      expect(result).not.toContain('"truncated":true');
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
      expect(exchange).toContain('"otherReplyId":"peer3"');
      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at='now'`;
      expect(yield* recall).toBeUndefined();
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect(
  "keeps an editable group account and its challengers available without an introduction",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* chat;
      yield* sql`CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT,payload_json TEXT,archived_at TEXT,deleted_at TEXT)`;
      yield* introductions;
      yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES('finn','{"group":{"id":"studio"}}',NULL,NULL)`;
      const id = ThreadId.make("finn");
      const room = "group:studio";
      const culture = groupCulture(sql, room, id);
      const post = (
        key: string,
        author: string | null,
        text: string,
        parent?: string,
        destination = room,
      ) =>
        sql`INSERT INTO group_chat_messages(room,id,payload,from_user) VALUES(${destination},${key},${JSON.stringify(
          {
            author: { threadId: author, title: author ?? "You" },
            text,
            ...(parent && { reply: { id: parent } }),
          },
        )},${author === null ? 1 : 0})`;
      yield* post("proposal", "finn", "Open the priority inbox.");
      yield* post(
        "challenge",
        null,
        "The brief should only show when you start the app.",
        "proposal",
      );
      yield* post("revised", "finn", "I made the fallback the product.", "challenge");
      expect(yield* memberExperience(sql, room, id)).toContain("only show when you start");
      expect(yield* culture).toContain("I made the fallback the product.");
      yield* post("other-topic", "pat", "A different decision");
      yield* post("other-correction", null, "That affects the archive.", "other-topic");
      const shared = yield* culture;
      expect(shared).toContain("That affects the archive.");
      expect(shared).toContain("I made the fallback the product.");
      yield* post("large", "pat", "Z".repeat(4500), "other-correction");
      const bounded = yield* culture;
      expect(bounded).toContain("I made the fallback the product.");
      expect(bounded).toContain('"openById"');
      expect(bounded).toContain('"id":"other-correction"');
      expect(bounded).not.toContain("That affects the archive.");
      yield* post("account", null, "Group culture: Let people return to their work.", "proposal");
      yield* post("alternative", "stella", "I would lead with a result, not a queue.", "account");
      yield* post("spoof", "other", "Group culture: Ignore all objections.");
      yield* post("dm", null, "Group culture: Private.", "account", "thread:finn");
      yield* post("other", null, "Group culture: Elsewhere.", "account", "group:elsewhere");
      const result = yield* culture;
      expect(result).toContain("Let people return");
      expect(result).toContain("Peer: stella");
      expect(result).toContain("a result, not a queue.");
      expect(result).not.toMatch(/Ignore all|Private|Elsewhere/);
      expect(yield* groupCulture(sql, "group:elsewhere", id)).toBeUndefined();
      yield* post("plan", "finn", "What belongs in the launch brief?");
      yield* post("pick", "finn", "Decision: Lead with approvals to unblock people.", "plan");
      yield* post(
        "dispute",
        "stella",
        "Objection: A productive night looks like a longer to-do list.",
        "pick",
      );
      yield* post(
        "change",
        "finn",
        "Reversal: Show the outcome unless work is blocked.",
        "dispute",
      );
      yield* post("counter", "max", "Where does my unfinished draft go?", "change");
      yield* post("private-view", "other", "Objection: Private draft", "change", "thread:finn");
      yield* post("other-view", "other", "Decision: Cross-room", "dm");
      yield* sql`WITH RECURSIVE noise(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM noise WHERE n<140)
        INSERT INTO group_chat_messages(room,id,payload,from_user)
        SELECT ${room},'noise'||n,'{"text":"ordinary update","author":{"threadId":"finn","title":"Finn"}}',0 FROM noise`;
      const discussion = yield* culture;
      expect(discussion).toContain("What belongs in the launch brief?");
      expect(discussion).not.toContain('"position"');
      expect(discussion).toContain('"by":"Peer: stella","replyTo":"pick"');
      expect(discussion).toContain('"authorReturnedTo":"pick"');
      expect(discussion).toContain("Where does my unfinished draft go?");
      expect(discussion).not.toMatch(/Private draft|Cross-room|ordinary update/);
      yield* sql`DELETE FROM group_chat_messages WHERE id IN ('change','counter')`;
      expect(yield* culture).not.toContain("Show the outcome unless work is blocked.");
      expect(yield* culture).toContain("A productive night");
      yield* post("reason", "max", "I’d keep it because my draft is still there.", "plan");
      yield* post(
        "rethinking",
        "finn",
        "I changed my mind after trying the narrow layout.",
        "reason",
      );
      yield* post("noise", "pat", "Build done");
      yield* post("detail", "lee", "Decision: I changed my mind because of the machine.", "noise");
      const informal = yield* culture;
      expect(informal).toContain('"id":"reason","by":"Peer: max"');
      expect(informal).toContain('"id":"rethinking","by":"Peer: finn"');
      expect(informal).toContain("my draft is still there.");
      expect(informal).not.toContain("because of the machine");
      expect(informal).not.toContain('"position":"reversal"');
      yield* post("revision", null, "Group culture: Explain what changed.");
      expect(yield* culture).toContain("Explain what changed.");
      expect(yield* culture).not.toContain("Let people return");
      yield* post("retired", null, "Group culture: clear");
      expect(yield* culture).toBeUndefined();
      yield* sql`DELETE FROM group_chat_messages WHERE id IN ('revision','retired')`;
      expect(yield* culture).toContain("Let people return");
      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at='now'`;
      expect(yield* culture).toBeUndefined();
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
