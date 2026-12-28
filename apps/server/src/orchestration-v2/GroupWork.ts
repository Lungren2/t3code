import {
  DEFAULT_GROUP_COORDINATION,
  GROUP_WORK_MAX_ITEMS,
  type GroupWorkRequest,
  GroupChatError,
  GroupWork,
  GroupWorkChange,
  type GroupWorkItem,
  groupChatKey,
} from "@t3tools/contracts/groupChat";
import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

type Sql = SqlClient.SqlClient;
const invalid = (message: string) => new GroupChatError({ message });
const conflict = () => invalid("Group work changed. Refresh and review your change.");
const stored = Schema.fromJsonString(GroupWork);
const empty: GroupWork = {
  revision: 0,
  coordination: DEFAULT_GROUP_COORDINATION,
  coordinatorId: null,
  paused: false,
  items: [],
};
const decode = Schema.decodeUnknownEffect(stored);
const encode = Schema.encodeEffect(stored);
const validChange = Schema.is(GroupWorkChange);

// Internal callers resolve the group from the current member, never from the agent's prompt.
export const readGroupWork = Effect.fn("GroupWork.read")(function* (sql: Sql, groupId: string) {
  const [row] = yield* sql<{
    payload: string | null;
  }>`SELECT work_json AS payload FROM group_chat_heads WHERE room=${groupChatKey({ groupId })}`;
  if (!row?.payload) return empty;
  return { coordination: DEFAULT_GROUP_COORDINATION, ...(yield* decode(row.payload)) };
});

// One bounded snapshot per room. Chat counters (including unread) never advance for work.
export const saveGroupWork = Effect.fn("GroupWork.save")(function* (
  sql: Sql,
  room: string,
  work: GroupWork,
) {
  const config = work.coordination ?? DEFAULT_GROUP_COORDINATION;
  const due =
    work.items.some(running) ||
    (config.mode !== "passive" &&
      !config.paused &&
      (work.requests?.some((r) => r.state === "pending" || r.state === "planning") ||
        work.items.some(waiting)))
      ? 0
      : null;
  const payload = yield* encode(work);
  const [written] =
    yield* sql`INSERT INTO group_chat_heads(room,last,version,work_revision,work_json,coordination_due)
 VALUES(${room},0,0,${work.revision},${payload},${due})
 ON CONFLICT(room) DO UPDATE SET work_revision=excluded.work_revision,work_json=excluded.work_json,coordination_due=excluded.coordination_due
 WHERE work_revision=excluded.work_revision-1 RETURNING room`;
  if (!written) return yield* conflict();
  return work;
});

// Called in the post transaction. Never evict an unresolved proposal or block normal chat
// when all 100 review slots are occupied.
export const recordGroupRequest = Effect.fn("GroupWork.request")(function* (
  sql: Sql,
  groupId: string,
  sourceMessageId: string,
) {
  const room = groupChatKey({ groupId });
  // Skip decoding the entire work map for ordinary passive chat.
  const [row] = yield* sql<{ payload: string }>`SELECT work_json AS payload FROM group_chat_heads
    WHERE room=${room} AND json_extract(work_json,'$.coordination.mode') IN ('assisted','autonomous')
    AND json_extract(work_json,'$.coordination.paused')=0`;
  if (!row) return;
  const work = yield* decode(row.payload);
  const config = work.coordination ?? DEFAULT_GROUP_COORDINATION;
  const requests = [...(work.requests ?? [])];
  if (requests.length >= 100) {
    const retired =
      requests.find((r) => r.state === "dismissed") ?? requests.find((r) => r.state === "approved");
    if (!retired) return;
    requests.splice(requests.indexOf(retired), 1);
  }
  requests.push({
    sourceMessageId,
    state: "pending",
    requiresApproval: config.mode === "assisted",
    key: "post:" + work.revision + ":" + sourceMessageId,
  });
  yield* saveGroupWork(sql, room, {
    ...work,
    revision: work.revision + 1,
    requests,
  });
});

