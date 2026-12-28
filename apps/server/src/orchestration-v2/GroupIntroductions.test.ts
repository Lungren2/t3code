import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { type GroupChatMessage } from "@t3tools/contracts/groupChat";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import chat from "../persistence/Migrations/136_GroupChat.ts";
import introductions from "../persistence/Migrations/172_GroupIntroductions.ts";
import { introductionContext } from "./GroupIntroductions.ts";

const fixture = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* chat;
  yield* sql`CREATE TABLE orchestration_v2_projection_threads(
      thread_id TEXT, payload_json TEXT, archived_at TEXT, deleted_at TEXT)`;
  yield* introductions;
  const threadId = ThreadId.make("new");
  const room = "group:chat";
  yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES
      (${threadId},'{"group":{"id":"chat","name":"Field Operations"}}',NULL,NULL)`;
  const human = { threadId: null, title: "You" };
  const peer = { threadId: ThreadId.make("guide"), title: "Finn" };
  const post = (seq: number, text: string, extra: Partial<GroupChatMessage> = {}, key = room) => {
    const message: GroupChatMessage = {
      id: "p" + seq,
      seq: 0,
      at: seq,
      text,
      author: peer,
      mentions: [],
      reactions: [],
      undelivered: [],
      ...extra,
    };
    return sql`INSERT INTO group_chat_messages VALUES
        (${seq},${key},${message.id},${JSON.stringify(message)},${message.author.threadId === null ? 1 : 0})`;
  };
  const reply = (seq: number) => ({ id: "p" + seq, author: peer, text: "stale quote" });
  return { sql, room, threadId, human, peer, post, reply };
});

it.effect(
  "opens a selected exchange into later decisions and live replies without claiming unread context",
  () =>
    Effect.gen(function* () {
      const { sql, room, threadId, human, peer, post, reply } = yield* fixture;
      yield* post(1, "Operators work in gloves.");
      yield* post(2, "What about a keyboard?", { reply: reply(1) });
      yield* post(3, "Try the keyboard.", { author: human, reply: reply(2) });
      yield* post(4, "We tried it on site. It failed.", {
        author: { threadId: ThreadId.make("field"), title: "Dee" },
        reply: reply(3),
      });
      yield* post(5, "Keep the physical buttons.", { author: human, reply: reply(4) });
      yield* post(6, "Private detail", {}, "thread:guide");
      yield* post(7, "Own the operator experience.", {
        author: human,
        introduction: { name: "Silas", threadId, status: "guided" },
      });
      yield* post(8, "Welcome! " + "a".repeat(4000) + "What would you do?", { exampleIds: ["p3"] });
      yield* post(9, "📷", { imageOnly: true, reply: reply(3) });
      const notes = "Field notes: " + "b".repeat(1300) + "The keyboard needs bare hands.";
      yield* post(10, notes, { reply: reply(3) });
      yield* post(11, "I already have the controls.", { reply: reply(6) });
      yield* post(12, "Try voice input instead.", {
        author: human,
        forwarded: { id: "forwarded", author: peer },
      });
      yield* post(13, "I can take the display.", { reply: reply(11) });
      yield* post(14, "Here are the gloves.", { reply: reply(9) });
      yield* post(15, "Can you use the keypad without taking off the gloves?", {
        author: { threadId: ThreadId.make("operator"), title: "Vic" },
        reply: reply(3),
      });
      yield* post(16, "Own the firmware.", { reply: reply(3), handoffScope: "firmware" });
      yield* sql`INSERT INTO group_introductions VALUES
      (7,${room},${threadId},8,NULL,'default','default',NULL)`;
      const context = yield* introductionContext(sql, room, threadId, 7, { projectName: "Depot" });
      expect(context?.text).toContain(
        'You are "Silas", joining the group "Field Operations" in project "Depot"',
      );
      expect(context?.text).toContain("User request:\nOwn the operator experience.");
      expect(context?.text).toContain('"text":"Try the keyboard.","replyTo":"p2"');
      expect(context?.text).toContain(
        '"author":"Peer: Dee","text":"We tried it on site. It failed."',
      );
      expect(context?.text).toContain("Operators work in gloves.");
      expect(context?.text).toContain("Keep the physical buttons.");
      expect(context?.text).not.toMatch(
        /I already have the controls|I can take the display|Try voice input/,
      );
      expect(context?.text).toContain('"parallelReplies":["p4","p10","p15"]');
      expect(context?.text).toContain("without taking off the gloves?");
      expect(context?.text).not.toContain("Own the firmware.");
      expect(context?.text).toContain('"sinceInvitation":true');
      expect(context?.text).toContain('"noReplyInReplay":true');
      expect(context?.text).toContain(notes);
      expect(context?.text).toContain("What would you do?");
      const text = context?.text ?? "";
      expect(text.indexOf("Welcome!")).toBeGreaterThan(text.indexOf(notes));
      expect(context?.text).toContain("For this introductory turn only");
      expect(context?.text).not.toMatch(/Private detail|stale quote/);
      expect(context?.read.toSorted((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 7, 8, 10, 15]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("keeps the argument in the middle, with the room's account and a separate response", () =>
  Effect.gen(function* () {
    const { sql, room, threadId, human, post, reply } = yield* fixture;
    const argument = "a".repeat(1500) + "I think our entire approach is wrong." + "z".repeat(1755);
    yield* post(1, argument);
    yield* post(2, "Group culture: Return people to the work they left.", {
      author: human,
      reply: reply(1),
    });
    yield* post(3, "A draft is a reason not to open a briefing.", { reply: reply(2) });
    yield* post(4, "Own the return experience.", {
      author: human,
      introduction: { name: "Silas", threadId, status: "guided" },
    });
    yield* post(5, "Welcome", { exampleIds: ["p1"] });
    yield* sql`INSERT INTO group_introductions VALUES
      (4,${room},${threadId},5,NULL,'default','default',NULL)`;
    const context = yield* introductionContext(sql, room, threadId, 4, {
      projectName: "No project",
    });
    expect(context?.text).not.toContain("No project");
    expect(context?.text).toContain(argument);
    expect(context?.text).toContain('"replyTo":"p1"');
    expect(context?.text).toContain("A draft is a reason");
    expect(context?.read.filter((seq) => seq === 1)).toEqual([1]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("keeps a buried counterexample with its exchange ahead of unrelated guide picks", () =>
  Effect.gen(function* () {
    const { sql, room, threadId, human, post, reply } = yield* fixture;
    const proposal = "Put the charts first. " + "a".repeat(2600);
    const reasoning = "Dispatch can spot gaps. " + "b".repeat(2600);
    const objection =
      "On the night shift: " + "c".repeat(2600) + " I need the missing driver's name.";
    const outcome = "I tried the charts. " + "d".repeat(2600) + " Bring the roster back.";
    yield* post(1, proposal);
    yield* post(2, reasoning, { reply: reply(1) });
    yield* post(3, objection, {
      author: { threadId: ThreadId.make("dispatcher"), title: "Lee" },
      reply: reply(2),
    });
    yield* post(4, outcome, { author: human, reply: reply(1) });
    yield* post(5, "Chart colours are accessible.");
    yield* post(6, "Chart labels " + "f".repeat(2600) + " We need text instead.", {
      reply: reply(5),
    });
    for (let seq = 7; seq <= 10; seq++) {
      yield* post(seq, "Guide update " + "g".repeat(2600), { reply: reply(1) });
    }
    yield* post(11, "Keep the roster printable.", { author: human, reply: reply(4) });
    yield* post(12, "Own the dispatch experience.", {
      author: human,
      introduction: { name: "Silas", threadId, status: "guided" },
    });
    yield* post(13, "I still like the charts.", { exampleIds: ["p5", "p1"] });
    yield* sql`INSERT INTO group_introductions VALUES
      (12,${room},${threadId},13,NULL,'default','default',NULL)`;
    const context = yield* introductionContext(sql, room, threadId, 12);
    for (const original of [
      proposal,
      reasoning,
      objection,
      outcome,
      "Keep the roster printable.",
    ]) {
      expect(context?.text).toContain(original);
    }
    expect(context?.text).not.toMatch(/Chart colours|Chart labels|Guide update/);
    expect(context?.text).toContain('"exampleId":"p5","throughId":"p6"');
    expect(context?.read.toSorted((a, b) => a - b)).toEqual([1, 2, 3, 4, 11, 12, 13]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
