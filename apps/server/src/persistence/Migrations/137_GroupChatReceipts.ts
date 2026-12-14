import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Old pings only sent excerpts. They cannot prove that a thread saw the preceding history.
  yield* sql`CREATE TABLE group_chat_receipts (
    room TEXT NOT NULL, thread_id TEXT NOT NULL, through_seq INTEGER NOT NULL,
    attempt_id TEXT NOT NULL, turn_item_id TEXT NOT NULL,
    PRIMARY KEY(room,thread_id,through_seq,attempt_id))`;
  yield* sql`CREATE TABLE group_chat_summaries (
    room TEXT NOT NULL, after_seq INTEGER NOT NULL, model TEXT NOT NULL,
    through_seq INTEGER NOT NULL, summary TEXT NOT NULL,
    PRIMARY KEY(room,after_seq,model))`;
});
