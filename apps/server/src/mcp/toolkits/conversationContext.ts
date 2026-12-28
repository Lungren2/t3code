// oxlint-disable-next-line effecttsgo/node-builtin-import -- Prompt construction and MCP use the same synchronous Node-only reference.
import * as NodeCrypto from "node:crypto";
import { type RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";

// Short references, not credentials. Never infer a recipient from the last
// message: another colleague can steer the same turn before the answer lands.
function reference(...parts: readonly (string | number)[]) {
  return NodeCrypto.hash("sha256", JSON.stringify(parts), "base64url").slice(0, 16);
}

export const privateReplyAddress = (recipient: ThreadId, sender: ThreadId) =>
  "@reply:" + reference("dm", recipient, sender);

export const sidebarContext = (threadId: ThreadId, runId: RunId, revision: number) =>
  reference("sidebar", threadId, runId, revision);
