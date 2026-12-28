import { type RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

type Member = { id: ThreadId; name: string; title: string };
type Baseline = {
  coordinatorId: ThreadId;
  name: string;
  titles: Map<ThreadId, string>;
  candidate?: { fingerprint: string; runId: RunId };
};

// This is a hint, never naming authority. Eviction or restart requires fresh evidence of drift.
const observations = new WeakMap<SqlClient.SqlClient, Map<string, Baseline>>();
const maxGroups = 32;
const maxMembers = 32;
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

export const groupNamingContext = Effect.fn("GroupNamingContext.project")(function* (
  groupId: string,
  coordinatorId: ThreadId,
  runId: RunId,
) {
  const sql = yield* SqlClient.SqlClient;
  const members = yield* sql<Member>`
    SELECT thread_id AS id, json_extract(payload_json,'$.group.name') AS name,
      substr(json_extract(payload_json,'$.title'),1,80) AS title
    FROM orchestration_v2_projection_threads
    WHERE archived_at IS NULL AND deleted_at IS NULL AND json_valid(payload_json)
      AND json_extract(payload_json,'$.group.id') IS NOT NULL
      AND json_extract(payload_json,'$.group.id')=${groupId}
    ORDER BY thread_id LIMIT ${maxMembers + 1}`;
  const groups = observations.get(sql) ?? new Map<string, Baseline>();
  observations.set(sql, groups);
  const name = members.find((member) => member.id === coordinatorId)?.name;
  if (!name || members.length > maxMembers || members.some((member) => member.name !== name)) {
    groups.delete(groupId);
    return;
  }
  const previous = groups.get(groupId);
  const titles = new Map(members.map(({ id, title }) => [id, title]));
  const reset = () => {
    if (groups.size >= maxGroups && !previous) groups.delete(groups.keys().next().value!);
    groups.set(groupId, { coordinatorId, name, titles });
  };
  if (!previous || previous.coordinatorId !== coordinatorId || previous.name !== name) {
    reset();
    return;
  }
  const changed = members.filter(({ id, title }) => previous.titles.get(id) !== title);
  const removed = Array.from(previous.titles.keys()).filter((id) => !titles.has(id)).length;
  if (changed.length + removed < 2) {
    delete previous.candidate;
    return;
  }
  const fingerprint = encode(Array.from(titles));
  if (previous.candidate?.fingerprint !== fingerprint) {
    previous.candidate = { fingerprint, runId };
    return;
  }
  if (previous.candidate.runId === runId) return;
  reset();
  const ordered = new Set([...changed, ...members]);
  return encode({
    groupName: name,
    changedOrJoined: changed.length,
    removed,
    memberTitles: Array.from(ordered)
      .slice(0, 8)
      .map((member) => member.title),
    omitted: Math.max(0, members.length - 8),
  });
});
