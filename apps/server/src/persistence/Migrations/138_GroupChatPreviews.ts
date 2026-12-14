import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Look up live members and each one's last post without scanning chat history or
  // keeping a second copy of message text. Existing conversations work on first launch.
  yield* sql`CREATE INDEX group_chat_active_members ON orchestration_v2_projection_threads(
    json_extract(payload_json,'$.group.id'),thread_id)
    WHERE archived_at IS NULL AND deleted_at IS NULL AND json_valid(payload_json)
    AND json_extract(payload_json,'$.group.id') IS NOT NULL`;
  yield* sql`CREATE INDEX group_chat_author_posts ON group_chat_messages(
    room,CAST(json_extract(payload,'$.author.threadId') AS TEXT),seq DESC) WHERE from_user=0`;
});