function clearActivation({ activation: _, ...item }: GroupWorkItem): GroupWorkItem {
  return { ...item, revision: item.revision + 1 };
}

const waiting = (item: GroupWorkItem) =>
  item.activation?.state === "queued" || item.activation?.state === "deferred";
const running = (item: GroupWorkItem) =>
  item.activation?.state === "starting" || item.activation?.state === "started";
const proposed = (work: GroupWork, id: string) =>
  work.requests?.some((r) => r.state === "proposed" && r.itemIds?.includes(id));
const queueable = (item: GroupWorkItem) =>
  item.status === "open" &&
  (item.kind ?? "task") === "task" &&
  item.ownerId !== null &&
  !waiting(item) &&
  !running(item);

// Only untouched planner output may disappear. Keep even unedited prerequisites if a
// surviving record depends on them, including via a chain of generated items.
function dismiss(items: GroupWork["items"], request: GroupWorkRequest) {
  const removable = new Set(
    items
      .filter(
        (item) =>
          request.itemIds?.includes(item.id) &&
          item.sourceMessageId === request.sourceMessageId &&
          item.revision === 1 &&
          item.status === "open" &&
          !item.activation &&
          !item.evidence.length,
      )
      .map((item) => item.id),
  );
  const keep = new Set(items.filter((item) => !removable.has(item.id)).map((item) => item.id));
  for (const id of keep) {
    for (const dep of items.find((item) => item.id === id)!.dependencies) keep.add(dep);
  }
  return items.filter((item) => keep.has(item.id));
}

