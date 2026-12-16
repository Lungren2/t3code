import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE group_chat_heads ADD COLUMN receipt_version INTEGER NOT NULL DEFAULT 0`;
  yield* sql`CREATE TABLE group_chat_reads(
   seq INTEGER NOT NULL REFERENCES group_chat_messages(seq) ON DELETE CASCADE,
   thread_id TEXT NOT NULL,PRIMARY KEY(seq,thread_id)) WITHOUT ROWID`;
});
