// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect Crypto doesn't expose Ed25519 key generation and signing.
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";
import { isDelegatedAppThread } from "@t3tools/contracts/orchestrationV2";
import type { ProviderAdapterTurnMessage } from "@t3tools/provider-core/server/ProviderAdapter";

const maxFrame = 4096;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function browserGrant(platform: NodeJS.Platform, host: NodeJS.ProcessEnv) {
  if (platform !== "win32") return undefined;
  if (host.T3_CODEX_BROWSER_THREAD_ID) return { onlyThread: host.T3_CODEX_BROWSER_THREAD_ID };
  return host.T3_CODEX_BROWSER_ACCESS === "interactive" ? { onlyThread: null } : undefined;
}

// Codex multiplexes app threads. A scheduled run can also reuse a human's thread.
export function browserTurnAllowed(
  grant: ReturnType<typeof browserGrant>,
  turn: {
    readonly threadId: string;
    readonly appThread: Parameters<typeof isDelegatedAppThread>[0];
    readonly message: Pick<
      ProviderAdapterTurnMessage,
      "createdBy" | "creationSource" | "scheduledTaskId" | "senderThreadId"
    >;
  },
) {
  const { message } = turn;
  return (
    grant !== undefined &&
    turn.threadId.length > 0 &&
    (grant.onlyThread === null || grant.onlyThread === turn.threadId) &&
    !isDelegatedAppThread(turn.appThread) &&
    !turn.appThread.lineage.workflowStep &&
    message.createdBy === "user" &&
    (message.creationSource === "web" || message.creationSource === "mobile") &&
    message.scheduledTaskId === undefined &&
    message.senderThreadId === undefined
  );
}

// One request per connection, with the native messaging 32-bit Windows length prefix.
function serve(socket: NodeNet.Socket, respond: (message: unknown) => unknown) {
  const frame = Buffer.alloc(maxFrame + 4);
  let size = 0;
  socket.setTimeout(3000, () => socket.destroy());
  socket.on("error", () => socket.destroy());
  socket.on("data", function receive(bytes: Buffer) {
    if (size + bytes.length > frame.length) return void socket.destroy();
    size += bytes.copy(frame, size);
    if (size < 4) return;
    const length = frame.readUInt32LE();
    if (length === 0 || length > maxFrame || size > length + 4) return void socket.destroy();
    if (size < length + 4) return;
    socket.off("data", receive);
    try {
      const reply = respond(JSON.parse(frame.toString("utf8", 4, size)));
      const body = Buffer.from(JSON.stringify(reply));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.byteLength);
      socket.end(Buffer.concat([header, body]));
    } catch {
      socket.destroy();
    }
  });
}

export async function openBrowserAccessHost() {
  const pipe = "\\\\.\\pipe\\t3-codex-browser-" + NodeCrypto.randomUUID();
  const executorId = NodeCrypto.randomUUID();
  const { publicKey, privateKey } = NodeCrypto.generateKeyPairSync("ed25519");
  const calls = new Map<string, { sessionId: string; items: Set<string>; nonces: Set<string> }>();
  const sockets = new Set<NodeNet.Socket>();

  function respond(message: unknown) {
    if (!record(message) || message.jsonrpc !== "2.0" || !Number.isSafeInteger(message.id)) {
      throw new Error("Invalid browser RPC");
    }
    const { id, params } = message;
    const denied = {
      jsonrpc: "2.0",
      id,
      error: { code: -32000, message: "Browser access denied" },
    };
    if (message.method !== "browser/access" || !record(params)) return denied;
    const { sessionId, turnId, nonce } = params;
    if (
      params.executorId !== executorId ||
      typeof sessionId !== "string" ||
      typeof turnId !== "string" ||
      typeof nonce !== "string" ||
      !/^[0-9a-f]{64}$/.test(nonce) ||
      Object.keys(params).some(
        (key) => !["executorId", "sessionId", "turnId", "nonce"].includes(key),
      )
    )
      return denied;
    const call = calls.get(turnId);
    if (
      !call?.items.size ||
      call.sessionId !== sessionId ||
      call.nonces.has(nonce) ||
      call.nonces.size >= 64
    ) {
      return denied;
    }
    call.nonces.add(nonce);
    // The v1 client authenticates the exact JSON bytes, including field order.
    const payload = JSON.stringify({
      domain: "codex.browserAccess.v1",
      request: { executorId, sessionId, turnId, nonce },
      allowed: true,
    });
    const signature = NodeCrypto.sign(null, Buffer.from(payload), privateKey).toString("base64");
    return { jsonrpc: "2.0", id, result: { payload, signature } };
  }

  const server = NodeNet.createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    serve(socket, respond);
  });
  server.maxConnections = 8;
  const close = () => {
    calls.clear();
    for (const socket of sockets) socket.destroy();
    if (server.listening) server.close();
  };
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(pipe, () => {
      server.off("error", reject);
      server.on("error", close);
      resolve();
    });
  });
  return {
    environment: {
      BROWSER_USE_ACCESS_EXECUTOR_ID: executorId,
      BROWSER_USE_ACCESS_PIPE_PATH: pipe,
      BROWSER_USE_ACCESS_VERIFYING_IDENTITY: publicKey
        .export({ type: "spki", format: "der" })
        .toString("base64"),
    },
    start(sessionId: string, turnId: string, itemId: string) {
      const existing = calls.get(turnId);
      if (existing) {
        if (existing.sessionId === sessionId) existing.items.add(itemId);
      } else {
        calls.set(turnId, { sessionId, items: new Set([itemId]), nonces: new Set() });
      }
    },
    finish(turnId: string, itemId: string) {
      calls.get(turnId)?.items.delete(itemId);
    },
    endTurn(turnId: string) {
      calls.delete(turnId);
    },
    close,
  };
}
