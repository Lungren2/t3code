// oxlint-disable-next-line effecttsgo/node-builtin-import -- Synchronous digest matching the web file cache revision.
import * as NodeCrypto from "node:crypto";
export function fileContentRevision(contents: string) {
  return contents.length + ":" + NodeCrypto.createHash("sha256").update(contents).digest("hex");
}
