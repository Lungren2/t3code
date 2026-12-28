import { encodeSpeechWav } from "@t3tools/shared/speech";
import { dmNameFor } from "./DmIdentity.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  DEFAULT_GROUP_COORDINATION,
  type GroupChatInput,
  type GroupWorkChange,
  type GroupWork,
  type GroupWorkItem,
} from "@t3tools/contracts/groupChat";
import { ChatAttachmentId, type ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { TurnItemId, MessageId, RunAttemptId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import {
  createAttachmentId,
  createPendingAttachmentId,
  resolveAttachmentPath,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import migration from "../persistence/Migrations/136_GroupChat.ts";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import {
  decodeJsonReply,
  fromRunner,
} from "@t3tools/provider-core/server/textGenerationOperations";
import receipts from "../persistence/Migrations/137_GroupChatReceipts.ts";
import previews from "../persistence/Migrations/138_GroupChatPreviews.ts";
import favoritesMigration from "../persistence/Migrations/145_ChatFavorites.ts";
import coordinationMigration from "../persistence/Migrations/144_GroupCoordination.ts";
import introductions from "../persistence/Migrations/172_GroupIntroductions.ts";
import pinMigration from "../persistence/Migrations/146_GroupPin.ts";
import workMigration from "../persistence/Migrations/142_GroupWork.ts";
import reads from "../persistence/Migrations/141_GroupChatReads.ts";
import rewind from "../persistence/Migrations/140_GroupChatRewind.ts";
import attention from "../persistence/Migrations/139_GroupChatAttention.ts";
import { DispatchModeLimit } from "./DispatchModeLimit.ts";
import { sweepAttention } from "./GroupChatAttention.ts";
import * as ServerSettings from "../serverSettings.ts";
import { TextGeneration } from "../textGeneration/TextGeneration.ts";
import { makeGroupBriefing } from "./GroupBriefing.ts";
import { groupChat, groupChatHeads } from "./GroupChat.ts";
import { trackGroupSteer, settleGroupSteer, clearGroupSteers } from "./GroupChatReads.ts";
import { changeGroupWork, recordGroupRequest, saveGroupWork, readGroupWork } from "./GroupWork.ts";
import { makeGroupChatCatchUp } from "./GroupChatCatchUp.ts";
import { introductionContext, recoverIntroductions } from "./GroupIntroductions.ts";

const groupLayer = Layer.mergeAll(
  ServerSettings.layerTest({ threadGroupsEnabled: true, groupChatCatchUpTokens: 4096 }),
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-group-chat-" }),
  DocumentText.layer,
  NodeSqliteClient.layer({ filename: ":memory:" }),
).pipe(Layer.provideMerge(NodeServices.layer));
const groupTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* migration;
  yield* receipts;
  yield* attention;
  yield* rewind;
  yield* reads;
  yield* sql`CREATE TABLE projection_projects(project_id TEXT PRIMARY KEY, title TEXT, deleted_at TEXT)`;
  yield* sql`INSERT INTO projection_projects VALUES ('example','Delivery Lab',NULL)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_run_attempts(attempt_id TEXT, thread_id TEXT, run_id TEXT, status TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_runs(run_id TEXT, status TEXT,thread_id TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_turn_items(turn_item_id TEXT, run_id TEXT, status TEXT, payload_json TEXT,thread_id TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_messages(message_id TEXT,thread_id TEXT,run_id TEXT,created_at TEXT,role TEXT,streaming INTEGER,payload_json TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT, payload_json TEXT, updated_at TEXT, archived_at TEXT, deleted_at TEXT)`;
  yield* previews;
  yield* workMigration;
  yield* pinMigration;
  yield* introductions;
  yield* coordinationMigration;
  yield* favoritesMigration;
  return sql;
});

it.effect("generates a sourced briefing only on request, without reads or wakes", () =>
  Effect.gen(function* () {
    const sql = yield* groupTables;
    const room = { groupId: "brief" };
    const actor = ThreadId.make("a");
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,payload_json)
      VALUES('a','{"group":{"id":"brief"},"projectId":"example","dmBio":"private bio"}')`;
    const prompts: string[] = [];
    const generator = fromRunner("fixture", (request) => {
      prompts.push(request.prompt);
      const summary = JSON.stringify([
        {
          text: "Ready for review",
          sources: [prompts.length === 1 ? 99 : 0],
          diagram: {
            caption: "Approval flow",
            steps: ["Request", "Activity", "Approval", "Answer", "Review"],
          },
          figure: 0,
        },
      ]);
      return decodeJsonReply(request, "fixture", JSON.stringify({ summary }));
    });
    const reader = yield* makeGroupBriefing.pipe(Effect.provideService(TextGeneration, generator));
    const threads = {} as Parameters<typeof groupChat>[1];
    const act = (action: GroupChatInput["action"], caller?: ThreadId) =>
      groupChat(sql, threads, { room, action }, caller, reader);
    const generate = {
      type: "briefing",
      since: 10,
      preferences: "Yesterday only",
      today: 30,
      yesterday: 10,
    } as const;
    const read = {
      type: "read",
      briefingSince: 10,
      briefingPreferences: generate.preferences,
      briefingToday: 30,
      briefingYesterday: 10,
    } as const;
    const post = { type: "post", text: "Old news", id: "old", mentions: [] } as const;
    yield* act(post);
    yield* TestClock.adjust("20 millis");
    const sent = yield* act({ ...post, id: "new", text: "Review the mock" });
    expect(yield* Effect.isFailure(act(generate, actor))).toBe(true);
    expect(
      yield* Effect.isFailure(
        groupChat(sql, threads, { room: { threadId: actor }, action: generate }, undefined, reader),
      ),
    ).toBe(true);
    expect((yield* act(read)).briefing).toBeUndefined();
    expect(prompts).toHaveLength(0);
    expect((yield* act(generate)).briefing).toBeUndefined();
    const expected = {
      throughSeq: sent.messages[0]!.seq,
      sections: [{ text: "Ready for review", sourceIds: ["new"] }],
    };
    const pair = yield* Effect.all([act(generate), act(generate)], { concurrency: 2 });
    expect(pair.map((r) => r.briefing)).toEqual([expected, expected]);
    expect((yield* act(read)).briefing).toEqual(expected);
    expect((yield* act({ ...read, briefingYesterday: 11 })).briefing).toBeUndefined();
    expect((yield* act({ ...read, briefingToday: 31 })).briefing).toBeUndefined();
    expect((yield* act({ ...read, briefingPreferences: "Today" })).briefing).toBeUndefined();
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Yesterday only");
    expect(prompts[1]).toContain("Review the mock");
    expect(prompts[1]).not.toMatch(/Old news|private bio/);
    expect(yield* sql`SELECT * FROM group_chat_reads`).toEqual([]);
    expect(yield* sql`SELECT * FROM group_chat_mentions`).toEqual([]);
    yield* act({ ...post, id: "correction", text: "Do not ship" });
    expect((yield* act(read)).briefing).toBeUndefined();
    for (let i = 0; i < 3; i++) {
      yield* act({ ...post, id: "long" + i, text: "x".repeat(8000) });
    }
    expect((yield* act(read)).briefingPartial).toBe(true);
    expect(prompts).toHaveLength(2);
  }).pipe(Effect.provide(groupLayer)),
);

it.effect(
  "keeps private context out of the group and bounds mention fan-out without losing messages",
  () =>
    Effect.gen(function* () {
      const sql = yield* groupTables;
      const summaries: string[] = [];
      let unavailable = false;
      const generator = fromRunner("fixture", (request) => {
        summaries.push(request.prompt);
        return decodeJsonReply(
          request,
          "fixture",
          unavailable ? '{"summary":""}' : '{"summary":"Keep the early decision [details]."}',
        );
      });
      const catchUp = yield* makeGroupChatCatchUp.pipe(
        Effect.provideService(TextGeneration, generator),
      );
      const receive = Effect.fn("receive")(function* (
        threadId: ThreadId,
        messageId: MessageId,
        prompt: string,
        newMemberGroup?: string,
      ) {
        const attemptId = RunAttemptId.make(messageId);
        const delivery = yield* catchUp({ threadId, messageId, attemptId, prompt, newMemberGroup });
        if (!delivery) return prompt;
        yield* delivery.accepted;
        const itemId = derive.userTurnItem({ messageId });
        yield* sql`INSERT INTO orchestration_v2_projection_run_attempts VALUES(${attemptId},${threadId},${attemptId},'completed')`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs VALUES(${attemptId},'completed',${threadId})`;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items VALUES(${itemId},${attemptId},'completed','{}',${threadId})`;
        return delivery.text;
      });
      const a = ThreadId.make("a"),
        b = ThreadId.make("b"),
        joiningId = ThreadId.make("joining"),
        outside = ThreadId.make("other");
      const wakes: ThreadId[] = [];
      const modesUsed: string[] = [];
      const saved: string[] = [];
      const deliveredImages: (readonly ChatAttachment[])[] = [];
      const notices: string[] = [];
      let waiting = false;
      const modes = { runtimeMode: "full-access", interactionMode: "default" } as const;
      const threads = {
        getThreadShell: (id: ThreadId) =>
          Effect.succeed({
            ...modes,
            blockedOnThreadWait: waiting,
            settledOverride: id === "settled-during-send" ? "settled" : null,
            id,
            title: id,
            dmName: id === joiningId ? dmNameFor(id) : id,
            projectId: "example",
            group: { id: id === outside ? "other" : "room", name: "Design" },
            archivedAt: null,
            deletedAt: null,
          }),
        sendToThread: ({
          mode,
          threadId,
          messageId,
          text,
          attachments,
        }: {
          mode: string;
          threadId: ThreadId;
          messageId: MessageId;
          text: string;
          attachments: readonly ChatAttachment[];
        }) =>
          Effect.gen(function* () {
            modesUsed.push(mode);
            wakes.push(threadId);
            saved.push(text);
            if (attachments.length) deliveredImages.push(attachments);
            notices.push(yield* receive(threadId, messageId, text));
          }),
      } as unknown as Parameters<typeof groupChat>[1];
      for (const id of [a, b, outside, joiningId]) {
        const shell = yield* threads.getThreadShell(id);
        yield* sql`INSERT INTO orchestration_v2_projection_threads (thread_id,payload_json) VALUES(${id},${JSON.stringify(shell)})`;
      }
      const room = { groupId: "room" };
      const act = (action: GroupChatInput["action"], caller?: ThreadId) =>
        groupChat(sql, threads, { room, action }, caller);
      const settings = yield* ServerSettings.ServerSettingsService;
      const readHeads = Stream.runHead(groupChatHeads(sql, settings.getSettings)).pipe(
        Effect.map(Option.getOrThrow),
      );
      const readers = Effect.fn("readers")(function* (messageId: string) {
        const seq = (yield* act({ type: "read", messageId })).messages[0]!.seq;
        return (yield* act({ type: "receipts", seqs: [seq] })).receipts?.[0]?.seenBy;
      });
      const work = (change: GroupWorkChange, revision: number, caller?: ThreadId) =>
        act({ type: "work", revision, change }, caller);
      const initial = yield* act({ type: "read" });
      expect(initial.work).toEqual({
        revision: 0,
        coordination: DEFAULT_GROUP_COORDINATION,
        coordinatorId: null,
        paused: false,
        items: [],
      });
      const pin = { type: "pin", threadId: a } as const;
      const assign = { type: "create", id: "proof", title: "Verify", ownerId: b } as const;
      expect(yield* Effect.isFailure(act({ type: "work" }, outside))).toBe(true);
      expect(
        yield* Effect.isFailure(
          groupChat(sql, threads, { room: { threadId: a }, action: { type: "work" } }),
        ),
      ).toBe(true);
      expect(yield* Effect.isFailure(work(pin, 0, a))).toBe(true);
      expect(yield* Effect.isFailure(work({ ...pin, threadId: outside }, 0))).toBe(true);
      yield* work(pin, 0);
      expect(yield* Effect.isFailure(work(assign, 0, a))).toBe(true);
      expect((yield* readHeads)[0]?.pinnedThreadId).toBe(a);
      const peerUpdate = (from: ThreadId, to: ThreadId, steer = false) =>
        catchUp({
          threadId: to,
          senderThreadId: from,
          steer,
          attemptId: null,
          messageId: MessageId.make("message:mcp:fixture:thread-send:peer"),
          prompt: "Private: tests passed.",
        });
      expect((yield* peerUpdate(b, a))?.text).toContain("While pinned");
      expect((yield* peerUpdate(a, b, true))?.text).toContain("proposal, not authority");
      expect((yield* peerUpdate(a, b, true))?.text).toContain("post your own public answer");
      expect((yield* peerUpdate(b, a))?.text).toContain("Don't forward the DM");
      expect(yield* peerUpdate(outside, a)).toBeUndefined();
      const privateCorrection = yield* peerUpdate(b, joiningId);
      expect(privateCorrection?.text).toContain("The DM stays private");
      expect(privateCorrection?.text).toContain('t3_thread_send to threadId "@reply:');
      expect(privateCorrection?.text).not.toContain("While pinned");
      expect(privateCorrection?.text).not.toContain("Earlier group chat");
      expect(privateCorrection?.text).toContain("Private: tests passed.");
      yield* work({ ...pin, threadId: null }, 1);
      expect((yield* readHeads)[0]?.pinnedThreadId).toBeUndefined();
      const unpinned = yield* peerUpdate(b, a, true);
      expect(unpinned?.text).toContain("The DM stays private");
      expect(unpinned?.text).not.toContain("While pinned");
      expect(unpinned?.text).not.toContain("The pin's view");
      yield* work(pin, 2);
      yield* work(assign, 3, joiningId);
      const submit = {
        type: "update",
        id: "proof",
        status: "ready",
        evidence: ["Verified"],
      } as const;
      const accept = { type: "update", id: "proof", status: "accepted" } as const;
      expect(yield* Effect.isFailure(work(accept, 4))).toBe(true);
      expect(yield* Effect.isFailure(work(submit, 4, a))).toBe(true);
      expect(yield* Effect.isFailure(work({ ...submit, evidence: [] }, 4, b))).toBe(true);
      yield* work(submit, 4, b);
      expect(yield* Effect.isFailure(work(accept, 5, b))).toBe(true);
      yield* work({ ...pin, threadId: b }, 5);
      expect((yield* readHeads)[0]?.pinnedThreadId).toBe(b);
      expect(yield* Effect.isFailure(work(accept, 6, b))).toBe(true);
      yield* work(pin, 6);
      const acceptedWork = (yield* work(accept, 7)).work!;
      expect(acceptedWork.items[0]).toMatchObject({
        status: "accepted",
        ownerId: b,
        evidence: ["Verified"],
      });
      // Leaving and returning between reads cannot resurrect the old pin.
      for (const group of ["other", "room"]) {
        yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=json_set(payload_json,'$.group.id',${group}) WHERE thread_id=${a}`;
      }
      expect((yield* act({ type: "work" }, a)).work).toEqual({
        ...acceptedWork,
        pinnedThreadId: null,
        revision: 9,
      });
      expect((yield* readHeads)[0]?.pinnedThreadId).toBeUndefined();
      expect((yield* readHeads)[0]).toMatchObject({ last: 0, version: 0, workRevision: 9 });
      expect(yield* sql`SELECT * FROM group_chat_attention`).toEqual([]);
      expect(wakes).toEqual([]);
      const passive = (yield* act({ type: "post", id: "passive", text: "Note", mentions: [] }))
        .messages[0]!;
      expect(wakes).toEqual([]);
      const natural = {
        threadId: a,
        messageId: MessageId.make("ordinary"),
        prompt: "Continue",
        attemptId: RunAttemptId.make("natural"),
        naturalGroup: room.groupId,
      };
      const count = yield* catchUp(natural);
      expect(count?.text).toContain("1 new message");
      expect(count?.text).not.toContain("Note");
      yield* count!.accepted;
      expect(yield* readers("passive")).toEqual([]);
      expect((yield* readHeads)[0]?.responding).toBeUndefined();
      expect(yield* catchUp(natural)).toBeUndefined();
      expect(summaries).toEqual([]);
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
      expect(saved).toEqual(["↳ Design · Check this", "↳ Design · Another view?"]);
      expect(notices[0]).toContain("replyTo ask");
      const history = yield* act({ type: "read" });
      expect(history.messages.map((m) => m.id)).toEqual(["passive", "ask", "reply", "response"]);
      expect(history.messages[2]?.reactions.map((r) => r.emoji)).toEqual(["👀"]);
      expect(history.messages[3]?.undelivered).toEqual([a]);
      expect(history.messages[3]?.notificationFailures).toEqual([
        { threadId: a, reason: "duplicate" },
      ]);
      expect(notices[0]).toContain("Note");
      expect(notices[1]).toContain("Check this");
      expect(yield* readers("passive")).toEqual([a, b]);
      expect((yield* act({ type: "receipts", seqs: [passive.seq] })).receipts).toEqual([
        { seq: passive.seq, seenBy: [a, b] },
      ]);
      expect(yield* Effect.isFailure(act({ type: "receipts", seqs: [passive.seq] }, b))).toBe(true);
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
      yield* groupChat(sql, threads, {
        room: inbox,
        action: { type: "post", id: "private", text: "Private context", mentions: [] },
      });
      yield* act({ type: "post", id: "question", text: "Which option?", mentions: [] });
      const joining = yield* receive(
        joiningId,
        MessageId.make("join"),
        "Design this",
        room.groupId,
      );
      expect(joining.endsWith("Design this")).toBe(true);
      expect(joining).toContain("Which option?");
      expect(joining).toContain("Note");
      expect(joining).not.toContain("Private context");
      const ping = { type: "post", id: "ping", text: "", mentions: [a, b, a] } as const;
      expect(yield* Effect.isFailure(act({ ...ping, mentions: [] }))).toBe(true);
      yield* act(ping);
      yield* act(ping);
      // Simulate two accepted runs that have not finished. A reaction answers one;
      // the other finishes silently. Neither should leak to the private inbox.
      yield* sql`UPDATE orchestration_v2_projection_run_attempts SET status='running'
        WHERE attempt_id IN ('group-chat:ping:a','group-chat:ping:b')`;
      const responding = readHeads.pipe(
        Effect.map((rooms) => rooms.find((h) => h.room === "group:room")?.responding),
      );
      expect(yield* responding).toEqual([
        { threadId: a, runId: "group-chat:ping:a" },
        { threadId: b, runId: "group-chat:ping:b" },
      ]);
      expect((yield* readHeads).find((h) => h.room === "thread:b")?.responding).toBeUndefined();
      yield* act({ type: "react", id: "ping", emoji: "👍" }, a);
      expect(yield* responding).toEqual([{ threadId: b, runId: "group-chat:ping:b" }]);
      yield* sql`UPDATE orchestration_v2_projection_run_attempts SET status='completed'`;
      expect(yield* responding).toBeUndefined();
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
      expect(notices[2]).toContain("pinged you without text");
      expect(notices[2]).toContain("Which option?");
      expect(notices[2]).toContain("Another view?");
      expect(notices[2]).not.toContain("Note");
      expect(notices[3]).not.toContain("Check this");
      expect(notices[3]).not.toContain("Private context");
      // Cross a database page and the former byte limit without consuming another thread's range.
      for (let i = 0; i < 70; i++) {
        yield* act({
          type: "post",
          id: "row-" + i,
          text: "Full body " + i + " of the design discussion for all members.",
          mentions: [],
        });
      }
      const heads = yield* readHeads;
      expect(heads.find((h) => h.room === "group:room")?.preview).toEqual({
        at: (yield* act({ type: "read" })).messages.at(-1)?.at,
        sender: null,
        text: "Full body 69 of the design discussion for all members.",
        byThread: { a: "Another view?", b: "Yes" },
      });
      expect(heads.find((h) => h.room === "thread:b")?.preview).toBeUndefined();
      yield* act({ ...ping, id: "unread", mentions: [joiningId] });
      expect(notices[4]).not.toContain("Which option?");
      expect(notices[4]).toContain("Full body 0 ");
      expect(notices[4]).toContain("Full body 69 ");
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET status='pending' WHERE run_id='group-chat:unread:joining'`;
      yield* act({ ...ping, id: "retry", mentions: [joiningId] });
      expect(notices[5]).toContain("Full body 0 ");
      yield* sql`UPDATE orchestration_v2_projection_runs SET status='failed' WHERE run_id='group-chat:retry:joining'`;
      yield* act({ ...ping, id: "next", mentions: [joiningId, b] });
      expect(notices[6]).toContain("Full body 0 ");
      expect(notices[7]).toContain("Full body 0 ");
      yield* act({ type: "post", id: "late", text: "A later decision", mentions: [] });
      yield* act({ ...ping, id: "fresh", mentions: [joiningId] });
      expect(notices[8]).not.toContain("Full body 69 ");
      expect(notices[8]).toContain("A later decision");
      yield* groupChat(sql, threads, {
        room: inbox,
        action: { ...ping, id: "inbox-ping", mentions: [b] },
      });
      expect(notices[9]).toContain("Private context");
      expect(notices[9]).not.toContain("A later decision");
      expect(summaries).toEqual([]);
      const long = "Keep the early decision. " + "🧭".repeat(3000);
      yield* act({ type: "post", id: "details", text: long, mentions: [] });
      yield* act({ type: "post", id: "latest", text: "What changed?", mentions: [] });
      yield* act({ ...ping, id: "again", mentions: [b] });
      expect(notices[10]).toContain("details");
      expect(notices[10]).toContain("Older messages summarized");
      expect(summaries).toHaveLength(1);
      expect(summaries[0]).toContain(long);
      expect(summaries[0]).not.toContain("Private context");
      expect(summaries[0]).not.toContain("What changed?");
      expect(notices[10]).toContain("What changed?");
      expect(notices[10]).not.toContain("Private context");
      const { countTokens } = yield* Effect.promise(
        () => import("gpt-tokenizer/encoding/o200k_base"),
      );
      expect(countTokens(notices[10]!.split("\n\nCurrent request: ")[0]!)).toBeLessThanOrEqual(
        4096,
      );
      expect(yield* readers("latest")).toEqual([b]);
      yield* act({ type: "read" }, b);
      expect(yield* readers("details")).toEqual([]);
      const beforeRead = (yield* readHeads).find((h) => h.room === "group:room")!;
      const original = yield* act({ type: "read", messageId: "details" }, b);
      expect(original.messages[0]?.seenBy).toBeUndefined();
      yield* act({ type: "read", messageId: "details" }, b);
      expect(yield* readers("details")).toEqual([b]);
      expect((yield* readHeads).find((h) => h.room === "group:room")).toEqual({
        ...beforeRead,
        receiptVersion: beforeRead.receiptVersion + 1,
      });
      expect(original.messages[0]?.text).toBe(long);
      // Two new members see the same range. The second one reuses the first's saved summary.
      const firstId = ThreadId.make("first");
      yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,payload_json) SELECT ${firstId},payload_json FROM orchestration_v2_projection_threads WHERE thread_id=${a}`;
      const first = yield* receive(firstId, MessageId.make("first"), "Catch up", room.groupId);
      expect(first).toContain("Older messages summarized");
      expect(summaries).toHaveLength(2);
      const secondId = ThreadId.make("second");
      yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,payload_json) SELECT ${secondId},payload_json FROM orchestration_v2_projection_threads WHERE thread_id=${a}`;
      const second = yield* receive(secondId, MessageId.make("second"), "Catch up", room.groupId);
      expect(second).toContain("Older messages summarized");
      expect(summaries).toHaveLength(2);
      // An invalid summary must not consume the backlog, even if the actual ping succeeded.
      unavailable = true;
      yield* act({ type: "post", id: "additional", text: long, mentions: [] });
      yield* act({ ...ping, id: "unavailable", mentions: [b] });
      expect(notices[11]).toContain("still unread");
      unavailable = false;
      yield* act({ ...ping, id: "recovered", mentions: [b] });
      expect(notices[12]).toContain("Older messages summarized");
      expect(summaries.at(-1)).toContain("additional");
      expect(yield* Effect.isFailure(act({ type: "read", messageId: "private" }, b))).toBe(true);

      // Cross the individual picker cap, including for a bare ping. Retrying never wakes twice.
      const everyone = [a, b, joiningId, firstId, secondId];
      for (let i = 0; i < 5; i++) {
        const id = ThreadId.make("extra-" + i);
        everyone.push(id);
        const shell = yield* threads.getThreadShell(id);
        yield* sql`INSERT INTO orchestration_v2_projection_threads (thread_id,payload_json) VALUES(${id},${JSON.stringify(shell)})`;
      }
      // The projection and the live shell can disagree during settlement. Neither
      // snapshot may turn a broadcast into a wake of a settled member.
      for (const [id, fields] of [
        ["settled-explicit", { settledOverride: "settled" }],
        ["settled-time", { settledAt: "2026-12-17T00:00:00.000Z" }],
        ["settled-during-send", {}],
      ] as const) {
        const payload = { group: { id: room.groupId }, title: id, ...fields };
        yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,payload_json) VALUES(${id},${JSON.stringify(payload)})`;
      }
      const prior = wakes.length;
      const all = { type: "post", id: "everyone", text: "", mentions: "all" } as const;
      const broadcast = yield* act(all);
      yield* act(all);
      expect(broadcast.messages[0]).toMatchObject({
        mentionAll: true,
        text: "@all",
        mentions: [],
        undelivered: [],
      });
      expect(wakes.slice(prior).toSorted()).toEqual(everyone.toSorted());
      expect(notices.at(-1)).toContain("replyTo everyone");
      expect(
        yield* sql`SELECT 1 FROM group_chat_mentions WHERE thread_id LIKE 'settled-%'`,
      ).toEqual([]);
      expect(
        yield* Effect.isFailure(
          groupChat(sql, threads, { room: inbox, action: { ...all, id: "invalid" } }),
        ),
      ).toBe(true);
      const tick = Effect.gen(function* () {
        yield* TestClock.adjust("20 seconds");
        yield* sweepAttention(sql, threads, settings.getSettings);
      });
      // A correction after an agent's budget is spent is retained for the next real catch-up.
      const reply = {
        type: "post",
        id: "later",
        text: "Also check packaging",
        mentions: [],
        reply: { room, id: "reply" },
      } as const;
      const before = wakes.length;
      yield* act(reply, b).pipe(Effect.provideService(DispatchModeLimit, modes));
      yield* tick;
      expect(wakes).toHaveLength(before);
      yield* act({ ...ping, id: "wake-a", mentions: [a] });
      expect(notices.at(-1)).toContain(reply.text);
      // A user's untagged reply is a request, not a truncated activity digest.
      const followUp = {
        ...reply,
        id: "follow-up",
        text: "Context ".repeat(40) + "Check the launch",
      };
      yield* act(followUp);
      yield* act(followUp);
      expect(wakes.slice(before)).toEqual([a, a]);
      expect(notices.at(-1)).toContain("replyTo follow-up");
      expect(notices.at(-1)).toContain(followUp.text);
      expect(notices.at(-1)).not.toContain("Low-priority");
      expect(yield* readers(followUp.id)).toEqual([a]);
      yield* act({ ...reply, id: "redirect", mentions: [b] });
      const react = { type: "react", id: "reply", emoji: "👍" } as const;
      yield* act(react);
      yield* act({ ...react, emoji: "🚀" });
      yield* tick;
      expect(wakes.slice(before)).toEqual([a, a, b]);
      expect(
        (yield* act({ type: "read", messageId: "reply" })).messages[0]?.reactions.map(
          (r) => r.emoji,
        ),
      ).toEqual(["👀", "🚀"]);
      yield* act({ ...react, emoji: null });

      // Peer replies still wait for the author to become available.
      waiting = true;
      yield* act({ ...reply, id: "peer-reply", text: "Peer note" }, b).pipe(
        Effect.provideService(DispatchModeLimit, modes),
      );
      yield* tick;
      expect(wakes).toHaveLength(before + 3);
      waiting = false;
      yield* tick;
      yield* tick;
      expect(wakes.slice(before)).toEqual([a, a, b, a]);
      expect(notices.at(-1)).toContain("Peer note");
      yield* sql`UPDATE orchestration_v2_projection_run_attempts SET status='running'
        WHERE attempt_id LIKE 'group-activity:%'`;
      expect((yield* responding)?.map((r) => r.threadId)).toEqual([a]);
      yield* act({ type: "post", id: "handled", text: "Checked", mentions: [] }, a);
      expect(yield* responding).toBeUndefined();
      yield* sql`UPDATE orchestration_v2_projection_run_attempts SET status='completed'`;

      // Positions follow UTF-16 editor offsets, not code points. Repeating a tag
      // preserves both references but the recipient only receives this post once.
      const inline = {
        type: "post",
        id: "inline",
        text: "🧭 @b: test; @a: ship. Thanks @b!",
        mentions: [b, a],
        inlineMentions: [
          { start: 3, end: 5, threadId: b },
          { start: 13, end: 15, threadId: a },
          { start: 30, end: 32, threadId: b },
        ],
      } as const;
      const priorWakes = wakes.length;
      for (const invalid of [
        { ...inline, mentions: [b] },
        { ...inline, mentions: "all" },
        { ...inline, text: inline.text.replace("@a", "@b") },
        { ...inline, inlineMentions: [inline.inlineMentions[0], ...inline.inlineMentions] },
        {
          ...inline,
          inlineMentions: [...inline.inlineMentions, { start: 34, end: 36, threadId: b }],
        },
      ] as const) {
        expect(yield* Effect.isFailure(act(invalid))).toBe(true);
      }
      yield* act(inline);
      yield* act(inline);
      expect(wakes.slice(priorWakes)).toEqual([b, a]);
      expect(notices.at(-2)).toContain('addressed you as "@b"');
      expect(notices.at(-1)).toContain('addressed you as "@a"');
      expect(saved.at(-1)).toBe("↳ Design · " + inline.text);
      yield* act({ type: "react", id: inline.id, emoji: "👍" }, a);
      const stored = (yield* act({ type: "read", messageId: inline.id })).messages[0]!;
      expect(stored.inlineMentions).toEqual(inline.inlineMentions);
      expect(stored.text).toBe(inline.text);
      const copy = yield* groupChat(sql, threads, {
        room: inbox,
        action: { type: "forward", id: "inline-copy", source: { room, id: inline.id } },
      });
      expect(copy.messages[0]).toMatchObject({ text: inline.text, mentions: [] });
      expect(copy.messages[0]?.inlineMentions).toBeUndefined();
      yield* act({ type: "post", id: "literal", text: "@b and @all are examples", mentions: [] });
      expect(wakes).toHaveLength(priorWakes + 2);
      const tags = yield* act({
        type: "post",
        id: "tags-only",
        text: "@a @a",
        mentions: [a],
        inlineMentions: [
          { start: 0, end: 2, threadId: a },
          { start: 3, end: 5, threadId: a },
        ],
      });
      expect(tags.messages[0]).toMatchObject({ mentionOnly: true, text: "@a @a" });
      expect(notices.at(-1)).toContain("pinged you without text");
      const mixed = yield* act({
        type: "post",
        id: "mixed",
        text: "@all, ask @a.",
        mentions: "all",
        inlineMentions: [
          { start: 0, end: 4, threadId: null },
          { start: 10, end: 12, threadId: a },
        ],
      });
      expect(mixed.messages[0]).toMatchObject({ mentionAll: true, text: "@all, ask @a." });
      expect(wakes.slice(priorWakes + 3).toSorted()).toEqual(everyone.toSorted());
      expect(notices[wakes.lastIndexOf(a)]).toContain('addressed you as "@a"');
      expect(notices[wakes.lastIndexOf(b)]).toContain("included you via @all");

      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bytes = new Uint8Array([137, 80, 78, 71]);
      const pending = ChatAttachmentId.make(createPendingAttachmentId());
      yield* fs.makeDirectory(attachmentsDir, { recursive: true });
      yield* fs.writeFile(path.join(attachmentsDir, pending + ".png"), bytes);
      const image = {
        type: "image",
        id: pending,
        name: "paste.png",
        mimeType: "image/png",
        sizeBytes: bytes.length,
      } as const;
      const post = {
        type: "post",
        id: "photo",
        text: "",
        attachments: [image],
        mentions: [],
      } as const;
      const priorImages = wakes.length;
      expect(yield* Effect.isFailure(act(post, a))).toBe(true);
      expect(
        yield* Effect.isFailure(act({ ...post, attachments: [{ ...image, sizeBytes: 99 }] })),
      ).toBe(true);
      const photo = (yield* act(post)).messages[0]!;
      expect(photo).toMatchObject({ text: "📷", imageOnly: true });
      expect(wakes).toHaveLength(priorImages);
      expect(photo.attachments?.[0]?.id).not.toEqual(pending);
      yield* act({ type: "read", messageId: post.id }, a);
      expect((yield* act({ type: "read", messageId: post.id })).messages).toEqual([photo]);
      const forward = { type: "forward", id: "photo-copy", source: { room, id: post.id } } as const;
      expect(
        yield* Effect.isFailure(groupChat(sql, threads, { room: inbox, action: forward })),
      ).toBe(true);
      const forwardedPhoto = yield* groupChat(sql, threads, {
        room: inbox,
        action: { ...forward, includeImages: true },
      });
      expect(forwardedPhoto.messages[0]?.attachments).toEqual(photo.attachments);
      expect(
        yield* Effect.isFailure(act({ ...post, id: "reuse", attachments: photo.attachments! })),
      ).toBe(true);
      const tagged = {
        ...post,
        id: "image-mention",
        text: "@a",
        mentions: [a],
        inlineMentions: [{ threadId: a, start: 0, end: 2 }],
        reply: { room, id: post.id },
      };
      const sent = (yield* act(tagged)).messages[0]!;
      expect(sent.reply?.text).toBe("📷");
      expect(sent.mentionOnly).toBeUndefined();
      expect(yield* act(tagged)).toMatchObject({ messages: [sent] });
      expect(deliveredImages).toEqual([sent.attachments]);
      const claimed = resolveAttachmentPath({ attachmentsDir, attachment: sent.attachments![0]! });
      expect(Array.from(yield* fs.readFile(claimed!))).toEqual(Array.from(bytes));
      expect(
        (yield* fs.readDirectory(attachmentsDir)).filter((name) => name.endsWith(".png")),
      ).toHaveLength(3);

      // A running agent gets a check only when the adapter confirms a prompt boundary.
      const sink = {} as Parameters<typeof trackGroupSteer>[0];
      const messageId = MessageId.make("group-chat:image-mention:a");
      const attempt = RunAttemptId.make("active");
      const steer = yield* catchUp({
        threadId: a,
        messageId,
        attemptId: attempt,
        steer: true,
        prompt: "@a",
      });
      if (!steer || !("onRead" in steer) || !steer.onRead) throw new Error("Missing steer");
      const accepted = () => trackGroupSteer(sink, attempt, messageId, steer.onRead!);
      yield* sql`DELETE FROM group_chat_reads WHERE seq=${sent.seq}`;
      accepted();
      yield* steer.accepted;
      expect(yield* readers(tagged.id)).toEqual([]);
      yield* settleGroupSteer(sink, attempt, { messageId, status: "completed" });
      expect(yield* readers(tagged.id)).toEqual([]);
      accepted();
      yield* clearGroupSteers(sink, attempt);
      const confirmed = { messageId, status: "completed", atPromptStart: true };
      yield* settleGroupSteer(sink, attempt, confirmed);
      expect(yield* readers(tagged.id)).toEqual([]);
      accepted();
      yield* settleGroupSteer(sink, attempt, confirmed);
      expect(yield* readers(tagged.id)).toEqual([a]);
      const start = yield* act({ type: "post", id: "original", text: "draft", mentions: [] });
      const preview = { type: "previewEdit", id: "original" } as const;
      expect(yield* Effect.isFailure(act(preview, a))).toBe(true);
      const beforeEdit = (yield* act(preview)).editPreview!;
      expect(beforeEdit).toMatchObject({ messageCount: 1, threads: [] });
      yield* act({ type: "post", id: "after-edit-target", text: "later", mentions: [] }, a);
      expect(yield* Effect.isFailure(act({ type: "previewEdit", id: "after-edit-target" }))).toBe(
        true,
      );
      const replace = (token: string) =>
        act({
          type: "post",
          id: "corrected",
          text: "new",
          mentions: [],
          edit: { id: preview.id, token },
        });
      expect(yield* Effect.isFailure(replace(beforeEdit.token))).toBe(true);
      const outdated = (yield* act(preview)).editPreview!;
      const base = (yield* act({ type: "work" })).work!.revision;
      expect(
        yield* Effect.isFailure(
          work({ ...assign, id: "unknown", sourceMessageId: "missing" }, base),
        ),
      ).toBe(true);
      yield* work({ ...assign, id: "policy", kind: "decision", sourceMessageId: preview.id }, base);
      yield* work({ ...assign, id: "feature", dependencies: ["policy"] }, base + 1);
      yield* work({ ...assign, id: "build", dependencies: ["feature"] }, base + 2);
      yield* work({ ...assign, id: "tail", sourceMessageId: "after-edit-target" }, base + 3);
      expect(
        yield* Effect.isFailure(
          work({ type: "update", id: "policy", dependencies: ["build"] }, base + 4),
        ),
      ).toBe(true);
      expect(yield* Effect.isFailure(work({ ...submit, id: "feature" }, base + 4, b))).toBe(true);
      yield* work({ ...submit, id: "policy" }, base + 4, b);
      yield* work({ ...accept, id: "policy" }, base + 5);
      yield* work({ ...submit, id: "feature" }, base + 6, b);
      yield* work({ ...accept, id: "feature" }, base + 7);
      const revised = (yield* work(
        { type: "update", id: "policy", title: "Changed decision" },
        base + 8,
      )).work!;
      expect(revised.items.map((item) => item.status)).toEqual([
        "accepted",
        "stale",
        "stale",
        "stale",
        "open",
      ]);
      yield* work({ ...submit, id: "policy" }, base + 9, b);
      expect(yield* Effect.isFailure(replace(outdated.token))).toBe(true);
      const impact = (yield* act(preview)).editPreview!;
      expect(impact.messageCount).toBe(2);
      const cut = start.messages[0]!.seq;
      yield* sql`INSERT INTO group_chat_summaries VALUES('group:room',0,'fixture',${cut},'old')`;
      const updated = (yield* replace(impact.token)).messages[0]!;
      expect(updated.seq).toBeGreaterThan(cut);
      const rewound = (yield* act({ type: "read" })).work!;
      expect(rewound.items[0]).toEqual(acceptedWork.items[0]);
      expect(rewound.items.slice(1)).toMatchObject([
        { id: "policy", sourceMessageId: updated.id, status: "stale" },
        { id: "feature", status: "stale" },
        { id: "build", status: "stale" },
        { id: "tail", sourceMessageId: null, status: "stale" },
      ]);
      expect((yield* act({ type: "read" })).messages.filter((m) => m.seq >= cut)).toEqual([
        updated,
      ]);
      expect((yield* readHeads).find((h) => h.room === "group:room")?.rewindSeq).toBe(updated.seq);
      expect(yield* sql`SELECT 1 FROM group_chat_summaries WHERE through_seq>=${cut}`).toEqual([]);
      expect(yield* Effect.isFailure(replace(impact.token))).toBe(true);

      // A member cannot pass their own submission to someone else and accept it.
      const rev = rewound.revision;
      yield* work(pin, rev);
      yield* work({ ...assign, id: "self", ownerId: a }, rev + 1, a);
      yield* work({ ...submit, id: "self" }, rev + 2, a);
      const handoff = { type: "update", id: "self", ownerId: b } as const;
      expect(yield* Effect.isFailure(work({ ...handoff, status: "ready" }, rev + 3, a))).toBe(true);
      expect(yield* Effect.isFailure(work(handoff, rev + 3, a))).toBe(true);
      const reassigned = (yield* work(handoff, rev + 3)).work!;
      expect(reassigned.items.at(-1)).toMatchObject({ ownerId: b, status: "stale" });
      expect(yield* Effect.isFailure(work({ ...accept, id: "self" }, rev + 4, a))).toBe(true);
      const remove = { type: "remove", id: "self" } as const;
      expect(yield* Effect.isFailure(work(remove, rev + 4, a))).toBe(true);
      expect(yield* Effect.isFailure(work({ ...remove, id: "policy" }, rev + 4))).toBe(true);
      expect(yield* Effect.isFailure(work(remove, rev + 3))).toBe(true);
      const pruned = (yield* work(remove, rev + 4)).work!;
      expect(pruned.items).toEqual(rewound.items);
      expect((yield* act({ type: "work" })).work).toEqual(pruned);
      expect((yield* act({ type: "read", messageId: updated.id })).messages).toEqual([updated]);
      const beforePin = wakes.length;
      const plain = { type: "post", id: "plain", text: "What is next?", mentions: [] } as const;
      yield* act(plain);
      yield* act(plain);
      expect(notices.at(-1)).toContain("while you were pinned");
      expect(notices.at(-1)).toContain("first contact for this message");
      expect(notices.at(-1)).toContain("first meaningful choice HERE");
      expect(notices.at(-1)).toContain("before splitting implementation");
      expect(notices.at(-1)).toContain("while their judgement can still change");
      expect(yield* readers(plain.id)).toEqual([a]);
      waiting = true;
      expect(yield* Effect.isFailure(act({ ...plain, id: "wrong-pin", expectedPin: b }))).toBe(
        true,
      );
      const busy = { ...plain, id: "busy", text: "What is taking so long?", expectedPin: a };
      expect((yield* act(busy)).messages[0]?.undelivered).toEqual([]);
      expect(modesUsed.at(-1)).toBe("auto");
      expect(notices.at(-1)).toContain("What is taking so long?");
      expect(notices.at(-1)).toContain("answer here now");
      yield* act(busy);
      waiting = false;
      // The busy pin already used this post's wake. A new human reply gives the peer a fresh turn.
      yield* act({ ...plain, id: "clarification", reply: { room, id: plain.id } });
      yield* act({ ...plain, id: "peer", mentions: [a], reply: { room, id: plain.id } }, b);
      expect(notices.at(-1)).toContain("While pinned, hold your own work");
      expect(notices.at(-1)).toContain('"messageId":"plain"');
      expect(notices.at(-1)).toContain("React or stay silent");
      yield* work({ ...pin, threadId: joiningId }, pruned.revision);
      yield* act({ ...plain, id: "explicit", mentions: [b] });
      expect(notices.at(-1)).not.toContain("first contact for this message");
      const replay = yield* catchUp({
        threadId: a,
        attemptId: null,
        messageId: MessageId.make("group-chat:plain:a"),
        prompt: plain.text,
      });
      expect(replay?.text).not.toContain("first contact for this message");
      const peerReplay = yield* catchUp({
        threadId: a,
        attemptId: null,
        messageId: MessageId.make("group-chat:peer:a"),
        prompt: plain.text,
      });
      expect(peerReplay?.text).not.toContain("While pinned, hold your own work");
      yield* act({ ...plain, id: "response-to-peer", reply: { room, id: "peer" } });
      yield* act({ ...plain, id: "response-to-user", reply: { room, id: "plain" } });
      yield* act({ type: "react", id: "peer", emoji: "👍" });
      expect(wakes.slice(beforePin)).toEqual([a, a, a, b, b]);
      // Existing threads get a generated shell name before the projection stores it.
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=json_remove(payload_json,'$.dmName') WHERE thread_id=${joiningId}`;
      const tag = "@" + dmNameFor(joiningId);
      yield* act({
        ...plain,
        id: "legacy-name",
        text: tag + " ready to do better?",
        mentions: [joiningId],
        inlineMentions: [{ start: 0, end: tag.length, threadId: joiningId }],
      });
      expect(wakes.slice(beforePin)).toEqual([a, a, a, b, b, joiningId]);
      const intro = {
        type: "introduce",
        id: "introduction",
        threadId: a,
        guideId: joiningId,
        text: "Draw a diagram of the reply flow and post it here.",
      } as const;
      const beforeIntro = wakes.length;
      expect(yield* Effect.isFailure(act(intro, b))).toBe(true);
      yield* act(intro);
      yield* act(intro);
      expect(wakes.slice(beforeIntro)).toEqual([joiningId]);
      expect(notices.at(-1)).toContain("exampleIds");
      expect((yield* readHeads)[0]?.introducing).toEqual([a]);
      const guideReply = {
        type: "post",
        id: "connect",
        reply: { room, id: intro.id },
        mentions: [a],
        text: "Look at the earlier question. Who answered it?",
      } as const;
      expect(
        yield* Effect.isFailure(act({ ...guideReply, exampleIds: ["private"] }, joiningId)),
      ).toBe(true);
      yield* act({ ...guideReply, exampleIds: [plain.id] }, joiningId);
      expect(wakes.slice(beforeIntro)).toEqual([joiningId, a]);
      expect(notices.at(-1)).toContain(guideReply.text);
      expect(notices.at(-1)).toContain("Delivery Lab");
      const memberRole = Effect.gen(function* () {
        const group = yield* act({ type: "read", omitWork: true });
        return group.members?.find((m) => m.id === a)?.responsibility;
      });
      expect(yield* memberRole).toEqual({ text: intro.text, sourceMessageId: intro.id });
      expect(notices.at(-1)).toContain(plain.text);
      expect(notices.at(-1)?.split("User request:\n")).toEqual([
        expect.not.stringContaining(intro.text),
        intro.text,
      ]);
      expect(notices.at(-1)).toContain('replyTo "connect"');
      expect(notices.at(-1)).not.toContain("Private context");
      expect((yield* readHeads)[0]?.introducing).toBeUndefined();
      const contribution = "The question was answered, but the reply was hidden.";
      yield* act(
        { ...plain, id: "perspective", text: contribution, reply: { room, id: guideReply.id } },
        a,
      );
      const recall = yield* introductionContext(sql, "group:room", a);
      expect((yield* memberRole)?.response).toEqual({
        text: contribution,
        sourceMessageId: "perspective",
      });
      const examples = yield* act({ type: "read", messageId: guideReply.id });
      expect(examples.followUps?.map((m) => m.id)).toContain("perspective");
      expect((yield* act({ type: "read", messageId: guideReply.id }, b)).followUps).toBeUndefined();
      expect(recall?.text).toContain(contribution);
      expect(recall?.text).toContain(guideReply.text);
      expect(yield* introductionContext(sql, "group:other", a)).toBeUndefined();
      yield* act({ ...intro, id: "new-need", text: "Reconsider discoverability" });
      expect((yield* memberRole)?.sourceMessageId).toBe(intro.id);
      expect((yield* introductionContext(sql, "group:room", a))?.text).toContain(contribution);
      yield* TestClock.adjust("6 seconds");
      expect(yield* recoverIntroductions(sql, threads)).toBe(true);
      expect(yield* recoverIntroductions(sql, threads)).toBe(false);
      expect((yield* memberRole)?.sourceMessageId).toBe("new-need");
      expect((yield* memberRole)?.response).toBeUndefined();
      expect(wakes.slice(-2)).toEqual([joiningId, a]);
      const greeting = "Get acquainted with the group and introduce yourself.";
      const fallback = yield* act({
        ...intro,
        id: "independent",
        guideId: null,
        text: greeting,
      });
      expect(notices.at(-1)).toContain('replyTo "independent"');
      expect(notices.at(-1)).toContain("User request:\n" + greeting);
      expect(fallback.messages[0]?.introduction?.status).toBe("independent");
      expect(wakes.slice(-2)).toEqual([a, a]);
      yield* act(
        {
          ...plain,
          id: "own-view",
          text: "Protect the live conversation, even during edits.",
          reply: { room, id: "independent" },
        },
        a,
      );
      // The person implementing and the pin hearing back both need the end of the ask.
      // The on-screen reply preview stops at 512 and the pin has already read the post.
      const originalAsk = "People miss replies. ".repeat(30) + "Keep the conversation visible.";
      yield* act({ ...plain, id: "full-ask", text: originalAsk });
      // A peer can consider the human's complete ask without taking a work item.
      yield* act(
        {
          ...plain,
          id: "consult",
          text: "What would you keep?",
          mentions: [b],
          reply: { room, id: "full-ask" },
        },
        joiningId,
      );
      expect(wakes.at(-1)).toBe(b);
      const consult = yield* catchUp({
        threadId: b,
        attemptId: null,
        messageId: MessageId.make("group-chat:consult:b"),
        prompt: "What would you keep?",
      });
      expect(consult?.text).toContain("Keep the conversation visible.");
      expect(consult?.text).toContain("A mention alone");
      expect(consult?.text).toContain("in your own words");
      expect(consult?.text).toContain("t3_thread_send");
      expect(consult?.text).toContain("defend a good choice");
      expect(consult?.text).not.toContain("shared transcript");
      expect(consult?.text).not.toContain("first meaningful choice HERE");
      expect(consult?.text).not.toContain("While pinned");
      expect(consult?.text).not.toContain("t3_group_handoff id");
      yield* act(
        {
          ...plain,
          id: "pass-along",
          handoffScope: "reply-flow",
          text: "Own the flow for people following the conversation.",
          mentions: [a],
          reply: { room, id: "full-ask" },
        },
        joiningId,
      );
      expect(wakes.at(-1)).toBe(a);
      expect(notices.at(-1)).toContain("Protect the live conversation, even during edits.");
      expect(notices.at(-1)).toContain('"yourResponse"');
      expect(notices.at(-1)?.split(originalAsk)).toHaveLength(2);
      expect(notices.at(-1)).toContain("before work");
      expect(notices.at(-1)).toContain("Tell the owner privately");
      expect(notices.at(-1)).not.toContain("first meaningful choice HERE");
      expect(notices.at(-1)).not.toContain("React or stay silent");
      yield* act({ ...plain, id: "different-user-post", mentions: [a] });
      yield* act(
        {
          ...plain,
          id: "back-to-pin",
          text: "The form passes all checks.",
          mentions: [joiningId],
          reply: { room, id: "pass-along" },
        },
        a,
      );
      expect(wakes.at(-1)).toBe(joiningId);
      expect(notices.at(-1)).toContain("While pinned");
      expect(notices.at(-1)?.split(originalAsk)).toHaveLength(2);
      expect(notices.at(-1)).not.toContain("Private context");
      const culture = "Group culture: Keep replies visible while editing.";
      yield* act({ ...plain, id: "culture-account", text: culture, mentions: [b] });
      yield* act({ ...plain, id: "culture-followup", mentions: [b] });
      expect(notices.at(-1)).not.toContain("Shared work replay");
      const existingMember = yield* catchUp({
        threadId: b,
        attemptId: null,
        steer: true,
        messageId: MessageId.make("group-chat:culture-followup:b"),
        prompt: plain.text,
      });
      expect(existingMember?.text).toContain(plain.text);
      expect(existingMember?.text).not.toContain("Shared work replay");
      expect(existingMember?.text).not.toContain(culture);
      expect((yield* peerUpdate(a, b))?.text).not.toContain(culture);
      yield* act({ ...plain, id: "race", mentions: [a, b] });
      const draft = {
        ...plain,
        id: "second-draft",
        text: "A second opinion",
        reply: { room, id: "race" },
      };
      yield* act({ ...draft, id: "first-reply", text: "First opinion" }, a);
      const blocked = yield* Effect.flip(act(draft, b));
      expect(blocked.message).toContain("Not posted");
      expect(yield* sql`SELECT id FROM group_chat_messages WHERE id='second-draft'`).toEqual([]);
      yield* act({ ...plain, id: "unrelated-after-race" });
      const postDraft = (replyAfter: string) =>
        groupChat(sql, threads, { room, action: draft, replyAfter }, b);
      expect(yield* Effect.isFailure(postDraft("old-reply"))).toBe(true);
      expect((yield* postDraft("first-reply")).messages[0]?.id).toBe("second-draft");
      expect((yield* postDraft("first-reply")).messages[0]?.id).toBe("second-draft");
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=json_remove(payload_json,'$.group') WHERE thread_id=${a}`;
      expect(yield* introductionContext(sql, "group:room", a)).toBeUndefined();
    }).pipe(Effect.provide(groupLayer)),
);