const userAction = Effect.fn("GroupWork.userAction")(function* (
  work: GroupWork,
  change: Extract<GroupWorkChange, { type: "coordination" | "reviewPlan" | "activation" }>,
) {
  const config = work.coordination ?? DEFAULT_GROUP_COORDINATION;
  const requests = work.requests ?? [];
  const items = work.items;
  if (change.type === "coordination") {
    const coordination = change.config;
    if (
      coordination.mode === config.mode &&
      coordination.paused === config.paused &&
      coordination.maxParallel === config.maxParallel &&
      coordination.dailyLimit === config.dailyLimit
    )
      return work;
    if (coordination.mode === "assisted" && config.mode === "autonomous")
      return {
        ...work,
        coordination,
        requests: requests.map((r) =>
          r.state === "pending" || r.state === "planning" ? { ...r, requiresApproval: true } : r,
        ),
      };
    if (coordination.mode !== "passive") return { ...work, coordination };
    return {
      ...work,
      coordination,
      requests: requests.map((r): GroupWorkRequest =>
        r.state === "pending" || r.state === "planning"
          ? { sourceMessageId: r.sourceMessageId, state: "dismissed" }
          : r,
      ),
      items: items.map((item) => (waiting(item) ? clearActivation(item) : item)),
    };
  }
  if (
    change.action !== "cancel" &&
    change.action !== "dismiss" &&
    (config.paused || config.mode === "passive")
  )
    return yield* invalid("Enable and resume coordination first.");
  const queue = (item: GroupWorkItem): GroupWorkItem => ({
    ...item,
    revision: item.revision + 1,
    activation: { state: "queued", key: "manual:" + work.revision + ":" + item.id },
  });
  if (change.type === "activation") {
    const item = items.find((i) => i.id === change.id);
    if (!item) return yield* invalid("Work item not found in this group.");
    if (change.action === "cancel") {
      if (!waiting(item)) return yield* invalid("Only queued or deferred work can be cancelled.");
      return { ...work, items: items.map((i) => (i === item ? clearActivation(i) : i)) };
    }
    if (proposed(work, item.id)) return yield* invalid("Review the proposed plan first.");
    if (!queueable(item))
      return yield* invalid("Select an open, assigned task that is not already active.");
    return { ...work, items: items.map((i) => (i === item ? queue(i) : i)) };
  }
  const { sourceMessageId } = change;
  const request = requests.find((r) => r.sourceMessageId === sourceMessageId);
  if (!request || request.state === "approved" || request.state === "dismissed")
    return yield* invalid("No outstanding plan for this message.");
  const replace = (next: GroupWorkRequest) => requests.map((r) => (r === request ? next : r));
  if (change.action === "dismiss") {
    return {
      ...work,
      requests: replace({ sourceMessageId, state: "dismissed" }),
      items: request.state === "proposed" ? dismiss(items, request) : items,
    };
  }
  if (change.action === "retry") {
    if (request.state !== "failed") return yield* invalid("Only failed plans can be retried.");
    return {
      ...work,
      requests: replace({
        sourceMessageId,
        state: "pending",
        key: "retry:" + work.revision + ":" + sourceMessageId,
        requiresApproval: request.requiresApproval === true || config.mode === "assisted",
      }),
    };
  }
  if (request.state !== "proposed") return yield* invalid("Only proposed plans can be approved.");
  return {
    ...work,
    requests: replace({ ...request, state: "approved" }),
    items: items.map((item) =>
      request.itemIds?.includes(item.id) &&
      item.sourceMessageId === sourceMessageId &&
      queueable(item)
        ? queue(item)
        : item,
    ),
  };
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

// A shared image establishes artifact identity, not what it depicts or whether a flow worked.
const sharedImageSeq = Effect.fn("GroupWork.sharedImageSeq")(function* (
  sql: Sql,
  room: string,
  source: string | null,
  id: string,
) {
  const [row] = yield* sql<{ seq: number }>`SELECT seq FROM group_chat_messages
    WHERE room=${room} AND id=${id} AND (id=${source} OR json_extract(payload,'$.reply.id')=${source})
    AND json_array_length(payload,'$.attachments')>0 AND json_extract(payload,'$.forwarded') IS NULL`;
  return row?.seq;
});

const updateItems = Effect.fn("GroupWork.updateItems")(function* (
  sql: Sql,
  room: string,
  work: GroupWork,
  change: Extract<GroupWorkChange, { type: "create" | "update" | "remove" }>,
  actor: ThreadId | undefined,
) {
  const { items } = work;

  const prior = items.find((item) => item.id === change.id);
  if (prior && waiting(prior))
    return yield* invalid("Cancel the queued activation before changing this task.");
  if (change.type === "remove") {
    if (prior && running(prior))
      return yield* invalid("Wait for this task to finish before removing it.");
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
  if (running(prior) && (scopeChanged || ownerChanged))
    return yield* invalid("Wait for this task to finish before changing its scope or owner.");
  const claim = prior.ownerId === null && ownerId === actor && prior.status !== "ready";
  if (
    actor !== undefined &&
    change.status !== "accepted" &&
    (scopeChanged ||
      prior.status === "accepted" ||
      (!claim && (prior.ownerId !== actor || ownerChanged)))
  ) {
    return yield* invalid(
      "Only the owner can report progress. The user manages changes to assigned scope.",
    );
  }
  const evidence = change.evidence ?? prior.evidence;
  const evidenceChanged = !same(evidence, prior.evidence) || change.imageMessageId !== undefined;
  const changed = scopeChanged || ownerChanged || evidenceChanged;
  const requiresReview =
    scopeChanged || ownerChanged || (prior.status === "accepted" && evidenceChanged);
  const status =
    change.status ?? (requiresReview && prior.status !== "open" ? "stale" : prior.status);
  if (running(prior) && status === "stale")
    return yield* invalid("Wait for this task to finish before invalidating it.");
  let imageReceipt = changed || status !== "accepted" ? undefined : prior.imageReceipt;
  let review: GroupWorkItem["review"];
  if (change.reviewObservation && status !== "accepted")
    return yield* invalid("Only include a review when accepting.");
  if (change.imageMessageId) {
    if (!ownerId || ownerId !== actor || status !== "ready" || scopeChanged || ownerChanged)
      return yield* invalid(
        "Only the owner can link a shared image when submitting unchanged work.",
      );
    const seq = yield* sharedImageSeq(sql, room, sourceMessageId, change.imageMessageId);
    if (!seq) return yield* invalid("Link an original image posted in reply to this handoff.");
    imageReceipt = { messageId: change.imageMessageId, seq, submittedRevision: prior.revision + 1 };
  }
  if (status === "accepted") {
    if (prior.status !== "ready" || changed || actor === prior.ownerId)
      return yield* invalid(
        "Only an independent member or the user can accept unchanged ready work.",
      );
    if (
      imageReceipt &&
      (!ownerId ||
        imageReceipt.submittedRevision !== prior.revision ||
        (yield* sharedImageSeq(sql, room, sourceMessageId, imageReceipt.messageId)) !==
          imageReceipt.seq)
    )
      return yield* invalid("The linked image changed. Ask the owner for a fresh report.");
    if (actor !== undefined) {
      if (!change.reviewObservation || prior.evidence.includes(change.reviewObservation))
        return yield* invalid("Describe what you independently observed, not the owner's claim.");
      review = {
        reviewer: actor,
        observation: change.reviewObservation,
        reviewedRevision: prior.revision,
      };
    }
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
  if (invalidate || ownerChanged) {
    for (const item of items) {
      if (item === prior || !dependents.has(item.id)) continue;
      if (running(item))
        return yield* invalid("Wait for dependent tasks to finish before changing this item.");
      if (actor !== undefined && (proposed(work, item.id) || waiting(item)))
        return yield* invalid(
          "This change would invalidate an active plan. Ask the user to review it.",
        );
    }
  }
  return items.map((item): GroupWorkItem => {
    if (item.id === prior.id)
      return {
        ...(scopeChanged || ownerChanged || status === "stale" ? clearActivation(prior) : prior),
        revision: prior.revision + 1,
        title,
        dependencies: deps,
        sourceMessageId,
        ownerId,
        status,
        evidence,
        imageReceipt,
        review,
        blocker,
      };
    return (invalidate || (ownerChanged && waiting(item))) && dependents.has(item.id)
      ? {
          ...clearActivation(item),
          imageReceipt: undefined,
          review: undefined,
          status: "stale",
          blocker: null,
        }
      : item;
  });
});

const checkMembers = Effect.fn("GroupWork.checkMembers")(function* (
  sql: Sql,
  groupId: string,
  required: Set<ThreadId>,
) {
  if (!required.size) return;
  const members = yield* sql`SELECT thread_id FROM orchestration_v2_projection_threads WHERE
  thread_id IN ${sql.in([...required])} AND archived_at IS NULL AND deleted_at IS NULL
  AND json_extract(payload_json,'$.group.id')=${groupId}`;
  if (members.length !== required.size)
    return yield* invalid("Select a current member of this group.");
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
    const required = new Set<ThreadId>();
    if (
      change.type === "coordination" ||
      change.type === "reviewPlan" ||
      change.type === "activation"
    ) {
      if (actor !== undefined)
        return yield* invalid("Only the user can authorize group coordination.");
      const next: GroupWork = yield* userAction(work, change);
      if (next === work) return work;
      for (const item of next.items)
        if (item.activation?.state === "queued" && item.ownerId && !work.items.includes(item))
          required.add(item.ownerId);
      yield* checkMembers(sql, groupId, required);
      return yield* saveGroupWork(sql, room, { ...next, revision: revision + 1 });
    }
    const target =
      change.type === "pin" || change.type === "coordinator"
        ? change.threadId
        : change.type === "remove"
          ? null
          : change.ownerId;
    if (actor !== undefined) required.add(actor);
    if (target) required.add(target);
    yield* checkMembers(sql, groupId, required);
    if (change.type === "pin") {
      if (actor !== undefined) return yield* invalid("Only the user can pin a member.");
      if ((work.pinnedThreadId ?? null) === change.threadId) return work;
      return yield* saveGroupWork(sql, room, {
        ...work,
        revision: revision + 1,
        pinnedThreadId: change.threadId,
      });
    }
    if (change.type === "coordinator") {
      if (actor !== undefined) return yield* invalid("Only the user can change the coordinator.");
      if (change.paused && !change.threadId)
        return yield* invalid("Select a coordinator before pausing.");
      if (work.coordinatorId === change.threadId && work.paused === change.paused) return work;
      return yield* saveGroupWork(sql, room, {
        ...work,
        revision: revision + 1,
        coordinatorId: change.threadId,
        paused: change.paused,
      });
    }
    const previousSource = work.items.find((item) => item.id === change.id)?.sourceMessageId;
    if (
      actor !== undefined &&
      change.type !== "remove" &&
      (proposed(work, change.id) ||
        work.requests?.some(
          (r) =>
            (r.state === "pending" || r.state === "planning" || r.state === "proposed") &&
            (r.sourceMessageId === change.sourceMessageId || previousSource === r.sourceMessageId),
        ))
    )
      return yield* invalid("Only the user can edit a pending plan.");
    if (change.type !== "remove" && change.sourceMessageId) {
      const [source] =
        yield* sql`SELECT 1 FROM group_chat_messages WHERE room=${room} AND id=${change.sourceMessageId}`;
      if (!source) return yield* invalid("Source message not found in this group.");
    }
    const items = yield* updateItems(sql, room, work, change, actor);
    if (items === work.items) return work;
    // A removed item ID must never authorize a later record with the same ID.
    const requests =
      change.type === "remove"
        ? work.requests?.map((r) =>
            r.itemIds?.includes(change.id)
              ? { ...r, itemIds: r.itemIds.filter((id) => id !== change.id) }
              : r,
          )
        : work.requests;
    return yield* saveGroupWork(sql, room, {
      ...work,
      revision: revision + 1,
      items,
      ...(requests ? { requests } : {}),
    });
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
  const ids = work.items.flatMap((item) => [
    ...(item.sourceMessageId ? [item.sourceMessageId] : []),
    ...(item.imageReceipt ? [item.imageReceipt.messageId] : []),
  ]);
  for (const request of work.requests ?? []) ids.push(request.sourceMessageId);
  if (!ids.length) return;
  const room = groupChatKey({ groupId });
  const rows = yield* sql<{ id: string; seq: number }>`SELECT id,seq FROM group_chat_messages
 WHERE room=${room} AND seq>=${seq} AND id IN ${sql.in(ids)}`;
  if (!rows.length) return;
  const removed = new Map(rows.map((row) => [row.id, row.seq]));
  const seeds = new Set(
    work.items
      .filter(
        (item) =>
          (item.sourceMessageId && removed.has(item.sourceMessageId)) ||
          (item.imageReceipt && removed.has(item.imageReceipt.messageId)),
      )
      .map((item) => item.id),
  );
  const affected = downstream(work.items, seeds);
  const items = work.items.map((item): GroupWorkItem => {
    if (!affected.has(item.id)) return item;
    const cut = item.sourceMessageId ? removed.get(item.sourceMessageId) : undefined;
    return {
      ...clearActivation(item),
      imageReceipt: undefined,
      review: undefined,
      status: "stale",
      blocker: null,
      sourceMessageId:
        cut === undefined ? item.sourceMessageId : cut === seq ? replacementId : null,
    };
  });
  const requests = work.requests?.filter((r) => !removed.has(r.sourceMessageId));
  yield* saveGroupWork(sql, room, {
    ...work,
    revision: work.revision + 1,
    items,
    ...(requests ? { requests } : {}),
  });
});
