import { expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { codeProjectBusy, worktreeProjectRoot } from "./CodeProjectLock.ts";

it.effect("locks the whole project until the last conversation finishes", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE projection_projects(project_id, workspace_root, deleted_at)`;
    yield* sql`CREATE TABLE orchestration_v2_projection_threads(thread_id, project_id, payload_json, deleted_at, archived_at)`;
    yield* sql`CREATE TABLE orchestration_v2_projection_runs(thread_id, status)`;
    yield* sql`INSERT INTO projection_projects VALUES ('app','D:/App',NULL),('docs','D:/docs',NULL)`;
    yield* sql`CREATE TABLE orchestration_v2_projection_nodes(thread_id,kind,run_id,status)`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,payload_json,deleted_at) VALUES ('a','app','{}',NULL),('b','app','{}',NULL),('c','app','{"worktreePath":"D:/feature"}',NULL)`;
    yield* sql`INSERT INTO orchestration_v2_projection_runs VALUES ('a','running'),('b','waiting')`;
    expect(yield* codeProjectBusy(sql, "d:\\app\\")).toBe(true);
    expect(yield* codeProjectBusy(sql, "D:/docs")).toBe(false);
    yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE thread_id='a'`;
    expect(yield* codeProjectBusy(sql, "D:/feature")).toBe(true);
    yield* sql`UPDATE orchestration_v2_projection_runs SET status='cancelled' WHERE thread_id='b'`;
    expect(yield* codeProjectBusy(sql, "D:/App")).toBe(false);
    expect(yield* worktreeProjectRoot(sql, "d:/feature")).toBe("D:/App");
    yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at=1 WHERE thread_id='a'`;
    yield* sql`UPDATE orchestration_v2_projection_runs SET status='running' WHERE thread_id='a'`;
    expect(yield* codeProjectBusy(sql, "D:/feature")).toBe(true);
    yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE thread_id='a'`;
    expect(yield* codeProjectBusy(sql, "D:/feature")).toBe(false);
    yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES ('native','app','{"creationSource":"provider","lineage":{"relationshipToParent":"subagent"}}',NULL,NULL)`;
    yield* sql`INSERT INTO orchestration_v2_projection_nodes VALUES ('native','root_turn',NULL,'running')`;
    expect(yield* codeProjectBusy(sql, "D:/feature")).toBe(true);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