it.effect(
  "claims a real voice note once, keeps its caption editable and only forwards audio explicitly",
  () =>
    Effect.gen(function* () {
      const sql = yield* groupTables;
      const room = { groupId: "studio" };
      const a = ThreadId.make("a");
      const shell = {
        id: a,
        title: "A",
        group: { id: "studio", name: "Studio" },
        archivedAt: null,
        deletedAt: null,
      };
      yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,payload_json) VALUES(${a},${JSON.stringify(shell)})`;
      const threads = { getThreadShell: () => Effect.succeed(shell) } as unknown as Parameters<
        typeof groupChat
      >[1];
      const act = (action: GroupChatInput["action"], actor?: ThreadId) =>
        groupChat(sql, threads, { room, action }, actor);
      const fs = yield* FileSystem.FileSystem;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(attachmentsDir, { recursive: true });
      const bytes = encodeSpeechWav(new Float32Array(16000));
      const attachment = {
        type: "file",
        id: ChatAttachmentId.make(createPendingAttachmentId(".wav")),
        mimeType: "audio/wav",
        name: "Voice.wav",
        sizeBytes: bytes.length,
      } as const;
      const pending = resolveAttachmentPath({ attachmentsDir, attachment })!;
      const voice = {
        attachment,
        transcript: "Ship on Monday.",
        durationMs: 1000,
        peaks: Array.from({ length: 36 }, () => 0),
      };
      const post = { type: "post", id: "note", text: "", mentions: [], voice } as const;
      yield* fs.writeFile(pending, bytes);
      expect(yield* Effect.isFailure(act(post, a))).toBe(true);
      expect(yield* Effect.isFailure(act({ ...post, voice: { ...voice, durationMs: 1 } }))).toBe(
        true,
      );
      expect(yield* Effect.isFailure(act({ ...post, voice: { ...voice, peaks: [1] } }))).toBe(true);
      const stereo = bytes.slice();
      stereo[22] = 2;
      yield* fs.writeFile(pending, stereo);
      expect(yield* Effect.isFailure(act(post))).toBe(true);
      yield* fs.writeFile(pending, bytes);
      expect(yield* Effect.isFailure(act({ ...post, text: "x".repeat(8000) }))).toBe(true);
      const sent = (yield* act(post)).messages[0]!;
      expect(sent.text).toBe(voice.transcript);
      expect(sent.voice!.attachment.id).not.toBe(attachment.id);
      expect((yield* act(post)).messages).toEqual([sent]);
      expect(
        (yield* fs.readDirectory(attachmentsDir)).filter((f) => f.endsWith(".wav")),
      ).toHaveLength(2);
      expect(yield* Effect.isFailure(act({ ...post, id: "reuse", voice: sent.voice! }))).toBe(true);
      const preview = (yield* act({ type: "previewEdit", id: post.id })).editPreview!;
      const edit = { id: post.id, token: preview.token };
      const edited = (yield* act({ type: "post", id: "edited", text: "Plan", mentions: [], edit }))
        .messages[0]!;
      expect(edited.text).toBe("Plan\nShip on Monday.");
      expect(edited.voice).toEqual(sent.voice);
      const source = { room, id: edited.id };
      const reply = (yield* act({
        type: "post",
        id: "reply",
        text: "Okay",
        mentions: [],
        reply: source,
      })).messages[0]!;
      expect(reply.reply).toEqual({
        id: edited.id,
        author: edited.author,
        text: "Plan",
        voiceDurationMs: 1000,
      });
      yield* act({ type: "favorite", id: edited.id, saved: true }, a);
      const favorites = yield* groupChat(sql, threads, {
        room: { threadId: a },
        action: { type: "favorites" },
      });
      expect(favorites.favorites?.[0]).toMatchObject({ text: edited.text, voice: edited.voice });
      const forward = { type: "forward", id: "copy", source } as const;
      expect((yield* act(forward)).messages[0]?.voice).toBeUndefined();
      const copy = (yield* groupChat(sql, threads, {
        room: { threadId: a },
        action: { ...forward, id: "sent", includeVoice: true },
      })).messages[0]!;
      expect(copy.voice).toEqual(edited.voice);
      expect(copy.text).toBe(edited.text);
      expect(yield* Effect.isFailure(act({ type: "previewEdit", id: edited.id }))).toBe(true);
    }).pipe(Effect.provide(groupLayer)),
);

it.effect("shares only the selected completed output from the posting member", () =>
  Effect.gen(function* () {
    const sql = yield* groupTables;
    const room = { groupId: "studio" };
    const a = ThreadId.make("a");
    const shell = {
      id: a,
      title: "A",
      group: { id: room.groupId, name: "Studio" },
      archivedAt: null,
      deletedAt: null,
    };
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,payload_json) VALUES(${a},${JSON.stringify(shell)})`;
    const reference = {
      attachmentId: createAttachmentId(a, "html")!,
      title: "Result",
      height: 320,
      heights: [[480, 320]],
    };
    const tool = {
      type: "dynamic_tool",
      threadId: a,
      status: "completed",
      toolName: "mcp__t3-code__html_render",
      output: [{ type: "text", text: JSON.stringify({ htmlRender: reference }) }],
    };
    const post = (item: unknown, id: string) =>
      groupChat(
        sql,
        {
          getThreadShell: () => Effect.succeed(shell),
          getTurnItem: () => Effect.succeed({ item }),
        } as unknown as Parameters<typeof groupChat>[1],
        {
          room,
          action: {
            type: "post",
            id,
            shareItemId: TurnItemId.make("source"),
            text: "Caption",
            mentions: [],
          },
        },
        a,
      );
    for (const item of [
      { ...tool, status: "running" },
      { ...tool, threadId: "other" },
      { ...tool, toolName: "another_tool" },
      {
        ...tool,
        output: [
          {
            type: "text",
            text: JSON.stringify({
              htmlRender: { ...reference, attachmentId: createAttachmentId("other", "html") },
            }),
          },
        ],
      },
    ]) {
      expect(yield* Effect.isFailure(post(item, "invalid"))).toBe(true);
    }
    yield* post(tool, "chart");
    yield* post(
      {
        type: "proposed_plan",
        threadId: a,
        status: "completed",
        markdown: "# Plan",
        streaming: false,
      },
      "plan",
    );
    const result = yield* groupChat(sql, {} as Parameters<typeof groupChat>[1], {
      room,
      action: { type: "read", omitWork: true },
    });
    expect(result.messages.map((m) => m.output)).toEqual([
      { kind: "html", ...reference },
      { kind: "plan", markdown: "# Plan" },
    ]);
  }).pipe(Effect.provide(groupLayer)),
);

