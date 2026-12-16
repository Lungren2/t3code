import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE group_chat_heads ADD COLUMN coordination_due INTEGER`;
  yield* sql`CREATE INDEX group_coordination_due ON group_chat_heads(coordination_due)
    WHERE coordination_due IS NOT NULL`;
});
