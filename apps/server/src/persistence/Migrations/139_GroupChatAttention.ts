import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A count is not a catch-up receipt. Subsequent mentions still need the actual messages.
  yield* sql`CREATE TABLE group_chat_awareness (
    room TEXT NOT NULL, thread_id TEXT NOT NULL, through_seq INTEGER NOT NULL,
    PRIMARY KEY(room,thread_id))`;
  // Reaction changes replace one pending signal even when the original post is far behind the cursor.
  yield* sql`CREATE TABLE group_chat_attention (
    id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, thread_id TEXT NOT NULL,
    seq INTEGER NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL, generation INTEGER NOT NULL,
    due_at INTEGER NOT NULL, ceiling TEXT, UNIQUE(room,thread_id,seq,kind,actor))`;
  yield* sql`CREATE INDEX group_chat_attention_due ON group_chat_attention(due_at)`;
  yield* sql`CREATE INDEX group_chat_last_user ON group_chat_messages(room,seq DESC) WHERE from_user=1`;
});
