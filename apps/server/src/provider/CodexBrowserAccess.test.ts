// oxlint-disable-next-line effecttsgo/node-builtin-import -- Verify the Ed25519 wire signature with the client's SPKI format.
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, it } from "@effect/vitest";
import { browserThreadEnabled, openBrowserAccessHost } from "./CodexBrowserAccess.ts";

it("requires an exact local thread grant on Windows", () => {
  const host = { T3_CODEX_BROWSER_THREAD_ID: "thread-a" };
  assert.isTrue(browserThreadEnabled("win32", host, "thread-a"));
  assert.isFalse(browserThreadEnabled("win32", {}, "thread-a"));
  assert.isFalse(browserThreadEnabled("win32", host, "thread-b"));
  assert.isFalse(browserThreadEnabled("linux", host, "thread-a"));
});

it.runIf(HostProcess.Platform.defaultValue() === "win32")(
  "authenticates only a live CUA call on its own pipe",
  async () => {
    const host = await openBrowserAccessHost();
    const env = host.environment;
    const key = NodeCrypto.createPublicKey({
      key: Buffer.from(env.BROWSER_USE_ACCESS_VERIFYING_IDENTITY, "base64"),
      format: "der",
      type: "spki",
    });
    const params = {
      executorId: env.BROWSER_USE_ACCESS_EXECUTOR_ID,
      sessionId: "native-thread",
      turnId: "native-turn",
      nonce: "ab".repeat(32),
    };
    const request = async (overrides: Record<string, string | boolean> = {}) => {
      const socket = NodeNet.createConnection(env.BROWSER_USE_ACCESS_PIPE_PATH);
      const body = Buffer.from(
        JSON.stringify({
          method: "browser/access",
          id: 1,
          jsonrpc: "2.0",
          params: { ...params, ...overrides },
        }),
      );
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length);
      socket.write(header.subarray(0, 1));
      socket.write(Buffer.concat([header.subarray(1), body]));
      const chunks: Buffer[] = [];
      for await (const chunk of socket) chunks.push(chunk);
      const reply = Buffer.concat(chunks);
      assert.equal(reply.readUInt32LE(), reply.length - 4);
      return JSON.parse(reply.toString("utf8", 4)) as {
        result?: { payload: string; signature: string };
        error?: { code: number };
      };
    };
    try {
      assert.equal((await request()).error?.code, -32000);
      host.start(params.sessionId, params.turnId, "call");
      for (const other of [
        { sessionId: "another" },
        { turnId: "closed" },
        { executorId: "foreign" },
        { prepareIab: true },
      ]) {
        assert.equal((await request(other)).error?.code, -32000);
      }
      const { result } = await request();
      assert.isDefined(result);
      assert.equal(
        result.payload,
        JSON.stringify({ domain: "codex.browserAccess.v1", request: params, allowed: true }),
      );
      assert.isTrue(
        NodeCrypto.verify(
          null,
          Buffer.from(result.payload),
          key,
          Buffer.from(result.signature, "base64"),
        ),
      );
      assert.equal((await request()).error?.code, -32000);
      host.finish(params.turnId, "call");
      assert.equal((await request({ nonce: "de".repeat(32) })).error?.code, -32000);
      host.start(params.sessionId, params.turnId, "next");
      assert.equal((await request()).error?.code, -32000);
      host.endTurn(params.turnId);
      assert.equal((await request({ nonce: "cd".repeat(32) })).error?.code, -32000);
    } finally {
      host.close();
    }
  },
);
