import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A legacy coordinator never implicitly opts the user into idle delivery.
  yield* sql`CREATE TRIGGER group_work_revoke_pin
 AFTER UPDATE OF payload_json,archived_at,deleted_at ON orchestration_v2_projection_threads
 WHEN OLD.archived_at IS NULL AND OLD.deleted_at IS NULL
   AND json_valid(OLD.payload_json) AND json_extract(OLD.payload_json,'$.group.id') IS NOT NULL
   AND (NEW.archived_at IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NOT json_valid(NEW.payload_json)
     OR json_extract(OLD.payload_json,'$.group.id') IS NOT json_extract(NEW.payload_json,'$.group.id'))
 BEGIN
   UPDATE group_chat_heads
   SET work_revision=work_revision+1,
       work_json=json_set(work_json,'$.pinnedThreadId',NULL,'$.revision',work_revision+1)
   WHERE room='group:'||json_extract(OLD.payload_json,'$.group.id')
     AND json_extract(work_json,'$.pinnedThreadId')=OLD.thread_id;
 END`;
});
