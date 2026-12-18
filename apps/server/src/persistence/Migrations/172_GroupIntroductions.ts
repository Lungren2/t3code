import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The texts live only in the conversation. A rewind must not leave a second copy in memory.
  yield* sql`CREATE TABLE group_introductions (
    request_seq INTEGER PRIMARY KEY REFERENCES group_chat_messages(seq) ON DELETE CASCADE,
    room TEXT NOT NULL, thread_id TEXT NOT NULL, guide_seq INTEGER REFERENCES group_chat_messages(seq) ON DELETE SET NULL,
    contribution_seq INTEGER REFERENCES group_chat_messages(seq) ON DELETE SET NULL,
    runtime_mode TEXT NOT NULL, interaction_mode TEXT NOT NULL, due_at INTEGER
  )`;
  yield* sql`CREATE INDEX group_intro_member ON group_introductions(room,thread_id,request_seq DESC)`;
  yield* sql`CREATE INDEX group_intro_due ON group_introductions(due_at) WHERE due_at IS NOT NULL`;
  yield* sql`CREATE TRIGGER group_intro_leave AFTER UPDATE OF payload_json,archived_at,deleted_at
    ON orchestration_v2_projection_threads
    WHEN OLD.archived_at IS NULL AND OLD.deleted_at IS NULL AND json_valid(OLD.payload_json)
      AND json_extract(OLD.payload_json,'$.group.id') IS NOT NULL
      AND (NEW.deleted_at IS NOT NULL OR NEW.archived_at IS NOT NULL OR NOT json_valid(NEW.payload_json)
        OR json_extract(OLD.payload_json,'$.group.id') IS NOT json_extract(NEW.payload_json,'$.group.id'))
    BEGIN
      DELETE FROM group_introductions WHERE room='group:'||json_extract(OLD.payload_json,'$.group.id')
        AND thread_id=OLD.thread_id;
    END`;
});
