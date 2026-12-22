// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- Standalone Cove runs directly on Node without the T3 Effect runtime.
import * as NodeAssert from "node:assert";
import * as NodeTest from "node:test";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";
import { coveEndpoint, pairCove, coveRequest } from "../web/src/connection/coveClient.ts";
import { openCove, type Directory } from "./service.ts";
import { coveServer } from "./http.ts";

NodeTest.test("plain HTTP only for loopback, never credentials or token URLs", () => {
  NodeAssert.strict.equal(coveEndpoint(" https://cove.example.org/ "), "https://cove.example.org");
  for (const address of [
    "http://cove.example.org",
    "https://user:pass@example.org",
    "https://example.org/#token",
    "https://example.org/api",
  ])
    NodeAssert.strict.throws(() => coveEndpoint(address));
});

NodeTest.test(
  "two clients exchange only deliberate handoffs with GitHub access to every repository",
  async (t) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cove-test-"));
    const path = NodePath.join(dir, "test.sqlite");
    let repoId = 12;
    let allow = false;
    let clock = Date.now();
    const directory: Directory = {
      identify: async (login) => ({
        login,
        id: login === "alice" ? 101 : login === "bob" ? 102 : 103,
      }),
      repository: async (repo) => (repo === "org/app" ? 11 : repoId),
      canWrite: async (repo, user) => user.id === 101 || repo === "org/app" || allow,
    };
    let db = openCove(path, directory, () => clock);
    const server = coveServer(db);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    });
    const address = server.address();
    NodeAssert.strict.ok(address && typeof address !== "string");
    const url = "http://127.0.0.1:" + address.port;
    const expired = await db.invite("bob");
    clock += 600_001;
    await NodeAssert.strict.rejects(pairCove(url, expired), /code/);
    clock = Date.now();
    const code = await db.invite("alice");
    const alice = await pairCove(url, code);
    NodeAssert.strict.equal(alice.privateKey.extractable, false);
    await NodeAssert.strict.rejects(pairCove(url, code), /code/);
    const bob = await pairCove(url, await db.invite("bob"));
    const outsider = await pairCove(url, await db.invite("sam"));
    await NodeAssert.strict.rejects(
      coveRequest({ ...bob, privateKey: alice.privateKey }, { type: "list" }),
      /device/,
    );
    const share = {
      type: "share" as const,
      title: "Workspace",
      recipient: "bob",
      subjects: [
        { title: "UI", repo: "org/app" },
        { title: "Tools", repo: "org/runtime" },
      ],
      text: "Ready to review",
    };
    await NodeAssert.strict.rejects(coveRequest(alice, { ...share, subjects: [] }), /invalid/);
    await NodeAssert.strict.rejects(coveRequest(alice, share), /access/);
    NodeAssert.strict.deepEqual((await coveRequest(bob, { type: "list" })).rooms, []);
    allow = true;
    const messages = [
      { subject: 0, role: "user", text: "Can we change the map?" },
      { subject: 0, role: "assistant", text: "Yes." },
      { subject: 1, role: "user", text: "Check the route." },
    ] as const;
    const conversation = { ...share, text: "", messages };
    await NodeAssert.strict.rejects(
      coveRequest(alice, { ...conversation, messages: [{ ...messages[0], subject: 2 }] }),
      /invalid/,
    );
    await NodeAssert.strict.rejects(
      coveRequest(alice, {
        ...conversation,
        messages: [{ ...messages[0], role: "system" as "user" }],
      }),
      /invalid/,
    );
    const shared = await coveRequest(alice, {
      ...conversation,
      messages: messages.map((m) => ({ ...m, privatePath: "NOT SHARED" })),
    });
    NodeAssert.strict.ok(shared.room);
    const sharedId = shared.room.id;
    NodeAssert.strict.deepEqual((await coveRequest(bob, { type: "read", id: sharedId })).posts, [
      { author: "alice", text: "", revision: 1, messages },
    ]);
    const more = {
      type: "reply",
      id: sharedId,
      revision: 1,
      text: "",
      messages: [messages[1]],
    } as const;
    await NodeAssert.strict.rejects(coveRequest(alice, more), /stale/);
    await coveRequest(bob, more);
    await NodeAssert.strict.rejects(coveRequest(bob, more), /stale/);
    NodeAssert.strict.deepEqual(
      (await coveRequest(alice, { type: "read", id: sharedId })).posts?.map((p) => p.messages),
      [messages, more.messages],
    );
    allow = false;
    await NodeAssert.strict.rejects(coveRequest(bob, { type: "read", id: sharedId }), /access/);
    allow = true;
    await coveRequest(alice, { type: "remove", id: sharedId });
    await NodeAssert.strict.rejects(coveRequest(bob, { type: "read", id: sharedId }), /missing/);
    const { room } = await coveRequest(alice, share);
    NodeAssert.strict.ok(room);
    const id = room.id;
    NodeAssert.strict.deepEqual((await coveRequest(bob, { type: "list" })).rooms, [room]);
    await NodeAssert.strict.rejects(coveRequest(outsider, { type: "read", id }), /missing/);
    const reply = { type: "reply" as const, id, revision: 1, text: "I'll take it" };
    await NodeAssert.strict.rejects(coveRequest(alice, reply), /stale/);
    const concurrent = await Promise.allSettled([coveRequest(bob, reply), coveRequest(bob, reply)]);
    NodeAssert.strict.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1);
    const snapshot = await coveRequest(alice, { type: "read", id });
    NodeAssert.strict.equal(snapshot.room?.next, "alice");
    NodeAssert.strict.deepEqual(
      snapshot.posts?.map((p) => p.text),
      [share.text, reply.text],
    );
    await NodeAssert.strict.rejects(coveRequest(alice, reply), /stale/);
    allow = false;
    await NodeAssert.strict.rejects(coveRequest(bob, { type: "read", id }), /access/);
    NodeAssert.strict.deepEqual((await coveRequest(bob, { type: "list" })).rooms, []);
    repoId = 999;
    await NodeAssert.strict.rejects(coveRequest(alice, { type: "read", id }), /access/);
    repoId = 12;
    allow = true;
    await NodeAssert.strict.rejects(coveRequest(bob, { type: "remove", id }), /access/);
    await coveRequest(alice, { type: "remove", id });
    await NodeAssert.strict.rejects(coveRequest(bob, { type: "read", id }), /missing/);
    await coveRequest(bob, { type: "disconnect" });
    await NodeAssert.strict.rejects(coveRequest(bob, { type: "list" }), /device/);
    db.close();
    db = openCove(path, directory);
    NodeAssert.strict.equal(db.devices().length, 2);
  },
);