it.effect("stars only accessible sources in the intended inbox, without copying or waking", () =>
  Effect.gen(function* () {
    const sql = yield* groupTables;
    const group = { groupId: "studio" };
    const a = ThreadId.make("a"),
      b = ThreadId.make("b");
    const shell = (id: ThreadId) => ({
      id,
      title: id,
      group: { id: group.groupId, name: "Studio" },
      archivedAt: null,
      deletedAt: null,
    });
    for (const id of [a, b])
      yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,payload_json) VALUES(${id},${JSON.stringify(shell(id))})`;
    const threads = {
      getThreadShell: (id: ThreadId) => Effect.succeed(shell(id)),
    } as unknown as Parameters<typeof groupChat>[1];
    const act = (
      room: GroupChatInput["room"],
      action: GroupChatInput["action"],
      actor?: ThreadId,
    ) => groupChat(sql, threads, { room, action }, actor);
    const inbox = { threadId: a },
      other = { threadId: b };
    const list = { type: "favorites" } as const;
    const post = { type: "post", id: "prompt", text: "Question", mentions: [] } as const;
    yield* act(group, post);
    yield* act(group, { ...post, id: "answer", text: "Group answer" }, a);
    const star = { type: "favorite", id: "answer", saved: true } as const;
    yield* act(group, star);
    yield* act(group, star);
    yield* act(group, star, b);
    expect((yield* act(inbox, list)).favorites).toMatchObject([
      { text: "Group answer", userSaved: true, agentSaved: false },
    ]);
    expect((yield* act(other, list, b)).favorites).toMatchObject([
      { text: "Group answer", userSaved: false, agentSaved: true },
    ]);
    expect(yield* Effect.isFailure(act(inbox, list, b))).toBe(true);
    expect((yield* act(inbox, { type: "read" })).messages).toEqual([]);
    expect(yield* sql`SELECT last,version FROM group_chat_heads WHERE room='thread:a'`).toEqual([
      { last: 0, version: 0 },
    ]);
    expect(yield* sql`SELECT 1 FROM group_chat_attention`).toEqual([]);
    const edit = (yield* act(group, { type: "previewEdit", id: "prompt" })).editPreview!;
    yield* act(group, { ...post, id: "new", edit: { id: "prompt", token: edit.token } });
    expect((yield* act(inbox, list)).favorites).toEqual([]);
    expect((yield* act(other, list, b)).favorites).toEqual([]);
    const text = "x".repeat(9200);
    yield* sql`INSERT INTO orchestration_v2_projection_runs VALUES('reply-run','completed','a')`;
    yield* sql`INSERT INTO orchestration_v2_projection_messages VALUES('answer','a','reply-run','now','assistant',0,${JSON.stringify({ text })})`;
    expect(yield* Effect.isFailure(act(other, star, b))).toBe(true);
    yield* act(inbox, star, a);
    yield* act(inbox, star);
    yield* act(inbox, { ...star, saved: false }, a);
    const replies = (yield* act(inbox, list)).favorites!;
    expect(replies).toMatchObject([{ text, userSaved: true, agentSaved: false }]);
    expect((yield* act(inbox, { type: "favoriteIds" })).favoriteIds).toEqual(["answer"]);
    yield* act(inbox, { type: "removeFavorite", seq: replies[0]!.seq });
    expect((yield* act(inbox, list)).favorites).toEqual([]);
    yield* act(inbox, star);
    yield* sql`UPDATE orchestration_v2_projection_runs SET status='rolled_back'`;
    expect((yield* act(inbox, list)).favorites).toEqual([]);
    expect(yield* Effect.isFailure(act(inbox, star))).toBe(true);
  }).pipe(Effect.provide(groupLayer)),
);

it.effect("keeps coordination explicit, scoped to the plan and revocable on rewind", () =>
  Effect.gen(function* () {
    const sql = yield* groupTables;
    const room = { groupId: "release" };
    const actor = ThreadId.make("a");
    const shell = {
      id: actor,
      group: { id: room.groupId, name: "Release" },
      title: "A",
      archivedAt: null,
      deletedAt: null,
    };
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,payload_json) VALUES(${actor},${JSON.stringify(shell)})`;
    const threads = {
      getThreadShell: () => Effect.succeed(shell),
      sendToThread: () => Effect.void,
    } as unknown as Parameters<typeof groupChat>[1];
    const act = (action: GroupChatInput["action"], caller?: ThreadId) =>
      groupChat(sql, threads, { room, action }, caller);
    const read = readGroupWork(sql, room.groupId);
    const change = Effect.fn("change")(function* (change: GroupWorkChange, caller?: ThreadId) {
      return (yield* act({ type: "work", revision: (yield* read).revision, change }, caller)).work!;
    });
    const due = sql<{
      due: number | null;
    }>`SELECT coordination_due AS due FROM group_chat_heads WHERE room='group:release'`;
    const post = { type: "post", id: "source", text: "Prepare release", mentions: [] } as const;
    const config = { ...DEFAULT_GROUP_COORDINATION, mode: "assisted" } as const;
    const enable = { type: "coordination", config } as const;
    yield* act({ ...post, id: "passive" });
    expect((yield* read).requests).toBeUndefined();
    expect(yield* Effect.isFailure(change(enable, actor))).toBe(true);
    expect(
      yield* Effect.isFailure(change({ ...enable, config: { ...config, maxParallel: 6 } })),
    ).toBe(true);
    yield* change(enable);
    yield* change({ type: "coordinator", threadId: actor, paused: false });
    yield* act({ ...post, id: "reply", reply: { room, id: "passive" } });
    yield* act({ ...post, id: "agent" }, actor);
    yield* act({ ...post, id: "addressed", mentions: [actor] });
    yield* act({ type: "forward", id: "copy", source: { room, id: "passive" } });
    yield* act(post);
    yield* act(post);
    expect((yield* read).requests).toBeUndefined();
    // Exercise compatibility with plans persisted by an older desktop.
    yield* recordGroupRequest(sql, room.groupId, post.id);
    const pending = yield* read;
    expect(pending.requests).toMatchObject([
      { sourceMessageId: post.id, state: "pending", requiresApproval: true },
    ]);
    expect(yield* due).toEqual([{ due: 0 }]);
    const switched = yield* change({ ...enable, config: { ...config, mode: "autonomous" } });
    expect(switched.requests).toEqual(pending.requests);
    const approve = { type: "reviewPlan", action: "approve", sourceMessageId: post.id } as const;
    expect(yield* Effect.isFailure(change(approve))).toBe(true);
    const task = (id: string, dependencies: readonly string[] = []): GroupWorkItem => ({
      id,
      title: id,
      dependencies,
      sourceMessageId: post.id,
      status: "open",
      ownerId: actor,
      blocker: null,
      evidence: [],
      revision: 1,
    });
    const proposal: GroupWork = {
      ...switched,
      revision: switched.revision + 1,
      requests: [
        { ...pending.requests![0]!, state: "proposed", itemIds: ["build", "verify", "unassigned"] },
      ],
      items: [
        task("build"),
        task("verify", ["build"]),
        { ...task("unassigned"), ownerId: null },
        task("manual"),
      ],
    };
    yield* saveGroupWork(sql, "group:release", proposal);
    expect(yield* Effect.isFailure(saveGroupWork(sql, "group:release", proposal))).toBe(true);
    expect(yield* due).toEqual([{ due: null }]);
    const queue = { type: "activation", action: "queue", id: "build" } as const;
    const cancel = { ...queue, action: "cancel" } as const;
    const mutate = { type: "update", id: "build", status: "working" } as const;
    for (const input of [queue, approve, mutate])
      expect(yield* Effect.isFailure(change(input, actor))).toBe(true);
    expect(
      yield* Effect.isFailure(change({ type: "update", id: "build", ownerId: null }, actor)),
    ).toBe(true);
    expect(yield* Effect.isFailure(change(queue))).toBe(true);
    const approved = yield* change(approve);
    expect(approved.items.map((i) => i.activation?.state)).toEqual([
      "queued",
      "queued",
      undefined,
      undefined,
    ]);
    expect(yield* Effect.isFailure(change(approve))).toBe(true);
    expect(yield* Effect.isFailure(change(cancel, actor))).toBe(true);
    expect(yield* Effect.isFailure(change(mutate, actor))).toBe(true);
    yield* change({ ...enable, config: { ...config, paused: true } });
    expect(yield* due).toEqual([{ due: null }]);
    yield* change(cancel);
    expect(yield* Effect.isFailure(change(queue))).toBe(true);
    yield* change(enable);
    const changed = yield* change({ type: "update", id: "build", title: "Revise build" });
    expect(changed.items[1]?.status).toBe("stale");
    expect(changed.items[1]?.activation).toBeUndefined();
    const requeued = yield* change(queue);
    expect(requeued.items[0]?.activation?.key).not.toBe(approved.items[0]?.activation?.key);
    expect(yield* due).toEqual([{ due: 0 }]);
    yield* act({ ...post, id: "later" });
    const preview = (yield* act({ type: "previewEdit", id: post.id })).editPreview!;
    yield* act({ ...post, id: "replacement", edit: { id: post.id, token: preview.token } });
    const edited = yield* read;
    expect(edited.requests).toEqual([]);
    expect(
      edited.items.every(
        (i) => i.status === "stale" && !i.activation && i.sourceMessageId === "replacement",
      ),
    ).toBe(true);
    expect(yield* due).toEqual([{ due: null }]);
    yield* act({ ...post, id: "retry" });
    yield* recordGroupRequest(sql, room.groupId, "retry");
    const failed = yield* read;
    yield* saveGroupWork(sql, "group:release", {
      ...failed,
      revision: failed.revision + 1,
      requests: [{ ...failed.requests![0]!, state: "failed" }],
    });
    const retried = yield* change({ ...approve, sourceMessageId: "retry", action: "retry" });
    expect(retried.requests![0]!.key).not.toEqual(failed.requests![0]!.key);
    yield* saveGroupWork(sql, "group:release", {
      ...retried,
      revision: retried.revision + 1,
      items: ["untouched", "kept", "prerequisite"].map((id) => ({
        ...task(id, id === "kept" ? ["prerequisite"] : []),
        sourceMessageId: "retry",
        revision: id === "kept" ? 2 : 1,
      })),
      requests: [
        {
          ...retried.requests![0]!,
          state: "proposed",
          itemIds: ["untouched", "kept", "prerequisite"],
        },
      ],
    });
    const dismissed = yield* change({ ...approve, sourceMessageId: "retry", action: "dismiss" });
    expect(dismissed.items.map((i) => i.id)).toEqual(["kept", "prerequisite"]);
    yield* change({ ...queue, id: "kept" });
    yield* act({ ...post, id: "awaiting" });
    yield* recordGroupRequest(sql, room.groupId, "awaiting");
    const stopped = yield* change({ ...enable, config: DEFAULT_GROUP_COORDINATION });
    expect(stopped.items.some((i) => i.activation)).toBe(false);
    expect(stopped.requests?.map((r) => r.state)).toEqual(["dismissed", "dismissed"]);
    expect(yield* due).toEqual([{ due: null }]);
    // Passive mode still reconciles an already running dispatch, without authorizing another.
    yield* saveGroupWork(sql, "group:release", {
      ...stopped,
      revision: stopped.revision + 1,
      items: stopped.items.map((i) =>
        i.id === "kept" ? { ...i, activation: { key: "running", state: "started" } } : i,
      ),
    });
    expect(yield* due).toEqual([{ due: 0 }]);
    expect(
      yield* Effect.isFailure(change({ type: "update", id: "prerequisite", title: "Replace" })),
    ).toBe(true);
    const active = yield* read;
    yield* saveGroupWork(sql, "group:release", { ...stopped, revision: active.revision + 1 });
    expect(yield* due).toEqual([{ due: null }]);
  }).pipe(Effect.provide(groupLayer)),
);

