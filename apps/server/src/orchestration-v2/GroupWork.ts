import {
  GROUP_WORK_MAX_ITEMS,
  GroupChatError,
  GroupWork,
  GroupWorkChange,
  type GroupWorkItem,
  type ThreadId,
  groupChatKey,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

type Sql = SqlClient.SqlClient;
const invalid = (message: string) => new GroupChatError({ message });
const conflict = () => invalid("Group work changed. Refresh and review your change.");
const stored = Schema.fromJsonString(GroupWork);
const empty: GroupWork = { revision: 0, coordinatorId: null, paused: false, items: [] };
const decode = Schema.decodeUnknownEffect(stored);
const encode = Schema.encodeEffect(stored);
const validChange = Schema.is(GroupWorkChange);

// Internal callers resolve the group from the current member, never from the agent's prompt.
export const readGroupWork = Effect.fn("GroupWork.read")(function* (sql: Sql, groupId: string) {
  const [row] = yield* sql<{
    payload: string | null;
  }>`SELECT work_json AS payload FROM group_chat_heads WHERE room=${groupChatKey({ groupId })}`;
  if (!row?.payload) return empty;
  return yield* decode(row.payload);
});

// One bounded snapshot per room. Chat counters (including unread) never advance for work.
const save = Effect.fn("GroupWork.save")(function* (sql: Sql, room: string, work: GroupWork) {
  const payload = yield* encode(work);
  const [written] =
    yield* sql`INSERT INTO group_chat_heads(room,last,version,work_revision,work_json)
 VALUES(${room},0,0,${work.revision},${payload})
 ON CONFLICT(room) DO UPDATE SET work_revision=excluded.work_revision,work_json=excluded.work_json
 WHERE work_revision=excluded.work_revision-1 RETURNING room`;
  if (!written) return yield* conflict();
  return work;
});

function downstream(items: readonly GroupWorkItem[], seeds: ReadonlySet<string>) {
  const affected = new Set(seeds);
  for (const id of affected) {
    for (const item of items) if (item.dependencies.includes(id)) affected.add(item.id);
  }
  return affected;
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => b[i] === id);

const updateItems = Effect.fn("GroupWork.updateItems")(function* (
  work: GroupWork,
  change: Exclude<GroupWorkChange, { type: "coordinator" }>,
  actor: ThreadId | undefined,
) {
  const { items } = work;
  const manager = actor === undefined || (!work.paused && actor === work.coordinatorId);
  const prior = items.find((item) => item.id === change.id);
  if (change.type === "remove") {
    if (actor !== undefined) return yield* invalid("Only the user can remove work.");
    if (!prior) return yield* invalid("Work item not found in this group.");
    if (items.some((item) => item.dependencies.includes(change.id)))
      return yield* invalid("Other work depends on this item. Remove those dependencies first.");
    return items.filter((item) => item.id !== change.id);
  }
  const deps = change.dependencies ?? prior?.dependencies ?? [];
  const dependents = downstream(items, new Set([change.id]));
  if (
    new Set(deps).size !== deps.length ||
    deps.some((id) => dependents.has(id) || !items.some((item) => item.id === id))
  ) {
    return yield* invalid(
      "Dependencies must be distinct work items in this group and cannot form a cycle.",
    );
  }
  if (change.type === "create") {
    if (prior) return yield* invalid("This work item already exists.");
    if (items.length >= GROUP_WORK_MAX_ITEMS)
      return yield* invalid("This group has reached its work item limit.");
    if (!manager && change.ownerId && change.ownerId !== actor)
      return yield* invalid("Only the user or active coordinator can assign another member.");
    const item: GroupWorkItem = {
      id: change.id,
      kind: change.kind ?? "task",
      title: change.title,
      ownerId: change.ownerId ?? null,
      sourceMessageId: change.sourceMessageId ?? null,
      dependencies: deps,
      status: "open",
      revision: 1,
      blocker: null,
      evidence: [],
    };
    return [...items, item];
  }
  if (!prior) return yield* invalid("Work item not found in this group.");
  const ownerId = change.ownerId === undefined ? prior.ownerId : change.ownerId;
  const sourceMessageId =
    change.sourceMessageId === undefined ? prior.sourceMessageId : change.sourceMessageId;
  const title = change.title ?? prior.title;
  const scopeChanged =
    title !== prior.title ||
    sourceMessageId !== prior.sourceMessageId ||
    !same(deps, prior.dependencies);
  const ownerChanged = ownerId !== prior.ownerId;
  const claim = prior.ownerId === null && ownerId === actor && prior.status !== "ready";
  if (
    !manager &&
    (scopeChanged ||
      prior.status === "accepted" ||
      (!claim && (prior.ownerId !== actor || ownerChanged)))
  ) {
    return yield* invalid(
      "Only the owner can report progress. The user or active coordinator manages assignments and scope.",
    );
  }
  const evidence = change.evidence ?? prior.evidence;
  const evidenceChanged = !same(evidence, prior.evidence);
  const changed = scopeChanged || ownerChanged || evidenceChanged;
  const requiresReview =
    scopeChanged || ownerChanged || (prior.status === "accepted" && evidenceChanged);
  const status =
    change.status ?? (requiresReview && prior.status !== "open" ? "stale" : prior.status);
  if (status === "accepted") {
    if (!manager || prior.status !== "ready" || changed || actor === prior.ownerId)
      return yield* invalid(
        "Only the user or an independent active coordinator can accept ready work without changes.",
      );
  }
  if (status === "ready" && prior.status === "ready" && ownerChanged)
    return yield* invalid("Reassign the work before the new owner submits it for review.");
  if (status === "ready" && actor !== undefined && actor !== ownerId)
    return yield* invalid("Only the owner or user can submit work for review.");
  if (status === "ready" && !evidence.length)
    return yield* invalid("Include evidence before requesting review.");
  if (status === "working" || status === "ready" || status === "accepted") {
    if (!ownerId && (status === "working" || (prior.kind ?? "task") === "task"))
      return yield* invalid("Assign an owner before starting work.");
    if (deps.some((id) => items.find((item) => item.id === id)?.status !== "accepted"))
      return yield* invalid("Accept the dependencies first.");
  }
  const blocker =
    status === "blocked" ? (change.blocker === undefined ? prior.blocker : change.blocker) : null;
  if (status === "blocked" && !blocker)
    return yield* invalid("Describe what is blocking this work.");
  if (change.blocker && status !== "blocked")
    return yield* invalid("Set the status to blocked to record a blocker.");
  if (!changed && status === prior.status && blocker === prior.blocker) return items;
  const invalidate =
    scopeChanged ||
    status === "stale" ||
    prior.status === "accepted" ||
    (prior.status === "ready" && status !== "accepted");
  return items.map((item): GroupWorkItem => {
    if (item.id === prior.id)
      return {
        ...prior,
        revision: prior.revision + 1,
        title,
        dependencies: deps,
        sourceMessageId,
        ownerId,
        status,
        evidence,
        blocker,
      };
    return invalidate && dependents.has(item.id)
      ? { ...item, revision: item.revision + 1, status: "stale", blocker: null }
      : item;
  });
});

export const changeGroupWork = Effect.fn("GroupWork.change")(
  function* (
    sql: Sql,
    groupId: string,
    revision: number | undefined,
    change: GroupWorkChange,
    actor: ThreadId | undefined,
  ) {
    if (!validChange(change)) return yield* invalid("Invalid work change.");
    const room = groupChatKey({ groupId });
    const work = yield* readGroupWork(sql, groupId);
    if (revision !== work.revision) return yield* conflict();
    const target =
      change.type === "coordinator"
        ? change.threadId
        : change.type === "remove"
          ? null
          : change.ownerId;
    const required = new Set<ThreadId>();
    if (actor !== undefined) required.add(actor);
    if (target) required.add(target);
    if (required.size) {
      const members = yield* sql`SELECT thread_id FROM orchestration_v2_projection_threads WHERE
  thread_id IN ${sql.in([...required])} AND archived_at IS NULL AND deleted_at IS NULL
  AND json_extract(payload_json,'$.group.id')=${groupId}`;
      if (members.length !== required.size)
        return yield* invalid("Select a current member of this group.");
    }
    if (change.type === "coordinator") {
      if (actor !== undefined) return yield* invalid("Only the user can change the coordinator.");
      if (change.paused && !change.threadId)
        return yield* invalid("Select a coordinator before pausing.");
      if (work.coordinatorId === change.threadId && work.paused === change.paused) return work;
      return yield* save(sql, room, {
        ...work,
        revision: revision + 1,
        coordinatorId: change.threadId,
        paused: change.paused,
      });
    }
    if (change.type !== "remove" && change.sourceMessageId) {
      const [source] =
        yield* sql`SELECT 1 FROM group_chat_messages WHERE room=${room} AND id=${change.sourceMessageId}`;
      if (!source) return yield* invalid("Source message not found in this group.");
    }
    const items = yield* updateItems(work, change, actor);
    if (items === work.items) return work;
    return yield* save(sql, room, { ...work, revision: revision + 1, items });
  },
  (effect, sql) => sql.withTransaction(effect),
);

// Run before deleting the suffix in the same transaction as the replacement.
// Retarget the edited message, detach later sources, never silently re-accept their conclusions.
export const invalidateGroupSources = Effect.fn("GroupWork.rewind")(function* (
  sql: Sql,
  groupId: string,
  seq: number,
  replacementId: string,
) {
  const work = yield* readGroupWork(sql, groupId);
  const ids = work.items.flatMap((item) => (item.sourceMessageId ? [item.sourceMessageId] : []));
  if (!ids.length) return;
  const room = groupChatKey({ groupId });
  const rows = yield* sql<{ id: string; seq: number }>`SELECT id,seq FROM group_chat_messages
 WHERE room=${room} AND seq>=${seq} AND id IN ${sql.in(ids)}`;
  if (!rows.length) return;
  const removed = new Map(rows.map((row) => [row.id, row.seq]));
  const seeds = new Set(
    work.items
      .filter((item) => item.sourceMessageId && removed.has(item.sourceMessageId))
      .map((item) => item.id),
  );
  const affected = downstream(work.items, seeds);
  const items = work.items.map((item): GroupWorkItem => {
    if (!affected.has(item.id)) return item;
    const cut = item.sourceMessageId ? removed.get(item.sourceMessageId) : undefined;
    return {
      ...item,
      revision: item.revision + 1,
      status: "stale",
      blocker: null,
      sourceMessageId:
        cut === undefined ? item.sourceMessageId : cut === seq ? replacementId : null,
    };
  });
  yield* save(sql, room, { ...work, revision: work.revision + 1, items });
});
