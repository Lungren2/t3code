import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE group_chat_messages (
   seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL, id TEXT NOT NULL UNIQUE,
   payload TEXT NOT NULL, from_user INTEGER NOT NULL)`;
  yield* sql`CREATE INDEX group_chat_room ON group_chat_messages(room,seq)`;
  yield* sql`CREATE TABLE group_chat_heads (
   room TEXT PRIMARY KEY, last INTEGER NOT NULL, version INTEGER NOT NULL)`;
  yield* sql`CREATE TABLE group_chat_mentions (
   room TEXT NOT NULL, thread_id TEXT NOT NULL, last_prompt INTEGER NOT NULL,
   PRIMARY KEY(room,thread_id))`;
});
