import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

// A worktree and the main checkout share project ownership. Check the server
// projection at write time: UI snapshots can lag an agent starting on another client.
export const codeProjectBusy = Effect.fn("CodeProject.busy")(
  function* (sql: SqlClient.SqlClient, cwd: string) {
    const root = cwd.replaceAll("\\", "/").replace(/\/+$/, "");
    const windows = /^[a-z]:/i.test(root);
    const [row] = yield* sql`
    WITH busy AS (
      SELECT DISTINCT t.project_id FROM orchestration_v2_projection_runs r
      JOIN orchestration_v2_projection_threads t ON t.thread_id=r.thread_id
      WHERE t.deleted_at IS NULL AND r.status IN ('queued','preparing','starting','running','waiting')
    ), roots AS (
      SELECT p.workspace_root AS path FROM projection_projects p JOIN busy b ON p.project_id=b.project_id
      WHERE p.deleted_at IS NULL
      UNION ALL
      SELECT json_extract(t.payload_json,'$.worktreePath') FROM orchestration_v2_projection_threads t
      JOIN busy b ON b.project_id=t.project_id WHERE t.deleted_at IS NULL
    )
    SELECT 1 FROM roots WHERE CASE WHEN ${windows ? 1 : 0}
      THEN lower(rtrim(replace(path,'\\','/'),'/'))=lower(${root})
      ELSE rtrim(path,'/')=${root} END LIMIT 1`;
    return !!row;
  },
  Effect.orElseSucceed(() => true),
);