it.effect("separates shared image receipts from independent observations", () =>
  Effect.gen(function* () {
    const sql = yield* groupTables;
    const owner = ThreadId.make("owner"),
      peer = ThreadId.make("peer");
    for (const id of [owner, peer])
      yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,payload_json) VALUES(${id},'{"group":{"id":"proof"}}')`;
    yield* sql`INSERT INTO group_chat_messages(room,id,payload,from_user) VALUES('group:proof','request','{}',0)`;
    const apply = (revision: number, change: GroupWorkChange, actor = owner) =>
      changeGroupWork(sql, "proof", revision, change, actor);
    yield* apply(
      0,
      {
        type: "create",
        id: "toolbar",
        title: "Make export reachable",
        ownerId: owner,
        sourceMessageId: "request",
      },
      peer,
    );
    const claim = {
      type: "update",
      status: "ready",
      id: "toolbar",
      evidence: ["All tests passed"],
    } as const;
    const accept = { type: "update", status: "accepted", id: "toolbar" } as const;
    const reported = yield* apply(1, claim);
    expect(reported.items[0]?.imageReceipt).toBeUndefined();
    expect(yield* Effect.isFailure(apply(2, accept, peer))).toBe(true);
    expect(
      yield* Effect.isFailure(apply(2, { ...accept, reviewObservation: "All tests passed" }, peer)),
    ).toBe(true);
    const review = {
      ...accept,
      reviewObservation: "Tapped Export on the narrow viewport and opened the workbook.",
    };
    expect(yield* Effect.isFailure(apply(2, review))).toBe(true);
    const accepted = yield* apply(2, review, peer);
    expect(accepted.items[0]?.review?.reviewer).toBe(peer);
    expect(accepted.items[0]?.imageReceipt).toBeUndefined();
    yield* changeGroupWork(
      sql,
      "proof",
      3,
      { type: "update", id: "toolbar", status: "open" },
      undefined,
    );
    const submit = { ...claim, imageMessageId: "shot" };
    expect(yield* Effect.isFailure(apply(4, submit))).toBe(true);
    yield* sql`INSERT INTO group_chat_messages(room,id,payload,from_user) VALUES('group:proof','shot','{"author":{"threadId":"owner"},"attachments":[{"type":"image","id":"s"}]}',0)`;
    expect(yield* Effect.isFailure(apply(4, submit))).toBe(true);
    yield* sql`UPDATE group_chat_messages SET payload=json_set(payload,'$.reply.id','request') WHERE id='shot'`;
    const linked = yield* apply(4, submit);
    expect(linked.items[0]?.imageReceipt?.messageId).toBe("shot");
    yield* sql`DELETE FROM group_chat_messages WHERE id='shot'`;
    expect(yield* Effect.isFailure(apply(5, review, peer))).toBe(true);
  }).pipe(Effect.provide(groupLayer)),
);
