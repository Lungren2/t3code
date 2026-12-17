import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE group_chat_heads ADD COLUMN favorite_version INTEGER NOT NULL DEFAULT 0`;
  // Retain pointers, not copies of responses that might later be rolled back.
  yield* sql`CREATE TABLE group_chat_favorites(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,inbox TEXT NOT NULL,source TEXT NOT NULL,message_id TEXT NOT NULL,
 group_seq INTEGER REFERENCES group_chat_messages(seq) ON DELETE CASCADE,
 user_saved INTEGER NOT NULL,agent_saved INTEGER NOT NULL, saved_at INTEGER NOT NULL,
 UNIQUE(source,message_id,inbox))`;
  yield* sql`CREATE INDEX group_chat_favorites_inbox ON group_chat_favorites(inbox,seq DESC)`;
  yield* sql`CREATE INDEX group_chat_favorites_source ON group_chat_favorites(group_seq) WHERE group_seq IS NOT NULL`;
});
