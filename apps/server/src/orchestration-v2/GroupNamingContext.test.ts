import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { groupNamingContext } from "./GroupNamingContext.ts";

it.effect("projects only sustained local roster changes and respects manual group renames", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE orchestration_v2_projection_threads (
      thread_id TEXT PRIMARY KEY, payload_json TEXT, archived_at TEXT, deleted_at TEXT)`;
    const member = (id: string, title: string, name = "Studio", group = "local") =>
      sql`INSERT OR REPLACE INTO orchestration_v2_projection_threads(thread_id,payload_json)
        VALUES(${id},json_object('title',${title},'group',json_object('id',${group},'name',${name}),
          'titlePolicy',json_object('activity','private','suggestion','unapproved')))`;
    const context = (run: string, coordinator = "a") =>
      groupNamingContext("local", ThreadId.make(coordinator), RunId.make(run));
    yield* member("a", "Layout");
    yield* member("b", "Motion");
    yield* member("c", "Elsewhere", "Studio", "other");
    expect(yield* context("baseline")).toBeUndefined();
    yield* member("a", "Storage");
    expect(yield* context("single")).toBeUndefined();
    yield* member("b", "Backups");
    expect(yield* context("shift")).toBeUndefined();
    expect(yield* context("shift")).toBeUndefined();
    expect(yield* context("stable")).toBe(
      '{"groupName":"Studio","changedOrJoined":2,"removed":0,"memberTitles":["Storage","Backups"],"omitted":0}',
    );
    expect(yield* context("quiet")).toBeUndefined();
    yield* member("d", "Network");
    yield* member("e", "Cache");
    expect(yield* context("joined")).toBeUndefined();
    yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=json_set(payload_json,'$.group.name','Infrastructure')`;
    expect(yield* context("renamed")).toBeUndefined();
    expect(yield* context("later")).toBeUndefined();
    yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at='now' WHERE thread_id IN ('d','e')`;
    expect(yield* context("left")).toBeUndefined();
    expect(yield* context("replacement", "b")).toBeUndefined();
    expect(yield* context("outside", "c")).toBeUndefined();
  }).pipe(
    Effect.provide(
      NodeSqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(NodeServices.layer)),
    ),
  ),
);
