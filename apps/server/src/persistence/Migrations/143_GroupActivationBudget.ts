import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A key remains spent after it leaves the rolling window, including across restarts.
  yield* sql`CREATE TABLE group_activation_budget (
    group_id TEXT NOT NULL, activation_key TEXT NOT NULL, reserved_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, activation_key)
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX group_activation_window ON group_activation_budget(group_id,reserved_at)`;
});
