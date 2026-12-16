import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE group_chat_heads ADD COLUMN work_revision INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE group_chat_heads ADD COLUMN work_json TEXT`;
  // Revoke in the membership transaction, even when nobody is reading the room.
  // A leave/rejoin must not restore authority; changing the group's name is harmless.
  yield* sql`CREATE TRIGGER group_work_revoke_coordinator
 AFTER UPDATE OF payload_json,archived_at,deleted_at ON orchestration_v2_projection_threads
 WHEN OLD.archived_at IS NULL AND OLD.deleted_at IS NULL
   AND json_valid(OLD.payload_json) AND json_extract(OLD.payload_json,'$.group.id') IS NOT NULL
   AND (NEW.archived_at IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NOT json_valid(NEW.payload_json)
     OR json_extract(OLD.payload_json,'$.group.id') IS NOT json_extract(NEW.payload_json,'$.group.id'))
 BEGIN
   UPDATE group_chat_heads
   SET work_revision=work_revision+1,
       work_json=json_set(work_json,'$.coordinatorId',NULL,'$.paused',json('false'),'$.revision',work_revision+1)
   WHERE room='group:'||json_extract(OLD.payload_json,'$.group.id')
     AND json_extract(work_json,'$.coordinatorId')=OLD.thread_id;
 END`;
});
